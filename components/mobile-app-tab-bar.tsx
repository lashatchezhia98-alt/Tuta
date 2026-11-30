"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import CommunityMark from "@/components/community-mark";

type Language = "ka" | "en";

const tabs = [
  {
    id: "cycle",
    href: "/app/dashboard",
    ka: "პერიოდი",
    en: "Period",
  },
  { id: "home", href: "/community", ka: "საზოგადოება", en: "Community" },
  { id: "market", href: "/market", ka: "მარკეტი", en: "Market" },
  {
    id: "profile",
    href: "/app/settings",
    ka: "პროფილი",
    en: "Profile",
  },
];

function TabIcon({ id }: { id: string }) {
  if (id === "home") return <CommunityMark/>;
  return <svg viewBox="0 0 24 24" aria-hidden="true">
    {id === "cycle" ? <path fill="currentColor" d="M15.8 2.9a9.1 9.1 0 1 0 5.3 14.2A8.1 8.1 0 0 1 15.8 2.9ZM18.5 6.5c1 1.6 2.7 3.3 2.7 4.8a2.7 2.7 0 0 1-5.4 0c0-1.5 1.7-3.2 2.7-4.8Z" />
      : <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" d={id === "market"
        ? "M3 4h18l-2 6H5ZM5 10v11h14V10M9 21v-7h6v7"
        : "M4 21v-3c0-6 16-6 16 0v3M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0"} />}
  </svg>;
}

const hiddenRoutes = [
  "/admin",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
];

function activeTab(pathname: string) {
  if (pathname.startsWith("/community")) return "home";
  if (pathname.startsWith("/market/orders")) return "profile";
  if (pathname.startsWith("/market")) return "market";
  if (
    pathname === "/" ||
    pathname.startsWith("/app/dashboard") ||
    pathname.startsWith("/app/log") ||
    pathname.startsWith("/app/insights") ||
    pathname.startsWith("/app/calendar") ||
    pathname.startsWith("/app/history")
  )
    return "cycle";
  if (
    pathname.startsWith("/app/settings") ||
    pathname.startsWith("/app/notifications") ||
    pathname.startsWith("/app/activity") ||
    pathname.startsWith("/app/reminders") ||
    pathname.startsWith("/app/profile")
  )
    return "profile";
  return null;
}

export default function MobileAppTabBar() {
  const pathname = usePathname();
  const [language, setLanguage] = useState<Language>("ka");

  useEffect(() => {
    const syncLanguage = () =>
      setLanguage(localStorage.getItem("tuta-language") === "en" ? "en" : "ka");
    syncLanguage();
    const observer = new MutationObserver(syncLanguage);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
    window.addEventListener("storage", syncLanguage);
    return () => {
      observer.disconnect();
      window.removeEventListener("storage", syncLanguage);
    };
  }, []);

  if (hiddenRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`)))
    return null;

  const selected = activeTab(pathname);
  return (
    <nav
      className="mobile-app-tabbar"
      aria-label={language === "ka" ? "ძირითადი ნავიგაცია" : "Primary navigation"}
    >
      {tabs.map(({ id, href, ka, en }) => {
        const active = selected === id;
        return (
          <Link
            key={id}
            href={href}
            aria-label={language === "ka" ? ka : en}
            aria-current={active ? "page" : undefined}
            className={`mobile-app-tab${active ? " is-active" : ""}`}
          >
            <span className="mobile-app-tab-icon">
              <TabIcon id={id} />
            </span>
            <span className="mobile-app-tab-label">{language === "ka" ? ka : en}</span>
          </Link>
        );
      })}
    </nav>
  );
}
