import test from "node:test";
import assert from "node:assert/strict";
import { sourceModule } from "./source-loader.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";

const itemId = "b7fd9ae0-75f9-4b85-af5c-87342bf9b854";
const orderId = "tuta-market-12345678-1234-4234-8234-123456789abc";
const row = quantity => ({ id: itemId, quantity });
const action = (receipt, delta = 1) => ({ id: `cart-action-${receipt}`, kind: "change", productId: itemId, delta });
function accountCartFixture() {
  class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const cart = sourceModule("lib/account-market-cart.ts", {"@/lib/platform-server": {
    ApiError, checked(result) { if (result.error) throw Error(result.error.code); return result.data; },
  }});
  const carts = new Map(), orders = [];
  let collisions = 0;
  const db = { from(table) {
    const filters = {};
    let patch;
    const q = {
      select: () => q,
      update: value => { patch = value; return q; },
      eq: (key, value) => { filters[key] = value; return q; },
      in: async (key, values) => {
        assert.equal(table, "market_orders");
        return { data: structuredClone(orders.filter(order => order.user_id === filters.user_id && values.includes(order[key]))) };
      },
      insert: async value => {
        assert.equal(table, "market_account_carts");
        if (carts.has(value.user_id)) { collisions++; return { error: { code: "23505" } }; }
        carts.set(value.user_id, structuredClone(value));
        return {};
      },
      maybeSingle: async () => {
        if (table === "market_products") return { data: { is_active: true, stock_quantity: 20 } };
        assert.equal(table, "market_account_carts");
        const current = carts.get(filters.user_id);
        if (patch && current?.revision !== filters.revision) { collisions++; return { data: null }; }
        if (patch) carts.set(filters.user_id, { ...current, ...structuredClone(patch) });
        return { data: structuredClone(carts.get(filters.user_id) ?? null) };
      },
    };
    return q;
  }};
  return { ...cart, db, orders, collisions: () => collisions };
}

test("two devices converge without losing increments; a retried receipt never applies twice", async () => {
  const f = accountCartFixture();
  const change = (receipt, delta) => f.accountCart(f.db, "person-a", action(receipt, delta));
  await Promise.all([change("desktop"), change("iphone"), change("android")]);
  assert.ok(f.collisions() > 0, "test must exercise a conflicting write");
  assert.deepEqual(await change("android"), { rows: [row(3)], revision: 3 });
  assert.deepEqual(await f.accountCart(f.db, "person-b"), { rows: [], revision: 0 });
});

test("checkout requires the current cart snapshot; approval preserves units added while paying", async () => {
  const f = accountCartFixture();
  const change = (receipt, delta) => f.accountCart(f.db, "person-a", action(receipt, delta));
  const order = { user_id: "person-a", order_id: orderId, status: "pending", items: [{ productId: itemId, quantity: 2 }] };
  f.orders.push(order);
  const first = await change("desktop");
  const second = await change("iphone");
  assert.equal(await f.attachAccountCartOrder(f.db, "person-a", orderId, first.revision, first.rows), false);
  assert.equal(await f.attachAccountCartOrder(f.db, "person-a", orderId, second.revision, second.rows), true);
  await change("manually-remove", -1);
  await change("android-added-after");
  assert.deepEqual((await f.accountCart(f.db, "person-a")).rows, [row(2)]);
  order.status = "approved";
  const [web, app] = await Promise.all([f.accountCart(f.db, "person-a"), f.accountCart(f.db, "person-a")]);
  assert.deepEqual(web.rows, [row(1)]);
  assert.deepEqual(app, web);
});

