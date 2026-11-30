"use client";

import { useEffect } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { cartKey } from "@/mobile/src/market-model.mjs";
import { applyCartPayment, cartOrderPath, cartStateKey, decodeCart, matchingCartOrder, pendingCartOrders } from "@/mobile/src/cart-payments.mjs";

type CartState = ReturnType<typeof decodeCart>;
const cartChanged = "tuta-cart-changed";
let memory: CartState | undefined;

export function readBrowserCart() {
  if (memory) return memory;
  try { return decodeCart(localStorage.getItem(cartStateKey) ?? localStorage.getItem(cartKey)); }
  catch { return decodeCart(null); }
}

export function updateBrowserCart(update: (current: CartState) => CartState) {
  const current = readBrowserCart();
  const next = update(current);
  if (next === current) return;
  try { localStorage.setItem(cartStateKey, JSON.stringify(next)); memory = undefined; }
  catch { memory = next; }
  window.dispatchEvent(new Event(cartChanged));
}

export function subscribeBrowserCart(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === cartStateKey || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(cartChanged, listener);
  window.addEventListener("pageshow", listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(cartChanged, listener);
    window.removeEventListener("pageshow", listener);
  };
}

export function useBrowserCartPayments(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (checking || controller.signal.aborted || document.hidden || !readBrowserCart().pending.length) return;
      checking = true;
      try {
        const client = getSupabaseBrowserClient();
        const { data: { session } } = await client.auth.getSession();
        if (!session || session.user.is_anonymous || controller.signal.aborted) return;
        const ownerId = session.user.id;
        const orders = pendingCartOrders(readBrowserCart(), ownerId);
        await Promise.allSettled(orders.map(async orderId => {
          const response = await fetch(cartOrderPath(orderId), {
            headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store", signal: controller.signal,
          });
          if (!response.ok) return;
          const order = matchingCartOrder(await response.json(), orderId);
          if (!order) return;
          const { data: { session: current } } = await client.auth.getSession();
          if (!controller.signal.aborted && current?.user.id === ownerId) {
            updateBrowserCart(state => applyCartPayment(state, ownerId, order));
          }
        }));
      } catch { /* Try again on the next visible check. */ }
      finally { checking = false; }
    }
    void check();
    const timer = window.setInterval(check, 5000);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [enabled]);
}
