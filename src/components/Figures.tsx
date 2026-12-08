import type { ReactNode } from "react";

/**
 * Librería de figuras para los círculos de Inicio (destacados tipo historias de Instagram).
 * Estándar para todas las marcas: cada marca elige una por círculo en Admin › Textos › Destacados.
 * Dibujos de línea en 24×24; toman el color del círculo (currentColor).
 * Para sumar una figura: agrégala aquí con una clave nueva (nunca cambies ni borres una clave en uso).
 */
export const FIGURES: Record<string, { name: string; svg: ReactNode }> = {
  star: { name: "Estrella", svg: <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z" /> },
  heart: { name: "Corazón", svg: <path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" /> },
  sparkle: { name: "Brillo", svg: <><path d="M12 3c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7z" /><path d="M19 15.5c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5z" /></> },
  gift: { name: "Regalo", svg: <><rect x="3.5" y="9" width="17" height="4" rx="1" /><path d="M5 13v7h14v-7M12 9v11M12 9c-1.5-3.5-5.5-4.5-5.5-2S10 9 12 9zm0 0c1.5-3.5 5.5-4.5 5.5-2S14 9 12 9z" /></> },
  box: { name: "Caja", svg: <><path d="M3.5 7.5L12 3.5l8.5 4v9L12 20.5l-8.5-4z" /><path d="M3.5 7.5L12 11.5l8.5-4M12 11.5v9" /></> },
  bag: { name: "Bolsa", svg: <><path d="M5 8h14l-1 12H6z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" /></> },
  tag: { name: "Etiqueta", svg: <><path d="M3.5 12.5V4.5h8l9 9-8 8z" /><circle cx="8" cy="9" r="1.4" /></> },
  play: { name: "Video", svg: <><rect x="3.5" y="5" width="17" height="14" rx="3" /><path d="M10 9.2v5.6l4.8-2.8z" /></> },
  camera: { name: "Cámara", svg: <><path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z" /><circle cx="12" cy="13" r="3.4" /></> },
  bulb: { name: "Idea", svg: <><path d="M9 17.5h6M10 20.5h4" /><path d="M12 3.5a5.5 5.5 0 0 0-3.2 10c.5.4.7.9.7 1.5v1.5h5V15c0-.6.2-1.1.7-1.5A5.5 5.5 0 0 0 12 3.5z" /></> },
  question: { name: "Pregunta", svg: <><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.7M12 16.8v.2" /></> },
  chat: { name: "Mensaje", svg: <path d="M4 5.5h16v10H10l-4.5 3.5v-3.5H4z" /> },
  truck: { name: "Delivery", svg: <><path d="M3 6.5h11v9H3zM14 9.5h4l3 3v3h-7z" /><circle cx="7" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></> },
  cake: { name: "Torta", svg: <><path d="M4.5 20.5v-7h15v7zM4.5 16.5c2.5 1.5 4.5-1.5 7.5 0s5 1.5 7.5 0" /><path d="M12 13.5v-3M12 7.5c-1 0-1.5-.8-1.5-1.6S12 3.5 12 3.5s1.5 1.6 1.5 2.4-.5 1.6-1.5 1.6z" /></> },
  balloon: { name: "Globo", svg: <><path d="M12 3.5c3.3 0 6 2.6 6 6 0 3.8-3.4 7-6 7s-6-3.2-6-7c0-3.4 2.7-6 6-6z" /><path d="M11 16.5h2l-1 1.6zM12 18c0 1.5-1.5 1.8-1.5 3" /></> },
  flower: { name: "Flor", svg: <><circle cx="12" cy="9" r="2" /><path d="M12 7c-1-3 2-3.5 2-1.2M14 9c3-1 3.5 2 1.2 2M12 11c1 3-2 3.5-2 1.2M10 9c-3 1-3.5-2-1.2-2" /><path d="M12 11v9.5M12 17c-2.5 0-4-1.5-4-3.5 2.5 0 4 1.5 4 3.5zM12 15.5c2 0 3.5-1.2 3.5-3-2 0-3.5 1.2-3.5 3z" /></> },
  leaf: { name: "Hoja", svg: <><path d="M5 19c0-9 5-14 15-14 0 10-5 15-14 15" /><path d="M5 19c3-4 6-7 10-9" /></> },
  sun: { name: "Sol", svg: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></> },
  moon: { name: "Luna", svg: <path d="M19.5 14.5A7.8 7.8 0 0 1 9.5 4.5a7.8 7.8 0 1 0 10 10z" /> },
  crown: { name: "Corona", svg: <path d="M4 18.5h16M4.5 16l-1-9 5 4 3.5-6 3.5 6 5-4-1 9z" /> },
  smile: { name: "Carita", svg: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14c1.8 2.3 5.2 2.3 7 0M9.3 9.5v.5M14.7 9.5v.5" /></> },
  paw: { name: "Huella", svg: <><path d="M12 12.5c-3 0-5.5 3.5-5.5 5.5 0 1.6 1.4 2 2.7 2 1 0 1.8-.5 2.8-.5s1.8.5 2.8.5c1.3 0 2.7-.4 2.7-2 0-2-2.5-5.5-5.5-5.5z" /><circle cx="6" cy="10" r="1.6" /><circle cx="9.5" cy="6" r="1.6" /><circle cx="14.5" cy="6" r="1.6" /><circle cx="18" cy="10" r="1.6" /></> },
  music: { name: "Música", svg: <><path d="M9 17.5V5.5l10-2v12" /><circle cx="6.8" cy="17.5" r="2.2" /><circle cx="16.8" cy="15.5" r="2.2" /></> },
  pin: { name: "Ubicación", svg: <><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></> },
  calendar: { name: "Calendario", svg: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></> },
  fire: { name: "Fuego", svg: <path d="M12 21c-3.6 0-6-2.4-6-5.6 0-3.6 3-5.4 3.5-9.4 2.5 1.5 3.5 3.5 3.5 5.5 1-.5 1.8-1.6 2-3 1.8 1.8 3 4.2 3 6.6 0 3.4-2.4 5.9-6 5.9z" /> },
};

export const FIGURE_KEYS = Object.keys(FIGURES);
export const DEFAULT_FIGURE = "star";

/** Figura de la librería (si la clave no existe, la estrella). */
export function Figure({ name, className }: { name?: string; className?: string }) {
  const f = FIGURES[name ?? ""] ?? FIGURES[DEFAULT_FIGURE];
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {f.svg}
    </svg>
  );
}
