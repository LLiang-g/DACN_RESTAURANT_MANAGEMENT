import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/client';
import type { CollectionCase, CollectionEntry } from '../types/collection';
import CollectionWorkspace from './CollectionWorkspace';
import './CollectionCaseBrowser.css';

type View = 'evidence' | 'review' | 'refund' | 'closed';
interface Evidence {
  invoiceId: number;
  entry: CollectionEntry;
}
const views: { key: View; title: string }[] = [
  { key: 'evidence', title: 'Minh chứng chờ xác minh' },
  { key: 'review', title: 'Cần đối chiếu' },
  { key: 'refund', title: 'Cần hoàn / đang hoàn' },
  { key: 'closed', title: 'Đã xử lý' },
];
const labels: Record<string, string> = {
  REVIEW: 'Cần đối chiếu',
  REQUIRED: 'Cần hoàn',
  PROCESSING: 'Đang hoàn',
  COMPLETED: 'Đã hoàn',
  RESOLVED: 'Đã đối chiếu',
};
const money = (n: number) => n.toLocaleString('vi-VN') + 'đ';
function isAdmin() {
  try {
    const payload = (localStorage.getItem('accessToken') ?? '').split('.')[1] ?? '';
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).role === 'ADMIN';
  } catch {
    return false;
  }
}

