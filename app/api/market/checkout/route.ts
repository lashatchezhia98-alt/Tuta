import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { bearerToken, createFlittCheckout, flittCheckoutUrl, flittEnvironment, FLITT_TEST_MERCHANT_ID, readFlittOrderStatus } from "@/lib/flitt";
import { ApiError, checked, failure, requireFeature, requireUser } from "@/lib/platform-server";
import { flittReturnUrl } from "@/lib/flitt-return";
import { marketDeliveryFee } from "@/lib/market-delivery-fee";
import { attachAccountCartOrder, cartChangedMessage } from "@/lib/account-market-cart";

export const dynamic = "force-dynamic";

const activeStatuses = ["pending", "created", "processing"];
const lifetime = 900;
const totalChanged = "შეკვეთის ჯამი შეიცვალა. გადაამოწმე თანხა და თავიდან დაადასტურე. / Order total changed. Review the amount and try again.";
const pendingMessage = "ამ კალათაზე გადახდა უკვე მიმდინარეობს. სტატუსი შეამოწმე „ჩემს შეკვეთებში“. / Checkout is already in progress. Check My orders.";

function checkoutResponse(checkoutUrl: string, orderId: string) {
  return NextResponse.json({ checkoutUrl, orderId, testMode: true }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  try {
    const clients = flittEnvironment();
    if (!clients) throw new ApiError(503, "სატესტო გადახდის სერვისი ჯერ არ არის გამართული.");
    const token = bearerToken(request);
    if (!token) throw new ApiError(401, "შეკვეთის გასაფორმებლად შედი ანგარიშში.");
    const { user } = await requireUser(request);
    const deliveryFeeTetri = marketDeliveryFee(await requireFeature(clients.admin, "market"));
    let body: Record<string, unknown>;
    try {
      body = await request.json() as Record<string, unknown>;
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    } catch { throw new ApiError(400, "შეკვეთის მონაცემები არასწორია."); }
    const cartRevision = body.cartRevision;
    if (cartRevision !== undefined && (typeof cartRevision !== "number" || !Number.isSafeInteger(cartRevision) || cartRevision < 1))
      throw new ApiError(409, cartChangedMessage);
    const recipient = typeof body.recipientName === "string" ? body.recipientName.trim() : "";
    const phone = typeof body.recipientPhone === "string" && body.recipientPhone.length <= 32 ? body.recipientPhone.replace(/[\s()-]/g, "") : "";
    const address = typeof body.address === "string" ? body.address.trim() : "";
    const lat = body.latitude === null || body.latitude === undefined ? null : Number(body.latitude);
    const lon = body.longitude === null || body.longitude === undefined ? null : Number(body.longitude);
    const lineItems = body.items;
    if (recipient.length < 2 || recipient.length > 120 || address.length < 5 || address.length > 500 || !Array.isArray(lineItems) || lineItems.length < 1 || lineItems.length > 20 || ((lat === null) !== (lon === null)) || (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon! < -180 || lon! > 180))) throw new ApiError(400, "შეავსე მიმღების სახელი, მისამართი და კალათა.");
    const requested = new Map<string, number>();
    for (const item of lineItems) {
      if (!item || typeof item !== "object" || !("productId" in item) || typeof item.productId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.productId) || !("quantity" in item) || !Number.isInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 20) throw new ApiError(400, "კალათის პროდუქტი ან რაოდენობა არასწორია.");
      const id = item.productId.toLowerCase();
      requested.set(id, (requested.get(id) || 0) + Number(item.quantity));
      if(requested.get(id)!>20)throw new ApiError(400,"ერთი პროდუქტის მაქსიმალური რაოდენობაა 20.");
    }
    if (!/^\+?[0-9]{7,15}$/.test(phone)) throw new ApiError(400, "მიუთითე მიმღების სწორი ტელეფონის ნომერი.");
    if ((body.deliveryFeeTetri ?? 0) !== deliveryFeeTetri) return NextResponse.json({
      error: "მიტანის საფასური შეიცვალა. გადაამოწმე ჯამი და თავიდან დაადასტურე. / Delivery fee changed. Review the total and try again.",
      deliveryFeeTetri,
    }, { status: 409 });
    const fingerprint = createHash("sha256").update(JSON.stringify([
      [...requested.entries()].sort(([a], [b]) => a.localeCompare(b)), recipient, phone, address, lat, lon,
    ])).digest("hex");
    const findActive = async () => checked(await clients.admin.from("market_orders")
      .select("order_id,checkout_url,status,created_at,total_tetri,delivery_fee_tetri,account_cart")
      .eq("user_id", user.id).eq("checkout_fingerprint", fingerprint).in("status", activeStatuses).maybeSingle());
    const resume = async (existing: NonNullable<Awaited<ReturnType<typeof findActive>>>) => {
      const age = Date.now() - Date.parse(existing.created_at);
      const url = flittCheckoutUrl(existing.checkout_url);
      if (url && existing.status !== "processing" && age < lifetime * 1000) {
        if (existing.delivery_fee_tetri !== deliveryFeeTetri ||
            (body.expectedTotalTetri !== undefined && body.expectedTotalTetri !== existing.total_tetri) ||
            (cartRevision !== undefined && !existing.account_cart))
          throw new ApiError(409, pendingMessage);
        return checkoutResponse(url, existing.order_id);
      }
      // Never unlock a possibly payable order based only on its age or a
      // failed provider request. Reconcile old attempts using Flitt's status.
      if (age >= (url ? lifetime * 1000 : 120_000)) {
        const payment = await readFlittOrderStatus(existing.order_id, existing.total_tetri).catch(() => null);
        if (payment === "missing" && !existing.checkout_url && existing.status === "pending") {
          checked(await clients.admin.from("market_orders").update({ status: "declined", updated_at: new Date().toISOString() })
            .eq("order_id", existing.order_id).eq("status", "pending").is("checkout_url", null));
          throw new ApiError(409, "წინა გადახდის ბმული აღარ მოქმედებს. სცადე ხელახლა. / The previous checkout is no longer active. Try again.");
        }
        if (payment && payment !== "missing" && !payment.parent && ["approved", "declined", "expired", "reversed"].includes(payment.status)) {
          const applied = checked(await clients.admin.rpc("apply_flitt_market_payment", {
            p_order_id: existing.order_id, p_payment_id: payment.paymentId, p_status: payment.status, p_amount: existing.total_tetri,
          }));
          if (applied) throw new ApiError(409, "წინა გადახდის სტატუსი განახლდა. გადაამოწმე „ჩემი შეკვეთები“. / The payment status was updated. Check My orders.");
        }
      }
      throw new ApiError(409, pendingMessage);
    };
    const existing = await findActive();
    if (existing) return await resume(existing);
    const products = checked(await clients.admin.from("market_products").select("id,name,price_tetri,is_active,stock_quantity").in("id", [...requested.keys()])) ?? [];
    if (products.length !== requested.size || products.some(product => !product.is_active ||
        (product.stock_quantity !== null && product.stock_quantity < requested.get(product.id)!))) {
      const reservedByAnotherRequest = await findActive();
      if (reservedByAnotherRequest) return await resume(reservedByAnotherRequest);
      throw new ApiError(409, "ერთ-ერთი პროდუქტის მარაგი საკმარისი აღარ არის. განაახლე კალათა.");
    }
    const snapshot = products.map(product => ({ productId: product.id, name: product.name, price_tetri: product.price_tetri, quantity: requested.get(product.id)! }));
    const total = snapshot.reduce((sum, item) => sum + item.price_tetri * item.quantity, deliveryFeeTetri);
    if (!Number.isSafeInteger(total) || total < 1 || total > 100_000_000) throw new ApiError(400, "შეკვეთის ჯამი არასწორია.");
    if (body.expectedTotalTetri !== undefined &&
        (!Number.isSafeInteger(body.expectedTotalTetri) || body.expectedTotalTetri !== total))
      throw new ApiError(409, totalChanged);
    const orderId = `tuta-market-${crypto.randomUUID()}`;
    const order = await clients.admin.from("market_orders").insert({ order_id: orderId, user_id: user.id, checkout_fingerprint: fingerprint, items: snapshot, total_tetri: total, delivery_fee_tetri: deliveryFeeTetri, recipient_name: recipient, recipient_phone: phone, address, latitude: lat, longitude: lon, status: "pending", mode: "test", ...(cartRevision !== undefined ? { account_cart: true } : {}) });
    if (order.error?.code === "23505" || order.error?.code === "P0001") {
      // A competing insert can reach the stock trigger before the unique index.
      const duplicate = await findActive();
      if (duplicate) return await resume(duplicate);
      if (order.error.code === "P0001") throw new ApiError(409, "ერთ-ერთი პროდუქტის მარაგი შეიცვალა. განაახლე კალათა.");
      throw new ApiError(409, pendingMessage);
    }
    checked(order);
    const releaseUnopenedOrder = () => clients.admin.from("market_orders").update({ status: "declined", updated_at: new Date().toISOString() })
      .eq("order_id", orderId).eq("status", "pending").is("checkout_url", null);
    if (typeof cartRevision === "number") {
      try {
        if (!await attachAccountCartOrder(clients.admin, user.id, orderId, cartRevision, snapshot.map(item => ({ id: item.productId, quantity: item.quantity }))))
          throw new ApiError(409, cartChangedMessage);
      } catch (error) {
        await releaseUnopenedOrder();
        throw error;
      }
    }
    const origin = new URL(request.url).origin;
    const params: Record<string, unknown> = {
      order_id: orderId, merchant_id: FLITT_TEST_MERCHANT_ID, order_desc: `Tuta market order (${snapshot.length} items)`, amount: total, currency: "GEL", response_url: flittReturnUrl(origin, "market", orderId, body.returnTo === "app"), server_callback_url: `${origin}/api/payments/flitt/callback`, lang: "ka", lifetime, merchant_data: JSON.stringify({ type: "market-order", mode: "test" }),
    };
    const checkoutUrl = await createFlittCheckout(params).catch(() => null);
    if (!checkoutUrl) {
      await releaseUnopenedOrder();
      throw new ApiError(502, "სატესტო გადახდის ბმული ვერ შეიქმნა. სცადე მოგვიანებით.");
    }
    const saved = checked(await clients.admin.from("market_orders").update({ checkout_url: checkoutUrl })
      .eq("order_id", orderId).in("status", ["pending", "created"]).select("order_id").maybeSingle());
    if (!saved) throw new ApiError(409, pendingMessage);
    return checkoutResponse(checkoutUrl, orderId);
  } catch (error) { return failure(error); }
}
