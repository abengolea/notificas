export type CatalogPlan = {
  id: string;
  nombre: string;
  descripcion: string;
  precio: number;
  creditos: number;
  type: "unitario" | "pack" | "suscripcion";
  activo: boolean;
  orden: number;
};

export const PACK2_PLAN_ID = "pack2";

export const defaultPlans: CatalogPlan[] = [
  {
    id: "individual",
    nombre: "1 envío",
    descripcion: "Una notificación certificada (email o WhatsApp).",
    precio: 500,
    creditos: 1,
    type: "unitario",
    activo: true,
    orden: 1,
  },
  {
    id: PACK2_PLAN_ID,
    nombre: "2 envíos",
    descripcion: "Email y WhatsApp juntos, o dos notificaciones. Una sola compra.",
    precio: 1000,
    creditos: 2,
    type: "pack",
    activo: true,
    orden: 2,
  },
  {
    id: "pack10",
    nombre: "Pack 10",
    descripcion: "10 envíos con descuento del 20%",
    precio: 4000,
    creditos: 10,
    type: "pack",
    activo: true,
    orden: 3,
  },
  {
    id: "pack50",
    nombre: "Pack 50",
    descripcion: "50 envíos con descuento del 30%",
    precio: 17500,
    creditos: 50,
    type: "pack",
    activo: true,
    orden: 4,
  },
  {
    id: "pack100",
    nombre: "Pack 100",
    descripcion: "100 envíos con descuento del 40%",
    precio: 30000,
    creditos: 100,
    type: "pack",
    activo: true,
    orden: 5,
  },
];

export function unitPriceFromPlans(plans: CatalogPlan[]): number {
  const individual = plans.find((p) => p.id === "individual");
  if (individual && typeof individual.precio === "number" && individual.precio > 0) {
    return individual.precio;
  }
  return 500;
}

export function buildPack2Plan(unitPrice: number, orden = 2): CatalogPlan {
  const unit = Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 500;
  return {
    id: PACK2_PLAN_ID,
    nombre: "2 envíos",
    descripcion: "Email y WhatsApp juntos, o dos notificaciones. Una sola compra.",
    precio: Math.round(unit * 2 * 100) / 100,
    creditos: 2,
    type: "pack",
    activo: true,
    orden,
  };
}

function sortPlans(plans: CatalogPlan[]): CatalogPlan[] {
  return [...plans].sort(
    (a, b) => (a.orden || 0) - (b.orden || 0) || (a.creditos || 0) - (b.creditos || 0),
  );
}

/** Garantiza el pack de 2 envíos aunque Firestore todavía no lo tenga. */
export function ensurePack2Plan(plans: CatalogPlan[]): CatalogPlan[] {
  const list = plans.filter((p) => p.activo !== false);
  const unit = unitPriceFromPlans(list.length ? list : defaultPlans);
  const existing = list.find((p) => p.id === PACK2_PLAN_ID);
  if (existing) return sortPlans(list);
  const individualOrden = list.find((p) => p.id === "individual")?.orden ?? 1;
  return sortPlans([...list, buildPack2Plan(unit, individualOrden + 1)]);
}

export function findListedPlan(plans: CatalogPlan[], planId: string): CatalogPlan | undefined {
  return ensurePack2Plan(plans).find((p) => p.id === planId);
}

export function recommendedPlanIdForNeed(need: number, saldo = 0): string | null {
  if (need >= 2 && need < 10) return PACK2_PLAN_ID;
  if (need === 1) return "individual";
  if (need <= 0 && saldo < 2) return PACK2_PLAN_ID;
  return null;
}

function asPlanPartial(value: unknown): Partial<CatalogPlan> | null {
  if (!value || typeof value !== "object") return null;
  return value as Partial<CatalogPlan>;
}

export function checkoutPlanFromDocs(input: {
  planId: string;
  stored?: unknown;
  individualStored?: unknown;
}): CatalogPlan | null {
  const { planId } = input;
  const stored = asPlanPartial(input.stored);
  const individualStored = asPlanPartial(input.individualStored);
  if (stored && typeof stored.nombre === "string" && stored.precio != null && stored.creditos != null) {
    return {
      id: planId,
      nombre: stored.nombre,
      descripcion: typeof stored.descripcion === "string" ? stored.descripcion : "",
      precio: Number(stored.precio),
      creditos: Number(stored.creditos),
      type: stored.type === "pack" || stored.type === "suscripcion" ? stored.type : "unitario",
      activo: stored.activo !== false,
      orden: typeof stored.orden === "number" ? stored.orden : 0,
    };
  }

  const seed: CatalogPlan[] = [];
  if (individualStored && individualStored.precio != null) {
    seed.push({
      id: "individual",
      nombre: typeof individualStored.nombre === "string" ? individualStored.nombre : "1 envío",
      descripcion: typeof individualStored.descripcion === "string" ? individualStored.descripcion : "",
      precio: Number(individualStored.precio),
      creditos: Number(individualStored.creditos ?? 1),
      type: "unitario",
      activo: true,
      orden: 1,
    });
  }
  return findListedPlan(seed.length ? seed : defaultPlans, planId) ?? null;
}
