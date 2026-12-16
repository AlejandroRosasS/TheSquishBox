import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { listBrands } from "@/lib/shopin/data";
import { serviceClient } from "@/lib/db/service";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { PlansEditor, RunReviewButton } from "@/components/shopin/PlansEditor";
import { date } from "@/components/shopin/format";
import { PLAN_IDS, PLAN_LABEL, plansFrom, rulesFrom } from "@/lib/plans";
import { SeoRulesEditor } from "@/components/shopin/SeoRulesEditor";
import { seoRulesFrom } from "@/lib/seo/access";
import { LinksSettingsEditor } from "@/components/shopin/LinksSettingsEditor";
import { linksSettingsFrom } from "@/lib/seo/links";
import { CrmRulesEditor } from "@/components/shopin/CrmRulesEditor";
import { crmRulesFrom } from "@/lib/crm";

export default function PlanesPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Planes />
    </Suspense>
  );
}

const KIND: Record<string, string> = {
  near: "Está cerca del tope",
  over: "Pasó el tope este mes",
  scheduled: "Cambio de plan programado",
  remind7: "Recordatorio: 7 días",
  remind1: "Recordatorio: mañana",
  changed: "Plan cambiado",
  emails_cut: "Tope de correos: aviso por Telegram",
  telegram_cut: "Tope de Telegram: aviso por correo",
  pay_ok: "Recibo de pago",
  pay_failed: "Cobro fallido / sin tarjeta",
  pay_lapsed: "Volvió a Free por falta de pago",
  srv_paid: "Recibo de servicio",
  srv_ok: "Servicio aceptado",
  srv_no: "Servicio no aceptado",
  srv_done: "Servicio entregado",
  srv_failed: "Renovación de servicio fallida",
  srv_paused: "Servicio en pausa por falta de pago",
};

/** Precios, topes y reglas de los planes + qué marca está en cuál y los avisos enviados. */
async function Planes() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const db = serviceClient();
  const [brands, settings, accounts, notices, secrets] = await Promise.all([
    listBrands(),
    db.from("platform_settings").select("key, value").in("key", ["plans", "plan_rules", "seo_rules", "links", "crm_rules"]),
    db.from("tenant_accounts").select("tenant_id, plan, comped, plan_next, plan_next_at"),
    db.from("plan_notices").select("id, tenant_id, kind, period, sent_to, ok, error, created_at").order("created_at", { ascending: false }).limit(30),
    db.from("platform_secrets").select("key").in("key", ["bing", "dataforseo"]),
  ]);
  const secretKeys = new Set((secrets.data ?? []).map((x) => x.key as string));
  const ready = !accounts.error && !notices.error;
  const val = (k: string) => settings.data?.find((s) => s.key === k)?.value;
  const plans = plansFrom(val("plans"));
  const rules = rulesFrom(val("plan_rules"));
  const acc = new Map(((accounts.data ?? []) as { tenant_id: string; plan: string; comped: boolean; plan_next: string | null; plan_next_at: string | null }[]).map((a) => [a.tenant_id, a]));
  const name = new Map(brands.map((b) => [b.id, b]));

  return (
    <ShopinShell current="planes" email={access.email}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Planes</h1>
          <p className="a-sub">Precios (IGV incluido), topes y reglas para todas las marcas. Cada marca ve su plan y su consumo en Ajustes › Suscripción.</p>
        </div>
        {access.role === "owner" && ready && <RunReviewButton />}
      </div>
      {!ready && <p className="shp-err">Falta correr las migraciones 0029 y 0030 en Supabase.</p>}

      <PlansEditor plans={plans} rules={rules} canEdit={access.role === "owner"} />
      <SeoRulesEditor rules={seoRulesFrom(val("seo_rules"))} canEdit={access.role === "owner"} />
      <CrmRulesEditor rules={crmRulesFrom(val("crm_rules"))} canEdit={access.role === "owner"} />
      <LinksSettingsEditor settings={linksSettingsFrom(val("links"))} has={{ bing: secretKeys.has("bing"), dataforseo: secretKeys.has("dataforseo") }} canEdit={access.role === "owner"} />

      <section className="a-card">
        <h2 className="a-label">Marcas por plan</h2>
        <ul className="shp-list">
          {brands.map((b) => {
            const a = acc.get(b.id);
            const plan = a && (PLAN_IDS as string[]).includes(a.plan) ? PLAN_LABEL[a.plan as "free"] : "—";
            return (
              <li key={b.id}>
                <span className="stack">
                  <Link href={`/app/m/${b.slug}`}><strong>{b.name}</strong></Link>
                  {a?.plan_next && <span className="a-cap">Pasa a {PLAN_LABEL[a.plan_next as "free"] ?? a.plan_next} el {date(a.plan_next_at)}</span>}
                </span>
                <span className={`st ${a?.comped ? "publicado" : "borrador"}`}>{plan}{a?.comped ? " gratis" : ""}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="a-card">
        <h2 className="a-label">Avisos enviados</h2>
        {(notices.data ?? []).length === 0 ? (
          <p className="a-sub">Todavía no se mandó ningún aviso de plan.</p>
        ) : (
          <ul className="shp-list">
            {(notices.data ?? []).map((n) => (
              <li key={n.id}>
                <span className="stack">
                  <strong>{name.get(n.tenant_id)?.name ?? "Marca"} · {KIND[n.kind] ?? n.kind}</strong>
                  <span className={n.ok ? "a-cap" : "a-cap warn"}>{n.ok ? `A ${(n.sent_to ?? []).join(", ")}` : n.error ?? "No salió"}</span>
                </span>
                <span className="a-cap">{date(n.created_at, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </ShopinShell>
  );
}
