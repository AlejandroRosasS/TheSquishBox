/**
 * Shopin = el panel de la plataforma (SuperAdmin), en su propio proyecto de Vercel con SHOPIN=1.
 * En ese despliegue solo existe /shopin; en los despliegues de las marcas /shopin no existe (404).
 */
export const shopinMode = () => process.env.SHOPIN === "1";

/** Nombre del panel: va en el código porque es de la plataforma, no de una marca. */
export const SHOPIN_NAME = "Shopin";
