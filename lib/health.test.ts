// npm test — relógio: envios repetidos, dia de Brasília, noite, fases, séries, treinos e peso. Vault temporário.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
process.env.JARVIS_VAULT = root;
mkdirSync(path.join(root, "saude"));
const h = await import("./health.ts");
const v = await import("./vault.ts");

const NOW = Date.parse("2026-10-12T15:00:00Z");
// Noite de 11 → 12/10: 23:00–07:00 em Brasília (02:00–10:00 UTC), 30 min acordado no meio.
const night = {
  session_end_time: "2026-10-12T10:00:00Z", duration_seconds: 8 * 3600,
  stages: [
    { stage: "4", start_time: "2026-10-12T02:00:00Z", end_time: "2026-10-12T04:00:00Z", duration_seconds: 7200 },
    { stage: "5", start_time: "2026-10-12T04:00:00Z", end_time: "2026-10-12T05:30:00Z", duration_seconds: 5400 },
    { stage: "1", start_time: "2026-10-12T05:30:00Z", end_time: "2026-10-12T06:00:00Z", duration_seconds: 1800 },
    { stage: "6", start_time: "2026-10-12T06:00:00Z", end_time: "2026-10-12T10:00:00Z", duration_seconds: 14400 },
  ],
};
const payload = {
  timestamp: "2026-10-12T15:00:00Z", app_version: "1.9.22",
  // 02:30 UTC de 12/10 ainda é 11/10 em Brasília.
  steps: [{ count: 500, start_time: "2026-10-12T02:30:00Z", end_time: "2026-10-12T02:45:00Z" }, { count: 3000, start_time: "2026-10-12T12:00:00Z", end_time: "2026-10-12T13:00:00Z" }],
  sleep: [night],
  // HRV: uma amostra dentro da noite, uma de dia (fica de fora). SpO2 em balde.
  heart_rate_variability: [{ rmssd_millis: 60, time: "2026-10-12T05:00:00Z" }, { rmssd_millis: 20, time: "2026-10-12T14:00:00Z" }],
  oxygen_saturation: [{ time: "2026-10-12T04:00:00Z", avg: 96, min: 93, max: 98, percentage: 96 }],
  heart_rate: [{ bpm: 50, time: "2026-10-12T12:00:00Z" }, { time: "2026-10-12T12:05:00Z", avg: 70, min: 60, max: 150, bpm: 70 }],
  resting_heart_rate: [{ bpm: 52, time: "2026-10-12T11:00:00Z" }],
  exercise: [{ type: "44", start_time: "2026-10-12T13:00:00Z", end_time: "2026-10-12T14:30:00Z", duration_seconds: 5400 }],
  active_calories: [{ calories: 400, start_time: "2026-10-12T13:10:00Z", end_time: "2026-10-12T13:40:00Z" }, { calories: 100, start_time: "2026-10-12T16:00:00Z", end_time: "2026-10-12T16:30:00Z" }],
  hydration: [{ liters: 1.5, start_time: "2026-10-12T12:00:00Z", end_time: "2026-10-12T12:00:01Z" }],
  weight: [{ kilograms: 83.44, time: "2026-10-12T11:00:00Z" }],
  unknown_thing: [{ x: 1 }],
};

test("junta sem repetir e separa o dia de Brasília", () => {
  const raw = {};
  assert.deepEqual(h.merge(raw, payload, NOW), { days: ["2026-10-11", "2026-10-12"], skipped: 0 });
  h.merge(raw, payload, NOW); // reenvio
  assert.equal(h.summarize(raw, "2026-10-12").passos, 3000);
  assert.equal(h.summarize(raw, "2026-10-11").passos, 500);
});

