"use client";
import { SiteCopyText, useSiteCopyText } from "@/components/site-copy-provider";


import { useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import Link from "next/link";
import { ChevronRight, ReceiptText, ShoppingCart } from "lucide-react";
import { cartStockCopy, cartStockIssue, changeCart, deliveryFieldCopy, deliveryFieldErrors } from "@/mobile/src/market-model.mjs";
import { replaceCartRows } from "@/mobile/src/cart-payments.mjs";
import { readBrowserCart, subscribeBrowserCart, updateBrowserCart, useBrowserCartPayments } from "@/lib/browser-cart";
import { useWebAccountCart } from "@/lib/use-web-account-cart";

type Lang = "ka" | "en";
type Category = "period-care" | "body-care" | "nutrition" | "accessories";
type Product = {
  id: string;
  name: string;
  description: string;
  category: Category;
  price_tetri: number;
  stock_quantity?: number | null;
  image_url: string | null;
  image_urls?: string[] | null;
};
type CartRow = { product: Product; quantity: number };
const categories: { id: Category; ka: string; en: string }[] = [
  { id: "period-care", ka: "პერიოდის მოვლა", en: "Period care" },
  { id: "body-care", ka: "სხეულის მოვლა", en: "Body care" },
  { id: "nutrition", ka: "კვება", en: "Nutrition" },
  { id: "accessories", ka: "აქსესუარები", en: "Accessories" },
];
const initialPin = { latitude: 41.7151, longitude: 44.8271 };
const zoom = 14;
const tileScale = 256 * 2 ** zoom;
function project(latitude: number, longitude: number) {
  const lat = (Math.max(-85.0511, Math.min(85.0511, latitude)) * Math.PI) / 180;
  return {
    x: ((longitude + 180) / 360) * tileScale,
    y: ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * tileScale,
  };
}
function unproject(x: number, y: number) {
  const longitude = (x / tileScale) * 360 - 180;
  const latitude =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / tileScale))) * 180) / Math.PI;
  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
  };
}

function ProductGallery({ product, lang }: { product: Product; lang: Lang }) {
  const images = product.image_urls?.length
    ? product.image_urls
    : product.image_url
      ? [product.image_url]
      : [];
  const [active, setActive] = useState(0);
  if (!images.length)
    return (
      <div className="market-product-image market-product-placeholder">
        <span>✳</span>
      </div>
    );
  const current = active % images.length;
  return (
    <div className="market-product-gallery">
      <div
        className="market-product-image"
        style={{ backgroundImage: `url(${JSON.stringify(images[current])})` }}
        role="img"
        aria-label={`${product.name} — ${lang === "ka" ? "ფოტო" : "photo"} ${current + 1} ${lang === "ka" ? "სულ" : "of"} ${images.length}`}
      />
      {images.length > 1 && (
        <>
          <button
            className="market-gallery-arrow previous"
            type="button"
            aria-label={lang === "ka" ? "წინა ფოტო" : "Previous photo"}
            onClick={() =>
              setActive((current - 1 + images.length) % images.length)
            }
          >
            ‹
          </button>
          <button
            className="market-gallery-arrow next"
            type="button"
            aria-label={lang === "ka" ? "შემდეგი ფოტო" : "Next photo"}
            onClick={() => setActive((current + 1) % images.length)}
          >
            ›
          </button>
          <span className="market-gallery-count">
            {current + 1} / {images.length}
          </span>
        </>
      )}
    </div>
  );
}

