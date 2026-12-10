import { test } from "node:test";
import assert from "node:assert/strict";
import {
  creditsRequiredForIndividualSend,
  creditsRequiredForMailDoc,
  creditsRequiredForNotification,
  empresaMassSendSaldoMessage,
  individualSaldoCallout,
  normalizeEnviosDisponibles,
  walletHrefForNeed,
  walletPurchaseNeed,
} from "./envios";

test("normalizeEnviosDisponibles no deja saldo negativo", () => {
  assert.equal(normalizeEnviosDisponibles(-3), 0);
  assert.equal(normalizeEnviosDisponibles(12.9), 12);
  assert.equal(normalizeEnviosDisponibles(undefined), 0);
});

test("individual cobra 2 solo si elige ambas vías; masivo/API sigue en 1", () => {
  assert.equal(creditsRequiredForIndividualSend("email"), 1);
  assert.equal(creditsRequiredForIndividualSend("whatsapp"), 1);
  assert.equal(creditsRequiredForIndividualSend("ambos"), 2);
  assert.equal(creditsRequiredForNotification("email"), 1);
  assert.equal(creditsRequiredForNotification("whatsapp"), 1);
  assert.equal(creditsRequiredForMailDoc({ waOnly: true, recipientPhone: "3364000000" }), 1);
  assert.equal(creditsRequiredForMailDoc({ waOnly: false, recipientPhone: "3364000000" }), 2);
  assert.equal(creditsRequiredForMailDoc({ waOnly: false, recipientPhone: "" }), 1);
});

test("saldo 0 avisa que no hay envíos para hacer", () => {
  const msg = empresaMassSendSaldoMessage(0);
  assert.equal(msg.empty, true);
  assert.match(msg.title, /La empresa no tiene envíos/);
});

test("saldo positivo dice cuántos envíos hay para el masivo", () => {
  const uno = empresaMassSendSaldoMessage(1);
  assert.equal(uno.empty, false);
  assert.match(uno.title, /1 envío/);
  const muchos = empresaMassSendSaldoMessage(1500);
  assert.match(muchos.title, /1\.500 envíos|1,500 envíos/);
});

test("un usuario nuevo compra 2 envíos de una vez para las dos vías", () => {
  assert.equal(walletPurchaseNeed(0, 2), 2);
  assert.equal(walletPurchaseNeed(0, 1), 1);
  assert.equal(walletPurchaseNeed(1, 2), 1);
  assert.equal(walletPurchaseNeed(2, 2), 0);
  assert.equal(walletHrefForNeed(2), "/dashboard/billetera?need=2");
});

test("el cartel de particulares avisa antes de redactar si no hay saldo", () => {
  const empty = individualSaldoCallout(0, 1);
  assert.equal(empty.kind, "empty");
  assert.match(empty.title, /Todavía no tenés envíos/);
  assert.equal(empty.need, 1);

  const dual = individualSaldoCallout(0, 2);
  assert.equal(dual.need, 2);

  const short = individualSaldoCallout(1, 2);
  assert.equal(short.kind, "short");
  assert.equal(short.need, 1);
});
