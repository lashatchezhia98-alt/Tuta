import { cleanCart } from "./market-model.mjs";
import { validPaymentOrder } from "./payment-return.mjs";

export const cartStateKey = "tuta-market-cart-v2";
const maxAge = 7 * 86400000;
const terminal = new Set(["approved", "declined", "expired", "reversed"]);

/** @typedef {{ id: string, quantity: number }} CartRow */
/** @typedef {{ ownerId: string, orderId: string, items: CartRow[], started: number }} PendingOrder */
/** @typedef {{ rows: CartRow[], pending: PendingOrder[] }} CartState */

/** @returns {CartState} */
export function decodeCart(raw, now = Date.now()) {
  try {
    const data = JSON.parse(raw ?? "[]");
    return {
      rows: cleanCart(Array.isArray(data) ? data : data?.rows),
      pending: Array.isArray(data?.pending) ? data.pending.slice(0, 20).flatMap(order => {
        if (!order || typeof order.ownerId !== "string" || !validPaymentOrder("market", order.orderId) ||
            !Number.isSafeInteger(order.started) || order.started < now - maxAge) return [];
        const items = cleanCart(order.items);
        return items.length ? [{ ownerId: order.ownerId, orderId: order.orderId, items, started: order.started }] : [];
      }) : [],
    };
  } catch { return { rows: [], pending: [] }; }
}

/** @param {CartState} state @param {CartRow[]} rows */
export function replaceCartRows(state, rows) {
  const after = new Map(rows.map(row => [row.id, row.quantity]));
  const removed = new Map(state.rows.map(row => [row.id, Math.max(0, row.quantity - (after.get(row.id) ?? 0))]));
  // Once a checked-out unit is removed, adding the product again is a new purchase.
  const pending = state.pending.flatMap(order => {
    const items = order.items.map(item => ({ ...item, quantity: item.quantity - (removed.get(item.id) ?? 0) })).filter(item => item.quantity > 0);
    return items.length ? [{ ...order, items }] : [];
  });
  return { rows, pending };
}

/** @param {CartState} state @param {string} ownerId @param {unknown} orderId @param {CartRow[]} rows */
export function trackCartOrder(state, ownerId, orderId, rows, started = Date.now()) {
  if (typeof orderId !== "string" || !validPaymentOrder("market", orderId) || state.pending.some(order => order.orderId === orderId)) return state;
  const available = new Map(state.rows.map(row => [row.id, row.quantity]));
  const items = cleanCart(rows).map(row => ({ ...row, quantity: Math.min(row.quantity, available.get(row.id) ?? 0) })).filter(row => row.quantity > 0);
  if (!items.length) return state;
  return { ...state, pending: [{ ownerId, orderId, items, started }, ...state.pending].slice(0, 20) };
}

/** @param {CartState} state @param {string} ownerId @param {{order_id: string, status: string}} order */
export function applyCartPayment(state, ownerId, order) {
  if (!terminal.has(order.status)) return state;
  const pending = state.pending.find(entry => entry.ownerId === ownerId && entry.orderId === order.order_id);
  if (!pending) return state;
  const remaining = { ...state, pending: state.pending.filter(entry => entry !== pending) };
  if (order.status !== "approved") return remaining;
  const bought = new Map(pending.items.map(item => [item.id, item.quantity]));
  return replaceCartRows(remaining, state.rows.map(row => ({ ...row, quantity: row.quantity - (bought.get(row.id) ?? 0) })).filter(row => row.quantity > 0));
}

/** @param {CartState} state @param {string} ownerId */
export function pendingCartOrders(state, ownerId, now = Date.now()) {
  return state.pending.filter(order => order.ownerId === ownerId && order.started >= now - maxAge).map(order => order.orderId);
}

/** @param {string} orderId */
export const cartOrderPath = orderId => `/api/market/orders?order=${encodeURIComponent(orderId)}`;

/** @param {{orders?: {order_id: string, status: string}[]}} result @param {string} orderId */
export const matchingCartOrder = (result, orderId) => result.orders?.find(order => order.order_id === orderId);
