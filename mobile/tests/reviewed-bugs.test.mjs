import test from "node:test";
import assert from "node:assert/strict";
import { sourceModule } from "../../tests/source-loader.mjs";

function* elements(value) {
  if (Array.isArray(value)) {
    for (const child of value) yield* elements(child);
  } else if (value?.props) {
    yield value;
    yield* elements(value.props.children);
  }
}

const settle = async () => { await Promise.resolve(); await Promise.resolve(); };

test("the native market has an order shortcut and one cart dock with the sum of quantities", () => {
  const actions = [];
  const cart = { rows: [{ id: "a", quantity: 2 }, { id: "b", quantity: 1 }] };
  const { MarketScreen, MarketCartDock } = sourceModule("mobile/src/MarketScreens.tsx", {
    react: { createContext: () => ({}), useContext: () => cart, useState: value => [value, () => {}] },
    "react-native": { View: "RNView", Pressable: "Pressable" },
    "@react-native-async-storage/async-storage": {}, "expo-location": {},
    "./ui": { T: "RNText", CTA: "CTA", Chip: "Chip", C: {}, s: {} },
    "./api": {}, "./open-payment-checkout": {}, "./ServiceScreens": { ResourceStatus: "ResourceStatus" },
    "./useResource": { useResource: () => ({ data: { products: [] } }) },
  });
  const page = [...elements(MarketScreen({ lang: "en", onNavigate: tab => actions.push(tab) }))];
  page.find(node => node.type === "Chip" && node.props.label === "My orders").props.onPress();
  const dock = () => MarketCartDock({ lang: "en", onOpen: () => actions.push("cart") });
  const open = [...elements(dock())].find(node => node.type === "Pressable");
  assert.equal(open.props.accessibilityLabel, "Cart, 3 items");
  open.props.onPress();
  assert.deepEqual(actions, ["orders", "cart"]);
  cart.rows = [];
  assert.equal(dock(), null);
});

test("chat publishes slow responses, refreshes after sending, and ignores a previous conversation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const state = [];
  const requests = [];
  let cleanup;
  const { useChatMessages } = sourceModule("mobile/src/useChatMessages.ts", {
    react: {
      useState(initial) {
        const index = state.push(initial) - 1;
        const set = value => { state[index] = typeof value === "function" ? value(state[index]) : value; };
        return [initial, set];
      },
      useRef: current => ({ current }),
      useCallback: callback => callback,
      useEffect(effect) { cleanup = effect(); },
    },
  });
  const chat = useChatMessages("member:thread", signal => new Promise(resolve => requests.push({ signal, resolve })));
  t.after(() => cleanup?.());
  const at = new Date().toISOString();
  const page = id => ({ serverNow: at, messages: [{ id, created_at: at, sender_id: "other", body: "Synthetic" }] });
  t.mock.timers.tick(0);
  t.mock.timers.tick(3000);
  assert.equal(requests.length, 1, "a polling tick must not invalidate an outstanding request");
  requests[0].resolve(page("slow"));
  await settle();
  assert.equal(state[0]?.messages[0]?.id, "slow");
  assert.equal(state[2], false);

  t.mock.timers.tick(2000);
  assert.equal(requests.length, 2);
  const manual = chat.refresh();
  assert.equal(requests[1].signal.aborted, true);
  requests[2].resolve(page("after-send"));
  await manual;
  requests[1].resolve(page("stale-poll"));
  await settle();
  assert.equal(state[0]?.messages[0]?.id, "after-send");

  t.mock.timers.tick(2500);
  cleanup();
  cleanup = undefined;
  assert.equal(requests[3].signal.aborted, true);
  requests[3].resolve(page("old-conversation"));
  await settle();
  assert.equal(state[0]?.messages[0]?.id, "after-send");
});