export default function CollectionCaseBrowser({ refreshVersion = 0 }: { refreshVersion?: number }) {
  const [view, setView] = useState<View>('evidence');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [cases, setCases] = useState<CollectionCase[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [invoice, setInvoice] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutation = useRef(false);
  const admin = isAdmin();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setCases([]);
    setEvidence([]);
    async function load() {
      try {
        if (view === 'evidence') {
          const r = await apiClient.get<Evidence[]>(`/api/pos/collection-evidence?page=${page}`);
          if (active) setEvidence(r.data);
        } else {
          const r = await apiClient.get<CollectionCase[]>(
            `/api/pos/collection-case-list?scope=${view}&page=${page}`,
          );
          if (active) setCases(r.data);
        }
      } catch {
        if (active) setError('Không tải được hồ sơ. Bấm tải lại để thử lại.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [view, page, revision, refreshVersion]);

  async function action(c: CollectionCase, kind: string) {
    if (mutation.current) return;
    let reference = '',
      note = '';
    if (kind !== 'start') {
      const r = prompt(
        kind === 'complete'
          ? 'Mã chứng từ đã thực tế hoàn tiền:'
          : 'Mã chứng từ ngân hàng/VNPay đã đối chiếu:',
      );
      if (!r) return;
      const n = prompt('Ghi chú xử lý (ít nhất 5 ký tự):');
      if (!n) return;
      reference = r.trim();
      note = n.trim();
      if (reference.length < 3 || note.length < 5) {
        setError('Mã chứng từ ít nhất 3 ký tự, ghi chú ít nhất 5 ký tự.');
        return;
      }
    }
    const question =
      kind === 'complete'
        ? 'Đã thực tế trả đủ số tiền cần hoàn cho khách?'
        : kind === 'additional'
          ? 'Đã xác minh có khoản tiền thứ hai thực tế?'
          : kind === 'match'
            ? 'Đã xác minh đây là cùng khoản tiền, không thu trùng?'
            : 'Bắt đầu xử lý hoàn tiền tại quán?';
    if (!confirm(question)) return;
    mutation.current = true;
    setBusy(true);
    setError('');
    try {
      await apiClient.post(`/api/pos/collection-cases/${c.id}/${kind}`, {
        reference,
        note,
        confirmed: true,
      });
      setRevision((v) => v + 1);
    } catch (e) {
      setError(
        (e as { response?: { data?: { message?: string } } }).response?.data?.message ??
          'Chưa xác định được kết quả. Tải lại hồ sơ trước khi thao tác tiếp.',
      );
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  const count = view === 'evidence' ? evidence.length : cases.length;
  return (
    <section className="collection-browser" aria-label="Đối chiếu và hoàn tiền">
      <div className="collection-browser-tabs" role="group" aria-label="Nhóm hồ sơ">
        {views.map((v) => (
          <button
            key={v.key}
            disabled={busy}
            aria-pressed={view === v.key}
            onClick={() => {
              setView(v.key);
              setPage(0);
              setInvoice(null);
            }}
          >
            {v.title}
          </button>
        ))}
      </div>
      <div className="collection-browser-toolbar">
        <button disabled={busy || loading} onClick={() => setRevision((v) => v + 1)}>
          Tải lại hồ sơ
        </button>
        <button disabled={busy || loading || page === 0} onClick={() => setPage((p) => p - 1)}>
          Trang trước
        </button>
        <span>Trang {page + 1}</span>
        <button
          disabled={busy || loading || !!error || count < 50}
          onClick={() => setPage((p) => p + 1)}
        >
          Trang sau
        </button>
      </div>
      {error && (
        <p role="alert" className="collection-error">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status">Đang tải hồ sơ…</p>
      ) : (
        !error && count === 0 && <p>Không có hồ sơ trong nhóm này ở trang hiện tại.</p>
      )}
      {!loading &&
        evidence.map(({ invoiceId, entry }) => (
          <article className="collection-browser-card" key={entry.id}>
            <strong>
              Hóa đơn #{invoiceId} · {money(entry.amount)} · Chờ xác minh
            </strong>
            <p>
              Mã giao dịch: {entry.reference || 'Chưa ghi'} {entry.providerTxnNo}
            </p>
            <p>{entry.note}</p>
            <small>
              Người ghi: {entry.createdBy ?? 'Hệ thống'} · {entry.createdAt}
            </small>
            <button disabled={busy} onClick={() => setInvoice(invoiceId)}>
              Xem minh chứng và xác minh
            </button>
          </article>
        ))}
      {!loading &&
        cases.map((c) => (
          <article className="collection-browser-card" key={c.id}>
            <strong>
              Hồ sơ #{c.id} · Hóa đơn #{c.invoiceId} · {labels[c.status] ?? c.status} ·{' '}
              {money(c.amount)}
            </strong>
            <p>{c.reason}</p>
            {c.refundReference && <p>Chứng từ: {c.refundReference}</p>}
            {c.completionNote && <p>{c.completionNote}</p>}
            {admin && c.status === 'PROCESSING' && <p>Ghi nhận sau khi đã hoàn tiền thực tế.</p>}
            <div className="collection-browser-actions">
              <button disabled={busy} onClick={() => setInvoice(c.invoiceId)}>
                Xem ghi nhận hóa đơn
              </button>
              {admin && c.status === 'REVIEW' && (
                <>
                  <button disabled={busy} onClick={() => void action(c, 'match')}>
                    Cùng khoản tiền
                  </button>
                  <button disabled={busy} onClick={() => void action(c, 'additional')}>
                    Khoản tiền khác
                  </button>
                </>
              )}
              {admin && c.status === 'REQUIRED' && (
                <button disabled={busy} onClick={() => void action(c, 'start')}>
                  Bắt đầu hoàn
                </button>
              )}
              {admin && c.status === 'PROCESSING' && (
                <button disabled={busy} onClick={() => void action(c, 'complete')}>
                  Ghi nhận đã hoàn
                </button>
              )}
            </div>
            {!admin && ['REVIEW', 'REQUIRED', 'PROCESSING'].includes(c.status) && (
              <small>Admin xử lý đối chiếu và xác nhận hoàn tiền.</small>
            )}
          </article>
        ))}
      {invoice !== null && (
        <div className="collection-browser-detail">
          <header>
            <h3>Hóa đơn #{invoice}</h3>
            <button disabled={busy} onClick={() => setInvoice(null)}>
              Đóng chi tiết
            </button>
          </header>
          <CollectionWorkspace
            key={invoice}
            invoiceId={invoice}
            blocked={false}
            reviewMode
            onBusy={setBusy}
            onChanged={() => {
              setRevision((v) => v + 1);
            }}
          />
        </div>
      )}
    </section>
  );
}
