import { useEffect, useId, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient } from '../api/client';
import type { PaymentResponse } from '../types/pos';
import './GroupPaymentPanel.css';
interface Member {
  invoiceId: number;
  tableNumber: string;
  status: string;
  total: number;
  received: number;
  remaining: number;
}
interface Group {
  id: string;
  status: string;
  createdAt: string;
  invoices: Member[];
  remaining: number;
  cashTender: number | null;
  cashChange: number;
  payments: PaymentResponse[];
}
interface Pending {
  url: string;
  body: unknown;
}
const storage = 'pos-group-payment-request-v1';
const money = (v: number) => v.toLocaleString('vi-VN') + 'đ';
const label = (v: string) =>
  (
    ({
      ACTIVE: 'Đang thu',
      CLOSED: 'Đã thu đủ',
      CANCELLED: 'Đã ngừng nhóm',
      OPEN: 'Đang mở',
      PAID: 'Đã thanh toán',
      SUCCESS: 'Thành công',
      FAILED: 'Thất bại',
      EXPIRED: 'Hết hạn',
      RECONCILING: 'Chưa rõ kết quả',
      PENDING: 'Chờ thanh toán',
    }) as Record<string, string>
  )[v] ?? v;
const message = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ??
  'Chưa xác định kết quả. Dùng Gửi lại yêu cầu cũ để kiểm tra, không thu tiền lần nữa.';