test("a late web geolocation response cannot replace a newer pointer or keyboard pin", t => {
  const { PinMap } = sourceModule("components/marketplace.tsx", {
    react: { useState: initial => [initial, () => {}], useRef: current => ({ current }), useEffect: () => {} },
    "@/lib/supabase-browser": {},
    "@/components/site-copy-provider": {},
    "next/link": "a",
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let gps;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true, value: { geolocation: { getCurrentPosition: success => { gps = success; } } },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  });
  for (const input of ["pointer", "keyboard"]) {
    let pin;
    const tree = [...elements(PinMap({ lang: "en", hasPin: false, pin: { latitude: 41.71, longitude: 44.82 }, onChange: next => { pin = next; } }))];
    const locate = tree.find(node => node.type === "button");
    const map = tree.find(node => node.props.className === "market-map");
    locate.props.onClick();
    if (input === "pointer") map.props.onClick({ clientX: 210, clientY: 160, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }) } });
    else map.props.onKeyDown({ key: "ArrowRight", preventDefault() {} });
    const manualPin = pin;
    assert.ok(manualPin);
    const coords = { latitude: 42.26, longitude: 42.69 };
    gps({ coords });
    assert.deepEqual(pin, manualPin);
    locate.props.onClick();
    gps({ coords });
    assert.deepEqual(pin, coords, "a new intentional location request can still set the pin");
  }
});

test("mobile orders paginate only when necessary and show the focused payment’s next step", () => {
  const orders = Array.from({ length: 20 }, (_, i) => ({
    order_id: String(i), created_at: "2026-11-30T10:00:00Z", total_tetri: 100,
    status: "paid", fulfillment_status: "pending", items: [],
  }));
  let hasMore = false;
  let loadedPath;
  let status = "pending";
  const orderId = "tuta-market-12345678-1234-4234-8234-123456789abc";
  const { OrdersScreen } = sourceModule("mobile/src/MarketScreens.tsx", {
    react: { createContext: () => ({}), useState: value => [typeof value === "function" ? value() : value, () => {}], useEffect() {} },
    "react-native": { View: "RNView" },
    "@react-native-async-storage/async-storage": {}, "expo-location": {},
    "./ui": { T: "RNText", CTA: "CTA", Chip: "Chip", s: {} },
    "./api": {}, "./open-payment-checkout": {}, "./ServiceScreens": { ResourceStatus: "ResourceStatus" },
    "./useResource": { useResource: path => {
      loadedPath = path;
      const visible = path.includes("?order=") ? [{ ...orders[0], order_id: orderId, order_number: 24, status, fulfillment_status: "new" }] : orders;
      return { data: { orders: visible, hasMore: visible.length > 1 && hasMore }, loading: false };
    } },
  });
  const render = (options = {}) => [...elements(OrdersScreen({ lang: "en", onNavigate() {}, session: { user: { id: "fixture" } }, ...options }))];
  const hasNext = tree => tree.some(node => node.type === "Chip" && node.props.label === "Next");
  const last = render();
  assert.equal(hasNext(last), false);
  assert.ok(!last.some(node => node.type === "RNView" && [node.props.children].flat(Infinity).some(child => typeof child === "string")));
  hasMore = true;
  assert.equal(hasNext(render()), true);
  assert.equal(loadedPath, "/api/market/orders?page=0");
  const detail = () => render({ orderId, onAllOrders() {} });
  const returned = detail();
  const content = tree => tree.filter(node => node.type === "RNText").map(node => [node.props.children].flat(Infinity).join("")).join("\n");
  assert.equal(loadedPath, `/api/market/orders?order=${orderId}`);
  assert.ok(returned.some(node => node.type === "Chip" && node.props.label === "All orders"));
  assert.match(content(returned), /Order #24.*\n.*Total: 1\.00 ₾/);
  assert.match(content(returned), /Don’t pay for this order again/);
  assert.doesNotMatch(content(returned), /Payment is confirmed/);
  status = "approved";
  assert.match(content(detail()), /Payment is confirmed/);
});
