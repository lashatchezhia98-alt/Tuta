"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SiteCopyText } from "@/components/site-copy-provider";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { useBrowserCartPayments } from "@/lib/browser-cart";
import { canFulfill, fulfillmentStates, fulfillmentLabels, isPaymentUnconfirmed, orderPaymentNextStep, orderStatusPollLimitMs, orderStatusPollMs, paymentLabels, paymentTone, type MarketOrder } from "@/lib/market-orders";
import { marketOrderDetailsPath } from "@/mobile/src/payment-return.mjs";

export default function MarketOrders({ lang, admin = false, orderId, returned = false }: {
  lang: "ka" | "en"; admin?: boolean; orderId?: string; returned?: boolean;
}) {
  useBrowserCartPayments(!admin);
  const ka = lang === "ka";
  const t = (georgian: string, english: string) => ka ? georgian : english;
  const focusedOrder = admin ? undefined : orderId;
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const [openedAt] = useState(Date.now);
  const [orders, setOrders] = useState<MarketOrder[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const load = useCallback(async () => {
    if (inFlight.current === generation.current) return;
    const current = ++generation.current;
    inFlight.current = current;
    try {
      const headers: Record<string, string> = {};
      if (!admin) {
        const { data: { session } } = await getSupabaseBrowserClient().auth.getSession();
        if (!session || session.user.is_anonymous) {
          if (current === generation.current) { setOrders([]); setNeedsLogin(true); }
          return;
        }
        headers.Authorization = "Bearer " + session.access_token;
      }
      const params = new URLSearchParams(focusedOrder ? { order: focusedOrder } : { page: String(page) });
      const response = await fetch((admin ? "/api/admin/market/orders" : "/api/market/orders") + "?" + params, { headers, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw Error(body.error || (ka ? "შეკვეთები ვერ ჩაიტვირთა." : "Could not load your orders."));
      if (current === generation.current) {
        setOrders(body.orders); setHasMore(body.hasMore); setNeedsLogin(false); setMessage("");
      }
    } catch (error) {
      if (current === generation.current) setMessage(error instanceof Error ? error.message : (ka ? "შეკვეთები ვერ ჩაიტვირთა." : "Could not load your orders."));
    } finally {
      if (inFlight.current === current) inFlight.current = null;
      if (current === generation.current) setLoading(false);
    }
  }, [admin, focusedOrder, ka, page]);

  useEffect(() => {
    let initial = window.setTimeout(() => { setLoading(true); void load(); }, 0);
    let unsubscribe = () => {};
    if (!admin) try {
      const { data: { subscription } } = getSupabaseBrowserClient().auth.onAuthStateChange(event => {
        if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") return;
        invalidate();
        setOrders([]); setMessage(""); setLoading(true);
        window.clearTimeout(initial);
        initial = window.setTimeout(() => void load(), 0);
      });
      unsubscribe = () => subscription.unsubscribe();
    } catch { /* The load reports connection failures. */ }
    return () => { invalidate(); window.clearTimeout(initial); unsubscribe(); };
  }, [admin, invalidate, load]);

  const checking = Boolean(focusedOrder && returned && !needsLogin && (!orders[0] || isPaymentUnconfirmed(orders[0].status)));
  useEffect(() => {
    if (!checking) return;
    const remaining = orderStatusPollLimitMs - (Date.now() - openedAt);
    if (remaining <= 0) return;
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, orderStatusPollMs);
    const stop = window.setTimeout(() => window.clearInterval(timer), remaining);
    return () => { window.clearInterval(timer); window.clearTimeout(stop); };
  }, [checking, load, openedAt]);

  async function update(order: MarketOrder, next: string) {
    if (!confirm(t("შეიცვალოს მიწოდების სტატუსი? ეს გადახდას ან თანხის დაბრუნებას არ ასრულებს.", "Change fulfillment status? This does not charge or refund a payment."))) return;
    setBusy(true);
    try {
      const response = await fetch("/api/admin/market/orders", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: order.order_id, next }) });
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      // Invalidate any earlier refresh so it cannot overwrite the new state.
      invalidate();
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : t("ვერ შეინახა.", "Could not save.")); }
    finally { setBusy(false); }
  }

  async function copyCourier(order: MarketOrder) {
    const pin = mapUrl(order);
    const fields = ["#" + (order.order_number ?? order.order_id), order.recipient_name, order.recipient_phone, order.address, pin];
    try { await navigator.clipboard.writeText(fields.filter(Boolean).join("\n")); setMessage(t("კურიერის მონაცემები დაკოპირდა.", "Courier details copied.")); }
    catch { setMessage(t("კოპირება ვერ მოხერხდა.", "Unable to copy.")); }
  }

  const detailPath = marketOrderDetailsPath(focusedOrder) + (focusedOrder && returned ? "&payment=returned" : "");
  return <section className="workspace-card order-history">
    <h2>{admin ? t("შეკვეთების მართვა", "Manage orders")
      : focusedOrder ? t("შეკვეთის დეტალები", "Order details") : <SiteCopyText id="orders.title" lang={lang}/>}</h2>
    {admin ? <p>{t("სატესტო შეკვეთები. გადახდისა და მიწოდების სტატუსები განცალკევებულია.", "Test orders. Payment and delivery status are separate.")}</p>
      : !focusedOrder && <p><SiteCopyText id="orders.intro" lang={lang}/></p>}
    <div className="workspace-row">
      {!needsLogin && <button type="button" disabled={busy || loading} onClick={() => void load()}>{t("სტატუსის განახლება", "Refresh status")}</button>}
      {focusedOrder && <Link href="/market/orders">{t("ყველა შეკვეთა", "All orders")}</Link>}
    </div>
    {message && <p role="alert">{message}</p>}
    {loading && !orders.length ? <p role="status">{t("იტვირთება…", "Loading…")}</p>
      : needsLogin ? <p><Link href={"/login?next=" + encodeURIComponent(detailPath)}>{t("შედი შეკვეთების სანახავად", "Sign in to see orders")}</Link></p>
      : !orders.length ? <p>{focusedOrder
        ? t("შეკვეთა ამ ანგარიშზე ვერ მოიძებნა. თუ ახლახან დაბრუნდი გადახდიდან, გადაამოწმე ანგარიში და განაახლე სტატუსი.", "This order was not found for this account. If you just returned from checkout, check your account and refresh the status.")
        : t("შეკვეთები ჯერ არ გაქვს.", "No orders yet.")}</p>
      : orders.map(order => {
        const pin = mapUrl(order);
        const title = order.order_number != null ? t("შეკვეთა", "Order") + " #" + order.order_number : order.order_id;
        return <article className="order-card" key={order.order_id}>
          <h3>{!admin && !focusedOrder ? <Link href={marketOrderDetailsPath(order.order_id)}>{title}</Link> : title}</h3>
          <p>{new Date(order.created_at).toLocaleString(ka ? "ka-GE" : "en-GB")} · {t("ჯამი", "Total")}: {(order.total_tetri / 100).toFixed(2)} ₾</p>
          <div className="order-statuses">
            <p role="status" className={"order-payment-tag is-" + paymentTone(order.status)}><strong>{t("გადახდა", "Payment")}:</strong> {paymentLabels[order.status]?.[ka ? 0 : 1] || paymentLabels.pending[ka ? 0 : 1]}</p>
            <p><strong>{t("მიწოდება", "Delivery")}:</strong> {fulfillmentLabels[order.fulfillment_status]?.[ka ? 0 : 1] || order.fulfillment_status}</p>
          </div>
          {focusedOrder && <p className="order-next-step" role="status">{orderPaymentNextStep(order.status, order.fulfillment_status, ka)}</p>}
          {focusedOrder && order.mode === "test" && <small>{t("სატესტო შეკვეთა", "Test order")}</small>}
          <ul>{order.items.map((item, i) => <li key={i}>{item.name} × {item.quantity} · {(item.price_tetri * item.quantity / 100).toFixed(2)} ₾</li>)}</ul>
          <p>{order.recipient_name} · {order.address}</p>
          {admin && <details>
            <summary>{t("კურიერის დეტალები", "Courier details")}</summary>
            <p>{t("მიმღები", "Recipient")}: {order.recipient_name}</p>
            <p>{t("ტელეფონი", "Phone")}: {order.recipient_phone ? <a href={"tel:" + order.recipient_phone}>{order.recipient_phone}</a> : "—"}</p>
            <p>{t("მისამართი", "Address")}: {order.address}</p>
            <p>{t("მიტანის საკომისიო", "Delivery fee")}: {((order.delivery_fee_tetri ?? 0) / 100).toFixed(2)} ₾</p>
            <button type="button" onClick={() => void copyCourier(order)}>{t("კურიერის მონაცემების კოპირება", "Copy courier details")}</button>
          </details>}
          {pin && <a href={pin} target="_blank" rel="noreferrer"><SiteCopyText id="orders.pin" lang={lang}/></a>}
          {admin && <div className="order-actions">
            {fulfillmentStates.filter(next => canFulfill(order.fulfillment_status, next, order.status)).map(next =>
              <button key={next} type="button" disabled={busy} onClick={() => void update(order, next)}>{fulfillmentLabels[next][ka ? 0 : 1]}</button>)}
            <small>{t("გაუქმება თანხას ავტომატურად არ აბრუნებს. გადახდის დაბრუნება პროვაიდერთან ცალკე მუშავდება.", "Cancellation does not automatically refund payment. Refunds must be handled separately with the provider.")}</small>
          </div>}
        </article>;
      })}
    {!focusedOrder && !needsLogin && (page > 0 || hasMore) && <div className="order-pagination">
      <button type="button" disabled={page === 0 || busy} onClick={() => setPage(p => p - 1)}>{t("წინა", "Previous")}</button>
      <span>{page + 1}</span>
      <button type="button" disabled={!hasMore || busy} onClick={() => setPage(p => p + 1)}>{t("შემდეგი", "Next")}</button>
    </div>}
    {!admin && <Link href="/market"><SiteCopyText id="orders.back" lang={lang}/></Link>}
  </section>;
}

function mapUrl(order: MarketOrder) {
  return order.latitude !== null && order.longitude !== null
    ? "https://www.openstreetmap.org/?mlat=" + order.latitude + "&mlon=" + order.longitude + "#map=16/" + order.latitude + "/" + order.longitude : "";
}
