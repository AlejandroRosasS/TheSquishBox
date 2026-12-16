"use client";

import Link from "next/link";
import { useCrmAccess, useCustomers } from "./useCrm";
import { crmCan, reminderDue } from "@/lib/crm";

/** Franja en Inicio: recordatorio de recompra (clientes que aceptan promociones y compraron hace N días o más). */
export function CrmHomeBanner() {
  const { access } = useCrmAccess();
  const on = !!access && crmCan(access, "list") && crmCan(access, "reminder");
  const crm = useCustomers(on);
  if (!on || !crm.loaded || crm.error) return null;
  const days = crm.settings.reminderDays ?? access.rules.reminderDays;
  const n = crm.list.filter((c) => reminderDue(c, days)).length;
  if (!n) return null;
  return (
    <div className="plan-next row between g2 wrap-row" role="status">
      <span>{n === 1 ? "1 cliente compró" : `${n} clientes compraron`} hace {days} días o más y {n === 1 ? "acepta" : "aceptan"} promociones: buen momento para escribirles.</span>
      <Link className="a-btn sm" href="/admin/clientes#escribir">Ver a quién escribir</Link>
    </div>
  );
}
