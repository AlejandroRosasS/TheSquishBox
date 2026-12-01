import { notFound } from "next/navigation";

/** Cualquier dirección de /admin que no exista usa el 404 del panel (sin analítica), no el de la tienda. */
export default function AdminUnknown() {
  notFound();
}