test("noite conta pro dia em que acorda; fases, HRV/SpO2 só da noite; FC, treino e água", () => {
  const raw = {};
  h.merge(raw, payload, NOW);
  const d = h.summarize(raw, "2026-10-12");
  assert.deepEqual([d.sono_min, d.sono_leve_min, d.sono_profundo_min, d.sono_rem_min, d.sono_acordado_min, d.deitou, d.acordou],
    [450, 120, 90, 240, 30, "23:00", "07:00"]);
  assert.equal(d.hrv, 60);
  assert.deepEqual([d.spo2, d.spo2_min], [96, 93]);
  assert.deepEqual([d.fc_media, d.fc_max, d.fc_repouso], [60, 150, 52]); // amostra e balde juntos
  assert.deepEqual(d.exercises, [{ hm: "10:00", type: "44", name: "Artes marciais", min: 90, kcal: 400 }]);
  assert.equal(d.treino_min, 90);
  assert.equal(d.agua_ml, 1500);
  assert.equal(d.peso, 83.4);
  assert.equal(h.summarize(raw, "2026-10-11").sono_min, undefined);
});

test("formato inválido é recusado; registro implausível é ignorado; envio vazio é válido", () => {
  assert.throws(() => h.merge({}, [], NOW));
  assert.throws(() => h.merge({}, { steps: {} }, NOW));
  const raw = {};
  const r = h.merge(raw, { steps: [
    { count: 1 }, // sem horário
    { count: -5, start_time: "2026-10-12T12:00:00Z", end_time: "2026-10-12T12:10:00Z" }, // negativo
    { count: 10, start_time: "2026-10-12T12:00:00", end_time: "2026-10-12T12:10:00" }, // sem fuso
    { count: 10, start_time: "2026-10-12T12:00:00Z", end_time: "2026-10-12T11:00:00Z" }, // fim antes do começo
    { count: 7, start_time: "2026-10-12T13:00:00Z", end_time: "2026-10-12T13:10:00Z" },
  ] }, NOW);
  assert.deepEqual(r, { days: ["2026-10-12"], skipped: 4 });
  assert.equal(h.summarize(raw, "2026-10-12").passos, 7);
  assert.deepEqual(h.merge({}, { timestamp: "x", app_version: "1" }, NOW), { days: [], skipped: 0 });
});

test("duas fontes no mesmo horário: não se sobrescrevem nem somam em dobro", () => {
  const raw = {};
  const s = (count: number, app: string) => ({ count, start_time: "2026-10-12T12:00:00Z", end_time: "2026-10-12T13:00:00Z", metadata: { data_origin: app } });
  h.merge(raw, { steps: [s(5000, "com.sec.android.app.shealth"), s(4200, "com.google.android.apps.fitness")] }, NOW);
  assert.equal(h.summarize(raw, "2026-10-12").passos, 5000);
});

test("título do treino vira uma linha só", () => {
  const raw = {};
  h.merge(raw, { exercise: [{ type: "70", title: "## Perna\n- [ ] injetado", start_time: "2026-10-12T13:00:00Z", end_time: "2026-10-12T14:00:00Z", duration_seconds: 3600 }] }, NOW);
  assert.equal(h.summarize(raw, "2026-10-12").exercises[0].name, "Perna - [ ] injetado");
});

test("grava no vault e não sobrescreve peso digitado", () => {
  const f = "saude/2026-10-12.md";
  writeFileSync(path.join(root, f), "---\ndata: 2026-10-12\npeso: 82.0\n---\n# 2026-10-12\n");
  const raw = {};
  h.merge(raw, payload, NOW);
  h.writeDay(f, h.summarize(raw, "2026-10-12"));
  const n = v.parse(v.read(f)!);
  assert.equal(n.data.peso, "82.0");
  assert.equal(n.data.sono_min, "450");
  assert.equal(n.data.acordou, "07:00");
  assert.match(n.body, /## Relógio\n- 10:00: Artes marciais, 90 min, 400 kcal/);
  // Recalculado sem o treino e sem as fases: o que sumiu sai da nota; o peso digitado fica.
  h.writeDay(f, { sono_min: 400, exercises: [] });
  const m = v.parse(v.read(f)!);
  assert.equal(m.data.sono_min, "400");
  assert.equal(m.data.sono_rem_min, undefined);
  assert.equal(m.data.peso, "82.0");
  assert.doesNotMatch(m.body, /Relógio/);
});
