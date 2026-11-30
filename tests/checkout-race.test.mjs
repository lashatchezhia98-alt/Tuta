import test from "node:test";
import assert from "node:assert/strict";
import { sourceModule } from "./source-loader.mjs";
import { createHash } from "node:crypto";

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
      return { insert: async (order) => { orders.push({ table, ...order }); return {}; }, update: () => updated };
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
    assert.equal(table, "market_products", "an invalid request must not create an order");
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
