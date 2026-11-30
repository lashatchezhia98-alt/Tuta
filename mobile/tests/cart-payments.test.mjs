import assert from "node:assert/strict";
import test from "node:test";
import { sourceModule } from "../../tests/source-loader.mjs";
import { applyCartPayment, cartOrderPath, cartStateKey, decodeCart, matchingCartOrder, pendingCartOrders, replaceCartRows, trackCartOrder } from "../src/cart-payments.mjs";

const orderId = "tuta-market-12345678-1234-4234-8234-123456789abc";
const ownerId = "buyer";
const original = [{ id: "a", quantity: 2 }, { id: "b", quantity: 1 }];
const begin = () => trackCartOrder(decodeCart(JSON.stringify(original)), ownerId, orderId, original);
const response = status => ({ order_id: orderId, status });

test("only server approval of a tracked order removes bought units, once, even after restart", () => {
  const started = begin();
  assert.deepEqual(started.rows, original);
  const restored = decodeCart(JSON.stringify(started));
  assert.deepEqual(pendingCartOrders(restored, ownerId), [orderId]);
  assert.equal(cartOrderPath(orderId), `/api/market/orders?order=${orderId}`);
  assert.deepEqual(pendingCartOrders(restored, "other-account"), []);
  const updated = replaceCartRows(restored, [{ id: "a", quantity: 3 }, { id: "b", quantity: 1 }, { id: "c", quantity: 1 }]);
  assert.equal(applyCartPayment(updated, ownerId, response("pending")), updated);
  assert.equal(applyCartPayment(updated, "other-account", response("approved")), updated);
  assert.equal(applyCartPayment(updated, ownerId, { order_id: "unknown", status: "approved" }), updated);
  const paid = applyCartPayment(updated, ownerId, response("approved"));
  assert.deepEqual(paid.rows, [{ id: "a", quantity: 1 }, { id: "c", quantity: 1 }]);
  assert.deepEqual(paid.pending, []);
  assert.equal(applyCartPayment(paid, ownerId, response("approved")), paid);
});

test("failed or cancelled payments leave all cart rows unchanged", () => {
  for (const status of ["declined", "expired", "reversed"]) {
    const state = applyCartPayment(begin(), ownerId, response(status));
    assert.deepEqual(state.rows, original);
    assert.deepEqual(state.pending, []);
  }
  const state = begin();
  assert.equal(applyCartPayment(state, ownerId, response("processing")), state);
  assert.equal(matchingCartOrder({ orders: [{ order_id: "different", status: "approved" }] }, orderId), undefined);
  assert.deepEqual(matchingCartOrder({ orders: [response("approved")] }, orderId), response("approved"));
});

test("removing a checked-out product and re-adding it preserves the newly added quantity", () => {
  const removed = replaceCartRows(begin(), [original[1]]);
  const readded = replaceCartRows(removed, original);
  assert.deepEqual(applyCartPayment(readded, ownerId, response("approved")).rows, [original[0]]);
});

test("a second outstanding order cannot consume additions after the first consumes the original rows", () => {
  const secondId = "tuta-market-22345678-1234-4234-8234-123456789abc";
  const both = trackCartOrder(begin(), ownerId, secondId, original);
  const firstPaid = applyCartPayment(both, ownerId, response("approved"));
  const newCart = replaceCartRows(firstPaid, original);
  assert.deepEqual(applyCartPayment(newCart, ownerId, { order_id: secondId, status: "approved" }).rows, original);
});

test("the browser return flow keeps checkout rows until a delayed approval arrives", async t => {
  let browserCheck, cleanup, status = "pending";
  const storage = new Map([[cartStateKey, JSON.stringify(begin())]]);
  const globals = Object.fromEntries(["window", "document", "localStorage", "fetch"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => {
    cleanup?.();
    for (const [key, descriptor] of Object.entries(globals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const define = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  define("window", Object.assign(new EventTarget(), { setInterval: handler => { browserCheck = handler; return 1; }, clearInterval() {} }));
  define("document", Object.assign(new EventTarget(), { hidden: false }));
  define("localStorage", { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) });
  define("fetch", async (url, options) => {
    assert.equal(url, cartOrderPath(orderId));
    assert.equal(options.headers.Authorization, "Bearer fixture");
    return Response.json({ orders: [response(status)] });
  });
  const { useBrowserCartPayments } = sourceModule("lib/browser-cart.ts", {
    react: { useEffect: effect => { cleanup = effect(); } },
    "@/lib/supabase-browser": { getSupabaseBrowserClient: () => ({ auth: {
      getSession: async () => ({ data: { session: { user: { id: ownerId }, access_token: "fixture" } } }),
    } }) },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  useBrowserCartPayments();
  await settle();
  assert.deepEqual(decodeCart(storage.get(cartStateKey)).rows, original);
  status = "approved";
  await browserCheck();
  assert.deepEqual(decodeCart(storage.get(cartStateKey)), { rows: [], pending: [] });
});
