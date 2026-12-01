import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Image,
  AppState,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import type { Session } from "@supabase/supabase-js";
import { C, T, CTA, Chip, FieldLabel, s } from "./ui";
import { api } from "./api";
import { checkoutInApp, openPaymentCheckout } from "./open-payment-checkout";
import { useResource } from "./useResource";
import { ResourceStatus } from "./ServiceScreens";
import {
  cartKey,
  changeCart,
  project,
  unproject,
  cartStockCopy,
  cartStockIssue,
  deliveryFieldCopy,
  deliveryFieldErrors,
} from "./market-model.mjs";
import { cartOrderPath, cartStateKey, decodeCart, replaceCartRows } from "./cart-payments.mjs";
import { useAccountCart } from "./useAccountCart";
import type { Lang, Tab } from "./types";
import { fulfillmentLabels, isPaymentUnconfirmed, orderPaymentNextStep, orderStatusPollLimitMs, orderStatusPollMs, paymentLabels, paymentTone, type MarketOrder } from "./market-orders";
import { paymentReturnLink, validPaymentOrder } from "./payment-return.mjs";
import { activityTones } from "./activity.mjs";
type Row = { id: string; quantity: number };
type CartState = ReturnType<typeof decodeCart>;
type Product = {
  id: string;
  name: string;
  description: string;
  category: string;
  price_tetri: number;
  stock_quantity?: number | null;
  image_url?: string;
  image_urls?: string[];
};
type Cart = {
  rows: Row[];
  ready: boolean;
  revision: number;
  working: boolean;
  problem: string;
  refresh: () => Promise<void>;
  change: (id: string, delta: number, stockLimit?: number) => void;
};
const CartContext = createContext<Cart | null>(null);
export function CartProvider({ children, userId, active }: { children: ReactNode; userId?: string; active: boolean }) {
  const [state, setState] = useState(() => decodeCart(null)),
    [ready, setReady] = useState(false);
  const stored = useRef(state);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let alive = true;
    void AsyncStorage.getItem(cartStateKey).then(raw => raw ?? AsyncStorage.getItem(cartKey))
      .then((raw) => {
        if (alive) {
          const next = decodeCart(raw);
          stored.current = next;
          setState(next);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  const update = useCallback((change: (state: CartState) => CartState) => {
    if (!ready) return Promise.resolve();
    const next = change(stored.current);
    if (next === stored.current) return writes.current;
    stored.current = next;
    setState(next);
    writes.current = writes.current.then(() => AsyncStorage.setItem(cartStateKey, JSON.stringify(next))).catch(() => {});
    return writes.current;
  }, [ready]);
  const bridge = useMemo<Parameters<typeof useAccountCart>[1]>(() => ({
    readGuest: () => stored.current,
    consumeGuest: guest => update(current => JSON.stringify(current) === JSON.stringify(guest) ? decodeCart(null) : current),
    request: (owner, signal, body) => api("/api/market/cart", { userId: owner, signal, body }),
  }), [update]);
  const cloud = useAccountCart(userId, bridge, ready);
  const refresh = cloud.refresh;
  useEffect(() => {
    if (!userId || !active) return;
    const sync = () => { if (AppState.currentState === "active") void refresh(); };
    sync();
    const timer = setInterval(sync, 5000);
    const foreground = AppState.addEventListener("change", value => { if (value === "active") void refresh(); });
    return () => { clearInterval(timer); foreground.remove(); };
  }, [userId, active, refresh]);
  return (
    <CartContext.Provider
      value={{
        rows: userId ? cloud.rows : state.rows,
        ready: ready && (!userId || cloud.revision >= 0),
        revision: cloud.revision,
        working: cloud.working,
        problem: cloud.problem,
        refresh,
        change: (id, delta, stockLimit = 20) => {
          if (userId) { void cloud.change(id, delta); return; }
          void update(current => {
            const quantity = current.rows.find(row => row.id === id)?.quantity ?? 0;
            if (delta > 0 && quantity + delta > Math.min(20, stockLimit)) return current;
            return replaceCartRows(current, changeCart(current.rows, id, delta));
          });
        },
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
export function useCart() {
  const value = useContext(CartContext);
  if (!value) throw Error("Cart provider missing");
  return value;
}

function CartSyncStatus({ cart, ka }: { cart: Cart; ka: boolean }) {
  if (cart.problem) return <View style={s.banner}>
    <T accessibilityRole="alert">{cart.problem}</T>
    <CTA light title={ka ? "ხელახლა ცდა" : "Retry"} onPress={() => void cart.refresh()}/>
  </View>;
  return !cart.ready ? <T accessibilityLiveRegion="polite">{ka ? "კალათა სინქრონდება…" : "Syncing cart…"}</T> : null;
}
export function MarketCartDock({lang, onOpen}: {lang: Lang; onOpen: () => void}) {
  const { rows } = useCart();
  const count = rows.reduce((sum, row) => sum + row.quantity, 0);
  if (!count) return null;
  return <View style={{padding: 10, backgroundColor: C.bg, borderTopWidth: 1, borderColor: C.line}}>
    <Pressable accessibilityRole="button" accessibilityLabel={lang === "ka" ? `კალათა, ${count} პროდუქტი` : `Cart, ${count} ${count === 1 ? 'item' : 'items'}`} onPress={onOpen} style={s.cta}>
      <T weight="bold" style={{color:C.white,flex:1}}>{lang === "ka" ? "კალათა" : "Cart"}</T>
      <T accessibilityLiveRegion="polite" weight="bold" style={{backgroundColor:C.yellow,borderRadius:16,paddingHorizontal:10,paddingVertical:4}}>{count}</T>
    </Pressable>
  </View>;
}
const categories = [
  ["period-care", "პერიოდის მოვლა", "Period care"],
  ["body-care", "სხეულის მოვლა", "Body care"],
  ["nutrition", "კვება", "Nutrition"],
  ["accessories", "აქსესუარები", "Accessories"],
];
type Nav = { lang: Lang; onNavigate: (tab: Tab) => void };
const catalogQuantityButton = { minWidth: 46, alignItems: "center" as const };
function Gallery({ product }: { product: Product }) {
  const [width, setWidth] = useState(0);
  const images = product.image_urls?.length
      ? product.image_urls
      : product.image_url
        ? [product.image_url]
        : [];
  return images.length ? (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ minHeight: 200, marginBottom: 16 }}>
    {width > 0 ? <ScrollView
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={images.length > 1}
      style={{ height: 200 }}
    >
      {images.map((uri, i) => (
        <Image
          key={uri + i}
          source={{ uri }}
          accessibilityLabel={`${product.name} ${i + 1}/${images.length}`}
          style={{
            width,
            height: 200,
            backgroundColor: C.bg,
            borderRadius: 16,
          }}
          resizeMode="contain"
        />
      ))}
    </ScrollView> : null}
    </View>
  ) : (
    <View
      style={{
        height: 100,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: C.lav,
        borderRadius: 16,
        marginBottom: 16,
      }}
    >
      <T style={{ fontSize: 35 }}>✳</T>
    </View>
  );
}
export function MarketScreen({ lang, onNavigate }: Nav) {
  const ka = lang === "ka",
    resource = useResource<{ products: Product[] }>("/api/market/products"),
    cart = useCart();
  const [filter, setFilter] = useState(""),
    [notice, setNotice] = useState("");
  const quantities = new Map(cart.rows.map(row => [row.id, row.quantity]));
  return (
    <View style={s.content}>
      <T weight="display" style={s.title}>
        {ka ? "მარკეტი" : "Market"}
      </T>
      <View style={[s.topBar, { flexWrap: "wrap" }]}>
        <T accessibilityRole="header" weight="bold" style={{ fontSize: 20 }}>{ka ? "პროდუქტები" : "Products"}</T>
        <Chip label={ka ? "ჩემი შეკვეთები" : "My orders"} selected={false} onPress={() => onNavigate("orders")}/>
      </View>
      <ResourceStatus {...resource} lang={lang} />
      <CartSyncStatus cart={cart} ka={ka}/>
      <View style={[s.wrap, { marginBottom: 18 }]}>
        <Chip
          selected={!filter}
          label={ka ? "ყველა" : "All"}
          onPress={() => setFilter("")}
        />
        {categories.map(([id, a, b]) => (
          <Chip
            key={id}
            selected={filter === id}
            label={ka ? a : b}
            onPress={() => setFilter(id)}
          />
        ))}
      </View>
      {Boolean(notice) && <T accessibilityLiveRegion="polite">{notice}</T>}
      {resource.data?.products
        .filter((p) => !filter || p.category === filter)
        .map((p) => {
          const quantity = quantities.get(p.id) ?? 0;
          const stockLimit = p.stock_quantity ?? 20;
          const canAdd = cart.ready && quantity < Math.min(20, stockLimit);
          const add = () => {
            if (!canAdd || (!quantity && cart.rows.length >= 20)) return;
            cart.change(p.id, 1, stockLimit);
            setNotice(ka ? "დაემატა კალათაში" : "Added to cart");
          };
          const removeLabel = quantity === 1
            ? (ka ? "კალათიდან ამოღება" : "Remove from cart")
            : (ka ? "რაოდენობის შემცირება" : "Decrease quantity");
          return (
          <View key={p.id} style={s.card}>
            <Gallery product={p} />
            <T weight="bold" style={{ fontSize: 21 }}>
              {p.name}
            </T>
            <T style={[s.muted, { marginVertical: 10 }]}>{p.description}</T>
            <T weight="bold" style={{ fontSize: 22, marginBottom: 16 }}>
              {(p.price_tetri / 100).toFixed(2)} ₾
            </T>
            {quantity > 0 ? (
              <View style={s.row}>
                <Pressable accessibilityRole="button" accessibilityLabel={`${removeLabel}: ${p.name}`}
                  disabled={!cart.ready} style={[s.chip, catalogQuantityButton]}
                  onPress={() => {
                    if (!cart.ready) return;
                    cart.change(p.id, -1);
                    setNotice(quantity === 1 ? (ka ? "ამოღებულია კალათიდან" : "Removed from cart") : "");
                  }}>
                  <T weight="bold" style={{ fontSize: 20 }}>−</T>
                </Pressable>
                <T weight="bold" accessibilityLiveRegion="polite" style={{ textAlign: "center", minWidth: 32 }}>{quantity}</T>
                <Pressable accessibilityRole="button" accessibilityLabel={`${ka ? "რაოდენობის გაზრდა" : "Increase quantity"}: ${p.name}`}
                  accessibilityState={{ disabled: !canAdd }} disabled={!canAdd}
                  style={[s.chip, catalogQuantityButton, !canAdd && { opacity: 0.45 }]} onPress={add}>
                  <T weight="bold" style={{ fontSize: 20 }}>+</T>
                </Pressable>
                {p.stock_quantity === 0 ? <T style={[s.muted, { flex: 1 }]}>{ka ? "მარაგში არ არის" : "Out of stock"}</T> : null}
              </View>
            ) : (
              <CTA disabled={!canAdd || cart.rows.length >= 20}
                title={p.stock_quantity === 0 ? (ka ? "მარაგში არ არის" : "Out of stock") : (ka ? "კალათაში დამატება" : "Add to cart")}
                onPress={add}/>
            )}
          </View>
          );
        })}
      {resource.data && !resource.data.products.length && (
        <View style={s.card}>
          <T>
            {ka
              ? "მარკეტი ჯერ ცარიელია. პროდუქტები გამოჩნდება ადმინისტრატორის მიერ დამატების შემდეგ."
              : "The market is empty. Products appear once added by the administrator."}
          </T>
        </View>
      )}
    </View>
  );
}
type Pin = { latitude: number; longitude: number };
function DeliveryMap({
  pin,
  onChange,
  lang,
}: {
  pin: Pin | null;
  onChange: (pin: Pin | null) => void;
  lang: Lang;
}) {
  const ka = lang === "ka",
    [center, setCenter] = useState<Pin>({
      latitude: 41.7151,
      longitude: 44.8271,
    }),
    [width, setWidth] = useState(300),
    [locating, setLocating] = useState(false),
    [locationError, setLocationError] = useState("");
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const px = project(center.latitude, center.longitude),
    tx = Math.floor(px.x / 256),
    ty = Math.floor(px.y / 256);
  function choose(value: Pin) {
    request.current++;
    setLocating(false);
    setLocationError("");
    onChange(value);
    setCenter(value);
  }
  async function locate() {
    const current = ++request.current;
    setLocating(true);
    setLocationError("");
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (current !== request.current) return;
      if (!permission.granted) throw Error("permission");
      const { coords } = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High});
      if (current === request.current) choose({latitude: coords.latitude, longitude: coords.longitude});
    } catch {
      if (current === request.current) setLocationError(ka ? "მდებარეობა ვერ განისაზღვრა. მონიშნე პინი რუკაზე." : "Could not locate you. Select a pin on the map.");
    } finally { if (current === request.current) setLocating(false); }
  }
  return (
    <View style={{ gap: 12 }}>
      <FieldLabel>
        {ka ? "მიტანის პინი (არასავალდებულო)" : "Delivery pin (optional)"}
      </FieldLabel>
      <T style={s.muted}>
        {ka
          ? "საწყისი რუკა თბილისს აჩვენებს, მაგრამ ეს შენი მისამართი არ არის. დააჭირე სასურველ ადგილს."
          : "The initial map shows Tbilisi, not your address. Tap to choose a location."}
      </T>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          ka ? "რუკაზე პინის არჩევა" : "Choose a pin on the map"
        }
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onPress={(e) =>
          choose(
            unproject(
              px.x +
                (Number.isFinite(e.nativeEvent.locationX)
                  ? e.nativeEvent.locationX
                  : width / 2) -
                width / 2,
              px.y +
                (Number.isFinite(e.nativeEvent.locationY)
                  ? e.nativeEvent.locationY
                  : 110) -
                110,
            ),
          )
        }
        style={{
          height: 220,
          overflow: "hidden",
          backgroundColor: C.silver,
          borderRadius: 16,
        }}
      >
        {Array.from({ length: 9 }, (_, i) => ({
          x: tx + (i % 3) - 1,
          y: ty + Math.floor(i / 3) - 1,
        })).map((tile) => (
          <View
            pointerEvents="none"
            key={`${tile.x}/${tile.y}`}
            style={{
              position: "absolute",
              left: width / 2 + tile.x * 256 - px.x,
              top: 110 + tile.y * 256 - px.y,
              width: 256,
              height: 256,
            }}
          >
            <Image
              source={{
                uri: `https://tile.openstreetmap.org/14/${tile.x}/${tile.y}.png`,
              }}
              style={{ width: 256, height: 256 }}
            />
          </View>
        ))}
        {pin && (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: width / 2 - 12,
              top: 92,
              width: 24,
              height: 36,
            }}
          >
            <T style={{ fontSize: 30, color: "#92384B" }}>●</T>
          </View>
        )}
      </Pressable>
      <T style={s.muted}>© OpenStreetMap contributors</T>
      <View style={s.wrap}>
        {[
          ["←", -140, 0],
          ["↑", 0, -140],
          ["↓", 0, 140],
          ["→", 140, 0],
        ].map(([label, x, y]) => (
          <Chip
            key={String(label)}
            label={String(label)}
            selected={false}
            onPress={() => {
              setCenter(unproject(px.x + Number(x), px.y + Number(y)));
              onChange(null);
            }}
          />
        ))}
      </View>
      <CTA
        light
        disabled={locating}
        title={locating ? (ka ? "მდებარეობა იძებნება…" : "Locating…") : (ka ? "ჩემი მდებარეობა" : "Use my location")}
        onPress={() => void locate()}
      />
      {locationError && <T accessibilityRole="alert">{locationError}</T>}
      {pin && (
        <>
          <T>
            {ka ? "პინი მონიშნულია" : "Pin selected"}
          </T>
          <CTA
            light
            title={ka ? "პინის წაშლა" : "Remove pin"}
            onPress={() => onChange(null)}
          />
        </>
      )}
    </View>
  );
}
export function CartScreen({
  lang,
  onNavigate,
  session,
  onPaymentReturn,
}: Nav & { session: Session | null; onPaymentReturn: (url: string) => void }) {
  const ka = lang === "ka",
    cart = useCart(),
    resource = useResource<{ products: Product[]; deliveryFeeTetri?: number }>("/api/market/products");
  const [recipientName, setRecipientName] = useState(""),
    [address, setAddress] = useState(""),
    [phone, setPhone] = useState(""),
    [pin, setPin] = useState<Pin | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [checkDelivery, setCheckDelivery] = useState(false);
  const alive = useRef(true);
  const openingCheckout = useRef(false);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const lines = cart.rows.map((row) => ({
      ...row,
      product: resource.data?.products.find((p) => p.id === row.id),
    })),
    validLines = lines.filter((row) => row.product),
    total = validLines.reduce(
      (sum, r) => sum + r.product!.price_tetri * r.quantity,
      0,
    );
  const deliveryFeeTetri = resource.data?.deliveryFeeTetri ?? 0;
  const fieldErrors = deliveryFieldErrors(recipientName, phone, address);
  const fieldError = (field: keyof typeof fieldErrors) => checkDelivery && fieldErrors[field];
  async function checkout() {
    if (!session || !cart.ready || cart.working || openingCheckout.current) return;
    setCheckDelivery(true);
    if (Object.values(fieldErrors).some(Boolean) || lines.some(row => cartStockIssue(row.product, row.quantity))) return;
    openingCheckout.current = true;
    setBusy(true);
    setMessage("");
    const orderedRows = cart.rows;
    try {
      const result = await api("/api/market/checkout", {
        userId: session.user.id,
        body: {
          ...(checkoutInApp ? { returnTo: "app" } : {}),
          recipientName: recipientName.trim(),
          recipientPhone: phone,
          address: address.trim(),
          latitude: pin?.latitude ?? null,
          longitude: pin?.longitude ?? null,
          deliveryFeeTetri,
          expectedTotalTetri: total + deliveryFeeTetri,
          cartRevision: cart.revision,
          items: orderedRows.map((row) => ({
            productId: row.id,
            quantity: row.quantity,
          })),
        },
      });
      if (!alive.current) return;
      const returned = await openPaymentCheckout(result.checkoutUrl);
      if (!alive.current) return;
      if (returned) onPaymentReturn(returned);
      else if (validPaymentOrder("market", result.orderId)) onPaymentReturn(paymentReturnLink("market", result.orderId));
      else if (!checkoutInApp) onNavigate("orders");
    } catch (e) {
      if (alive.current) {
        setMessage(e instanceof Error ? e.message : "Connection unavailable");
        void cart.refresh();
        void resource.refresh();
      }
    } finally {
      openingCheckout.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <View style={s.content}>
      <T weight="display" style={s.title}>
        {ka ? "შენი კალათა" : "Your cart"}
      </T>
      <ResourceStatus {...resource} lang={lang} />
      <CartSyncStatus cart={cart} ka={ka}/>
      {lines.map((r) => {
        const thumbnail = r.product?.image_urls?.[0] || r.product?.image_url;
        const stockIssue = resource.data ? cartStockIssue(r.product, r.quantity) : null;
        const canIncrease = Boolean(r.product) &&
          r.quantity < Math.min(20, r.product?.stock_quantity ?? 20);
        return (
        <View key={r.id} style={s.card}>
          <View style={[s.row, { gap: 12, alignItems: "center" }]}>
          {thumbnail ? <Image source={{ uri: thumbnail }} resizeMode="contain"
            style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: C.bg }} /> : null}
          <T weight="bold" style={{ flex: 1 }}>
            {r.product?.name ||
              (resource.loading
                ? (ka ? "პროდუქტი იტვირთება…" : "Loading product…")
                : (ka ? "პროდუქტი მიუწვდომელია" : "Product unavailable"))}
          </T>
          </View>
          {stockIssue && <T accessibilityRole="alert" style={s.error}>{cartStockCopy[stockIssue][ka ? 0 : 1]}</T>}
          <View
            style={[s.row, { justifyContent: "space-between", marginTop: 12 }]}
          >
            <Chip
              label="−"
              selected={false}
              onPress={() => { if (!openingCheckout.current) cart.change(r.id, -1); }}
            />
            <T accessibilityLiveRegion="polite">{r.quantity}</T>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                ka ? "რაოდენობის გაზრდა" : "Increase quantity"
              }
              disabled={busy || !canIncrease}
              style={[s.chip, { opacity: canIncrease ? 1 : 0.4 }]}
              onPress={() => { if (canIncrease && !openingCheckout.current) cart.change(r.id, 1); }}
            >
              <T>＋</T>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            style={{ minHeight: 44, justifyContent: "center" }}
            disabled={busy}
            onPress={() => { if (!openingCheckout.current) cart.change(r.id, -r.quantity); }}
          >
            <T style={{ color: "#92384B" }}>{ka ? "ამოღება" : "Remove"}</T>
          </Pressable>
        </View>
        );
      })}
      {!cart.rows.length ? (
        <CTA
          light
          title={ka ? "მარკეტში დაბრუნება" : "Back to market"}
          onPress={() => onNavigate("market")}
        />
      ) : (
        <View style={[s.card, { gap: 16 }]}>
          {!session && (
            <T>
              {ka
                ? "შეკვეთის გასაფორმებლად შედი ზედა ღილაკიდან."
                : "Use the top button to sign in before checkout."}
            </T>
          )}
          <FieldLabel>{ka ? "მიმღების სახელი" : "Recipient name"}</FieldLabel>
          <TextInput
            accessibilityLabel={ka ? "მიმღების სახელი" : "Recipient name"}
            autoComplete="name"
            maxLength={120}
            style={[s.input, fieldError("recipient") && { borderColor: "#A12D47" }]}
            value={recipientName}
            onChangeText={setRecipientName}
          />
          {fieldError("recipient") && <T accessibilityRole="alert" style={s.error}>{deliveryFieldCopy.recipient[ka ? 0 : 1]}</T>}
          <FieldLabel>{ka ? "ტელეფონის ნომერი" : "Phone number"}</FieldLabel>
          <TextInput accessibilityLabel={ka ? "ტელეფონის ნომერი" : "Phone number"} style={[s.input, fieldError("phone") && { borderColor: "#A12D47" }]} keyboardType="phone-pad" autoComplete="tel" maxLength={32} value={phone} onChangeText={setPhone}/>
          {fieldError("phone") && <T accessibilityRole="alert" style={s.error}>{deliveryFieldCopy.phone[ka ? 0 : 1]}</T>}
          <FieldLabel>
            {ka ? "სრული მისამართი" : "Full delivery address"}
          </FieldLabel>
          <TextInput
            accessibilityLabel={
              ka ? "სრული მისამართი" : "Full delivery address"
            }
            multiline
            maxLength={500}
            style={[s.input, fieldError("address") && { borderColor: "#A12D47" }]}
            value={address}
            onChangeText={setAddress}
          />
          {fieldError("address") && <T accessibilityRole="alert" style={s.error}>{deliveryFieldCopy.address[ka ? 0 : 1]}</T>}
          <DeliveryMap lang={lang} pin={pin} onChange={setPin} />
          <T style={s.muted}>
            {ka
              ? "მხოლოდ სატესტო გადახდა. საბოლოო ფასი და ხელმისაწვდომობა სერვერზე მოწმდება. მისამართი და პინი მოწყობილობაზე არ ინახება."
              : "Test checkout only. The server verifies the final price and availability. Address and pin are not stored on your device."}
          </T>
          <T>{ka ? "მიტანის საკომისიო: " : "Delivery fee: "}{(deliveryFeeTetri / 100).toFixed(2)} ₾</T>
          <T weight="bold" accessibilityLiveRegion="polite" style={{ fontSize: 20 }}>{ka ? "ჯამი: " : "Total: "}{((total + deliveryFeeTetri) / 100).toFixed(2)} ₾</T>
          <CTA
            disabled={
              busy ||
              !cart.ready ||
              cart.working ||
              !session ||
              resource.loading ||
              lines.some(row => cartStockIssue(row.product, row.quantity) !== null)
            }
            title={`${ka ? "სატესტო გადახდა" : "Test checkout"} · ${((total + deliveryFeeTetri) / 100).toFixed(2)} ₾`}
            onPress={() => void checkout()}
          />
        </View>
      )}
      {Boolean(message) && (
        <T accessibilityRole="alert" style={s.error}>
          {message}
        </T>
      )}
    </View>
  );
}
export function OrdersScreen({
  lang,
  session,
  onNavigate,
  orderId,
  onAllOrders,
}: Nav & { session: Session; orderId?: string; onAllOrders?: () => void }) {
  const ka = lang === "ka",
    [page, setPage] = useState(0),
    resource = useResource<{
      orders: MarketOrder[];
      hasMore: boolean;
    }>(orderId ? cartOrderPath(orderId) : `/api/market/orders?page=${page}`, session.user.id, orderId ? 0 : 15000);
  const [openedAt] = useState(Date.now);
  const { loading, refresh } = resource;
  const payment = resource.data?.orders[0]?.status;
  const checking = !!orderId && (!payment || isPaymentUnconfirmed(payment));
  useEffect(() => {
    if (!checking || loading || Date.now() - openedAt >= orderStatusPollLimitMs - orderStatusPollMs) return;
    const timer = setTimeout(() => { if (AppState.currentState === "active") void refresh(); }, orderStatusPollMs);
    return () => clearTimeout(timer);
  }, [checking, loading, openedAt, refresh]);
  return (
    <View style={s.content}>
      <T weight="display" style={s.title}>
        {orderId ? (ka ? "შეკვეთის დეტალები" : "Order details") : (ka ? "ჩემი შეკვეთები" : "My orders")}
      </T>
      <ResourceStatus {...resource} loading={loading && !resource.data} lang={lang} />
      {orderId && onAllOrders ? <Chip selected={false} label={ka ? "ყველა შეკვეთა" : "All orders"} onPress={onAllOrders}/> : null}
      {resource.data?.orders.map((order) => (
        <View key={order.order_id} style={s.card}>
          <T accessibilityRole="header" weight="bold" selectable>
            {order.order_number != null ? `${ka ? "შეკვეთა" : "Order"} #${order.order_number}` : order.order_id}
          </T>
          <T weight="bold">
            {new Date(order.created_at).toLocaleDateString(
              ka ? "ka-GE" : "en-GB",
            )}{" "}
            · {ka ? "ჯამი:" : "Total:"} {(order.total_tetri / 100).toFixed(2)} ₾
          </T>
          <T weight="bold" accessibilityLiveRegion="polite" style={{ color: activityTones[paymentTone(order.status)].color }}>
            {ka ? "გადახდა: " : "Payment: "}
            {paymentLabels[order.status]?.[ka ? 0 : 1] || paymentLabels.pending[ka ? 0 : 1]}
          </T>
          {orderId && <T accessibilityLiveRegion="polite" style={{ marginTop: 6 }}>{orderPaymentNextStep(order.status, order.fulfillment_status, ka)}</T>}
          <T>
            {ka ? "მიწოდება: " : "Delivery: "}
            {fulfillmentLabels[order.fulfillment_status]?.[ka ? 0 : 1] ||
              order.fulfillment_status}
          </T>
          {order.mode === "test" && (
            <T style={s.muted}>{ka ? "სატესტო შეკვეთა" : "Test order"}</T>
          )}
          {order.items.map((item, i) => (
            <T key={i}>
              {item.name} × {item.quantity}
            </T>
          ))}
          <T style={{ marginTop: 12 }}>{order.recipient_name}</T>
          <T>{order.address}</T>
        </View>
      ))}
      {resource.data && !resource.data.orders.length && (
        <T>{orderId ? (ka ? "შეკვეთა ამ ანგარიშზე ვერ მოიძებნა. გადაამოწმე ანგარიში და განაახლე სტატუსი." : "This order was not found for this account. Check your account and refresh the status.") : (ka ? "შეკვეთები ჯერ არ გაქვს." : "No orders yet.")}</T>
      )}
      <View style={s.wrap}>
        {page > 0 && (
          <Chip
            selected={false}
            label={ka ? "წინა" : "Previous"}
            onPress={() => setPage(page - 1)}
          />
        )}
        {resource.data?.hasMore === true && !resource.loading && (
          <Chip
            selected={false}
            label={ka ? "შემდეგი" : "Next"}
            onPress={() => setPage(page + 1)}
          />
        )}
      </View>
      <CTA
        light
        title={ka ? "მარკეტის გახსნა" : "Open market"}
        onPress={() => onNavigate("market")}
      />
    </View>
  );
}
