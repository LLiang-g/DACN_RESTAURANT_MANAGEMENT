import { useEffect, useState } from 'react';
import type { TableOverview } from '../types/pos';
import {
  invoicePaymentGroup,
  groupTableNames,
  type PaymentGroupOverview,
} from '../types/paymentGroup';
interface Props {
  groups?: PaymentGroupOverview[];
  tables: TableOverview[];
  onSelectInvoice: (invoiceId: number) => void;
}
type Filter = 'ALL' | 'AVAILABLE' | 'SERVING' | 'PAID';
const paid = (t: TableOverview) => t.status === 'SERVING' && t.invoiceStatus === 'PAID';
function paidTime(seconds: number | null | undefined, elapsed: number) {
  if (seconds == null) return 'Chưa có thời điểm thanh toán';
  const minutes = Math.floor(Math.max(0, seconds + elapsed) / 60);
  if (minutes < 1) return 'Vừa thanh toán';
  if (minutes < 60) return `Đã thanh toán ${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Đã thanh toán ${hours} giờ ${minutes % 60} phút trước`;
  return `Đã thanh toán ${Math.floor(hours / 24)} ngày ${hours % 24} giờ trước`;
}
export default function TableOverviewPanel({ tables, groups = [], onSelectInvoice }: Props) {
  const [floor, setFloor] = useState('ALL');
  const [status, setStatus] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [clock, setClock] = useState(() => ({ loadedAt: Date.now(), now: Date.now() }));
  useEffect(() => {
    const loadedAt = Date.now();
    setClock({ loadedAt, now: loadedAt });
    const timer = window.setInterval(() => setClock({ loadedAt, now: Date.now() }), 30000);
    return () => window.clearInterval(timer);
  }, [tables]);
  const elapsed = Math.max(0, Math.floor((clock.now - clock.loadedAt) / 1000));
  const floors = [...new Set(tables.map((t) => t.floor))].sort((a, b) =>
    a.localeCompare(b, 'vi', { numeric: true }),
  );
  const visible = tables.filter(
    (t) =>
      (floor === 'ALL' || t.floor === floor) &&
      (status === 'ALL' ||
        (status === 'PAID'
          ? paid(t)
          : status === 'SERVING'
            ? t.status === 'SERVING' && !paid(t)
            : t.status === 'AVAILABLE')) &&
      `${t.tableNumber} ${t.floor}`
        .toLocaleLowerCase('vi')
        .includes(search.trim().toLocaleLowerCase('vi')),
  );
  const byFloor = visible.reduce<Record<string, TableOverview[]>>((acc, t) => {
    (acc[t.floor] ??= []).push(t);
    return acc;
  }, {});
  return (
    <div className="table-overview">
      <div className="pos-section-heading">
        <div>
          <h2>Không gian nhà hàng</h2>
        </div>
        <span className="pos-soft-badge">{visible.length} bàn</span>
      </div>
      <div className="pos-table-toolbar">
        <label className="pos-search">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            aria-label="Tìm bàn hoặc tầng"
            placeholder="Tìm số bàn, tầng…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select aria-label="Lọc tầng" value={floor} onChange={(e) => setFloor(e.target.value)}>
          <option value="ALL">Tất cả tầng</option>
          {floors.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </div>
      <div className="pos-table-filters" aria-label="Lọc trạng thái bàn">
        {(
          [
            { value: 'ALL', label: 'Tất cả' },
            { value: 'SERVING', label: 'Đang phục vụ' },
            { value: 'PAID', label: 'Đã thanh toán' },
            { value: 'AVAILABLE', label: 'Bàn trống' },
          ] as const
        ).map((f) => (
          <button
            key={f.value}
            aria-pressed={status === f.value}
            className={status === f.value ? 'active' : ''}
            onClick={() => setStatus(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      {Object.entries(byFloor)
        .sort(([a], [b]) => a.localeCompare(b, 'vi', { numeric: true }))
        .map(([name, list]) => (
          <section key={name}>
            <div className="pos-floor-heading">
              <h3>{name}</h3>
              <span>{list.length} bàn</span>
            </div>
            <div className="table-grid">
              {[...list]
                .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, 'vi', { numeric: true }))
                .map((t) => {
                  const group = invoicePaymentGroup(groups, t.invoiceId);
                  const groupLabel = group
                    ? `${group.status === 'CLOSED' ? 'Đã thanh toán chung' : 'Thanh toán chung'}: ${groupTableNames(group, tables)}`
                    : undefined;
                  const isPaid = paid(t),
                    label = isPaid
                      ? 'Đã thanh toán — chưa trả bàn'
                      : t.status === 'SERVING'
                        ? 'Đang phục vụ'
                        : 'Sẵn sàng đón khách';
                  return (
                    <button
                      type="button"
                      key={t.tableId}
                      className={`table-card ${t.status.toLowerCase()} ${isPaid ? 'paid' : ''} ${t.invoiceId ? 'clickable' : ''}`}
                      disabled={!t.invoiceId}
                      onClick={() => {
                        if (t.invoiceId) onSelectInvoice(t.invoiceId);
                      }}
                      aria-label={`Bàn ${t.tableNumber}, ${name}, ${label}${groupLabel ? ', ' + groupLabel : ''}${t.invoiceId ? ', mở hóa đơn' : ''}`}
                    >
                      <span className="pos-table-card-top">
                        <span className="pos-table-glyph" aria-hidden="true">
                          ▦
                        </span>
                        <span className="pos-table-status-dot" />
                      </span>
                      <strong>{t.tableNumber}</strong>
                      <span className="pos-table-status-text">{label}</span>
                      {groupLabel && <span className="pos-table-group-badge">{groupLabel}</span>}
                      {isPaid && (
                        <span className="pos-table-paid-time">
                          {paidTime(t.paidElapsedSeconds, elapsed)}
                        </span>
                      )}
                      <span className="pos-table-card-bottom">
                        {t.invoiceId ? (
                          <>
                            Xem hóa đơn <span aria-hidden="true">↗</span>
                          </>
                        ) : (
                          <>
                            Bàn trống <span aria-hidden="true">—</span>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
            </div>
          </section>
        ))}
      {visible.length === 0 && (
        <div className="pos-empty-state">
          <span aria-hidden="true">▦</span>
          <h3>{tables.length === 0 ? 'Chưa có bàn để hiển thị' : 'Không tìm thấy bàn phù hợp'}</h3>
          <p>Thử đổi tầng, trạng thái hoặc từ khóa tìm kiếm.</p>
          <button
            onClick={() => {
              setFloor('ALL');
              setStatus('ALL');
              setSearch('');
            }}
          >
            Xóa bộ lọc
          </button>
        </div>
      )}
      <div className="pos-table-legend">
        <span>
          <i className="serving" /> Đang phục vụ
        </span>
        <span>
          <i className="paid" /> Đã thanh toán, chưa trả bàn
        </span>
        <span>
          <i /> Bàn trống
        </span>
      </div>
    </div>
  );
}
