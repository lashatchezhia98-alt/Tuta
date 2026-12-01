"use client";

import { useEffect } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { readBrowserCart, updateBrowserCart } from "@/lib/browser-cart";
import { decodeCart } from "@/mobile/src/cart-payments.mjs";
import { useAccountCart } from "@/mobile/src/useAccountCart";

const bridge: Parameters<typeof useAccountCart>[1] = {
  readGuest: readBrowserCart,
  consumeGuest: guest => updateBrowserCart(current => JSON.stringify(current) === JSON.stringify(guest) ? decodeCart(null) : current),
  async request(owner, signal, action) {
    const auth = getSupabaseBrowserClient().auth;
    const session = (await auth.getSession()).data.session;
    if (!session || session.user.is_anonymous || session.user.id !== owner || signal.aborted) throw new Error("ანგარიში შეიცვალა / Account changed");
    const response = await fetch("/api/market/cart", {
      method: action ? "POST" : "GET", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      headers: { Authorization: `Bearer ${session.access_token}`, ...(action ? { "Content-Type": "application/json" } : {}) },
      ...(action ? { body: JSON.stringify(action) } : {}),
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error ?? "კალათა ვერ ჩაიტვირთა / Could not load the cart");
    if ((await auth.getSession()).data.session?.user.id !== owner || signal.aborted) throw new Error("ანგარიში შეიცვალა / Account changed");
    return value;
  },
};

export function useWebAccountCart(owner?: string | null) {
  const cart = useAccountCart(owner, bridge);
  const { refresh } = cart;
  useEffect(() => {
    if (!owner) return;
    const sync = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(sync, 5000);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [owner, refresh]);
  return cart;
}
