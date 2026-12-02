import { useEffect, useState } from 'react';
import type { TableOverview } from '../types/pos';
import { apiClient } from '../api/client';
import InvoiceDetailModal from './InvoiceDetailModal';
import './InvoiceHistoryPanel.css';
import GroupPaymentPanel from './GroupPaymentPanel';
import {
  invoicePaymentGroup,
  groupTableNames,
  type PaymentGroupOverview,
} from '../types/paymentGroup';

type Status = '' | 'OPEN' | 'PAID' | 'CANCELLED';
interface Row {
  invoiceId: number;
  tableId: number;
  tableNumber: string;
  floor: string;
  status: string;
  openedAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  totalAmount: number;
  paymentMethod: string | null;
}
interface Result {
  content: Row[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}
interface Filter {
  status: Status;
  invoiceId: string;
  tableId: string;
  from: string;
  to: string;
  page: number;
}
const initial: Filter = { status: 'OPEN', invoiceId: '', tableId: '', from: '', to: '', page: 0 };
const labels: Record<string, string> = {
  OPEN: 'Đang mở',
  PAID: 'Đã thanh toán',
  CANCELLED: 'Đã hủy',
};
const date = (v: string | null) => (v ? new Date(v).toLocaleString('vi-VN') : '—');
const money = (v: number) => v.toLocaleString('vi-VN') + 'đ';

export default function InvoiceHistoryPanel({
  tables,
  refreshVersion = 0,
  groups = [],
  openGroupId,
  openGroupVersion = 0,
  onGroupOpenHandled,
  onOpenGroup,
  onGroupsChanged,
}: {
  tables: TableOverview[];
  refreshVersion?: number;
  groups?: PaymentGroupOverview[];
  openGroupId?: string;
  openGroupVersion?: number;
  onGroupOpenHandled?: (version: number) => void;
  onOpenGroup?: (id: string) => void;
  onGroupsChanged?: () => void;
}) {
  const [section, setSection] = useState<'list' | 'groups'>(openGroupId ? 'groups' : 'list');
  useEffect(() => {
    if (openGroupId) setSection('groups');
  }, [openGroupId, openGroupVersion]);
  const [selected, setSelected] = useState<number[]>([]);
  const [filter, setFilter] = useState<Filter>(initial);
  const [draft, setDraft] = useState({ invoiceId: '', tableId: '', from: '', to: '' });
  const [data, setData] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [revision, setRevision] = useState(0),
    [invoice, setInvoice] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setData(null);
    const params = new URLSearchParams({ page: String(filter.page), size: '25' });
    for (const key of ['status', 'invoiceId', 'tableId', 'from', 'to'] as const)
      if (filter[key]) params.set(key, filter[key]);
    if (section === 'groups') params.set('status', 'OPEN');
    apiClient
      .get<Result>(`/api/pos/invoices?${params}`)
      .then((r) => {
        if (active) setData(r.data);
      })
      .catch((e) => {
        if (active)
          setError(
            e?.response?.data?.message ?? 'Không tải được danh sách hóa đơn. Vui lòng thử lại.',
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filter, revision, refreshVersion, section]);
  function apply(e: React.FormEvent) {
    e.preventDefault();
    if (draft.invoiceId && !/^[1-9]\d*$/.test(draft.invoiceId)) {
      setError('Mã hóa đơn phải là số nguyên dương, ví dụ 7.');
      return;
    }
    if (draft.from && draft.to && draft.from > draft.to) {
      setError('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
      return;
    }
    setFilter((f) => ({ ...f, ...draft, page: 0 }));
  }
  return (
    <section
      className={`invoice-history${section === 'groups' && selected.length > 0 ? ' has-group-selection' : ''}`}
      aria-label="Tra cứu hóa đơn"
    >
      <div className="invoice-section-header">
        <div className="invoice-section-tabs" role="tablist" aria-label="Chức năng hóa đơn">
          <button
            id="invoice-list-tab"
            role="tab"
            aria-selected={section === 'list'}
            aria-controls="invoice-section-content"
            onClick={() => setSection('list')}
          >
            Danh sách hóa đơn
          </button>
          <button
            id="invoice-groups-tab"
            role="tab"
            aria-selected={section === 'groups'}
            aria-controls="invoice-section-content"
            onClick={() => setSection('groups')}
          >
            Thanh toán chung
          </button>
        </div>
      </div>
      <div
        id="invoice-section-content"
        role="tabpanel"
        aria-labelledby={section === 'list' ? 'invoice-list-tab' : 'invoice-groups-tab'}
      >
        <div hidden={section !== 'groups'}>
          <GroupPaymentPanel
            onClearSelection={() => setSelected([])}
            openGroupId={openGroupId}
            openGroupVersion={openGroupVersion}
            onOpenRequestHandled={onGroupOpenHandled}
            refreshVersion={refreshVersion}
            selectedIds={selected}
            onChanged={() => {
              setSelected([]);
              setRevision((v) => v + 1);
              onGroupsChanged?.();
            }}
          />
        </div>
        <div>
          {section === 'groups' && (
            <h3 className="invoice-group-picker-title">Chọn hóa đơn đang mở để thanh toán chung</h3>
          )}
          {section === 'list' && (
            <div className="invoice-history-statuses" role="group" aria-label="Trạng thái hóa đơn">
              {(
                [
                  { status: 'OPEN', label: 'Đang mở' },
                  { status: 'PAID', label: 'Đã thanh toán' },
                  { status: 'CANCELLED', label: 'Đã hủy' },
                  { status: '', label: 'Tất cả' },
                ] as const
              ).map((t) => (
                <button
                  key={t.status}
                  aria-pressed={filter.status === t.status}
                  onClick={() => setFilter((f) => ({ ...f, status: t.status, page: 0 }))}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          <form className="invoice-history-filters" onSubmit={apply}>
            <label>
              Mã hóa đơn
              <input
                inputMode="numeric"
                placeholder="Ví dụ: 7"
                value={draft.invoiceId}
                onChange={(e) => setDraft((d) => ({ ...d, invoiceId: e.target.value.trim() }))}
              />
            </label>
            <label>
              Bàn
              <select
                aria-label="Bàn"
                value={draft.tableId}
                onChange={(e) => setDraft((d) => ({ ...d, tableId: e.target.value }))}
              >
                <option value="">Tất cả bàn</option>
                {[...tables]
                  .sort((a, b) =>
                    `${a.floor} ${a.tableNumber}`.localeCompare(
                      `${b.floor} ${b.tableNumber}`,
                      'vi',
                      { numeric: true },
                    ),
                  )
                  .map((t) => (
                    <option key={t.tableId} value={t.tableId}>
                      {t.tableNumber} · {t.floor}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Ngày mở từ
              <input
                type="date"
                value={draft.from}
                onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
              />
            </label>
            <label>
              Đến hết ngày
              <input
                type="date"
                value={draft.to}
                onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
              />
            </label>
            <button type="submit">Áp dụng bộ lọc</button>
            <button
              type="button"
              onClick={() => {
                setDraft({ invoiceId: '', tableId: '', from: '', to: '' });
                setFilter((f) => ({ ...initial, status: f.status }));
              }}
            >
              Xóa bộ lọc
            </button>
          </form>
          <p className="invoice-history-note">Hóa đơn đang mở chưa gồm món chờ duyệt.</p>
          <div className="invoice-history-toolbar">
            <span>{data ? `${data.totalElements} hóa đơn` : 'Danh sách hóa đơn'}</span>
            <button disabled={loading} onClick={() => setRevision((v) => v + 1)}>
              Tải lại hóa đơn
            </button>
          </div>
          {error && (
            <p role="alert" className="invoice-history-error">
              {error}
            </p>
          )}
          {loading && <p role="status">Đang tải hóa đơn…</p>}
          {!loading && data?.content.length === 0 && (
            <p>Không có hóa đơn phù hợp. Thử đổi trạng thái hoặc bộ lọc.</p>
          )}
          {!loading && !!data?.content.length && (
            <div className="invoice-history-scroll">
              <table>
                <thead>
                  <tr>
                    {section === 'groups' && <th>Chọn</th>}
                    <th>Mã</th>
                    <th>Bàn</th>
                    <th>Ngày mở</th>
                    <th>Trạng thái</th>
                    <th>Thành tiền</th>
                    <th>Thanh toán lúc</th>
                    <th>Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {data.content.map((row) => (
                    <tr key={row.invoiceId}>
                      {section === 'groups' && (
                        <td>
                          {row.status === 'OPEN' && (
                            <input
                              type="checkbox"
                              aria-label={`Chọn hóa đơn ${row.invoiceId}`}
                              checked={selected.includes(row.invoiceId)}
                              onChange={(e) =>
                                setSelected((ids) =>
                                  e.target.checked
                                    ? [...ids, row.invoiceId]
                                    : ids.filter((id) => id !== row.invoiceId),
                                )
                              }
                            />
                          )}
                        </td>
                      )}
                      <td>#{row.invoiceId}</td>
                      <td>
                        <strong>{row.tableNumber}</strong>
                        <small>{row.floor}</small>
                      </td>
                      <td>{date(row.openedAt)}</td>
                      <td>
                        <span className={`invoice-history-badge ${row.status.toLowerCase()}`}>
                          {labels[row.status] ?? row.status}
                        </span>
                      </td>
                      <td>{money(row.totalAmount)}</td>
                      <td>{date(row.paidAt)}</td>
                      <td>
                        <button onClick={() => setInvoice(row.invoiceId)}>
                          Xem #{row.invoiceId}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="invoice-history-pagination">
            <button
              disabled={loading || !data || filter.page === 0}
              onClick={() => setFilter((f) => ({ ...f, page: f.page - 1 }))}
            >
              Trang trước
            </button>
            <span>
              Trang {filter.page + 1}
              {data ? ` / ${Math.max(1, data.totalPages)}` : ''}
            </span>
            <button
              disabled={loading || !data?.hasNext}
              onClick={() => setFilter((f) => ({ ...f, page: f.page + 1 }))}
            >
              Trang sau
            </button>
          </div>
        </div>
      </div>
      {invoice !== null && (
        <InvoiceDetailModal
          key={invoice}
          invoiceId={invoice}
          paymentGroup={invoicePaymentGroup(groups, invoice)}
          groupTables={
            invoicePaymentGroup(groups, invoice)
              ? groupTableNames(invoicePaymentGroup(groups, invoice)!, tables)
              : undefined
          }
          onOpenGroup={onOpenGroup}
          readOnly
          refreshVersion={refreshVersion}
          onClose={() => setInvoice(null)}
          onChanged={() => setRevision((v) => v + 1)}
        />
      )}
    </section>
  );
}
