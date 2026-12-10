/** Saldo de envíos disponibles (campo Firestore `creditos`). Nunca negativo. */
export function normalizeEnviosDisponibles(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/** Un envío certificado (WhatsApp o email) consume exactamente 1 crédito. */
export function creditsRequiredForNotification(channel?: "whatsapp" | "email"): number {
  void channel;
  return 1;
}

/** Canal de un envío individual (1:1). En masivos, `ambos` sigue valiendo 1 por destinatario. */
export type CanalIndividual = "email" | "whatsapp" | "ambos";

/** En individual, cada vía es un envío. Email+WhatsApp = 2. */
export function creditsRequiredForIndividualSend(canal: CanalIndividual): number {
  return canal === "ambos" ? 2 : 1;
}

/** Misma regla 1:1 a partir del documento `mail`. */
export function creditsRequiredForMailDoc(mail: {
  waOnly?: unknown;
  recipientPhone?: unknown;
}): number {
  const waOnly = mail.waOnly === true;
  const phone = String(mail.recipientPhone ?? "").trim();
  if (!waOnly && phone) return 2;
  return 1;
}

export function canAffordCredits(available: unknown, needed: number): boolean {
  return normalizeEnviosDisponibles(available) >= Math.max(0, Math.floor(needed));
}

/** Cuántos envíos conviene comprar ahora (1 o 2) para cubrir el envío. */
export function walletPurchaseNeed(saldo: unknown, creditsNeeded: number): 0 | 1 | 2 {
  const available = normalizeEnviosDisponibles(saldo);
  const needed = Math.max(0, Math.floor(creditsNeeded));
  if (available >= needed) return 0;
  const missing = needed - available;
  if (needed >= 2 && available === 0) return 2;
  return missing >= 2 ? 2 : 1;
}

export function walletHrefForNeed(need: 0 | 1 | 2, base = "/dashboard/billetera"): string {
  if (need <= 0) return base;
  const join = base.includes("?") ? "&" : "?";
  return `${base}${join}need=${need}`;
}

export type IndividualSaldoCallout = {
  kind: "ok" | "empty" | "short";
  title: string;
  body: string;
  need: 0 | 1 | 2;
};

/** Cartel para particulares: no dejes redactar a ciegas si no hay saldo. */
export function individualSaldoCallout(
  saldo: unknown,
  creditsNeeded: number,
): IndividualSaldoCallout {
  const available = normalizeEnviosDisponibles(saldo);
  const needed = Math.max(1, Math.floor(creditsNeeded));
  const need = walletPurchaseNeed(available, needed);
  if (available >= needed) {
    return {
      kind: "ok",
      title: available === 1 ? "Te queda 1 envío" : `Te quedan ${available.toLocaleString("es-AR")} envíos`,
      body: "Cada vía (email o WhatsApp) consume 1 envío. Las dos juntas, 2.",
      need: 0,
    };
  }
  if (available <= 0) {
    return {
      kind: "empty",
      title: "Todavía no tenés envíos",
      body: "Cada notificación certificada consume 1 envío. Email y WhatsApp juntos consumen 2, y se compran de una sola vez. El texto se guarda en borradores.",
      need,
    };
  }
  return {
    kind: "short",
    title: needed > 1 ? "Este envío consume 2 envíos" : "No te alcanza el saldo",
    body:
      available === 1
        ? "Te queda 1 envío y las dos vías se cobran como 2. Comprá el que falta, o 2 juntos."
        : `Te ${available === 1 ? "queda 1 envío" : `quedan ${available.toLocaleString("es-AR")} envíos`} y este mensaje necesita ${needed}.`,
    need,
  };
}

export type EmpresaMassSendSaldoMessage = {
  empty: boolean;
  title: string;
  body: string;
};

/** Primer aviso de saldo cuando la empresa arma un envío masivo por su cuenta. */
export function empresaMassSendSaldoMessage(creditos: unknown): EmpresaMassSendSaldoMessage {
  const n = normalizeEnviosDisponibles(creditos);
  if (n <= 0) {
    return {
      empty: true,
      title: "La empresa no tiene envíos",
      body: "El saldo de la empresa es 0. Pedile a Notificas que recargue envíos. Podés armar un borrador, pero no se puede despachar un envío masivo hasta que haya saldo.",
    };
  }
  return {
    empty: false,
    title: `La empresa tiene ${n.toLocaleString("es-AR")} ${n === 1 ? "envío" : "envíos"}`,
    body: "Cada destinatario consume 1 envío del saldo de la empresa. Si el lote supera el saldo, el envío no arranca.",
  };
}