test("guest import never doubles identical quantities, and respects only actual owned purchases", async () => {
  const f = accountCartFixture();
  const guest = quantity => ({ rows: [row(quantity)], pending: [{ ownerId: "person-a", orderId, items: [row(quantity)], started: Date.now() }] });
  const read = () => f.accountCart(f.db, "person-a");
  const merge = (suffix, quantity) => f.accountCart(f.db, "person-a", f.cartAction({ id: `merge-action-${suffix}`, kind: "merge", guest: guest(quantity) }));
  f.orders.push({ order_id: orderId, user_id: "person-b", status: "approved", items: [{ productId: itemId, quantity: 3 }] });
  await f.accountCart(f.db, "person-a", action("desktop"));
  assert.deepEqual((await merge("same", 1)).rows, [row(1)]);
  assert.deepEqual((await merge("foreign", 3)).rows, [row(3)]);
  f.orders[0] = { ...f.orders[0], user_id: "person-a", items: [{ productId: itemId, quantity: 1 }] };
  assert.deepEqual((await merge("owned-approved", 5)).rows, [row(4)]);
  assert.deepEqual((await read()).rows, [row(4)]);
});

test("client retries a lost reply, converges on refresh, and drops replies from a signed-out session", async () => {
  const { createCartSession } = sourceModule("mobile/src/useAccountCart.ts");
  const f = accountCartFixture(), views = [], receipts = [];
  let lost = true, unblock;
  const client = createCartSession("person-a", {
    readGuest: () => ({ rows: [], pending: [] }), consumeGuest() { assert.fail("nothing to consume"); },
    async request(owner, _signal, mutation) {
      if (!mutation && unblock === false) await new Promise(resolve => { unblock = resolve; });
      const snapshot = await f.accountCart(f.db, owner, mutation);
      if (mutation) { receipts.push(mutation.id); if (lost) { lost = false; throw Error("response dropped"); } }
      return snapshot;
    },
  }, view => views.push(view));
  await client.refresh();
  await client.change(itemId, 1);
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0], receipts[1]);
  assert.deepEqual(views.at(-1).rows, [row(1)]);
  await f.accountCart(f.db, "person-a", action("other-device"));
  await client.refresh();
  assert.deepEqual(views.at(-1).rows, [row(2)]);
  unblock = false;
  const wait = client.refresh(); await new Promise(resolve => setImmediate(resolve));
  client.stop();
  const last = views.at(-1);
  unblock(); await wait;
  assert.equal(views.at(-1), last);
});

test("the returned order is scoped to the signed-in account and is not paginated", async () => {
  const owned = "tuta-market-12345678-1234-4234-8234-123456789abc";
  const other = "tuta-market-12345678-1234-4234-8234-123456789abd";
  const fixture = [{ user_id: "account", order_id: owned }, { user_id: "other", order_id: other }];
  const calls = [];
  class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const db = { from(table) {
    assert.equal(table, "market_orders");
    let rows = fixture;
    const chain = { select: () => chain, order: () => chain, eq(key, value) {
      rows = rows.filter(row => row[key] === value);
      return chain;
    }, range: async (start, end) => { calls.push([start, end]); return { data: rows.slice(start, end + 1) }; } };
    return chain;
  } };
  const api = sourceModule("app/api/market/orders/route.ts", { "@/lib/platform-server": {
    requireUser: async () => ({ db, user: { id: "account" } }), ApiError, checked: r => r.data,
    result: data => Response.json(data), failure: e => Response.json({ error: e.message }, { status: e.status }),
  } });
  const get = order => api.GET(new Request(`https://tutahealth.ge/api/market/orders?page=4&order=${order}`));
  assert.deepEqual((await (await get(owned)).json()).orders, [fixture[0]]);
  assert.deepEqual((await (await get(other)).json()).orders, []);
  assert.equal((await get("tuta-market-" + "-".repeat(36))).status, 400);
  assert.deepEqual(calls, [[0, 0], [0, 0]]);
});

