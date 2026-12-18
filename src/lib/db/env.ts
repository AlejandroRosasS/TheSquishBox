/** Supabase está configurado si hay URL y clave pública. Sin eso, la tienda usa los JSON de src/tenants (modo demo). */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export function dbConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

import { BASE_PATH } from "@/lib/basePath";

/**
 * Cookie de sesión. En la raíz de su dominio, la de siempre. En una subcarpeta (la demo en www.prep4sales.com/shopin/demo)
 * lleva nombre y ruta propios: el dominio que la aloja usa el mismo proyecto de Supabase, y con el nombre por defecto
 * entrar o salir del admin de la tienda pisaría la sesión del sitio de arriba.
 */
export function authCookieOptions(): { name: string; path: string } | undefined {
  if (!BASE_PATH) return undefined;
  return { name: `sb${BASE_PATH.replace(/\//g, "-")}-auth-token`, path: BASE_PATH };
}
