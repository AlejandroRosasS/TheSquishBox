import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { channelReady } from "@/lib/alerts/channels";
import { telegramBotName } from "@/lib/alerts/server";
import { defaultPrefs } from "@/lib/shopin/avisos/config";
import { loadPerson } from "@/lib/shopin/avisos/people";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { AvisosLive, type OpenItem, type SendRow } from "@/components/shopin/AvisosLive";

export const metadata = { title: "Avisos" };

export default function AvisosPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Avisos />
    </Suspense>
  );
}

/** Avisos: cada usuario de Shopin elige qué le avisa el bot y dónde (su chat, un grupo, su correo). */
async function Avisos() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const db = serviceClient();
  const [person, open, sends, bot] = await Promise.all([
    loadPerson(db, access.userId).catch(() => null),
    db.from("platform_alert_state").select("key, kind, title, first_at, notified_at").eq("open", true).order("first_at"),
    db.from("platform_alert_sends").select("id, kind, channel, recipient, title, ok, error, created_at").eq("user_id", access.userId).order("id", { ascending: false }).limit(15),
    telegramBotName(),
  ]);
  const migrated = !open.error;

  return (
    <ShopinShell current="avisos" email={access.email}>
      <AvisosLive
        initial={person?.prefs ?? defaultPrefs(access.role === "support" ? "support" : "owner", access.email)}
        role={access.role === "support" ? "support" : "owner"}
        migrated={migrated}
        ready={{ telegram: channelReady("telegram"), email: channelReady("email") }}
        bot={bot}
        open={(open.data ?? []) as OpenItem[]}
        sends={(sends.data ?? []) as SendRow[]}
      />
    </ShopinShell>
  );
}
