import { Fragment } from "react";
import type { ProductSection } from "@/lib/types";
import { Rich } from "@/components/Rich";

/** Bloques de texto: las líneas que empiezan con «- » van como lista; el resto, como párrafos. */
function blocks(body: string): ({ kind: "p"; text: string } | { kind: "ul"; items: string[] })[] {
  const out: ({ kind: "p"; text: string } | { kind: "ul"; items: string[] })[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const item = line.match(/^[-•]\s+(.*)$/);
    const last = out[out.length - 1];
    if (item) {
      if (last?.kind === "ul") last.items.push(item[1]);
      else out.push({ kind: "ul", items: [item[1]] });
    } else if (last?.kind === "p") last.text += `\n${line}`;
    else out.push({ kind: "p", text: line });
  }
  return out;
}

/** Descripción larga por secciones de la ficha («Qué incluye», «Cómo trabajamos»…). */
export function ProductSections({ sections }: { sections: ProductSection[] }) {
  return sections.map((s, i) => (
    <div className="info-item" key={i}>
      <h3>{s.title}</h3>
      {blocks(s.body).map((b, j) => (
        <Fragment key={j}>
          {b.kind === "ul" ? (
            <ul className="body muted pdp-list">{b.items.map((t, k) => <li key={k}><Rich text={t} /></li>)}</ul>
          ) : (
            <p className="body muted"><Rich text={b.text} /></p>
          )}
        </Fragment>
      ))}
    </div>
  ));
}
