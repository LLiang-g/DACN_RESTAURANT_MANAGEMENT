import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient } from '../api/client';
import { posApi } from '../api/posApi';
import type { PaymentResponse } from '../types/pos';
import type { CollectionSummary, ReceiveCollection } from '../types/collection';
import './CollectionWorkspace.css';
const label = (s: string) =>
  (
    ({
      CASH: 'Tiền mặt',
      BANK: 'Chuyển khoản trực tiếp',
      VNPAY: 'VNPay',
      LEGACY: 'Hóa đơn trước nâng cấp',
      VERIFIED: 'Đã xác nhận',
      EVIDENCE: 'Chờ xác minh',
      VOID: 'Đã loại',
      PENDING: 'Chờ thanh toán',
      RECONCILING: 'Đang đối soát',
      EXPIRED: 'Đã hết hạn',
      SUCCESS: 'Thành công',
      FAILED: 'Thất bại',
      REQUIRED: 'Cần hoàn',
      PROCESSING: 'Đang xử lý hoàn',
      COMPLETED: 'Đã hoàn',
      RESOLVED: 'Đã đối chiếu',
      REVIEW: 'Cần đối chiếu',
    }) as Record<string, string>
  )[s] ?? s;
const money = (n: number) => n.toLocaleString('vi-VN') + 'đ';
const message = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ??
  'Không xác định được kết quả. Tải lại lịch sử trước khi thu thêm tiền.';