test("a return does not count as confirmation; orders explain the next step from the server state", () => {
  const { orderPaymentNextStep, isPaymentUnconfirmed } = sourceModule("mobile/src/market-orders.ts");
  const { marketOrderDetailsPath } = sourceModule("mobile/src/payment-return.mjs");
  assert.equal(marketOrderDetailsPath("https://other.example"), "/market/orders");
  for (const status of ["pending", "processing", "future_unknown"]) {
    assert.equal(isPaymentUnconfirmed(status), true);
    assert.match(orderPaymentNextStep(status, "new", false), /Don’t pay for this order again/);
  }
  assert.match(orderPaymentNextStep("approved", "new", false), /Payment is confirmed/);
  assert.match(orderPaymentNextStep("approved", "delivered", false), /has been delivered/);
  assert.match(orderPaymentNextStep("approved", "cancelled", false), /refund status is checked separately/);
  for (const status of ["declined", "expired", "approved", "failed", "reversed"]) assert.equal(isPaymentUnconfirmed(status), false);
});

test("Premium and Market return the unsigned Flitt checkout URL without marking an order paid", async () => {
  const flitt = sourceModule("lib/flitt.ts");
  const productId = "12345678-1234-4234-8234-123456789abc";
  const user = { id: "account", email: "do-not-share@example.com" };
  const orders = [];
  const admin = {
    from(table) {
      if (table === "market_products") {
        return { select: () => ({ in: async () => ({
          data: [{ id: productId, name: "Test product", price_tetri: 499, is_active: true, stock_quantity: 1 }],
        }) }) };
      }
      const updated = { eq: () => updated, in: () => updated, select: () => updated, maybeSingle: async () => ({ data: { order_id: orders.at(-1).order_id } }) };
      const lookup = { eq: () => lookup, in: () => lookup, maybeSingle: async () => ({ data: null }) };
      return { select: () => lookup, insert: async (order) => { orders.push({ table, ...order }); return {}; }, update: () => updated };
    },
  };
  const dependencies = {
    "@/lib/flitt": {
      ...flitt,
      flittEnvironment: () => ({ admin, auth: { auth: { getUser: async () => ({ data: { user } }) } } }),
    },
    "@/lib/platform-server": {
      requireUser: async () => ({ user }),
      requireFeature: async () => ({marketDeliveryFeeTetri: 350}),
      checked: ({ data }) => data,
      failure: (error) => { throw error; },
    },
  };
  const checkoutUrl = "https://pay.flitt.com/merchants/test/index.html?token=fixture";
  const returns = [];
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://pay.flitt.com/api/checkout/url");
    assert.equal(init.redirect, "error");
    const { request } = JSON.parse(init.body);
    assert.equal(request.signature, flitt.flittSignature(request));
    assert.equal(request.amount, returns.length ? 849 : 499);
    assert.equal(request.currency, "GEL");
    assert.equal(request.sender_email, undefined);
    assert.equal(request.address, undefined);
    assert.equal(request.sender_phone, undefined);
    returns.push(new URL(request.response_url));
    return Response.json({ response: { checkout_url: checkoutUrl, payment_id: "12345", response_status: "success" } });
  };
  try {
    for (const [path, body] of [
      ["api/payments/flitt/checkout", { plan: "monthly", returnTo: "app" }],
      ["api/market/checkout", { recipientName: "Test Recipient", recipientPhone: "+995 555 010 101", deliveryFeeTetri:350, address: "Test address", items: [{ productId, quantity: 1 }] }],
    ]) {
      const route = sourceModule(`app/${path}/route.ts`, dependencies);
      const response = await route.POST(new Request(`https://tutahealth.ge/${path}`, {
        method: "POST", headers: { Authorization: "Bearer fixture" }, body: JSON.stringify(body),
      }));
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.checkoutUrl, checkoutUrl);
      if (path === "api/market/checkout") assert.equal(data.orderId, orders.at(-1).order_id);
    }
    assert.deepEqual(orders.map(({ table, status, mode }) => [table, status, mode]), [
      ["premium_payments", "pending", "test"], ["market_orders", "pending", "test"],
    ]);
    assert.equal(returns[0].origin, "https://tutahealth.ge");
    assert.equal(returns[0].searchParams.get("client"), "app");
    assert.equal(returns[0].searchParams.get("order"), orders[0].order_id);
    assert.equal(returns[1].searchParams.get("client"), null);
    assert.equal(returns[1].searchParams.get("order"), orders[1].order_id);
    assert.equal(orders[1].recipient_phone, "+995555010101");
    assert.equal(orders[1].delivery_fee_tetri, 350);
    assert.equal(orders[1].total_tetri, 849);
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test("market checkout rejects missing phone, stale fees and insufficient stock before creating an order", async () => {
  const id = "12345678-1234-4234-8234-123456789abc";
  class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
  let stock = 0;
  const admin = {from(table) {
    if (table === "market_orders") {
      const lookup = { eq: () => lookup, in: () => lookup, maybeSingle: async () => ({ data: null }) };
      return { select: () => lookup, insert: () => assert.fail("an invalid request must not create an order") };
    }
    assert.equal(table, "market_products");
    return {select:()=>({in:async()=>({data:[{id,name:"Fixture",is_active:true,price_tetri:100,stock_quantity:stock}]})})};
  }};
  const route = sourceModule("app/api/market/checkout/route.ts",{
    "@/lib/platform-server": {ApiError, requireUser:async()=>({user:{id:"fixture"}}), requireFeature:async()=>({marketDeliveryFeeTetri:325}), checked:r=>r.data, failure:e=>Response.json({error:e.message},{status:e.status})},
    "@/lib/flitt": {flittEnvironment:()=>({admin}), bearerToken:()=>"test"},
  });
  const checkout = extra => route.POST(new Request("https://tutahealth.ge/api/market/checkout", {method:"POST",body:JSON.stringify({recipientName:"Fixture",address:"Test address",items:[{productId:id,quantity:1}],...extra})}));
  assert.equal((await checkout({})).status,400);
  assert.equal((await checkout({recipientPhone:"555010101",deliveryFeeTetri:325})).status,409);
  stock = 1;
  const stale = await checkout({recipientPhone:"555010101",deliveryFeeTetri:0});
  assert.equal(stale.status,409);
  assert.equal((await stale.json()).deliveryFeeTetri,325);
  const changedTotal = await checkout({recipientPhone:"555010101",deliveryFeeTetri:325,expectedTotalTetri:400});
  assert.equal(changedTotal.status,409);
  assert.match((await changedTotal.json()).error,/total changed/);
});

function marketCheckoutFixture({ stock = 10 } = {}) {
  const id = "12345678-1234-4234-8234-123456789abc";
  const url = "https://pay.flitt.com/merchants/test/index.html?token=fixture";
  const flitt = sourceModule("lib/flitt.ts");
  const orders = [], payments = [];
  class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const admin = { from(table) {
    if (table === "market_products") return { select: () => ({ in: async () => ({
      data: [{ id, name: "Fixture", price_tetri: 100, is_active: true, stock_quantity: stock }],
    }) }) };
    assert.equal(table, "market_orders");
    const filters = [];
    let update;
    const chain = {
      eq(k, v) { filters.push(row => row[k] === v); return chain; },
      in(k, values) { filters.push(row => values.includes(row[k])); return chain; },
      is(k, v) { return chain.eq(k, v); },
      select() { return chain; },
      update(value) { update = value; return chain; },
      async insert(value) {
        const quantity = value.items[0].quantity;
        if (stock < quantity) return { error: { code: "P0001" } };
        if (orders.some(row => row.user_id === value.user_id &&
          row.checkout_fingerprint === value.checkout_fingerprint && ["pending", "created", "processing"].includes(row.status))) {
          return { error: { code: "23505" } };
        }
        stock -= quantity;
        orders.push({ ...value, checkout_url: null, created_at: new Date().toISOString() });
        return { error: null };
      },
      async maybeSingle() {
        const row = orders.find(row => filters.every(filter => filter(row)));
        if (row && update) Object.assign(row, update);
        return { data: row ?? null };
      },
    };
    return chain;
  } };
  let makeCheckout = async () => url;
  const route = sourceModule("app/api/market/checkout/route.ts", {
    "@/lib/platform-server": { ApiError, requireUser: async request => ({ user: { id: request.headers.get("x-test-user") } }), requireFeature: async () => ({}), checked: r => { if (r.error) throw r.error; return r.data; }, failure: e => Response.json({ error: e.message }, { status: e.status ?? 503 }) },
    "@/lib/flitt": { ...flitt, flittEnvironment: () => ({ admin }), bearerToken: () => "fixture", createFlittCheckout: async params => { payments.push(params); return await makeCheckout(); } },
  });
  const checkout = (overrides = {}, account = "account") => route.POST(new Request("https://tutahealth.ge/api/market/checkout", {
    method: "POST", headers: { "x-test-user": account }, body: JSON.stringify({
      recipientName: "Fixture", recipientPhone: "+995 555 010 101", address: "Test address", items: [{ productId: id, quantity: 1 }], ...overrides,
    }),
  }));
  return { id, url, orders, payments, checkout, stock: () => stock, provider: fn => { makeCheckout = fn; } };
}

test("concurrent market checkout reserves stock and creates a provider session only once", async () => {
  for (const initialStock of [1, 10]) {
    const f = marketCheckoutFixture({ stock: initialStock });
    const provider = Promise.withResolvers();
    const entered = Promise.withResolvers();
    f.provider(() => { entered.resolve(); return provider.promise; });
    const request = f.checkout({ returnTo: "app" });
    const parallel = f.checkout({ items: [{ productId: f.id.toUpperCase(), quantity: 1 }] });
    await Promise.race([entered.promise, request.then(() => assert.fail("provider was not called"))]);
    const blocked = await parallel;
    assert.equal(blocked.status, 409);
    assert.match((await blocked.json()).error, /already in progress/);
    provider.resolve(f.url);
    const first = await (await request).json();
    assert.equal(first.checkoutUrl, f.url);
    assert.deepEqual(await (await f.checkout()).json(), first, "resume even if the original order reserved the last unit");
    assert.equal(f.orders.length, 1);
    assert.equal(f.payments.length, 1);
    assert.equal(f.stock(), initialStock - 1);
  }
});

test("market checkout checks ownership, normalized line items and changed price before reusing a link", async () => {
  const f = marketCheckoutFixture();
  const first = await (await f.checkout({ items: [{ productId: f.id, quantity: 2 }], expectedTotalTetri: 200 })).json();
  const split = { items: [{ productId: f.id, quantity: 1 }, { productId: f.id.toUpperCase(), quantity: 1 }] };
  assert.equal((await f.checkout({ ...split, expectedTotalTetri: 201 })).status, 409);
  assert.deepEqual(await (await f.checkout({ ...split, expectedTotalTetri: 200 })).json(), first);
  const other = await (await f.checkout({ ...split, expectedTotalTetri: 200 }, "another-account")).json();
  assert.notEqual(other.orderId, first.orderId);
  f.orders[0].status = "processing";
  assert.equal((await f.checkout(split)).status, 409, "do not reopen a processing payment");
  f.orders[0].status = "declined";
  assert.notEqual((await (await f.checkout(split)).json()).orderId, first.orderId);
  assert.equal(f.payments.length, 3);
});

test("a phone that loses the first health save reloads and retries without overwriting the other record", async () => {
  const source = readFileSync(new URL("../mobile/App.tsx", import.meta.url), "utf8");
  const saveSource = source.slice(source.indexOf("  const save = async (next: Data) => {"), source.indexOf("  const importLegacy = async () => {"));
  const names = ["session", "supabase", "saving", "healthError", "loadedUser", "epoch", "saveToken", "readSequence", "validData", "revision", "activeUser", "refresh", "setProblem", "setData"];
  const makeSave = new Function(...names, ts.transpile(saveSource, { target: ts.ScriptTarget.ES2022 }) + "\nreturn save;");
  let row;
  const supabase = { from(table) {
    assert.equal(table, "health_state");
    return {
      insert(next) { return { select: () => ({ single: async () => {
        if (row) return { data: null, error: { code: "23505" } };
        row = next;
        return { data: { revision: row.revision }, error: null };
      } }) }; },
      update(next) {
        const chain = { eq(key, value) { if (key === "revision") assert.equal(value, row.revision); return chain; }, select: () => chain, async maybeSingle() {
          row = { ...row, ...next };
          return { data: { revision: row.revision }, error: null };
        } };
        return chain;
      },
    };
  } };
  const phone = () => {
    const ref = current => ({ current });
    const revision = ref(null), loaded = ref(null), message = ref("");
    const save = makeSave({ user: { id: "qa" } }, supabase, ref(false), ref(false), "qa", ref(0), ref(0), ref(0), () => true, revision, ref("qa"),
      async () => { loaded.current = row.payload; revision.current = row.revision; }, value => { message.current = value; }, value => { loaded.current = value; });
    return { save, loaded, message };
  };
  const a = phone(), b = phone();
  const first = { periods: [{ start: "2026-10-31", duration: 4 }] };
  const draft = { start: "2026-11-28", duration: 3 };
  assert.equal(await a.save(first), true);
  assert.equal(await b.save({ periods: [draft] }), false);
  assert.deepEqual(b.loaded.current, first);
  assert.match(b.message.current, /Records changed elsewhere/);
  assert.deepEqual(row.payload, first);
  assert.equal(await b.save({ periods: [...b.loaded.current.periods, draft] }), true);
  assert.deepEqual(row.payload.periods, [...first.periods, draft]);
  assert.equal(row.revision, 2);
});

test("Flitt's mobile return uses POST-to-GET, opens the correct screen, and ignores payment data", async () => {
  const route = sourceModule("app/api/payments/flitt/return/route.ts");
  const { flittReturnUrl } = sourceModule("lib/flitt-return.ts");
  for (const kind of ["premium", "market"]) {
    const order = `tuta-${kind === "market" ? "market-" : ""}12345678-1234-4234-8234-123456789abc`;
    const url = flittReturnUrl("https://tutahealth.ge", kind, order, true);
    const post = route.POST(new Request(url + "&status=approved&redirect=https://evil.test", {
      method: "POST",
      body: "order_status=approved&card=private",
    }));
    assert.equal(post.status, 303);
    const target = new URL(post.headers.get("location"));
    assert.equal(target.origin, "https://tutahealth.ge");
    assert.equal(target.searchParams.get("client"), "app");
    assert.equal(target.searchParams.get("status"), null);
    assert.equal(target.searchParams.get("redirect"), null);
    const get = route.GET(new Request(target));
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("cache-control"), "private, no-store");
    const html = await get.text();
    assert.ok(html.includes(`href="com.tutahealth.app://payment-return/${kind}/${order}"`));
    assert.ok(html.includes(kind === "market" ? "/market/orders?payment=returned" : "/premium?payment=returned"));
    assert.doesNotMatch(html, /approved|evil\.test|card=private/);
  }
  const invalid = route.GET(new Request("https://tutahealth.ge/api/payments/flitt/return?client=app&type=market&order=%22%3E%3Cscript%3Eattack%3C%2Fscript%3E"));
  assert.doesNotMatch(await invalid.text(), /attack/);
});

