"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { publicClient } from "@/lib/db/public";

const BOT = /bot|crawl|spider|slurp|preview|lighthouse|headless|facebookexternalhit|whatsapp|telegram/i;

/**
 * Contador propio de visitas (planes Free/Pro/Deluxe). Sin cookies ni datos personales: solo suma
 * 1 página vista por marca y día, y 1 visita la primera vez en esa pestaña (sessionStorage).
 * No cuenta robots ni al equipo de la marca (quien tiene la sesión del admin abierta en este navegador).
 */
export function VisitCounter({ slug }: { slug: string }) {
  const path = usePathname();
  useEffect(() => {
    if (path === "/pronto") return;
    if (navigator.webdriver || BOT.test(navigator.userAgent)) return;
    if (document.cookie.split(";").some((c) => c.trim().startsWith("sb-"))) return;
    const key = `visita:${slug}`;
    let fresh = false;
    try {
      fresh = !sessionStorage.getItem(key);
      if (fresh) sessionStorage.setItem(key, "1");
    } catch {
      fresh = false;
    }
    void publicClient().rpc("store_view", { tenant_slug: slug, new_visit: fresh }).then(() => {}, () => {});
  }, [slug, path]);
  return null;
}
