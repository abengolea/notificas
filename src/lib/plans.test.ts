import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PACK2_PLAN_ID,
  buildPack2Plan,
  checkoutPlanFromDocs,
  defaultPlans,
  ensurePack2Plan,
  findListedPlan,
  recommendedPlanIdForNeed,
} from "./plan-catalog";

test("el catálogo por defecto incluye 1 envío y 2 envíos", () => {
  const one = defaultPlans.find((p) => p.id === "individual");
  const two = defaultPlans.find((p) => p.id === PACK2_PLAN_ID);
  assert.equal(one?.creditos, 1);
  assert.equal(two?.creditos, 2);
  assert.equal(two?.precio, (one?.precio ?? 0) * 2);
});

test("ensurePack2Plan agrega el pack de 2 si Firestore no lo tiene", () => {
  const without = defaultPlans.filter((p) => p.id !== PACK2_PLAN_ID);
  const merged = ensurePack2Plan(without);
  const two = merged.find((p) => p.id === PACK2_PLAN_ID);
  assert.ok(two);
  assert.equal(two?.creditos, 2);
  assert.equal(two?.precio, 1000);
  const ids = merged.map((p) => p.id);
  assert.ok(ids.indexOf("individual") < ids.indexOf(PACK2_PLAN_ID));
  assert.ok(ids.indexOf(PACK2_PLAN_ID) < ids.indexOf("pack10"));
});

test("ensurePack2Plan no duplica ni pisa un pack2 ya cargado", () => {
  const custom = buildPack2Plan(800, 2);
  const merged = ensurePack2Plan([
    { ...defaultPlans[0], precio: 800 },
    custom,
  ]);
  const twos = merged.filter((p) => p.id === PACK2_PLAN_ID);
  assert.equal(twos.length, 1);
  assert.equal(twos[0].precio, 1600);
});

test("findListedPlan resuelve pack2 aunque la lista no lo traiga", () => {
  const found = findListedPlan(
    defaultPlans.filter((p) => p.id !== PACK2_PLAN_ID),
    PACK2_PLAN_ID,
  );
  assert.equal(found?.id, PACK2_PLAN_ID);
  assert.equal(found?.creditos, 2);
});

test("recommendedPlanIdForNeed apunta a 2 envíos cuando hace falta el doble canal", () => {
  assert.equal(recommendedPlanIdForNeed(2), PACK2_PLAN_ID);
  assert.equal(recommendedPlanIdForNeed(1), "individual");
  assert.equal(recommendedPlanIdForNeed(0, 0), PACK2_PLAN_ID);
  assert.equal(recommendedPlanIdForNeed(0, 5), null);
});

test("el checkout arma pack2 desde el precio unitario de Firestore", () => {
  const plan = checkoutPlanFromDocs({
    planId: PACK2_PLAN_ID,
    stored: null,
    individualStored: { precio: 800, creditos: 1, nombre: "Individual" },
  });
  assert.equal(plan?.id, PACK2_PLAN_ID);
  assert.equal(plan?.creditos, 2);
  assert.equal(plan?.precio, 1600);
});
