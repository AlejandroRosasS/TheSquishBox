import { meters, PLAN_LABEL, soles, type Usage } from "@/lib/plans";

/** Barras de consumo del mes contra los topes del plan (Shopin y Admin › Ajustes › Suscripción). */
export function PlanMeters({ usage }: { usage: Usage }) {
  return (
    <ul className="plan-meters">
      {meters(usage).map((m) => (
        <li key={m.key} className={`plan-meter ${m.level}`}>
          <div className="row between g2">
            <span className="plan-meter-l">{m.label}</span>
            <span className="a-cap num">{m.text}</span>
          </div>
          {m.max != null && (
            <span className="plan-bar" role="meter" aria-label={m.label} aria-valuemin={0} aria-valuemax={m.max} aria-valuenow={Math.round(m.used)}>
              <span style={{ width: `${m.pct}%` }} />
            </span>
          )}
          {m.left && <span className="a-cap">{m.left}</span>}
        </li>
      ))}
    </ul>
  );
}

export function planName(u: Pick<Usage, "plan" | "comped" | "plans">): string {
  const p = u.plans[u.plan];
  if (u.comped) return `${PLAN_LABEL[u.plan]} gratis`;
  return p.price > 0 ? `${PLAN_LABEL[u.plan]} · ${soles(p.price)} al mes` : PLAN_LABEL[u.plan];
}
