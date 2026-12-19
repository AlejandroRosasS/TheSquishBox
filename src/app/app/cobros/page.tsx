import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { listBrands } from "@/lib/shopin/data";
import { serviceClient } from "@/lib/db/service";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { BillingEditor } from "@/components/shopin/BillingEditor";
import { OpenAttempt } from "@/components/shopin/OpenAttempt";
import { date } from "@/components/shopin/format";
import { billingFrom } from "@/lib/billing/server";
import { PLAN_LABEL, soles, type PlanId } from "@/lib/plans";
import { hubCurrencies, money } from "@/lib/billing/currency";

export default function CobrosPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Cobros />
    </Suspense>
  );
}

const STATE: Record<string, { label: string; cls: string }> = {
  none: { label: "Sin cobro", cls: "borrador" },
  active: { label: "Al día", cls: "publicado" },
  grace: { label: "En gracia", cls: "borrador warn" },
  lapsed: { label: "Volvió a Free", cls: "borrador" },
};

/** Cobro de planes: llaves, interruptor, estado de cada marca y últimos cobros. */
async function Cobros() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const db = serviceClient();
  const [brands, setting, hubSetting, secret, accounts, profiles, charges] = await Promise.all([
    listBrands(),
    db.from("platform_settings").select("value").eq("key", "billing").maybeSingle(),
    db.from("platform_settings").select("value").eq("key", "billing_hub").maybeSingle(),
    db.from("platform_secrets").select("value").eq("key", "culqi").maybeSingle(),
    db.from("tenant_accounts").select("tenant_id, plan, comped, paid_until, billing_state, grace_until, monthly_fee"),
    db.from("billing_profiles").select("tenant_id, card_brand, card_last4, live"),
    db.from("billing_charges").select("*").order("created_at", { ascending: false }).limit(40),
  ]);
  const ready = !accounts.error && !profiles.error && !charges.error && !secret.error;
  const b = billingFrom(setting.data?.value);
  const pk = (secret.data?.value as { publicKey?: string } | null)?.publicKey ?? "";
  const keyMode = pk.startsWith("pk_live_") ? "live" : pk.startsWith("pk_test_") ? "test" : null;
  type Acc = { tenant_id: string; plan: PlanId | null; comped: boolean; paid_until: string | null; billing_state: string; grace_until: string | null; monthly_fee: number | null };
  const acc = new Map(((accounts.data ?? []) as Acc[]).map((a) => [a.tenant_id, a]));
  const card = new Map(((profiles.data ?? []) as { tenant_id: string; card_brand: string | null; card_last4: string | null }[]).map((p) => [p.tenant_id, [p.card_brand, p.card_last4 ? `•••• ${p.card_last4}` : ""].filter(Boolean).join(" ")]));
  const name = new Map(brands.map((x) => [x.id, x]));
  const paying = [...acc.values()].filter((a) => !a.comped && a.billing_state === "active" && a.plan && a.plan !== "free");
  const monthly = paying.reduce((s, a) => s + Number(a.monthly_fee ?? 0), 0);

  return (
    <ShopinShell current="cobros" email={access.email}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Cobros</h1>
          <p className="a-sub">Cobro automático de los planes con tarjeta guardada. {b.enabled ? `Prendido · ${paying.length} marcas pagando · ${soles(monthly)} al mes.` : "Apagado: nadie ve el pago con tarjeta todavía."}</p>
        </div>
      </div>
      {!ready && <p className="shp-err">Falta correr la migración 0032_billing.sql en Supabase.</p>}

      {(charges.data ?? []).some((c) => c.status === "processing") && (
        <section className="a-card stack g2" aria-labelledby="cb-open">
          <h2 className="a-label" id="cb-open">Cobros por confirmar</h2>
          <p className="a-sub">Culqi no respondió al cobrar: puede que se haya cobrado o no. Mientras esté aquí, esa marca no se vuelve a cobrar. Búscalo en CulqiPanel (metadata «attempt» = número de intento) y resuélvelo. Si tienes el webhook de Culqi configurado, se resuelve solo.</p>
          <ul className="shp-list">
            {(charges.data ?? []).filter((c) => c.status === "processing").map((c) => (
              <li key={c.id}>
                <span className="stack">
                  <strong>Intento {c.id} · {(c.tenant_id && name.get(c.tenant_id)?.name) || (c.product && c.product !== "shopin" ? `Cliente de ${c.product}` : "Marca")} · {PLAN_LABEL[c.plan as PlanId] ?? c.plan} · {money(Number(c.amount), c.currency)}{c.live ? "" : " (prueba)"}</strong>
                  <span className="a-cap">{date(c.created_at, true)}{c.error ? ` · ${c.error}` : ""}</span>
                </span>
                {access.role === "owner" && <OpenAttempt attempt={c.id} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {ready && <BillingEditor enabled={b.enabled} graceDays={b.graceDays} retryDays={b.retryDays} keyMode={keyMode} canEdit={access.role === "owner"} hubUsd={hubCurrencies(hubSetting.data?.value).includes("USD")} />}

      <section className="a-card">
        <h2 className="a-label">Marcas</h2>
        <ul className="shp-list">
          {brands.map((x) => {
            const a = acc.get(x.id);
            const st = a?.comped ? { label: "Gratis", cls: "publicado" } : STATE[a?.billing_state ?? "none"] ?? STATE.none;
            return (
              <li key={x.id}>
                <span className="stack">
                  <Link href={`/app/m/${x.slug}`}><strong>{x.name}</strong></Link>
                  <span className="a-cap">
                    {PLAN_LABEL[(a?.plan ?? "free") as PlanId] ?? a?.plan}
                    {a?.billing_state === "active" && a.paid_until ? ` · pagado hasta ${date(a.paid_until)}` : ""}
                    {a?.billing_state === "grace" && a.grace_until ? ` · gracia hasta ${date(a.grace_until)}` : ""}
                    {card.get(x.id) ? ` · ${card.get(x.id)}` : ""}
                  </span>
                </span>
                <span className={`st ${st.cls}`}>{st.label}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="a-card">
        <h2 className="a-label">Últimos cobros</h2>
        {(charges.data ?? []).length === 0 ? (
          <p className="a-sub">Todavía no hay cobros.</p>
        ) : (
          <ul className="shp-list">
            {(charges.data ?? []).map((c) => (
              <li key={c.id}>
                <span className="stack">
                  <strong>{(c.tenant_id && name.get(c.tenant_id)?.name) || (c.product && c.product !== "shopin" ? `Cliente de ${c.product}` : "Marca")} · {PLAN_LABEL[c.plan as PlanId] ?? c.plan} · {money(Number(c.amount), c.currency)}{c.live ? "" : " (prueba)"}</strong>
                  <span className={c.status === "paid" ? "a-cap" : "a-cap warn"}>{c.status === "paid" ? "Pagado" : c.status === "processing" ? "Por confirmar" : c.status === "void" ? `No se cobró (revisado)` : `Rechazado: ${c.error ?? ""}`}</span>
                </span>
                <span className="a-cap">{date(c.created_at, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </ShopinShell>
  );
}
