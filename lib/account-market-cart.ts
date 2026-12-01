import { ApiError, checked, type dbClient } from "@/lib/platform-server";
import { applyCartPayment, decodeCart, pendingCartOrders, replaceCartRows, trackCartOrder } from "@/mobile/src/cart-payments.mjs";
import { changeCart } from "@/mobile/src/market-model.mjs";

type Db = ReturnType<typeof dbClient>;
type State = ReturnType<typeof decodeCart>;
type Rows = State["rows"];
type Order = { order_id: string; status: string; items?: unknown };
type Version = { state: State; revision: number; receipts: string[] };
export type CartAction = { id: string; kind: "change"; productId: string; delta: number } | { id: string; kind: "merge"; guest: State };

const cartTable = "market_account_carts";
const selection = "state,revision,receipts";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const cartChangedMessage = "კალათა სხვა მოწყობილობაზე შეიცვალა. გადაამოწმე განახლებული კალათა. / Your cart changed elsewhere. Review the updated cart.";

function normalize(value: unknown): State {
  const current = decodeCart(JSON.stringify(value));
  return {
    rows: current.rows.filter(row => uuid.test(row.id)),
    pending: current.pending.map(order => ({ ...order, items: order.items.filter(row => uuid.test(row.id)) })).filter(order => order.items.length > 0),
  };
}

export function cartAction(body: unknown): CartAction {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "კალათის მონაცემები არასწორია.");
  const value = body as Record<string, unknown>;
  const { id } = value;
  if (typeof id !== "string" || !/^[a-z0-9-]{12,80}$/i.test(id)) throw new ApiError(400, "კალათის მონაცემები არასწორია.");
  if (value.kind === "merge") return { kind: "merge", id, guest: normalize(value.guest) };
  if (value.kind === "change" && typeof value.productId === "string" && uuid.test(value.productId) &&
      typeof value.delta === "number" && Number.isInteger(value.delta) && value.delta >= -20 && value.delta <= 1 && value.delta !== 0)
    return { kind: "change", id, productId: value.productId.toLowerCase(), delta: value.delta };
  throw new ApiError(400, "კალათის მონაცემები არასწორია.");
}

async function load(db: Db, owner: string): Promise<Version> {
  const row = checked(await db.from(cartTable).select(selection).eq("user_id", owner).maybeSingle());
  return row ? { state: normalize(row.state), revision: Number(row.revision), receipts: row.receipts } : { state: decodeCart(null), revision: 0, receipts: [] };
}

async function save(db: Db, owner: string, before: Version, state: State, receipts = before.receipts) {
  const payload = { revision: before.revision + 1, state, receipts };
  if (before.revision === 0) {
    const result = await db.from(cartTable).insert({ user_id: owner, ...payload });
    if (result.error?.code === "23505") return false;
    checked(result);
    return true;
  }
  return Boolean(checked(await db.from(cartTable).update(payload).eq("user_id", owner).eq("revision", before.revision).select("revision").maybeSingle()));
}

async function getOrders(db: Db, owner: string, state: State): Promise<Order[]> {
  const ids = pendingCartOrders(state, owner);
  if (!ids.length) return [];
  return checked(await db.from("market_orders").select("order_id,status,items").eq("user_id", owner).in("order_id", ids)) ?? [];
}

function reconcile(state: State, owner: string, orders: Order[]) {
  return orders.reduce((current, order) => applyCartPayment(current, owner, order), state);
}

