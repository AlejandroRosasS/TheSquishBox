import { serviceClient } from "@/lib/db/service";
import { FoldCard } from "./FoldCard";
import { CrmAccessControls } from "./CrmAccessControls";
import { crmAccessFrom, crmCan, customersFrom, hasConsent, CRM_FEATURES } from "@/lib/crm";
import { PLAN_LABEL } from "@/lib/plans";
import { date } from "./format";

/** Ficha de una marca › Clientes y recompras: qué funciones abre su plan, cuántos clientes tiene y días gratis. */
export async function CrmCard({ slug, canEdit }: { slug: string; canEdit: boolean }) {
  const db = serviceClient();
  const [acc, list] = await Promise.all([db.rpc("crm_access", { tenant_slug: slug }), db.rpc("crm_customers", { tenant_slug: slug })]);
  if (acc.error || !acc.data) {
    return (
      <FoldCard id="clientes-y-recompras" title="Clientes y recompras" summary={<span className="warn">Falta la migración 0045</span>}>
        <p className="a-cap">Falta correr la migración 0045_customers.sql en Supabase.</p>
      </FoldCard>
    );
  }
  const a = crmAccessFrom(acc.data);
  const customers = list.error ? [] : customersFrom(list.data);
  const yes = customers.filter(hasConsent).length;
  const open = CRM_FEATURES.filter((f) => crmCan(a, f.key));
  const summary = (
    <>
      <strong>{customers.length} {customers.length === 1 ? "cliente" : "clientes"}</strong>
      <span>· {yes} aceptan promociones</span>
      <span>· {a.trialUntil ? `gratis hasta el ${date(a.trialUntil)}` : open.length ? `usa ${open.length} de ${CRM_FEATURES.length} funciones` : "bloqueado por su plan"}</span>
    </>
  );
  return (
    <FoldCard id="clientes-y-recompras" title="Clientes y recompras" summary={summary}>
      <ul className="shp-list">
        {CRM_FEATURES.map((f) => (
          <li key={f.key}>
            <span className="stack">
              <strong>{f.label}</strong>
              <span className="a-cap">Desde {PLAN_LABEL[a.rules[f.key]]} · {f.help}</span>
            </span>
            <span className={`st ${crmCan(a, f.key) ? "publicado" : "borrador"}`}>{crmCan(a, f.key) ? "Abierto" : "Cerrado"}</span>
          </li>
        ))}
      </ul>
      <CrmAccessControls slug={slug} trialUntil={a.trialUntil} trialDays={a.rules.trialDays} canEdit={canEdit} />
    </FoldCard>
  );
}
