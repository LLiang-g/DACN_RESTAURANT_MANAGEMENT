import { useEffect, useId, useRef, useState } from 'react';
import type { InvoiceDetail } from '../types/pos';
import type { CollectionSummary } from '../types/collection';
import { posApi } from '../api/posApi';
import InvoiceReceipt, { receiptError } from './InvoiceReceipt';
import { flushSync } from 'react-dom';
import CollectionWorkspace from './CollectionWorkspace';
import './InvoiceDetailModal.css';
import type { PaymentGroupOverview } from '../types/paymentGroup';

interface Props {
  invoiceId: number;
  paymentGroup?: PaymentGroupOverview;
  groupTables?: string;
  onOpenGroup?: (id: string) => void;
  refreshVersion?: number;
  readOnly?: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const statusLabels: Record<string, string> = {
  PENDING: 'Chờ duyệt',
  CONFIRMED: 'Chờ bếp',
  COOKING: 'Đang nấu',
  DONE: 'Đã xong',
  SERVED: 'Đã phục vụ',
  REJECTED: 'Đã hủy / Từ chối',
  RETURNED: 'Đã trả',
};
export default function InvoiceDetailModal({
  invoiceId,
  paymentGroup,
  groupTables,
  onOpenGroup,
  refreshVersion = 0,
  readOnly = false,
  onClose,
  onChanged,
}: Props) {
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [processingItemId, setProcessingItemId] = useState<number | null>(null);

  const [paymentBusy, setPaymentBusy] = useState(false);
  // State cho popup nhập lý do trả món ở giữa màn hình
  const [returningItemId, setReturningItemId] = useState<number | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [mobilePanel, setMobilePanel] = useState<'items' | 'payment'>('items');
  const [collectionSummary, setCollectionSummary] = useState<CollectionSummary | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnDialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const loadInvoice = () => {
    setLoading(true);
    return posApi
      .getInvoiceDetail(invoiceId)
      .then(setInvoice)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    let active = true;
    // Background refresh preserves payment and return forms while the invoice is open.
    posApi
      .getInvoiceDetail(invoiceId)
      .then((latest) => {
        if (active) setInvoice(latest);
      })
      .catch((err) => {
        if (active) setError(err?.response?.data?.message ?? 'Không tải được hóa đơn.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [invoiceId, refreshVersion]);

  const handlePrint = async () => {
    if (printing) return;
    setPrinting(true);
    setError(null);
    try {
      const latest = await posApi.getInvoiceDetail(invoiceId);
      flushSync(() => setInvoice(latest));
      const problem = receiptError(latest);
      if (problem) {
        setError(problem);
        return;
      }
      window.print();
    } catch {
      setError('Không tải được dữ liệu mới nhất để in. Vui lòng thử lại.');
    } finally {
      setPrinting(false);
    }
  };

  const handleMarkServed = async (orderItemId: number) => {
    if (readOnly) return;
    setError(null);
    setProcessingItemId(orderItemId);
    try {
      await posApi.markServed(orderItemId);
      await loadInvoice();
      onChanged();
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Không đánh dấu phục vụ được.');
    } finally {
      setProcessingItemId(null);
    }
  };

  // Mở popup nhập lý do trả món
  const openReturnModal = (orderItemId: number) => {
    if (readOnly) return;
    setError(null);
    setReturningItemId(orderItemId);
    setReturnReason('');
  };

  // Xác nhận trả món kèm lý do
  const handleConfirmReturn = async () => {
    if (readOnly) return;
    if (returningItemId === null) return;
    if (!returnReason.trim()) {
      setError('Vui lòng nhập lý do trả món.');
      return;
    }

    setError(null);
    setProcessingItemId(returningItemId);
    try {
      await posApi.markReturned(returningItemId, returnReason.trim());
      setReturningItemId(null);
      setReturnReason('');
      await loadInvoice();
      onChanged();
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Không trả món được.');
    } finally {
      setProcessingItemId(null);
    }
  };

  const handleCancelInvoice = async () => {
    if (readOnly) return;
    if (!confirm('Xác nhận hủy hóa đơn này?')) return;
    setSubmitting(true);
    try {
      await posApi.cancelInvoice(invoiceId);
      onChanged();
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Hủy hóa đơn thất bại.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFreeTable = async () => {
    if (readOnly) return;
    if (!invoice) return;
    if (!confirm(`Xác nhận đưa bàn ${invoice.tableNumber} về Trống?`)) return;
    setError(null);
    setSubmitting(true);
    try {
      await posApi.freeTable(invoice.tableId);
      onChanged();
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Không thể đưa bàn về Trống.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndoReturn = async (orderItemId: number) => {
    if (readOnly) return;
    setError(null);
    setProcessingItemId(orderItemId);
    try {
      await posApi.undoReturnItem(orderItemId);
      await loadInvoice();
      onChanged();
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Không hoàn tác được.');
    } finally {
      setProcessingItemId(null);
    }
  };

  const hasPending =
    invoice?.items.some((i) => i.status === 'PENDING') ||
    invoice?.combos.some((c) => c.items.some((i) => i.status === 'PENDING'));

  // MỚI: đang chờ tiền về thì khóa các thao tác có thể làm đổi hóa đơn
  const waitingPayment =
    paymentBusy || !!invoice?.collection?.entries.some((e) => e.status !== 'VOID');

  const actionBusy = submitting || paymentBusy || printing || processingItemId !== null;
  const canClose = !actionBusy;
  const summary =
    collectionSummary?.invoiceId === invoiceId ? collectionSummary : invoice?.collection;
  const total = summary?.total ?? invoice?.totalAmount ?? 0;
  const received = summary?.received ?? invoice?.paidAmount ?? 0;
  const remaining = summary?.remaining ?? Math.max(0, total - received);
  const money = (value: number) => value.toLocaleString('vi-VN') + 'đ';
  const invoiceStatus = summary?.status ?? invoice?.status;
  const invoiceStatusLabel =
    invoiceStatus === 'PAID'
      ? 'Đã thanh toán'
      : invoiceStatus === 'CANCELLED'
        ? 'Đã hủy'
        : 'Đang mở';

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    const frame = requestAnimationFrame(() => dialogRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (canClose) {
          if (returningItemId !== null) setReturningItemId(null);
          else onClose();
        }
      }
      if (event.key !== 'Tab') return;
      const scope = returningItemId !== null ? returnDialogRef.current : dialogRef.current;
      const targets = Array.from(
        scope?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);
      const first = targets[0],
        last = targets[targets.length - 1];
      if (!first || !last) {
        event.preventDefault();
        scope?.focus();
        return;
      }
      if (
        event.shiftKey &&
        (document.activeElement === first || !scope?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !scope?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canClose, onClose, returningItemId]);

  const itemActions = (id: number, status: string) =>
    readOnly ? null : (
      <div className="invoice-line__actions">
        {status === 'DONE' && (
          <button
            className="serve-btn"
            disabled={actionBusy}
            onClick={() => void handleMarkServed(id)}
          >
            Phục vụ
          </button>
        )}
        {status === 'SERVED' && invoice?.status === 'OPEN' && (
          <button
            className="return-btn"
            disabled={actionBusy || waitingPayment}
            onClick={() => openReturnModal(id)}
          >
            Trả món
          </button>
        )}
        {status === 'RETURNED' && invoice?.status === 'OPEN' && (
          <button
            className="undo-return-btn"
            disabled={actionBusy || waitingPayment}
            onClick={() => void handleUndoReturn(id)}
          >
            Hoàn tác
          </button>
        )}
      </div>
    );

  return (
    <div
      className="modal-backdrop invoice-dialog-backdrop"
      onClick={() => {
        if (canClose) onClose();
      }}
    >
      <div
        className="modal invoice-modal invoice-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={dialogRef}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="invoice-dialog__header">
          <div>
            <span className="invoice-dialog__number">Hóa đơn #{invoiceId}</span>
            <h2 id={titleId}>{invoice ? `Bàn ${invoice.tableNumber}` : 'Chi tiết hóa đơn'}</h2>
            {invoice && <span className="invoice-dialog__floor">{invoice.floor}</span>}
          </div>
          <div className="invoice-dialog__header-actions">
            {invoice && (
              <span className={`invoice-dialog__status ${(invoiceStatus ?? '').toLowerCase()}`}>
                {invoiceStatusLabel}
              </span>
            )}
            {readOnly && <span className="invoice-dialog__readonly">Chỉ xem</span>}
            <button
              className="invoice-dialog__close"
              aria-label="Đóng hóa đơn"
              disabled={!canClose}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>
        {paymentGroup && (
          <div className="invoice-dialog__group" role="status">
            <div>
              <strong>
                {paymentGroup.status === 'CLOSED' ? 'Đã thanh toán chung' : 'Thanh toán chung'}
              </strong>
              <span>
                {groupTables ?? paymentGroup.invoices.map((i) => i.tableNumber).join(' + ')}
              </span>
            </div>
            {onOpenGroup && (
              <button
                disabled={!canClose}
                onClick={() => {
                  onClose();
                  onOpenGroup(paymentGroup.id);
                }}
              >
                Mở nhóm thanh toán
              </button>
            )}
          </div>
        )}
        {invoice && (
          <div className="invoice-dialog__summary" aria-label="Tổng tiền hóa đơn">
            <div>
              <span>Tổng hóa đơn</span>
              <strong>{money(total)}</strong>
            </div>
            <div>
              <span>Đã nhận</span>
              <strong>{money(received)}</strong>
            </div>
            <div className="invoice-dialog__balance">
              <span>Còn thu</span>
              <strong>{money(remaining)}</strong>
            </div>
          </div>
        )}
        {!!summary?.excess && summary.excess > 0 && (
          <p className="invoice-dialog__warning" role="status">
            Cần đối chiếu / hoàn: <strong>{money(summary.excess)}</strong>
          </p>
        )}
        {error && (
          <p role="alert" className="invoice-dialog__error">
            {error}
          </p>
        )}
        {loading && (
          <span className="invoice-dialog__loading" role="status">
            {invoice ? 'Đang cập nhật…' : 'Đang tải hóa đơn…'}
          </span>
        )}
        {invoice && (
          <>
            <div className="invoice-dialog__mobile-tabs" role="group" aria-label="Phần hóa đơn">
              <button
                aria-pressed={mobilePanel === 'items'}
                onClick={() => setMobilePanel('items')}
              >
                Món đã gọi
              </button>
              <button
                aria-pressed={mobilePanel === 'payment'}
                onClick={() => setMobilePanel('payment')}
              >
                {readOnly ? 'Lịch sử thanh toán' : 'Thanh toán'}
              </button>
            </div>
            <div className="invoice-dialog__body" data-mobile-panel={mobilePanel}>
              <section className="invoice-dialog__items" aria-label="Món đã gọi">
                <div className="invoice-dialog__section-title">
                  <h3>Món đã gọi</h3>
                  <span>{invoice.items.length + invoice.combos.length} mục</span>
                </div>
                {invoice.items.length === 0 && invoice.combos.length === 0 && (
                  <p className="invoice-dialog__empty">Chưa có món.</p>
                )}
                <ul className="invoice-dialog__lines">
                  {invoice.items.map((item) => (
                    <li
                      key={`item-${item.orderItemId}`}
                      className={`invoice-line ${['REJECTED', 'RETURNED'].includes(item.status) ? 'is-inactive' : ''}`}
                    >
                      <div className="invoice-line__main">
                        <span className="invoice-line__quantity">×{item.quantity}</span>
                        <strong>{item.foodName}</strong>
                        <span className="invoice-line__amount">{money(item.lineTotal)}</span>
                      </div>
                      <div className="invoice-line__meta">
                        <span className={`item-status ${item.status.toLowerCase()}`}>
                          {statusLabels[item.status] ?? item.status}
                        </span>
                        {itemActions(item.orderItemId, item.status)}
                      </div>
                    </li>
                  ))}
                  {invoice.combos.map((combo) => (
                    <li
                      key={`combo-${combo.orderComboId}`}
                      className="invoice-line invoice-line--combo"
                    >
                      <div className="invoice-line__main">
                        <span className="invoice-line__quantity">×{combo.quantity}</span>
                        <strong>
                          {combo.comboName}
                          <small>Combo</small>
                        </strong>
                        <span className="invoice-line__amount">{money(combo.lineTotal)}</span>
                      </div>
                      <ul className="invoice-dialog__combo-items">
                        {combo.items.map((item) => (
                          <li key={item.orderItemId}>
                            <div className="invoice-line__main">
                              <strong>
                                {item.foodName}{' '}
                                <span className="invoice-line__child-quantity">
                                  ×{item.quantity}
                                </span>
                              </strong>
                              <span className={`item-status ${item.status.toLowerCase()}`}>
                                {statusLabels[item.status] ?? item.status}
                              </span>
                            </div>
                            {itemActions(item.orderItemId, item.status)}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
                {hasPending && (
                  <p className="invoice-dialog__warning">
                    Còn món chờ duyệt. Cần xử lý trước khi thanh toán hoặc in.
                  </p>
                )}
              </section>
              <section
                className="invoice-dialog__payment"
                aria-label={readOnly ? 'Lịch sử thanh toán' : 'Thanh toán'}
              >
                <CollectionWorkspace
                  readOnly={readOnly}
                  showTotals={false}
                  onSummary={setCollectionSummary}
                  invoiceId={invoiceId}
                  blocked={hasPending || submitting || printing || processingItemId !== null}
                  onBusy={setPaymentBusy}
                  onChanged={() => {
                    void loadInvoice().catch(() =>
                      setError('Đã ghi nhận nhưng chưa tải được hóa đơn. Không thu lại tiền.'),
                    );
                    onChanged();
                  }}
                />
              </section>
            </div>
          </>
        )}
        <footer className="invoice-dialog__footer">
          <div className="invoice-dialog__secondary-actions">
            {invoice && !readOnly && invoice.status !== 'OPEN' && (
              <button
                className="free-table-btn"
                onClick={() => void handleFreeTable()}
                disabled={actionBusy}
              >
                Đưa bàn về Trống
              </button>
            )}
            {invoice && !readOnly && invoice.status === 'OPEN' && (
              <button
                className="cancel-invoice-btn"
                onClick={() => void handleCancelInvoice()}
                disabled={actionBusy || waitingPayment}
              >
                Hủy hóa đơn
              </button>
            )}
          </div>
          <div className="invoice-dialog__primary-actions">
            <button onClick={onClose} disabled={!canClose}>
              Đóng
            </button>
            {invoice && invoice.status !== 'CANCELLED' && (
              <button
                className="print-btn"
                onClick={() => void handlePrint()}
                disabled={actionBusy || hasPending}
                title={hasPending ? 'Duyệt hoặc từ chối hết món trước khi in' : undefined}
              >
                {printing
                  ? 'Đang chuẩn bị in…'
                  : invoice.status === 'PAID'
                    ? 'In hóa đơn'
                    : 'In phiếu tạm tính'}
              </button>
            )}
          </div>
        </footer>
        {invoice && <InvoiceReceipt invoice={invoice} />}
        {returningItemId !== null && (
          <div
            className="modal-backdrop"
            onClick={() => {
              if (canClose) setReturningItemId(null);
            }}
          >
            <div
              className="modal return-reason-modal"
              ref={returnDialogRef}
              role="dialog"
              aria-modal="true"
              aria-label="Trả món"
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <h4>Nhập lý do trả món</h4>
              <input
                type="text"
                placeholder="VD: Khách đổi ý, món làm nguội..."
                value={returnReason}
                onChange={(event) => setReturnReason(event.target.value)}
                autoFocus
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !actionBusy) void handleConfirmReturn();
                }}
              />
              <div className="modal-actions">
                <button onClick={() => setReturningItemId(null)} disabled={actionBusy}>
                  Hủy
                </button>
                <button
                  className="return-btn"
                  onClick={() => void handleConfirmReturn()}
                  disabled={!returnReason.trim() || actionBusy}
                >
                  Xác nhận trả món
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
