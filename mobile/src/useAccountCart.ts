import { useCallback, useEffect, useRef, useState } from "react";
import type { decodeCart } from "./cart-payments.mjs";

type GuestCart = ReturnType<typeof decodeCart>;
type Rows = GuestCart["rows"];
type Snapshot = { rows: Rows; revision: number };
type Action = { id: string; kind: "change"; productId: string; delta: number } | { id: string; kind: "merge"; guest: GuestCart };
type Request = (userId: string, signal: AbortSignal, action?: Action) => Promise<Snapshot>;
type Bridge = { request: Request; readGuest: () => GuestCart; consumeGuest: (guest: GuestCart) => void | Promise<void> };
type View = Snapshot & { userId: string; working: boolean; problem: string };
const empty: Rows = [];
const connectionError = "კალათა ვერ დასინქრონდა. სცადე ხელახლა. / Cart could not sync. Try again.";

// A receipt is a correlation identifier, not an authentication credential.
function receipt() {
  try { const id = globalThis.crypto?.randomUUID?.(); if (id) return id; }
  catch { /* Some native runtimes do not expose a working browser Crypto API. */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function createCartSession(userId: string, bridge: Bridge, publish: (view: View) => void) {
  const controller = new AbortController();
  let view: View = { userId, rows: empty, revision: -1, working: false, problem: "" };
  let merge: Extract<Action, { kind: "merge" }> | undefined;
  let booted = false;
  let waiting = 0;
  let queue = Promise.resolve();
  const alive = () => !controller.signal.aborted;
  function show(next: Partial<View>) {
    if (alive()) publish(view = { ...view, ...next });
  }
  async function request(action?: Action) {
    const result = await bridge.request(userId, controller.signal, action);
    if (!Array.isArray(result?.rows) || !Number.isSafeInteger(result.revision) || result.revision < 0) throw new Error(connectionError);
    if (result.revision >= view.revision) show(result);
  }
  async function send(action: Action) {
    // Server records the action receipt before returning; a lost reply is safe to retry.
    try { await request(action); }
    catch (error) { if (!alive()) throw error; await request(action); }
  }
  function enqueue(task: () => Promise<void>, indicateWork = true) {
    if (!alive()) return Promise.resolve();
    waiting++;
    if (indicateWork) show({ working: true });
    queue = queue.then(async () => {
      if (alive()) await task();
    }).catch(error => {
      show({ problem: error instanceof Error ? error.message : connectionError });
    }).finally(() => {
      waiting--;
      if (!waiting) show({ working: false });
    });
    return queue;
  }
  function refresh() {
    if (waiting || !alive()) return queue;
    return enqueue(async () => {
      await request();
      if (!booted && alive()) {
        const guest = bridge.readGuest();
        if (guest.rows.length && !guest.pending.some(order => order.ownerId !== userId)) {
          if (!merge || JSON.stringify(merge.guest) !== JSON.stringify(guest)) merge = { id: receipt(), kind: "merge", guest };
          await send(merge);
          if (alive()) await bridge.consumeGuest(merge.guest);
          merge = undefined;
        }
        booted = true;
      }
      show({ problem: "" });
    }, !booted);
  }
  function change(productId: string, delta: number) {
    if (view.revision < 0 || waiting > 20) return Promise.resolve();
    const action: Action = { id: receipt(), kind: "change", productId, delta };
    return enqueue(async () => {
      try {
        await send(action);
        show({ problem: "" });
      } catch (error) {
        if (alive()) await request().catch(() => {});
        throw error;
      }
    });
  }
  return { refresh, change, stop: () => controller.abort() };
}

export function useAccountCart(userId: string | null | undefined, bridge: Bridge, guestReady = true) {
  const [view, setView] = useState<View>();
  const active = useRef<{ userId: string; session: ReturnType<typeof createCartSession> } | null>(null);
  useEffect(() => {
    if (!userId || !guestReady) return;
    let current = true;
    const session = createCartSession(userId, bridge, next => { if (current) setView(next); });
    active.current = { userId, session };
    // Defer the first publish until after the effect's initial commit.
    queueMicrotask(() => { if (current) void session.refresh(); });
    return () => { current = false; session.stop(); active.current = null; };
  }, [userId, bridge, guestReady]);
  const refresh = useCallback(() => {
    const current = active.current;
    return current && current.userId === userId ? current.session.refresh() : Promise.resolve();
  }, [userId]);
  const change = useCallback((productId: string, delta: number) => {
    const current = active.current;
    return current && current.userId === userId ? current.session.change(productId, delta) : Promise.resolve();
  }, [userId]);
  const display = userId && view?.userId === userId ? view : undefined;
  return { rows: display?.rows ?? empty, revision: display?.revision ?? -1, working: display?.working ?? Boolean(userId), problem: display?.problem ?? "", refresh, change };
}