function key() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const a = crypto.getRandomValues(new Uint8Array(16));
  a[6] = (a[6] & 15) | 64;
  a[8] = (a[8] & 63) | 128;
  const s = Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
  return (
    s.slice(0, 8) +
    '-' +
    s.slice(8, 12) +
    '-' +
    s.slice(12, 16) +
    '-' +
    s.slice(16, 20) +
    '-' +
    s.slice(20)
  );
}
interface Props {
  invoiceId: number;
  blocked: boolean;
  onChanged: () => void;
  onBusy: (busy: boolean) => void;
  reviewMode?: boolean;
  readOnly?: boolean;
  showTotals?: boolean;
  onSummary?: (summary: CollectionSummary) => void;
}
export default function CollectionWorkspace({
  invoiceId,
  blocked,
  onChanged,
  onBusy,
  reviewMode = false,
  readOnly = false,
  showTotals = true,
  onSummary,
}: Props) {
  const [summary, setSummary] = useState<CollectionSummary | null>(null),
    [history, setHistory] = useState<PaymentResponse[]>([]);
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [now, setNow] = useState(Date.now());
  const [source, setSource] = useState('CASH'),
    [amount, setAmount] = useState(''),
    [reference, setReference] = useState(''),
    [txnRef, setTxnRef] = useState(''),
    [providerNo, setProviderNo] = useState(''),
    [note, setNote] = useState(''),
    [bankVerified, setBankVerified] = useState(false),
    [confirmed, setConfirmed] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  function openReceipt(nextSource: string) {
    setSource(nextSource);
    setBankVerified(false);
    setConfirmed(false);
    setShowReceipt(true);
  }
  const [pending, setPending] = useState<ReceiveCollection | null>(null),
    [selected, setSelected] = useState('');
  const active = useRef(true),
    fingerprint = useRef(''),
    inflight = useRef(false),
    refreshSequence = useRef(0);
  const storage = 'collection-request:' + invoiceId;
  async function refresh() {
    const sequence = ++refreshSequence.current;
    const [s, h] = await Promise.all([
      apiClient.get<CollectionSummary>(`/api/pos/invoices/${invoiceId}/collection`),
      apiClient.get<PaymentResponse[]>(`/api/pos/invoices/${invoiceId}/payments/history`),
    ]);
    if (!active.current || sequence !== refreshSequence.current) return;
    setSummary(s.data);
    onSummary?.(s.data);
    setHistory(h.data);
    setReady(true);
    const fp = JSON.stringify([s.data.status, s.data.received, s.data.entries, s.data.cases]);
    if (fingerprint.current && fingerprint.current !== fp) onChanged();
    fingerprint.current = fp;
  }
  useEffect(() => {
    active.current = true;
    setReady(false);
    setShowReceipt(false);
    try {
      const saved = localStorage.getItem(storage);
      setPending(saved ? JSON.parse(saved) : null);
    } catch {
      setError('Không đọc được yêu cầu trước. Kiểm tra lịch sử thu tiền trước khi tiếp tục.');
    }
    void refresh().catch((e) => setError(message(e)));
    const timer = setInterval(() => {
      setNow(Date.now());
      if (inflight.current) return;
      void refresh().catch(() => setReady(false));
    }, 3000);
    return () => {
      active.current = false;
      refreshSequence.current++;
      clearInterval(timer);
    };
  }, [invoiceId]);
  async function run(action: () => Promise<unknown>) {
    if (inflight.current) return;
    inflight.current = true;
    refreshSequence.current++;
    setBusy(true);
    setReady(false);
    onBusy(true);
    setError('');
    setNotice('');
    let succeeded = false;
    try {
      await action();
      succeeded = true;
    } catch (e) {
      if (active.current) setError(message(e));
    }
    // Even after a timeout, read the authoritative result before enabling another mutation.
    try {
      await refresh();
      if (active.current) {
        if (succeeded) setNotice('Đã ghi nhận thao tác.');
        onChanged();
      }
    } catch {
      if (active.current) {
        setReady(false);
        setNotice('Chưa tải được kết quả mới. Tạm khóa thao tác; bấm Tải lại trước khi tiếp tục.');
      }
    } finally {
      inflight.current = false;
      if (active.current) setBusy(false);
      onBusy(false);
    }
  }
  async function verifyEvidence(entryId: number, discard: boolean) {
    if (inflight.current || !ready || blocked || readOnly) return;
    if (
      !confirm(
        discard ? 'Loại minh chứng chưa xác minh này?' : 'Đã kiểm tra tiền vào tài khoản quán?',
      )
    )
      return;
    await run(() =>
      apiClient.post(`/api/pos/invoices/${invoiceId}/collection/${entryId}/verify`, {
        bankVerified: !discard,
        discard,
      }),
    );
  }

  const current = history.find((x) => x.txnRef === selected) ?? history[0];
  const expired = current?.expiresAt ? Date.parse(current.expiresAt) <= now : false;
  const replaceNeeded = expired || (!!current && !!summary && current.amount !== summary.remaining);
  const open = summary?.status === 'OPEN';
  const unresolved = history.some((x) => ['PENDING', 'RECONCILING', 'EXPIRED'].includes(x.status));
  async function submit(payload: ReceiveCollection) {
    localStorage.setItem(storage, JSON.stringify(payload));
    setPending(payload);
    try {
      await apiClient.post(`/api/pos/invoices/${invoiceId}/collection`, payload);
    } catch (e) {
      const response = (e as { response?: { status: number; data?: { code?: string } } }).response;
      if (
        response &&
        response.status >= 400 &&
        response.status < 500 &&
        response.data?.code !== 'COLLECTION_CONCURRENT_CONFLICT'
      ) {
        localStorage.removeItem(storage);
        setPending(null);
      }
      throw e;
    }
    localStorage.removeItem(storage);
    setPending(null);
    setAmount('');
    setConfirmed(false);
    setBankVerified(false);
    setShowReceipt(false);
  }
  const needsReview = !!summary?.cases.some((c) => c.status === 'REVIEW');
  const disabled = busy || !ready || blocked || needsReview || !!summary?.activeGroupId;
  return (
    <section className="collection-workspace" aria-label="Thanh toán và đối soát">
      <header>
        <h3>
          {readOnly
            ? 'Lịch sử thanh toán'
            : reviewMode
              ? 'Chi tiết ghi nhận hóa đơn'
              : 'Thanh toán hóa đơn'}
        </h3>
        <button disabled={busy} onClick={() => void run(refresh)}>
          Tải lại
        </button>
      </header>
      {error && (
        <p role="alert" className="collection-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!ready && <p>Chưa tải đủ dữ liệu thanh toán. Tạm khóa thao tác thu tiền.</p>}
      {summary && (
        <>
          {showTotals && (
            <div className="collection-totals">
              <span>
                Tổng: <b>{money(summary.total)}</b>
              </span>
              <span>
                Đã nhận: <b>{money(summary.received)}</b>
              </span>
              <span>
                Còn thu: <b>{money(summary.remaining)}</b>
              </span>
              {summary.excess > 0 && (
                <span>
                  Cần đối chiếu / hoàn: <b>{money(summary.excess)}</b>
                </span>
              )}
            </div>
          )}
          {needsReview && (
            <p className="collection-warning">
              Có khoản VNPay cần ghép chứng từ. Admin đối chiếu hồ sơ trước khi thu thêm tiền.
            </p>
          )}
          {summary.activeGroupId && (
            <p className="collection-warning">
              Hóa đơn thuộc nhóm thanh toán {summary.activeGroupId}. Mở nhóm trong tab Hóa đơn để
              thu tiền chung.
            </p>
          )}
          {!readOnly && !reviewMode && open && (
            <>
              <div className="collection-methods" role="group" aria-label="Phương thức thanh toán">
                <button
                  className="collection-cash-button"
                  disabled={disabled || !!pending || summary.remaining <= 0}
                  aria-expanded={showReceipt && source === 'CASH'}
                  aria-controls="collection-receipt-form"
                  onClick={() => openReceipt('CASH')}
                >
                  Thanh toán tiền mặt
                </button>
                <button
                  disabled={disabled || !!pending || summary.remaining <= 0}
                  onClick={() =>
                    void run(async () => {
                      const r =
                        current && replaceNeeded
                          ? await apiClient.post<PaymentResponse>(
                              `/api/pos/invoices/${invoiceId}/payments/replace`,
                              { previousRef: current.txnRef },
                            )
                          : { data: await posApi.createPayment(invoiceId, 'VNPAY') };
                      setSelected(r.data.txnRef);
                    })
                  }
                >
                  {current && replaceNeeded ? 'Tạo QR thay thế' : 'Thanh toán VNPay / mở QR'}
                </button>
              </div>
              <button
                className="collection-evidence-toggle"
                disabled={busy || !!pending}
                aria-expanded={showReceipt && source !== 'CASH'}
                aria-controls="collection-receipt-form"
                onClick={() => {
                  if (showReceipt && source !== 'CASH') setShowReceipt(false);
                  else openReceipt('BANK');
                }}
              >
                {showReceipt && source !== 'CASH'
                  ? 'Ẩn phần ghi nhận / minh chứng'
                  : 'Ghi nhận chuyển khoản / minh chứng'}
              </button>
            </>
          )}
          {!!history.length && (
            <div className="collection-attempts">
              <label>
                Giao dịch QR{' '}
                <select value={current?.txnRef ?? ''} onChange={(e) => setSelected(e.target.value)}>
                  {history.map((h) => (
                    <option key={h.txnRef} value={h.txnRef}>
                      {h.txnRef} · {label(h.status)}
                    </option>
                  ))}
                </select>
              </label>
              {current && (
                <>
                  <p>
                    {money(current.amount)} · {label(current.status)}
                    {expired ? ' · Đã hết hạn' : ''}
                  </p>
                  {!readOnly &&
                    !reviewMode &&
                    open &&
                    !summary.activeGroupId &&
                    current.status === 'PENDING' &&
                    !expired &&
                    current.payUrl && (
                      <>
                        <QRCodeSVG value={current.payUrl} size={180} />
                        <p>
                          <a href={current.payUrl} target="_blank" rel="noreferrer">
                            Mở trang VNPay
                          </a>
                        </p>
                        <p>
                          Còn{' '}
                          {Math.max(
                            0,
                            Math.ceil((Date.parse(current.expiresAt ?? '') - now) / 1000),
                          )}{' '}
                          giây
                        </p>
                      </>
                    )}
                  {open && current.amount !== summary.remaining && (
                    <p className="collection-warning">
                      Số còn thu đã thay đổi. Tạo QR thay thế để thu đúng số dư.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          {!readOnly && !reviewMode && pending && (
            <div role="alert" className="collection-warning">
              <p>
                Có yêu cầu chưa xác định kết quả: {label(pending.source)}, {money(pending.amount)}.
                Yêu cầu được giữ nguyên để gửi lại an toàn.
              </p>
              <button disabled={busy || !ready} onClick={() => void run(() => submit(pending))}>
                Kiểm tra / gửi lại yêu cầu cũ
              </button>
            </div>
          )}
          {!readOnly && !reviewMode && open && !pending && showReceipt && (
            <form
              id="collection-receipt-form"
              onSubmit={(e) => {
                e.preventDefault();
                const payload: ReceiveCollection = {
                  requestKey: key(),
                  source,
                  amount: Number(amount),
                  reference: source === 'CASH' ? '' : reference,
                  txnRef: source === 'CASH' ? '' : txnRef,
                  providerTxnNo: source === 'CASH' ? '' : providerNo,
                  note: source === 'CASH' ? 'Thanh toán tiền mặt tại quầy' : note,
                  bankVerified: source === 'CASH' ? false : bankVerified,
                  confirmed: source === 'CASH' ? true : confirmed,
                };
                void run(() => submit(payload));
              }}
            >
              <div className="collection-form-heading">
                <h4>{source === 'CASH' ? 'Thanh toán tiền mặt' : 'Ghi nhận tiền / minh chứng'}</h4>
                <button type="button" disabled={busy} onClick={() => setShowReceipt(false)}>
                  Thu gọn
                </button>
              </div>
              {source !== 'CASH' && (
                <label>
                  Nguồn{' '}
                  <select
                    value={source}
                    onChange={(e) => {
                      setSource(e.target.value);
                      setBankVerified(false);
                      setConfirmed(false);
                    }}
                  >
                    <option value="BANK">Chuyển khoản trực tiếp vào quán</option>
                    <option value="VNPAY">Minh chứng của giao dịch VNPay</option>
                  </select>
                </label>
              )}
              {source === 'CASH' && (
                <p className="collection-cash-due">
                  Còn phải thu: <strong>{money(summary.remaining)}</strong>
                </p>
              )}
              <label>
                {source === 'CASH' ? 'Tiền khách đưa' : 'Số tiền trong giao dịch'}
                <input
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              {source === 'VNPAY' && (
                <>
                  <label>
                    Mã QR đã dùng
                    <select
                      required
                      value={txnRef}
                      onChange={(e) => {
                        setTxnRef(e.target.value);
                        setReference(e.target.value);
                        const h = history.find((x) => x.txnRef === e.target.value);
                        if (h) setAmount(String(h.amount));
                      }}
                    >
                      <option value="">Chọn giao dịch</option>
                      {history.map((h) => (
                        <option key={h.txnRef}>{h.txnRef}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Mã giao dịch VNPay trên chứng từ
                    <input
                      required
                      maxLength={64}
                      value={providerNo}
                      onChange={(e) => setProviderNo(e.target.value)}
                    />
                  </label>
                </>
              )}
              {source === 'BANK' && (
                <label>
                  Ngân hàng + tài khoản nhận + mã giao dịch (định danh duy nhất)
                  <input
                    required
                    minLength={3}
                    maxLength={120}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
              )}
              {source !== 'CASH' && (
                <label>
                  Ghi chú kiểm tra / lý do
                  <input
                    required
                    minLength={5}
                    maxLength={500}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              )}
              {source !== 'CASH' && (
                <label className="collection-check">
                  <input
                    type="checkbox"
                    checked={bankVerified}
                    onChange={(e) => setBankVerified(e.target.checked)}
                  />
                  Đã đối chiếu tiền vào tài khoản quán. Nếu chưa chọn, chỉ lưu minh chứng chờ xác
                  minh.
                </label>
              )}
              {source !== 'CASH' && (
                <label className="collection-check">
                  <input
                    type="checkbox"
                    required
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  Tôi xác nhận nội dung ghi nhận
                </label>
              )}
              {source === 'CASH' && unresolved && (
                <p className="collection-warning">
                  Online chưa rõ kết quả. Tiền về sau sẽ được đối chiếu và ghi hồ sơ hoàn phần thu
                  thừa.
                </p>
              )}
              {source === 'CASH' && (
                <div className="collection-cash-change">
                  Tiền thối:{' '}
                  <strong>{money(Math.max(0, Number(amount) - summary.remaining))}</strong>
                </div>
              )}
              {source === 'CASH' && Number(amount) > 0 && Number(amount) < summary.remaining && (
                <p>
                  Khách đang trả một phần. Sau khi thu còn thiếu{' '}
                  {money(summary.remaining - Number(amount))}; hóa đơn chưa hoàn tất.
                </p>
              )}
              <button className="pay-btn" disabled={disabled || (source !== 'CASH' && !confirmed)}>
                {source === 'CASH'
                  ? 'Xác nhận thu tiền mặt'
                  : bankVerified
                    ? 'Xác nhận đã nhận chuyển khoản'
                    : 'Lưu minh chứng — chưa thu tiền'}
              </button>
            </form>
          )}
          <h4>Lịch sử ghi nhận</h4>
          {summary.entries.length === 0 ? (
            <p>Chưa có khoản ghi nhận.</p>
          ) : (
            <ul>
              {summary.entries.map((e) => (
                <li key={e.id}>
                  <b>
                    {label(e.source)} · {money(e.amount)}
                  </b>{' '}
                  · {label(e.status)}
                  {e.providerConfirmed ? ' · VNPay đã xác minh' : ''}
                  <p>
                    {e.source === 'CASH' ? 'Mã ghi nhận #' + e.id : e.reference} {e.providerTxnNo} ·{' '}
                    {e.note}
                  </p>
                  <small>
                    Người ghi: {e.createdBy ?? 'Hệ thống'} · Người xác nhận:{' '}
                    {e.verifiedBy ?? 'Hệ thống / chưa xác nhận'}
                  </small>
                  {e.source === 'CASH' && (
                    <p>
                      Khách đưa {money(e.tender ?? 0)}, thối {money(e.changeDue ?? 0)}
                    </p>
                  )}
                  {!readOnly && reviewMode && e.status === 'EVIDENCE' && (
                    <div>
                      <button
                        disabled={busy || !ready || blocked}
                        onClick={() => void verifyEvidence(e.id, false)}
                      >
                        Xác nhận tiền đã vào quán
                      </button>
                      <button
                        disabled={busy || !ready || blocked}
                        onClick={() => void verifyEvidence(e.id, true)}
                      >
                        Loại minh chứng
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