export default function GroupPaymentPanel({
  selectedIds,
  onChanged,
  refreshVersion = 0,
  openGroupId,
  openGroupVersion = 0,
  onClearSelection,
  onOpenRequestHandled,
}: {
  selectedIds: number[];
  onClearSelection?: () => void;
  onChanged: () => void;
  refreshVersion?: number;
  openGroupId?: string;
  openGroupVersion?: number;
  onOpenRequestHandled?: (version: number) => void;
}) {
  const [groupsExpanded, setGroupsExpanded] = useState(true);
  const groupsListId = useId();
  const [selectionTotal, setSelectionTotal] = useState<number | null>(null);
  const [groups, setGroups] = useState<Group[]>([]),
    [current, setCurrent] = useState<Group | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null),
    [storageError, setStorageError] = useState(false),
    [tender, setTender] = useState(''),
    [cashOpen, setCashOpen] = useState(false),
    [now, setNow] = useState(Date.now());
  const handledRequest = useRef(''),
    openSequence = useRef(0),
    requestHandled = useRef(onOpenRequestHandled);
  requestHandled.current = onOpenRequestHandled;
  const flight = useRef(false),
    active = useRef(true),
    dialog = useRef<HTMLDialogElement>(null),
    qrPanel = useRef<HTMLDivElement>(null),
    change = useRef(onChanged);
  change.current = onChanged;
  useEffect(() => {
    active.current = true;
    try {
      const saved = localStorage.getItem(storage);
      if (saved) setPending(JSON.parse(saved));
    } catch {
      setStorageError(true);
      setError('Không đọc được yêu cầu trước; kiểm tra lịch sử thanh toán trước khi tiếp tục.');
    }
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    void refreshList();
  }, [refreshVersion]);
  const selectionKey = [...selectedIds].sort((a, b) => a - b).join(',');
  useEffect(() => {
    setSelectionTotal(null);
    if (!selectionKey) return;
    const controller = new AbortController();
    let live = true;
    Promise.all(
      selectionKey.split(',').map((id) =>
        apiClient.get<{ remaining: number }>(`/api/pos/invoices/${id}/collection`, {
          signal: controller.signal,
          timeout: 10000,
        }),
      ),
    )
      .then((results) => {
        if (live && results.every((r) => Number.isFinite(r.data.remaining)))
          setSelectionTotal(results.reduce((sum, r) => sum + r.data.remaining, 0));
      })
      .catch(() => {
        if (live) setSelectionTotal(null);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [selectionKey, refreshVersion]);
  async function refreshList() {
    try {
      const r = await apiClient.get<Group[]>('/api/pos/payment-groups', { timeout: 15000 });
      if (active.current) setGroups(r.data);
    } catch (e) {
      if (active.current) setError(message(e));
    }
  }
  useEffect(() => {
    if (!current) return;
    let live = true;
    const id = current.id;
    let previous = JSON.stringify([
      current.status,
      current.remaining,
      current.payments.map((p) => p.status),
    ]);
    const timer = setInterval(() => {
      setNow(Date.now());
      if (flight.current) return;
      apiClient
        .get<Group>(`/api/pos/payment-groups/${id}`, { timeout: 10000 })
        .then((r) => {
          if (!live) return;
          setCurrent(r.data);
          setReady(true);
          const fp = JSON.stringify([
            r.data.status,
            r.data.remaining,
            r.data.payments.map((p) => p.status),
          ]);
          if (fp !== previous) {
            previous = fp;
            change.current();
            void refreshList();
          }
        })
        .catch(() => {
          if (live) setReady(false);
        });
    }, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [current?.id]);
  async function open(id: string) {
    if (flight.current) return;
    const sequence = ++openSequence.current;
    setError('');
    setReady(false);
    try {
      const r = await apiClient.get<Group>(`/api/pos/payment-groups/${id}`, { timeout: 15000 });
      if (!active.current || sequence !== openSequence.current) return;
      setCurrent(r.data);
      setReady(true);
      setCashOpen(false);
      setTender('');
    } catch (e) {
      if (active.current && sequence === openSequence.current) setError(message(e));
    }
  }
  useEffect(() => {
    if (!openGroupId) return;
    const requestKey = `${openGroupVersion}:${openGroupId}`;
    if (handledRequest.current === requestKey) return;
    handledRequest.current = requestKey;
    void open(openGroupId);
    // Navigation intent is consumed once; the loaded dialog has its own state.
    requestHandled.current?.(openGroupVersion);
  }, [openGroupId, openGroupVersion]);
  async function run(request: Pending) {
    if (flight.current || storageError) return;
    flight.current = true;
    setBusy(true);
    setError('');
    setReady(false);
    try {
      localStorage.setItem(storage, JSON.stringify(request));
      setPending(request);
      const r = await apiClient.post<Group>(request.url, request.body, { timeout: 20000 });
      localStorage.removeItem(storage);
      if (active.current) {
        setPending(null);
        setCurrent(r.data);
        setReady(true);
        setCashOpen(false);
        setTender('');
        change.current();
        void refreshList();
      }
    } catch (e) {
      const status = (e as { response?: { status: number } }).response?.status;
      if (status && status >= 400 && status < 500) {
        try {
          localStorage.removeItem(storage);
          if (active.current) setPending(null);
        } catch {
          if (active.current) setStorageError(true);
        }
      }
      if (active.current) setError(message(e));
    } finally {
      flight.current = false;
      if (active.current) setBusy(false);
    }
  }
  function closeDetail() {
    if (!flight.current) setCurrent(null);
  }
  useEffect(() => {
    if (!current) return;
    const element = dialog.current;
    if (!element) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (!element.open) element.showModal();
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [current?.id]);
  const activeGroups = groups.filter((g) => g.status === 'ACTIVE' && g.remaining > 0);
  const blocked = busy || !!pending || storageError;
  function createSelectedGroup() {
    if (blocked || selectedIds.length < 2 || selectedIds.length > 20) return;
    void run({
      url: '/api/pos/payment-groups',
      body: { requestKey: crypto.randomUUID(), invoiceIds: [...selectedIds].sort((a, b) => a - b) },
    });
  }
  const qr = current?.payments.find(
    (p) => p.status === 'PENDING' && p.payUrl && (!p.expiresAt || Date.parse(p.expiresAt) > now),
  );
  const payable = current?.status === 'ACTIVE' && current.remaining > 0;
  return (
    <section className="group-payment" aria-label="Thanh toán chung nhiều hóa đơn">
      <div className="group-payment-toolbar">
        <div>
          <strong>Thanh toán chung</strong>
          <span>Đã chọn {selectedIds.length} hóa đơn</span>
        </div>
        {selectedIds.length === 0 && (
          <button className="group-payment-primary" disabled>
            Tạo nhóm thanh toán
          </button>
        )}
        <button disabled={busy} onClick={() => void refreshList()}>
          Tải lại nhóm
        </button>
      </div>
      {selectedIds.length > 0 && !current && (
        <div
          className="group-payment-selection"
          role="region"
          aria-label="Thao tác hóa đơn đã chọn"
        >
          <div className="group-payment-selection-summary" aria-live="polite">
            <strong>Đã chọn {selectedIds.length} hóa đơn</strong>
            <span>
              {selectionTotal === null
                ? 'Số còn thu sẽ được kiểm tra khi tạo nhóm'
                : `Còn thu tạm tính: ${money(selectionTotal)}`}
            </span>
          </div>
          <div className="group-payment-selection-actions">
            <button disabled={blocked} onClick={onClearSelection}>
              Bỏ chọn
            </button>
            <button
              className="group-payment-primary"
              disabled={blocked || selectedIds.length < 2 || selectedIds.length > 20}
              onClick={createSelectedGroup}
            >
              {busy ? 'Đang xử lý…' : 'Tạo nhóm thanh toán'}
            </button>
            {pending && (
              <button disabled={busy || storageError} onClick={() => void run(pending)}>
                Gửi lại yêu cầu cũ
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="group-payment-selection-error">
              {error}
            </p>
          )}
        </div>
      )}
      {error && !current && (
        <p role="alert" className="group-payment-error">
          {error}
        </p>
      )}
      {pending && !current && (
        <div role="alert" className="group-payment-warning">
          <p>Có yêu cầu chưa xác định kết quả. Giữ nguyên yêu cầu để gửi lại an toàn.</p>
          {selectedIds.length === 0 && (
            <button disabled={busy || storageError} onClick={() => void run(pending)}>
              Gửi lại yêu cầu cũ
            </button>
          )}
        </div>
      )}
      <section className="group-payment-active" aria-label="Nhóm đang thu">
        <header>
          <h3>Nhóm đang thu</h3>
          <div className="group-payment-active-controls">
            <span>{activeGroups.length} nhóm</span>
            <button
              aria-expanded={groupsExpanded}
              aria-controls={groupsListId}
              onClick={() => setGroupsExpanded((v) => !v)}
            >
              {groupsExpanded ? 'Thu gọn' : 'Mở rộng'}
              <span aria-hidden="true"> {groupsExpanded ? '▴' : '▾'}</span>
            </button>
          </div>
        </header>
        <div id={groupsListId} hidden={!groupsExpanded}>
          {activeGroups.length === 0 ? (
            <p className="group-payment-empty">Chưa có nhóm đang thu.</p>
          ) : (
            <div className="group-payment-list">
              {activeGroups.map((g) => (
                <button key={g.id} disabled={busy} onClick={() => void open(g.id)}>
                  <strong>{g.invoices.map((i) => i.tableNumber).join(' + ')}</strong>
                  <small>{g.invoices.length} hóa đơn</small>
                  <span className="group-payment-card-balance">
                    Còn thu <b>{money(g.remaining)}</b>
                    <span aria-hidden="true"> ↗</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
      {current && (
        <dialog
          ref={dialog}
          className="group-payment-detail group-payment-dialog"
          aria-labelledby="group-payment-title"
          onCancel={(e) => {
            e.preventDefault();
            closeDetail();
          }}
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const r = e.currentTarget.getBoundingClientRect();
            if (
              e.clientX < r.left ||
              e.clientX > r.right ||
              e.clientY < r.top ||
              e.clientY > r.bottom
            )
              closeDetail();
          }}
        >
          <header className="group-payment-dialog-header">
            <div>
              <h3 id="group-payment-title">Chi tiết nhóm thanh toán</h3>
              <small>
                {current.invoices.map((i) => i.tableNumber).join(' + ')} · {label(current.status)}
              </small>
            </div>
            <button
              autoFocus
              disabled={busy}
              onClick={closeDetail}
              aria-label="Đóng nhóm thanh toán"
            >
              ×
            </button>
          </header>
          <div className="group-payment-dialog-body">
            {error && (
              <p role="alert" className="group-payment-error">
                {error}
              </p>
            )}
            {pending && (
              <div role="alert" className="group-payment-warning">
                <p>Có yêu cầu chưa xác định kết quả. Gửi lại cùng yêu cầu trước khi thu thêm.</p>
                <button disabled={busy || storageError} onClick={() => void run(pending)}>
                  Gửi lại yêu cầu cũ
                </button>
              </div>
            )}
            {!ready && <p role="status">Đang tải trạng thái mới; tạm khóa thao tác thu tiền.</p>}
            <div className="group-payment-members">
              <table>
                <thead>
                  <tr>
                    <th>Hóa đơn / Bàn</th>
                    <th>Tổng tiền</th>
                    <th>Đã nhận</th>
                    <th>Còn thu</th>
                  </tr>
                </thead>
                <tbody>
                  {current.invoices.map((i) => (
                    <tr key={i.invoiceId}>
                      <td>
                        #{i.invoiceId} · {i.tableNumber}
                        <small>{label(i.status)}</small>
                      </td>
                      <td>{money(i.total)}</td>
                      <td>{money(i.received)}</td>
                      <td>
                        <strong>{money(i.remaining)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {payable && (
              <>
                {cashOpen && (
                  <form
                    className="group-payment-cash"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run({
                        url: `/api/pos/payment-groups/${current.id}/cash`,
                        body: { requestKey: crypto.randomUUID(), tender: Number(tender) },
                      });
                    }}
                  >
                    <label>
                      Tiền khách đưa
                      <input
                        required
                        type="number"
                        min={current.remaining}
                        max="9999999999.99"
                        step="0.01"
                        value={tender}
                        onChange={(e) => setTender(e.target.value)}
                      />
                    </label>
                    <p>
                      Tiền thối:{' '}
                      <strong>{money(Math.max(0, Number(tender) - current.remaining))}</strong>
                    </p>
                    <p className="group-payment-warning">
                      Nếu khách đã dùng QR, kiểm tra với khách trước khi thu tiền mặt. Tiền về muộn
                      sẽ được ghi hồ sơ xử lý phần thu dư.
                    </p>
                    <button
                      className="group-payment-primary"
                      disabled={blocked || !ready || Number(tender) < current.remaining}
                    >
                      Xác nhận đã thu tiền mặt
                    </button>
                  </form>
                )}
                {qr && (
                  <div ref={qrPanel} className="group-payment-qr">
                    <QRCodeSVG value={qr.payUrl!} size={200} />
                    <div>
                      <strong>{money(qr.amount)}</strong>
                      <p>{qr.txnRef}</p>
                      <p>
                        Còn {Math.max(0, Math.ceil((Date.parse(qr.expiresAt ?? '') - now) / 1000))}{' '}
                        giây
                      </p>
                      <a href={qr.payUrl!} target="_blank" rel="noreferrer">
                        Mở trang VNPay
                      </a>
                    </div>
                  </div>
                )}
                <button
                  className="group-payment-cancel"
                  disabled={blocked || !ready}
                  onClick={() => {
                    if (
                      confirm(
                        'Ngừng thu chung để thanh toán riêng? QR đã phát hành vẫn có thể báo tiền về sau.',
                      )
                    )
                      void run({ url: `/api/pos/payment-groups/${current.id}/cancel`, body: {} });
                  }}
                >
                  Ngừng nhóm, thanh toán riêng
                </button>
              </>
            )}
            {current.cashTender !== null && (
              <p>
                Tiền khách đưa: <b>{money(current.cashTender)}</b> · Tiền thối:{' '}
                <b>{money(current.cashChange)}</b>
              </p>
            )}
            {current.payments.length > 0 && (
              <details>
                <summary>Lịch sử QR chung ({current.payments.length})</summary>
                <ul>
                  {current.payments.map((p) => (
                    <li key={p.txnRef}>
                      {money(p.amount)} · {label(p.status)}
                      <small>{p.txnRef}</small>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <footer className="group-payment-dialog-footer">
            <div className="group-payment-total">
              Còn phải thu chung <strong>{money(current.remaining)}</strong>
            </div>
            <div className="group-payment-actions">
              {payable && (
                <>
                  <button
                    disabled={blocked || !ready}
                    onClick={() => {
                      setCashOpen((v) => !v);
                      requestAnimationFrame(() =>
                        dialog.current
                          ?.querySelector<HTMLInputElement>('.group-payment-cash input')
                          ?.focus(),
                      );
                    }}
                  >
                    Thanh toán tiền mặt
                  </button>
                  <button
                    className="group-payment-primary"
                    disabled={blocked || !ready}
                    onClick={() => {
                      if (qr)
                        qrPanel.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                      else
                        void run({
                          url: `/api/pos/payment-groups/${current.id}/qr`,
                          body: { requestKey: crypto.randomUUID() },
                        });
                    }}
                  >
                    {qr ? 'Mở lại QR chung' : 'Tạo QR chung'}
                  </button>
                </>
              )}
              <button disabled={busy} onClick={closeDetail}>
                Đóng
              </button>
            </div>
          </footer>
        </dialog>
      )}
    </section>
  );
}