test("an already paid account is blocked before Flitt receives a new checkout request", async () => {
  const flitt = sourceModule("lib/flitt.ts");
  const admin = { from: () => ({ insert: async () => ({ error: { code: "PT409", message: "premium_paid" } }) }) };
  const route = sourceModule("app/api/payments/flitt/checkout/route.ts", { "@/lib/flitt": {
    ...flitt,
    flittEnvironment: () => ({ admin, auth: { auth: { getUser: async () => ({ data: { user: { id: "paid" } } }) } } }),
    createFlittCheckout: () => assert.fail("Duplicate purchase reached Flitt"),
  } });
  const response = await route.POST(new Request("https://tutahealth.ge/api/payments/flitt/checkout", {
    method: "POST", headers: { authorization: "Bearer fixture" }, body: JSON.stringify({ plan: "yearly", autoRenew: true }),
  }));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "premium_paid");
});

test("Flitt v2 checkout signs the schedule, with the first renewal after the paid term", async () => {
  const flitt = sourceModule("lib/flitt.ts");
  const savedFetch = globalThis.fetch;
  const checkoutUrl = "https://pay.flitt.com/merchants/test/index.html?token=test";
  const sign = (data) => createHash("sha1").update(`${flitt.FLITT_TEST_SECRET}|${data}`).digest("hex");
  try {
    for (const [plan, period, every] of [["monthly", "day", 30], ["yearly", "month", 12]]) {
      globalThis.fetch = async (_url, init) => {
        const { request } = JSON.parse(init.body);
        assert.equal(request.version, "2.0");
        assert.equal(request.signature, sign(request.data));
        const { order } = JSON.parse(Buffer.from(request.data, "base64").toString("utf8"));
        assert.equal(order.subscription, "Y");
        assert.equal(order.recurring_data.period, period);
        assert.equal(order.recurring_data.every, every);
        assert.equal(order.recurring_data.trial_quantity, every);
        assert.equal(order.recurring_data.amount, flitt.FLITT_TEST_AMOUNTS[plan]);
        const data = Buffer.from(JSON.stringify({ order: { checkout_url: checkoutUrl } })).toString("base64");
        return Response.json({ response: { version: "2.0", data, signature: sign(data) } });
      };
      assert.equal(await flitt.createFlittCheckout(flitt.flittRenewalParams(plan)), checkoutUrl);
    }
  } finally { globalThis.fetch = savedFetch; }
});

