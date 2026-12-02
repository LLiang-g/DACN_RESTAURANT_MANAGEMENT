import { useEffect, useRef, useState } from 'react';
import { callStaff, getMenu, getTable, placeOrder, isDefinitiveOrderFailure } from './api/api';
import {
  addToCart,
  buildPayload,
  cartCount,
  cartTotal,
  changeQuantity,
  formatVnd,
  lineTotal,
  type CartLine,
} from './store/cart';
import CategoryTabs from './components/CategoryTabs';
import InvoicePage from './components/InvoicePage';
import ScrollToTopButton from './components/ScrollToTopButton';
import TodayFoodChat from './components/TodayFoodChat';
import { ComboModal, FoodModal, Sheet } from './components/Modals';
import type { Menu, MenuCombo, MenuFood, OrderResult, TableInfo } from './types/types';
import FoodImage from './components/FoodImage';
import './App.css';

import {
  beginOrderSubmission,
  clearOrderSubmission,
  loadPendingOrder,
  pendingOrderStorageKey,
  type PendingOrderSubmission,
} from './store/orderSubmission';

const COMBO_TAB = 'combo';

export default function App() {
  // QR của bàn trỏ tới: http://<host>:5173/?table=1
  const tableId = Number(new URLSearchParams(window.location.search).get('table'));

  const [table, setTable] = useState<TableInfo | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('');
  const [search, setSearch] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [callingStaff, setCallingStaff] = useState(false);
  const [foodModal, setFoodModal] = useState<MenuFood | null>(null);
  const [comboModal, setComboModal] = useState<MenuCombo | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const submitInFlight = useRef(false);
  const [pendingOrder, setPendingOrder] = useState<PendingOrderSubmission | null>(null);
  const [pendingReadError, setPendingReadError] = useState<string | null>(null);

  useEffect(() => {
    if (!Number.isSafeInteger(tableId) || tableId <= 0) return;
    const load = () => {
      try {
        setPendingOrder(loadPendingOrder(tableId));
        setPendingReadError(null);
      } catch (error) {
        setPendingReadError((error as Error).message);
      }
    };
    load();
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key === pendingOrderStorageKey(tableId)) load();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [tableId]);

  const [sendError, setSendError] = useState<string | null>(null);
  const [result, setResult] = useState<OrderResult | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [staffMessage, setStaffMessage] = useState<string | null>(null);
  const [addedToastKey, setAddedToastKey] = useState(0); // đổi giá trị mỗi lần thêm để hiện lại thông báo

  useEffect(() => {
    if (!Number.isSafeInteger(tableId) || tableId <= 0) return;
    setError(null);
    Promise.all([getTable(tableId), getMenu()])
      .then(([loadedTable, loadedMenu]) => {
        setTable(loadedTable);
        setMenu(loadedMenu);
      })
      .catch((loadError: Error) => setError(loadError.message));
  }, [tableId, reloadKey]);

  if (!Number.isSafeInteger(tableId) || tableId <= 0) {
    return (
      <div className="customer-center">
        <div className="customer-state-card">
          <span className="customer-state-mark">S·</span>
          <p className="customer-eyebrow">CHÀO MỪNG BẠN</p>
          <h1>
            Bữa ngon bắt đầu
            <br />
            từ chiếc bàn của bạn.
          </h1>
          <p>Vui lòng quét mã QR đặt trên bàn để xem thực đơn và gọi món.</p>
          <small>Nếu cần hỗ trợ, hãy liên hệ nhân viên nhà hàng.</small>
        </div>
      </div>
    );
  }
  if (error)
    return (
      <div className="customer-center">
        <div className="customer-state-card">
          <span className="customer-state-mark">S·</span>
          <h1>Chưa thể tải thực đơn</h1>
          <p role="alert">{error}</p>
          <button className="customer-primary" onClick={() => setReloadKey((key) => key + 1)}>
            Thử lại
          </button>
        </div>
      </div>
    );
  if (!menu || !table)
    return (
      <div className="customer-loading" role="status" aria-label="Đang tải thực đơn">
        <div className="customer-loading-head" />
        <div className="customer-loading-hero" />
        <div className="customer-loading-grid">
          {[1, 2, 3, 4].map((key) => (
            <div key={key} />
          ))}
        </div>
      </div>
    );
  const tabs = [
    ...menu.categories.map((category) => ({ key: `c${category.id}`, label: category.name })),
    ...(menu.combos.length ? [{ key: COMBO_TAB, label: 'Combo' }] : []),
  ];
  const tab = activeTab || tabs[0]?.key || '';
  const category = menu.categories.find((item) => `c${item.id}` === tab);
  const query = search.trim().toLocaleLowerCase('vi');
  const foods = (category?.foods ?? []).filter(
    (food) =>
      (!availableOnly || food.available) &&
      `${food.name} ${food.description ?? ''}`.toLocaleLowerCase('vi').includes(query),
  );
  const combos = menu.combos.filter(
    (combo) =>
      (!availableOnly || combo.available) &&
      `${combo.name} ${combo.items.map((item) => item.foodName).join(' ')}`
        .toLocaleLowerCase('vi')
        .includes(query),
  );
  const resultCount = tab === COMBO_TAB ? combos.length : foods.length;
  const selectedQuantities = new Map<string, number>();
  for (const line of cart) {
    const key = line.kind === 'food' ? `food:${line.foodId}` : `combo:${line.comboId}`;
    selectedQuantities.set(key, (selectedQuantities.get(key) ?? 0) + line.quantity);
  }
  const selectedQuantity = (kind: 'food' | 'combo', id: number) =>
    selectedQuantities.get(`${kind}:${id}`) ?? 0;
  function selectCategory(key: string) {
    setActiveTab(key);
    setSearch('');
    const marker = menuAnchorRef.current;
    if (marker) {
      const top = marker.getBoundingClientRect().top + window.scrollY;
      if (window.scrollY > top) window.scrollTo({ top, behavior: 'auto' });
    }
  }

  function addLine(line: CartLine) {
    setCart((currentCart) => addToCart(currentCart, line));
    setFoodModal(null);
    setComboModal(null);
    setAddedToastKey((previousKey) => previousKey + 1);
  }

  function refreshMenu() {
    getMenu()
      .then(setMenu)
      .catch(() => {});
  }

  async function onCallStaff() {
    if (callingStaff) return;
    setCallingStaff(true);
    try {
      const callStaffResult = await callStaff(tableId);
      setStaffMessage(
        callStaffResult.alreadyPending
          ? 'Nhân viên đã nhận yêu cầu, vui lòng chờ trong giây lát'
          : 'Đã gọi nhân viên, vui lòng chờ trong giây lát',
      );
    } catch (caughtError) {
      setStaffMessage((caughtError as Error).message);
    }
    setCallingStaff(false);
    setTimeout(() => setStaffMessage(null), 4000);
  }

  async function sendAttempt(attempt: PendingOrderSubmission) {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setSending(true);
    setSendError(null);
    try {
      const placedOrder = await placeOrder(attempt.payload, attempt.key);
      try {
        clearOrderSubmission(attempt);
        setPendingOrder(loadPendingOrder(tableId));
        setPendingReadError(null);
      } catch {
        setPendingReadError(
          'Đơn đã được nhà hàng nhận nhưng trình duyệt chưa xóa được lần gửi cũ. Kiểm tra Đơn đã gọi; không đặt lại bằng mã mới.',
        );
      }
      setResult(placedOrder);
      // Do not erase a different cart assembled while the old request was unresolved.
      setCart((current) =>
        JSON.stringify(buildPayload(tableId, current)) === JSON.stringify(attempt.payload)
          ? []
          : current,
      );
      setCartOpen(false);
      refreshMenu();
    } catch (caughtError) {
      if (isDefinitiveOrderFailure(caughtError)) {
        try {
          clearOrderSubmission(attempt);
          setPendingOrder(loadPendingOrder(tableId));
        } catch (storageError) {
          setPendingReadError((storageError as Error).message);
        }
      }
      setSendError((caughtError as Error).message);
      refreshMenu();
    } finally {
      submitInFlight.current = false;
      setSending(false);
    }
  }

  async function submit() {
    if (submitInFlight.current || pendingReadError) return;
    setSendError(null);
    try {
      const previous = loadPendingOrder(tableId);
      if (previous) {
        setPendingOrder(previous);
        await sendAttempt(previous);
        return;
      }
      const attempt = beginOrderSubmission(buildPayload(tableId, cart));
      setPendingOrder(attempt);
      await sendAttempt(attempt);
    } catch (error) {
      setSendError((error as Error).message);
    }
  }

  return (
    <div className={`customer-app${cart.length > 0 && !invoiceOpen ? ' has-cart' : ''}`}>
      {(pendingOrder || pendingReadError) && (
        <section className="customer-order-retry" role="status" aria-live="polite">
          <div>
            <strong>
              {sending ? 'Đang gửi đơn, vui lòng chờ' : 'Lần gửi trước chưa rõ kết quả'}
            </strong>
            <p>
              {pendingReadError ||
                'Chưa xác nhận được đơn. Vui lòng kiểm tra lại trước khi gọi thêm.'}
            </p>
            {sendError && <p className="customer-error">{sendError}</p>}
          </div>
          {pendingOrder && (
            <button
              className="customer-secondary"
              disabled={sending || !!pendingReadError}
              onClick={() => sendAttempt(pendingOrder)}
            >
              Gửi lại đơn trước
            </button>
          )}
        </section>
      )}

      <header className="customer-header">
        <a
          className="customer-brand"
          href="#"
          onClick={(event) => {
            event.preventDefault();
            setInvoiceOpen(false);
          }}
        >
          <span className="customer-logo" aria-hidden="true">
            S·
          </span>
          <span>
            SMART DINING<small>GỌI MÓN TẠI BÀN</small>
          </span>
        </a>
        <div className="customer-table-pill">
          <span aria-hidden="true">▦</span>
          <div>
            <strong>Bàn {table.tableNumber}</strong>
            <small>{table.floor}</small>
          </div>
        </div>
      </header>
      <div className="customer-navigation">
        <nav aria-label="Điều hướng gọi món">
          <button
            className={!invoiceOpen ? 'active' : ''}
            aria-pressed={!invoiceOpen}
            onClick={() => {
              setInvoiceOpen(false);
              window.scrollTo(0, 0);
            }}
          >
            Thực đơn
          </button>
          <button
            className={invoiceOpen ? 'active' : ''}
            aria-pressed={invoiceOpen}
            onClick={() => {
              setInvoiceOpen(true);
              window.scrollTo(0, 0);
            }}
          >
            Đơn đã gọi
          </button>
        </nav>
        <button className="customer-staff-button" disabled={callingStaff} onClick={onCallStaff}>
          <span aria-hidden="true">◉</span> {callingStaff ? 'Đang gọi…' : 'Gọi nhân viên'}
        </button>
      </div>
      {staffMessage && (
        <div className="customer-toast" role="status">
          {staffMessage}
        </div>
      )}
      {invoiceOpen ? (
        <InvoicePage tableId={tableId} />
      ) : (
        <>
          <div className="customer-menu-toolbar" id="customer-menu">
            <div>
              <h2>Thực đơn tại bàn</h2>
            </div>
            <label className="customer-search">
              <span aria-hidden="true">⌕</span>
              <input
                type="search"
                placeholder="Tìm món trong danh mục…"
                aria-label="Tìm món trong danh mục"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          </div>
          <div ref={menuAnchorRef} className="customer-menu-anchor" />
          <CategoryTabs tabs={tabs} activeKey={tab} onSelect={selectCategory} />
          <div className="customer-category-heading">
            <div>
              <h3>{tab === COMBO_TAB ? 'Combo' : (category?.name ?? 'Thực đơn')}</h3>
              <span>
                {resultCount} {tab === COMBO_TAB ? 'combo' : 'món'}
              </span>
            </div>
            <label className="customer-availability">
              <input
                type="checkbox"
                checked={availableOnly}
                onChange={(event) => setAvailableOnly(event.target.checked)}
              />{' '}
              Chỉ hiện còn món
            </label>
          </div>
          <main className="customer-list">
            {tab === COMBO_TAB
              ? combos.map((combo) => (
                  <button
                    type="button"
                    key={combo.id}
                    className={`customer-card customer-combo-card${combo.available ? '' : ' off'}${selectedQuantity('combo', combo.id) ? ' is-selected' : ''}`}
                    data-selected-quantity={selectedQuantity('combo', combo.id)}
                    disabled={!combo.available}
                    onClick={() => setComboModal(combo)}
                    aria-label={`Chọn combo ${combo.name}`}
                  >
                    <div className="customer-combo-visual">
                      {selectedQuantity('combo', combo.id) > 0 && (
                        <span className="customer-selected-badge">
                          ✓ Đã chọn {selectedQuantity('combo', combo.id)}
                        </span>
                      )}
                      <strong>{combo.name}</strong>
                      <span>
                        {combo.items.reduce((sum, item) => sum + item.quantity, 0)} phần trong combo
                      </span>
                      <div className="customer-combo-rings" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </div>
                    </div>
                    <div className="customer-card-body">
                      <div className="customer-card-name">{combo.name}</div>
                      <p className="customer-description">
                        {combo.items.map((item) => `${item.quantity} ${item.foodName}`).join(' · ')}
                      </p>
                      <div className="customer-food-meta">
                        <span>
                          {combo.available
                            ? combo.remainingPortions != null
                              ? `Còn ${combo.remainingPortions} suất`
                              : 'Sẵn sàng phục vụ'
                            : 'Tạm hết'}
                        </span>
                        {combo.originalPrice > combo.price && (
                          <span className="customer-discount">
                            Tiết kiệm {formatVnd(combo.originalPrice - combo.price)}
                          </span>
                        )}
                      </div>
                      <div className="customer-price-row">
                        <div>
                          {combo.originalPrice > combo.price && (
                            <s>{formatVnd(combo.originalPrice)}</s>
                          )}
                          <b>{formatVnd(combo.price)}</b>
                        </div>
                        <span className="customer-add-icon" aria-hidden="true">
                          {combo.available ? '+' : '—'}
                        </span>
                      </div>
                    </div>
                  </button>
                ))
              : foods.map((food) => (
                  <button
                    type="button"
                    key={food.id}
                    className={`customer-card${food.available ? '' : ' off'}${selectedQuantity('food', food.id) ? ' is-selected' : ''}`}
                    data-selected-quantity={selectedQuantity('food', food.id)}
                    disabled={!food.available}
                    onClick={() => setFoodModal(food)}
                    aria-label={`Chọn món ${food.name}`}
                  >
                    <div className="customer-food-visual">
                      {selectedQuantity('food', food.id) > 0 && (
                        <span className="customer-selected-badge">
                          ✓ Đã chọn {selectedQuantity('food', food.id)}
                        </span>
                      )}
                      <FoodImage src={food.image} alt={food.name} />
                      {!food.available && <span className="customer-image-badge">Tạm hết</span>}
                    </div>
                    <div className="customer-card-body">
                      <div className="customer-card-name">{food.name}</div>
                      {food.description && (
                        <p className="customer-description">{food.description}</p>
                      )}
                      <div className="customer-food-meta">
                        <span>
                          {food.estimatedCookingTime != null
                            ? `~${food.estimatedCookingTime} phút`
                            : 'Chế biến theo đơn'}
                        </span>
                        {food.available && food.remainingPortions != null && (
                          <span>Còn {food.remainingPortions} suất</span>
                        )}
                      </div>
                      <div className="customer-price-row">
                        <b>{formatVnd(food.price)}</b>
                        <span className="customer-add-icon" aria-hidden="true">
                          {food.available ? '+' : '—'}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
          </main>
          {resultCount === 0 && (
            <div className="customer-empty">
              <span aria-hidden="true">⌕</span>
              <h3>Chưa tìm thấy món phù hợp</h3>
              <p>Thử danh mục khác hoặc thay đổi từ khóa, bộ lọc.</p>
              <button
                className="customer-secondary"
                onClick={() => {
                  setSearch('');
                  setAvailableOnly(false);
                }}
              >
                Xóa bộ lọc
              </button>
            </div>
          )}
        </>
      )}
      {cart.length > 0 && !invoiceOpen && (
        <button className="customer-cartbar" onClick={() => setCartOpen(true)}>
          <span className="customer-cart-count">{cartCount(cart)}</span>
          <span className="customer-cartbar-label">
            Xem giỏ món<small>{cartCount(cart)} phần đã chọn</small>
          </span>
          <strong>{formatVnd(cartTotal(cart))}</strong>
          <span aria-hidden="true">→</span>
        </button>
      )}
      {addedToastKey > 0 && !cartOpen && (
        <div key={addedToastKey} className="customer-popup-toast" role="status">
          ✓ Đã thêm vào giỏ món
        </div>
      )}
      {foodModal && (
        <FoodModal food={foodModal} onAdd={addLine} onClose={() => setFoodModal(null)} />
      )}
      {comboModal && (
        <ComboModal combo={comboModal} onAdd={addLine} onClose={() => setComboModal(null)} />
      )}
      {cartOpen && (
        <Sheet
          title="Giỏ món của bạn"
          onClose={() => setCartOpen(false)}
          dismissible={!sending}
          className="customer-cart-sheet"
          footer={
            <div className="customer-cart-checkout">
              <div className="customer-cart-checkout-total">
                <div>
                  <small>Tổng tạm tính</small>
                  <span>
                    {cartCount(cart)} phần · {cart.length} lựa chọn
                  </span>
                </div>
                <b>{formatVnd(cartTotal(cart))}</b>
              </div>
              <button
                className="customer-primary"
                disabled={sending || !!pendingReadError || (!pendingOrder && cart.length === 0)}
                onClick={submit}
              >
                {sending ? 'Đang gửi…' : pendingOrder ? 'Gửi lại đơn trước' : 'Gửi đơn gọi món'}
                <span aria-hidden="true"> →</span>
              </button>
            </div>
          }
        >
          <p className="customer-sheet-intro">Bàn {table.tableNumber}</p>
          {cart.length === 0 && (
            <div className="customer-empty">
              <h3>Giỏ món đang trống</h3>
              <p>Quay lại thực đơn để chọn món bạn thích.</p>
            </div>
          )}
          <div className="customer-cart-items">
            {cart.map((line) => (
              <div key={line.key} className="customer-cartline">
                <div className="customer-card-body">
                  <div className="customer-card-name">{line.name}</div>
                  <p className="customer-muted">
                    {line.kind === 'food'
                      ? line.optionNames.join(', ')
                      : line.selections
                          .filter((selection) => selection.optionNames.length)
                          .map(
                            (selection) =>
                              `${selection.foodName}: ${selection.optionNames.join(', ')}`,
                          )
                          .join('; ')}
                  </p>
                  <b>{formatVnd(lineTotal(line))}</b>
                </div>
                <div className="customer-stepper">
                  <button
                    disabled={sending}
                    aria-label={`Giảm ${line.name}`}
                    onClick={() => setCart((current) => changeQuantity(current, line.key, -1))}
                  >
                    −
                  </button>
                  <span>{line.quantity}</span>
                  <button
                    disabled={sending || line.quantity >= 99}
                    aria-label={`Tăng ${line.name}`}
                    onClick={() => setCart((current) => changeQuantity(current, line.key, 1))}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
          {sendError && (
            <p className="customer-error" role="alert">
              {sendError}
            </p>
          )}
        </Sheet>
      )}
      {result && (
        <Sheet title="Nhà hàng đã nhận đơn" onClose={() => setResult(null)}>
          <div className="customer-success-mark" aria-hidden="true">
            ✓
          </div>
          <p className="customer-sheet-intro">Đơn #{result.orderId} đang chờ duyệt.</p>
          <div className="customer-success-total">
            <span>Tạm tính đơn vừa gửi</span>
            <strong>{formatVnd(result.totalAmount)}</strong>
          </div>
          <div className="customer-sheet-foot">
            <button
              className="customer-secondary"
              onClick={() => {
                setResult(null);
                setInvoiceOpen(true);
                window.scrollTo(0, 0);
              }}
            >
              Theo dõi đơn
            </button>
            <button className="customer-primary" onClick={() => setResult(null)}>
              Gọi thêm món
            </button>
          </div>
        </Sheet>
      )}
      <TodayFoodChat />
      <ScrollToTopButton />
    </div>
  );
}