export function mergeGuestCart(cloud: State, guest: State, owner: string, orders: Order[]): State {
  // An older client may supply its pending-order marker, but only server-owned
  // orders and their recorded quantities can debit the imported rows.
  const trusted = new Map(orders.map(order => [order.order_id, normalize({ rows: Array.isArray(order.items) ?
    order.items.map(item => ({ id: item?.productId, quantity: item?.quantity })) : [] }).rows]));
  const safeGuest = reconcile({ ...guest, pending: guest.pending.flatMap(pending => {
    if (pending.ownerId !== owner) return [];
    const ordered = trusted.get(pending.orderId) ?? [];
    const items = pending.items.map(row => ({ ...row, quantity: Math.min(row.quantity, ordered.find(item => item.id === row.id)?.quantity ?? 0) })).filter(row => row.quantity > 0);
    return items.length ? [{ ...pending, items }] : [];
  }) }, owner, orders);
  const merged = new Map(cloud.rows.map(row => [row.id, row.quantity]));
  if (new Set([...merged.keys(), ...safeGuest.rows.map(row => row.id)]).size > 20)
    throw new ApiError(409, "ანგარიშისა და სტუმრის კალათებში ერთად 20-ზე მეტი სახეობის ნივთია. სტუმრის კალათა შენარჩუნდა. / The combined cart has more than 20 products. The guest cart was kept.");
  const imported: Rows = [];
  for (const { id, quantity } of safeGuest.rows) {
    const before = merged.get(id) ?? 0;
    if (quantity > before && (before || merged.size < 20)) {
      merged.set(id, quantity);
      imported.push({ id, quantity: quantity - before });
    }
  }
  let next = { ...cloud, rows: [...merged].map(([id, quantity]) => ({ id, quantity })) };
  for (const pending of safeGuest.pending) {
    const items = imported.map(row => ({ ...row, quantity: Math.min(row.quantity, pending.items.find(item => item.id === row.id)?.quantity ?? 0) })).filter(row => row.quantity > 0);
    next = trackCartOrder(next, owner, pending.orderId, items, pending.started);
  }
  return next;
}

/** Commit the action and its receipt in the same compare-and-swap. */
export async function accountCart(db: Db, owner: string, action?: CartAction) {
  let stock = 20;
  if (action?.kind === "change" && action.delta > 0) {
    const product = checked(await db.from("market_products").select("is_active,stock_quantity").eq("id", action.productId).maybeSingle());
    stock = product?.is_active ? Math.min(20, product.stock_quantity ?? 20) : 0;
  }
  const guestOrders = action?.kind === "merge" ? await getOrders(db, owner, action.guest) : [];
  for (let i = 0; i < 8; i++) {
    const before = await load(db, owner);
    let next = reconcile(before.state, owner, await getOrders(db, owner, before.state));
    const apply = action && !before.receipts.includes(action.id);
    if (apply && action.kind === "merge") next = mergeGuestCart(next, action.guest, owner, guestOrders);
    if (apply && action.kind === "change") {
      const quantity = next.rows.find(row => row.id === action.productId)?.quantity ?? 0;
      if (action.delta > 0 && (quantity >= stock || (!quantity && next.rows.length >= 20)))
        throw new ApiError(409, "რაოდენობის გაზრდა შეუძლებელია. / Cannot increase this quantity.");
      next = replaceCartRows(next, changeCart(next.rows, action.productId, action.delta));
    }
    if (!apply && next === before.state) return { rows: next.rows, revision: before.revision };
    const receipts = apply ? [...before.receipts.slice(-127), action.id] : before.receipts;
    if (await save(db, owner, before, next, receipts)) return { rows: next.rows, revision: before.revision + 1 };
  }
  throw new ApiError(409, cartChangedMessage);
}

export async function attachAccountCartOrder(db: Db, owner: string, orderId: string, revision: number, items: Rows) {
  const cart = await load(db, owner);
  if (cart.revision !== revision || cart.state.rows.length !== items.length ||
      items.some(item => !cart.state.rows.some(row => row.id === item.id && row.quantity === item.quantity))) return false;
  const current = reconcile(cart.state, owner, await getOrders(db, owner, cart.state));
  if (current !== cart.state) {
    await save(db, owner, cart, current);
    return false;
  }
  const next = trackCartOrder(cart.state, owner, orderId, items);
  return next !== cart.state && await save(db, owner, cart, next);
}