test("renewal state is accepted only for a signed Flitt reply for this order and action", async () => {
  const flitt = sourceModule("lib/flitt.ts");
  const savedFetch = globalThis.fetch;
  const id = "tuta-f17a0000-0000-4000-8000-000000000002";
  let valid = true, echo = false;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://pay.flitt.com/api/subscription");
    const { request } = JSON.parse(init.body);
    assert.equal(request.order_id, id);
    const reply = { order_id: valid ? id : "different-order", merchant_id: flitt.FLITT_TEST_MERCHANT_ID, response_status: "success", status: request.action === "stop" ? "disabled" : "active" };
    return Response.json({ response: { ...reply, signature: echo ? request.signature : flitt.flittSignature(reply) } });
  };
  try {
    assert.equal(await flitt.setFlittRenewal(id, false), true);
    echo = true;
    assert.equal(await flitt.setFlittRenewal(id, true), true);
    valid = false;
    assert.equal(await flitt.setFlittRenewal(id, true), false);
  } finally { globalThis.fetch = savedFetch; }
});

test("checkout rejects untrusted URLs, provider errors, and a bad signature when supplied", async () => {
  const flitt = sourceModule("lib/flitt.ts");
  const savedFetch = globalThis.fetch;
  try {
    for (const response of [
      { checkout_url: "https://pay.flitt.com.attacker.test/checkout" },
      { checkout_url: "https://pay.flitt.com:444/checkout" },
      { checkout_url: "https://username@pay.flitt.com/checkout" },
      { checkout_url: "http://pay.flitt.com/checkout" },
      { checkout_url: "not a URL" },
      { checkout_url: "https://pay.flitt.com/checkout", signature: "0".repeat(40) },
      { checkout_url: "https://pay.flitt.com/checkout", response_status: "failure" },
    ]) {
      globalThis.fetch = async () => Response.json({ response: { response_status: "success", ...response } });
      assert.equal(await flitt.createFlittCheckout({}), null);
    }
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test("a sandbox-signed callback cannot approve a payment Flitt still reports as created", async () => {
  const flitt = sourceModule("lib/flitt.ts");
  const order = {
    order_id: "tuta-12345678-1234-4234-8234-123456789abc",
    merchant_id: flitt.FLITT_TEST_MERCHANT_ID,
    currency: "GEL",
    amount: "499",
    payment_id: "12345",
    response_status: "success",
  };
  const payload = { ...order, order_status: "approved" };
  const provider = { ...order, order_status: "created" };
  const route = sourceModule("app/api/payments/flitt/callback/route.ts", {
    "@/lib/flitt": {
      ...flitt,
      flittEnvironment: () => ({ admin: { rpc: () => assert.fail("Unconfirmed payment cannot be applied") } }),
    },
  });
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://pay.flitt.com/api/status/order_id");
    const { request } = JSON.parse(init.body);
    assert.equal(request.order_id, order.order_id);
    assert.equal(request.signature, flitt.flittSignature(request));
    return Response.json({ response: { ...provider, signature: flitt.flittSignature(provider) } });
  };
  try {
    const response = await route.POST(new Request("https://tutahealth.ge/api/payments/flitt/callback", {
      method: "POST",
      body: JSON.stringify({ ...payload, signature: flitt.flittSignature(payload) }),
    }));
    assert.equal(response.status, 409);
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test("web checkout discards an old account response, including A → B → A", async () => {
  const states = [],
    effects = [];
  let cursor = 0,
    account = "A",
    authChanged,
    complete,
    checkoutRequests = 0,
    assigned = null;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in states)) states[i] = initial;
      return [
        states[i],
        (v) => {
          states[i] = typeof v === "function" ? v(states[i]) : v;
        },
      ];
    },
    useRef(initial) {
      return (states[cursor++] ??= { current: initial });
    },
    useEffect(fn) {
      effects.push(fn);
    },
    useMemo: (fn) => fn(),
  };
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: account }, access_token: account } },
      }),
      onAuthStateChange(cb) {
        authChanged = cb;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  };
  const saved = {
    fetch: globalThis.fetch,
    window: globalThis.window,
    storage: globalThis.localStorage,
  };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.window = {
    location: {
      assign(url) {
        assigned = url;
      },
    },
  };
  globalThis.fetch = async (path) =>
    path === "/api/market/products"
      ? { ok: true, json: async () => ({ products: [] }) }
      : new Promise((resolve) => {
          checkoutRequests++;
          complete = () =>
            resolve({
              ok: true,
              json: async () => ({
                checkoutUrl: "https://pay.flitt.com/checkout/A",
              }),
            });
        });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  let cleanup;
  try {
    const Component = sourceModule("components/marketplace.tsx", {
      react,
      "@/components/site-copy-provider": { useSiteCopyText: () => "Add to cart" },
      "@/lib/supabase-browser": { getSupabaseBrowserClient: () => client },
      "@/lib/use-web-account-cart": { useWebAccountCart: () => ({ rows: [], revision: 1, working: false, problem: "" }) },
    }).default;
    const render = () => {
      cursor = 0;
      return Component({ lang: "en" });
    };
    render();
    cleanup = effects.at(-1)();
    await tick();
    states[3] = [{ product: { id: "test", price_tetri: 499 }, quantity: 1 }];
    states[4] = "Recipient A";
    states[5] = "Address A";
    states[7] = true;
    states[11] = "555010101";
    function pay(node) {
      if (!node || typeof node !== "object") return null;
      if (node.props?.className === "market-pay-button") return node;
      return [node.props?.children].flat(Infinity).map(pay).find(Boolean);
    }
    const startCheckout = pay(render()).props.onClick;
    startCheckout();
    startCheckout();
    await tick();
    assert.equal(typeof complete, "function");
    assert.equal(checkoutRequests, 1, "rapid double presses must not create two payment requests");
    account = "B";
    authChanged("SIGNED_IN", { user: { id: account } });
    account = "A";
    authChanged("SIGNED_IN", { user: { id: account } });
    complete();
    await tick();
    assert.equal(assigned, null);
    assert.equal(states[4], "");
    assert.equal(states[5], "");
    assert.equal(states[8], false);
  } finally {
    cleanup?.();
    globalThis.fetch = saved.fetch;
    globalThis.window = saved.window;
    globalThis.localStorage = saved.storage;
  }
});