export function PinMap({
  lang,
  pin,
  hasPin,
  onChange,
}: {
  lang: Lang;
  pin: { latitude: number; longitude: number };
  hasPin: boolean;
  onChange: (value: { latitude: number; longitude: number }) => void;
}) {
  const [error, setError] = useState("");
  const [locating, setLocating] = useState(false);
  const locationRequest = useRef(0);
  useEffect(() => {
    const requests = locationRequest;
    return () => { requests.current++; };
  }, []);
  const centerPx = project(pin.latitude, pin.longitude);
  const centerTileX = Math.floor(centerPx.x / 256),
    centerTileY = Math.floor(centerPx.y / 256);
  const dx = centerPx.x - centerTileX * 256,
    dy = centerPx.y - centerTileY * 256;
  const tiles = Array.from({ length: 9 }, (_, i) => ({
    x: centerTileX + (i % 3) - 1,
    y: centerTileY + Math.floor(i / 3) - 1,
  }));
  function choose(next: { latitude: number; longitude: number }) {
    locationRequest.current++;
    setLocating(false);
    setError("");
    onChange(next);
  }
  function pick(event: React.MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const next = unproject(
      centerPx.x + event.clientX - rect.left - rect.width / 2,
      centerPx.y + event.clientY - rect.top - rect.height / 2,
    );
    choose(next);
  }
  function pickWithKeyboard(event: React.KeyboardEvent<HTMLDivElement>) {
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-80, 0],
      ArrowRight: [80, 0],
      ArrowUp: [0, -80],
      ArrowDown: [0, 80],
    };
    if (delta[event.key]) {
      event.preventDefault();
      const [x, y] = delta[event.key];
      choose(unproject(centerPx.x + x, centerPx.y + y));
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    choose(unproject(centerPx.x, centerPx.y));
  }
  function locate() {
    if (!navigator.geolocation) {
      setError(
        lang === "ka"
          ? "მდებარეობის განსაზღვრა მიუწვდომელია. აირჩიე პინი რუკაზე."
          : "Location unavailable. Choose a pin on the map.",
      );
      return;
    }
    const request = ++locationRequest.current;
    setError("");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (request !== locationRequest.current) return;
        const next = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
        };
        choose(next);
      },
      () => {
        if (request !== locationRequest.current) return;
        setLocating(false);
        setError(
          lang === "ka"
            ? "მდებარეობა ვერ განისაზღვრა. აირჩიე პინი რუკაზე."
            : "Could not locate you. Choose a pin on the map.",
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  }
  return (
    <div className="market-map-wrap">
      <div
        role="button"
        tabIndex={0}
        aria-label={
          lang === "ka"
            ? "რუკა — დააჭირე ან Enter გამოიყენე პინის დასასმელად"
            : "Map — click or press Enter to place the pin"
        }
        className="market-map"
        onClick={pick}
        onKeyDown={pickWithKeyboard}
      >
        {tiles.map((tile) => (
          <div
            key={`${tile.x}-${tile.y}`}
            className="market-map-tile"
            style={{
              left: `calc(50% + ${(tile.x - centerTileX) * 256 - dx}px)`,
              top: `calc(50% + ${(tile.y - centerTileY) * 256 - dy}px)`,
              backgroundImage: `url(https://tile.openstreetmap.org/${zoom}/${tile.x}/${tile.y}.png)`,
            }}
          />
        ))}
        {hasPin && <span className="market-map-pin" aria-hidden="true">
          ●
        </span>}
        <span className="market-map-help">
          {lang === "ka"
            ? "რუკაზე დააჭირე პინის დასასმელად"
            : "Click the map to place the pin"}
        </span>
      </div>
      <div className="market-map-meta">
        <span>
          {hasPin ? (lang === "ka" ? "პინი მონიშნულია" : "Pin selected") : ""}
        </span>
        <button type="button" disabled={locating} onClick={locate}>
          {locating ? (lang === "ka" ? "მდებარეობა იძებნება…" : "Locating…") : (lang === "ka" ? "ჩემი მდებარეობა" : "Use my location")}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <small>© OpenStreetMap contributors</small>
    </div>
  );
}

export default function Marketplace({ lang }: { lang: Lang }) {
  const ka = lang === "ka";
  const addLabel = useSiteCopyText("market.add", lang);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<Category | "all">("all");
  const [cart, setCart] = useState<CartRow[]>([]);
  const [recipientName, setRecipientName] = useState("");
  const [address, setAddress] = useState("");
  const [pin, setPin] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [deliveryFeeTetri, setDeliveryFeeTetri] = useState(0);
  const [recipientPhone, setRecipientPhone] = useState("");
  const [checkDelivery, setCheckDelivery] = useState(false);
  const authVersion = useRef(0),
    pendingCheckout = useRef<AbortController | null>(null);
  const [cartOwner, setCartOwner] = useState<string | null>(null);
  useBrowserCartPayments(!cartOwner);
  const accountCart = useWebAccountCart(cartOwner);
  const cartReady = !cartOwner || accountCart.revision >= 0;
  useEffect(() => {
    const sync = () => {
      const rows = cartOwner ? accountCart.rows : readBrowserCart().rows;
      setCart(previous => {
        const catalog = new Map(products.map(product => [product.id, product]));
        const previousProducts = new Map(previous.map(({ product }) => [product.id, { ...product, stock_quantity: 0 }]));
        return rows.flatMap(({ id, quantity }) => {
          const product = catalog.get(id) ?? previousProducts.get(id) ?? (cartOwner && !loading ? {
            id, name: ka ? "პროდუქტი მიუწვდომელია" : "Product unavailable", description: "", category: "accessories" as const, price_tetri: 0, image_url: null, stock_quantity: 0,
          } : undefined);
          return product ? [{ product, quantity }] : [];
        });
      });
    };
    const initial = window.setTimeout(sync, 0);
    const unsubscribe = subscribeBrowserCart(sync);
    return () => { window.clearTimeout(initial); unsubscribe(); };
  }, [products, cartOwner, accountCart.rows, loading, ka]);
  useEffect(() => {
    const accountEpoch = authVersion;
    let active = true;
    let unsubscribe = () => {},
      observed = false,
      owner: string | null | undefined;
    try {
      const client = getSupabaseBrowserClient();
      const {
        data: { subscription },
      } = client.auth.onAuthStateChange((_event, session) => {
        if (!active) return;
        observed = true;
        const nextOwner = session && !session.user.is_anonymous ? session.user.id : null;
        setSignedIn(Boolean(nextOwner));
        setCartOwner(nextOwner);
        if (owner !== nextOwner) setCart([]);
        if (owner !== undefined && owner !== nextOwner) {
          authVersion.current++;
          pendingCheckout.current?.abort();
          setBusy(false);
          setNotice("");
          setRecipientName("");
          setRecipientPhone("");
          setCheckDelivery(false);
          setAddress("");
          setPin(null);
        }
        owner = nextOwner;
      });
      unsubscribe = () => subscription.unsubscribe();
    } catch {
      /* Account errors are shown at checkout. */
    }
    void fetch("/api/market/products", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as {
          products?: Product[];
          deliveryFeeTetri?: number;
          error?: string;
        };
        if (!response.ok)
          throw new Error(data.error || "პროდუქტები ვერ ჩაიტვირთა.");
        if (active) {
          setProducts(data.products || []);
          setDeliveryFeeTetri(data.deliveryFeeTetri ?? 0);
        }
      })
      .catch((error) => {
        if (active)
          setNotice(
            error instanceof Error
              ? error.message
              : "პროდუქტები ვერ ჩაიტვირთა.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    try {
      void getSupabaseBrowserClient()
        .auth.getSession()
        .then(({ data }) => {
          if (active && !observed) {
            owner = data.session && !data.session.user.is_anonymous ? data.session.user.id : null;
            setSignedIn(Boolean(owner));
            setCartOwner(owner);
            if (owner) setCart([]);
          }
        })
        .catch(() => {});
    } catch {
      /* Auth setup can be completed later. */
    }
    return () => {
      active = false;
      accountEpoch.current++;
      pendingCheckout.current?.abort();
      unsubscribe();
    };
  }, []);
  const visibleProducts = useMemo(
    () =>
      category === "all"
        ? products
        : products.filter((product) => product.category === category),
    [products, category],
  );
  const total = cart.reduce(
    (sum, row) => sum + row.product.price_tetri * row.quantity,
    0,
  );
  const cartCount = cart.reduce((sum, row) => sum + row.quantity, 0);
  const fieldErrors = deliveryFieldErrors(recipientName, recipientPhone, address);
  const fieldError = (field: keyof typeof fieldErrors) => checkDelivery && fieldErrors[field];
  const quantities = new Map(cart.map(row => [row.product.id, row.quantity]));
  function add(product: Product) {
    if (pendingCheckout.current || !cartReady) return;
    const existing = cart.find((row) => row.product.id === product.id);
    if ((existing?.quantity ?? 0) >= Math.min(20, product.stock_quantity ?? 20)) return;
    if (!existing && cart.length >= 20) {
      setNotice(
        ka
          ? "კალათაში მაქსიმუმ 20 სახეობის პროდუქტი შეიძლება იყოს."
          : "Maximum 20 different products per order.",
      );
      return;
    }
    quantity(product.id, 1, product.stock_quantity ?? 20);
    if (!cartOwner) setNotice(ka ? "დაემატა კალათაში." : "Added to cart.");
  }
  function quantity(id: string, delta: number, stock = cart.find(row => row.product.id === id)?.product.stock_quantity ?? 20) {
    if (pendingCheckout.current) return;
    if (cartOwner) {
      void accountCart.change(id, delta);
      return;
    }
    updateBrowserCart(state => {
      const current = state.rows.find(row => row.id === id)?.quantity ?? 0;
      if (delta > 0 && current >= Math.min(stock, 20)) return state;
      return replaceCartRows(state, changeCart(state.rows, id, delta));
    });
  }
  async function checkout() {
    if (busy || pendingCheckout.current || !cartReady || accountCart.working) return;
    if (!signedIn) {
      setNotice(
        ka
          ? "შეკვეთის გასაფორმებლად ჯერ შედი ანგარიშში."
          : "Sign in before placing an order.",
      );
      return;
    }
    setCheckDelivery(true);
    if (Object.values(fieldErrors).some(Boolean) || cart.some(row => cartStockIssue(row.product, row.quantity))) return;
    setBusy(true);
    setNotice("");
    const orderedRows = cart.map(({ product, quantity }) => ({ id: product.id, quantity }));
    const version = authVersion.current;
    const controller = new AbortController();
    pendingCheckout.current = controller;
    try {
      const session = (await getSupabaseBrowserClient().auth.getSession()).data
        .session;
      if (version !== authVersion.current || controller.signal.aborted) return;
      if (!session || session.user.is_anonymous)
        throw new Error(
          ka
            ? "შედი რეგისტრირებული ანგარიშით და სცადე თავიდან."
            : "Sign in with a registered account and try again.",
        );
      const response = await fetch("/api/market/checkout", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          recipientName,
          recipientPhone,
          address,
          latitude: pin?.latitude ?? null,
          longitude: pin?.longitude ?? null,
          deliveryFeeTetri,
          expectedTotalTetri: total + deliveryFeeTetri,
          cartRevision: accountCart.revision,
          items: orderedRows.map((row) => ({
            productId: row.id,
            quantity: row.quantity,
          })),
        }),
      });
      const data = (await response.json()) as {
        checkoutUrl?: string;
        orderId?: string;
        error?: string;
        testMode?: boolean;
        deliveryFeeTetri?: number;
      };
      const current = (await getSupabaseBrowserClient().auth.getSession()).data
        .session;
      if (
        version !== authVersion.current ||
        controller.signal.aborted ||
        current?.user.id !== session.user.id
      )
        return;
      if (response.status === 409) {
        if (typeof data.deliveryFeeTetri === "number") setDeliveryFeeTetri(data.deliveryFeeTetri);
        try {
          const refreshed = await fetch("/api/market/products", { cache: "no-store", signal: controller.signal });
          if (refreshed.ok) {
            const catalog = await refreshed.json() as { products?: Product[]; deliveryFeeTetri?: number };
            if (version !== authVersion.current || controller.signal.aborted) return;
            if (catalog.products) {
              setProducts(catalog.products);
            }
            if (typeof catalog.deliveryFeeTetri === "number") setDeliveryFeeTetri(catalog.deliveryFeeTetri);
          }
        } catch { /* Keep the cart and original checkout error if refreshing fails. */ }
      }
      if (!response.ok || !data.checkoutUrl)
        throw new Error(
          data.error ||
            (ka ? "გადახდის გვერდი ვერ გაიხსნა." : "Could not start checkout."),
        );
      const destination = new URL(data.checkoutUrl);
      if (
        destination.protocol !== "https:" ||
        destination.hostname !== "pay.flitt.com" ||
        destination.username ||
        destination.password
      )
        throw Error(
          ka ? "გადახდის მისამართი არასწორია." : "Invalid payment destination.",
        );
      window.location.assign(destination.href);
    } catch (error) {
      void accountCart.refresh();
      if (version === authVersion.current && !controller.signal.aborted)
        setNotice(
          error instanceof Error ? error.message : "გადახდა ვერ დაიწყო.",
        );
    } finally {
      if (
        version === authVersion.current &&
        pendingCheckout.current === controller
      ) {
        setBusy(false);
        pendingCheckout.current = null;
      }
    }
  }

  return (
    <>
      <section className="inner-hero compact market-hero">
        <div className="inner-container">
          <span className="inner-kicker">TUTA · MARKET</span>
          <h1><SiteCopyText id="market.title" lang={lang}/></h1>
          <p>
            <SiteCopyText id="market.intro" lang={lang}/>
          </p>
        </div>
      </section>
      <main className="marketplace inner-container">
        <div className="market-catalog-heading">
          <h2>{ka ? "პროდუქტები" : "Products"}</h2>
          <Link href="/market/orders" className="market-orders-link">
            <ReceiptText size={17} aria-hidden="true"/>
            <SiteCopyText id="market.orders" lang={lang}/>
            <ChevronRight size={16} aria-hidden="true"/>
          </Link>
        </div>
        <section
          aria-label={ka ? "პროდუქტის ფილტრები" : "Product filters"}
          className="market-filters"
        >
          <button
            type="button"
            className={category === "all" ? "active" : ""}
            aria-pressed={category === "all"}
            onClick={() => setCategory("all")}
          >
            {ka ? "ყველა" : "All"}
          </button>
          {categories.map((item) => (
            <button
              type="button"
              key={item.id}
              className={category === item.id ? "active" : ""}
              aria-pressed={category === item.id}
              onClick={() => setCategory(item.id)}
            >
              {item[lang]}
            </button>
          ))}
        </section>
        {notice && (
          <p role="status" className="market-notice">
            {notice}
          </p>
        )}
        {cartOwner && accountCart.problem ? <p role="alert" className="market-notice">
          {accountCart.problem} <button type="button" onClick={() => void accountCart.refresh()}>{ka ? "ხელახლა ცდა" : "Retry"}</button>
        </p> : cartOwner && !cartReady ? <p role="status" className="market-loading">{ka ? "კალათა სინქრონდება…" : "Syncing cart…"}</p> : null}
        {loading ? (
          <p className="market-loading">
            {ka ? "პროდუქტები იტვირთება…" : "Loading products…"}
          </p>
        ) : visibleProducts.length ? (
          <section className="market-product-grid">
            {visibleProducts.map((product) => {
              const count = quantities.get(product.id) ?? 0;
              const canAdd = !busy && cartReady && count < Math.min(20, product.stock_quantity ?? 20);
              const removeLabel = count === 1
                ? (ka ? "კალათიდან ამოღება" : "Remove from cart")
                : (ka ? "რაოდენობის შემცირება" : "Decrease quantity");
              return (
              <article className="market-product-card" key={product.id}>
                <ProductGallery product={product} lang={lang} />
                <div className="market-product-info">
                  <small>
                    {
                      categories.find((item) => item.id === product.category)?.[
                        lang
                      ]
                    }
                  </small>
                  <h2>{product.name}</h2>
                  <p>{product.description}</p>
                  <div>
                    <strong>{(product.price_tetri / 100).toFixed(2)} ₾</strong>
                    {count > 0 ? (
                      <div className="market-product-stepper">
                        <button type="button" className="market-product-minus" disabled={busy}
                          aria-label={`${removeLabel}: ${product.name}`} onClick={() => {
                            if (pendingCheckout.current) return;
                            quantity(product.id, -1);
                            if (!cartOwner) setNotice(count === 1 ? (ka ? "ამოღებულია კალათიდან." : "Removed from cart.") : "");
                          }}>−</button>
                        <span className="market-cart-count" aria-live="polite">{count}</span>
                        <button type="button" disabled={!canAdd} onClick={() => add(product)}
                          aria-label={`${ka ? "რაოდენობის გაზრდა" : "Increase quantity"}: ${product.name}`}>+</button>
                      </div>
                    ) : <button
                      type="button"
                      onClick={() => add(product)}
                      disabled={!canAdd}
                      aria-label={product.stock_quantity === 0 ? (ka ? "მარაგში არ არის" : "Out of stock") : `${addLabel}: ${product.name}`}
                    >
                      {product.stock_quantity === 0 ? (ka ? "მარაგში არ არის" : "Out of stock") : <SiteCopyText id="market.add" lang={lang}/>}
                    </button>}
                    {count > 0 && product.stock_quantity === 0 ? <small>{ka ? "მარაგში არ არის" : "Out of stock"}</small> : null}
                  </div>
                </div>
              </article>
              );
            })}
          </section>
        ) : (
          <div className="market-empty">
            <span>✳</span>
            <h2>
              {ka ? "მარკეტი მალე შეივსება" : "The market is getting ready"}
            </h2>
            <p>
              {ka
                ? "პროდუქტებს ადმინისტრატორი დაამატებს. მოგვიანებით დაბრუნდი."
                : "Products will appear here once the administrator adds them. Check back soon."}
            </p>
          </div>
        )}
        {cartCount > 0 && (
          <>
          <a className="market-cart-dock" href="#cart">
            <span className="market-cart-dock-label"><ShoppingCart size={19} aria-hidden="true"/><SiteCopyText id="market.cart" lang={lang}/></span>
            <span className="market-cart-count" aria-live="polite">{cartCount}<span className="sr-only"> {ka ? "პროდუქტი" : "items"}</span></span>
          </a>
          <section className="market-checkout" id="cart" tabIndex={-1}>
            <div className="market-checkout-heading">
              <div>
                <span className="inner-kicker">TUTA · CART</span>
                <h2><SiteCopyText id="market.cart" lang={lang}/></h2>
              </div>
              <span>
                {cartCount}{" "}
                {ka ? "პროდუქტი" : "items"}
              </span>
            </div>
            <div className="market-cart-lines">
              {cart.map((row) => {
                const thumbnail = row.product.image_urls?.[0] || row.product.image_url;
                const stockIssue = cartStockIssue(row.product, row.quantity);
                return (
                <article key={row.product.id}>
                  <div className="market-cart-item">
                    {thumbnail ? <span className="market-cart-thumbnail" aria-hidden="true" style={{ backgroundImage: `url(${JSON.stringify(thumbnail)})` }} /> : null}
                    <div>
                    <strong>{row.product.name}</strong>
                    <small>
                      {(row.product.price_tetri / 100).toFixed(2)} ₾
                    </small>
                    {stockIssue && <small role="status" className="checkout-field-error">{cartStockCopy[stockIssue][ka ? 0 : 1]}</small>}
                    </div>
                  </div>
                  <div className="market-quantity">
                    <button
                      type="button"
                      aria-label={
                        ka ? "რაოდენობის შემცირება" : "Decrease quantity"
                      }
                      onClick={() => quantity(row.product.id, -1)}
                    >
                      −
                    </button>
                    <span>{row.quantity}</span>
                    <button
                      disabled={row.quantity >= Math.min(20, row.product.stock_quantity ?? 20)}
                      type="button"
                      aria-label={
                        ka ? "რაოდენობის გაზრდა" : "Increase quantity"
                      }
                      onClick={() => quantity(row.product.id, 1)}
                    >
                      +
                    </button>
                  </div>
                  <strong>
                    {((row.product.price_tetri * row.quantity) / 100).toFixed(
                      2,
                    )}{" "}
                    ₾
                  </strong>
                </article>
                );
              })}
            </div>
            {!pin && (
              <p>
                {ka
                  ? "პინი ჯერ არ აგირჩევია. რუკა აჩვენებს საწყის ხედს და არა შენს მისამართს. პინი სურვილისამებრ მიუთითე."
                  : "No pin selected. The map is an initial view, not your address. Choosing a pin is optional."}
              </p>
            )}
            <div className="market-delivery">
              <div>
                <span className="inner-kicker">
                  <SiteCopyText id="market.delivery" lang={lang}/>
                </span>
                <h3><SiteCopyText id="market.deliveryTitle" lang={lang}/></h3>
                <p>
                  <SiteCopyText id="market.deliveryNote" lang={lang}/>
                </p>
              </div>
              <label>
                <SiteCopyText id="market.recipient" lang={lang}/>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={recipientName}
                  onChange={(event) => setRecipientName(event.target.value)}
                  autoComplete="name"
                  aria-invalid={fieldError("recipient") || undefined}
                  aria-describedby={fieldError("recipient") ? "checkout-recipient-error" : undefined}
                />
                {fieldError("recipient") && <small id="checkout-recipient-error" className="checkout-field-error" role="alert">{deliveryFieldCopy.recipient[ka ? 0 : 1]}</small>}
              </label>
              <label>
                {ka ? "ტელეფონის ნომერი" : "Phone number"}
                <input required type="tel" autoComplete="tel" maxLength={32} value={recipientPhone} onChange={event => setRecipientPhone(event.target.value)}
                  aria-invalid={fieldError("phone") || undefined} aria-describedby={fieldError("phone") ? "checkout-phone-error" : undefined} />
                {fieldError("phone") && <small id="checkout-phone-error" className="checkout-field-error" role="alert">{deliveryFieldCopy.phone[ka ? 0 : 1]}</small>}
              </label>
              <label>
                <SiteCopyText id="market.address" lang={lang}/>
                <textarea
                  required
                  minLength={5}
                  maxLength={500}
                  rows={3}
                  value={address}
                  aria-invalid={fieldError("address") || undefined}
                  aria-describedby={fieldError("address") ? "checkout-address-error" : undefined}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder={
                    ka
                      ? "ქალაქი, ქუჩა, სახლის ნომერი, სადარბაზო"
                      : "City, street, building, entrance"
                  }
                />
                {fieldError("address") && <small id="checkout-address-error" className="checkout-field-error" role="alert">{deliveryFieldCopy.address[ka ? 0 : 1]}</small>}
              </label>
              <div className="market-pin-label">
                <strong>
                  <SiteCopyText id="market.pin" lang={lang}/>
                </strong>
                <span>
                  <SiteCopyText id="market.pinNote" lang={lang}/>
                </span>
              </div>
              <PinMap lang={lang} pin={pin || initialPin} hasPin={Boolean(pin)} onChange={setPin} />
            </div>
            {!signedIn && (
              <p className="market-signin-note">
                {ka
                  ? "შეკვეთის გაფორმებამდე საჭიროა რეგისტრაცია."
                  : "Create an account or sign in before checkout."}{" "}
                <a href={`/login?next=${encodeURIComponent("/market#cart")}`}>
                  {ka ? "შესვლა" : "Sign in"}
                </a>{" "}
                ·{" "}
                <a
                  href={`/register?next=${encodeURIComponent("/market#cart")}`}
                >
                  {ka ? "ანგარიშის შექმნა" : "Create account"}
                </a>
              </p>
            )}
            <div className="market-total"><span>{ka ? "მიტანის საკომისიო" : "Delivery fee"}</span><strong>{(deliveryFeeTetri / 100).toFixed(2)} ₾</strong></div>
            <div className="market-total" aria-live="polite">
              <span><SiteCopyText id="market.total" lang={lang}/></span>
              <strong>{((total + deliveryFeeTetri) / 100).toFixed(2)} ₾</strong>
            </div>
            <button
              type="button"
              className="market-pay-button"
              disabled={
                busy || !cartReady || accountCart.working || cart.some(row => cartStockIssue(row.product, row.quantity) !== null)
              }
              onClick={() => void checkout()}
            >
              {busy
                ? ka
                  ? "გადასვლა…"
                  : "Opening checkout…"
                : <><SiteCopyText id="market.pay" lang={lang}/> · {((total + deliveryFeeTetri) / 100).toFixed(2)} ₾</>}
            </button>
            <p className="market-test-note">
              <SiteCopyText id="market.testPaymentNote" lang={lang}/>
            </p>
          </section>
          </>
        )}
      </main>
    </>
  );
}
