// npm test — vault temporário com um Manual e rotinas de exemplo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
process.env.JARVIS_VAULT = root;
for (const d of ["vida", "modelos", "rotina", "saude"]) mkdirSync(path.join(root, d));
const manual = `# Treino, dieta e rotina
> O Jarvis lê a linha "Carbo por dia" e os suplementos do "Manual (mar)": manter o formato.
| Dia | O quê |
|---|---|
| Ter | Torso A + Aula |
| Qua | Limbs A + Aula manhã + MDS à noite ou Jiu |
| Qui | Descanso + Aula |
| Sáb | Limbs B |

| Treino | Exercícios |
|---|---|
| **Torso A (ter)** | supino, barra fixa, paralela |
| **Limbs A (qua)** | agachamento (2), flexora (1), JM press (francês saiu em 04/04) |
| **Limbs B (sáb)** | stiff, hack |

- **Carbo por dia:** seg/qui/dom ~90 g · ter/sáb ~210 g · qua/sex ~340 g. Fontes: arroz.
- **Manual (mar):** manhã creatina, L-teanina, taurina · pré-Jiu sal, taurina, beta-alanina ·
  noite magnésio, zinco, boro.

| Dia | Protocolo |
|---|---|
| Qua | Contraste: sauna 10–15 min + gelo 6–10 min (pós-Jiu) |
`;
writeFileSync(path.join(root, "vida", "Treino, dieta e rotina.md"), manual);
writeFileSync(path.join(root, "vida", "Saúde.md"), "## Medidas\n| Data | Peso | Obs. |\n|---|---|---|\n| dez/2025 | 87 kg | prime |\n| 26/09/2026 | 80 kg | magrão |\n");
writeFileSync(path.join(root, "modelos", "Saúde.md"), "---\ntipo: saude\ndata:\n---\n# {{title}}\n");
// Quarta 2026-10-07: leitura feita, lanche pré-Jiu feito (refeição: não conta como treino), Jiu não feito, almoço não.
writeFileSync(path.join(root, "rotina", "2026-10-07.md"), `---
tipo: rotina
---
- [x] 12:00–12:45 Almoço: 300 g de acém #refeicao
- [x] 17:00–17:30 Lanche pré-Jiu: ovos #refeicao
- [ ] 19:00–20:30 Jiu-jitsu
- [x] 22:00–22:30 Leitura #se-possivel
- [x] 22:30–22:45 Suplementos + meditação
`);
writeFileSync(path.join(root, "saude", "2026-10-01.md"), "---\ntipo: saude\npeso: 80,2\nagua: true\n---\n# x\n\n## Treino — Limbs A\n- Agachamento: 100x6, 90x8\n");
writeFileSync(path.join(root, "saude", "2026-10-06.md"), "---\ntipo: saude\nagua: true\n---\n# x\n");
const s = await import("./saude.ts");

test("lê as tabelas do Manual: semana, treinos, carbo, suplementos e recovery", () => {
  const p = s.plan();
  assert.deepEqual(p.workouts[1], { name: "Limbs A", exercises: [
    { name: "Agachamento", sets: 2 }, { name: "Flexora", sets: 1 }, { name: "JM press", sets: null }] });
  assert.equal(p.carbs.sab, 210);
  assert.equal(p.supplements[2].when, "Noite");
  const qua = s.dayPlan("2026-10-07", p);
  assert.equal(qua.lifts?.name, "Limbs A");
  assert.equal(qua.jiu, true);
  assert.equal(qua.carbs, 340);
  assert.match(qua.recovery!, /Contraste/);
  assert.equal(s.dayPlan("2026-10-10", p).lifts?.name, "Limbs B"); // sábado (acento)
  assert.equal(s.dayPlan("2026-10-08", p).rest, true);
});

test("hábitos: rotina marca sozinho, refeição não conta como treino, dieta só com todas as refeições", () => {
  const h = Object.fromEntries(s.habits("2026-10-07").map((x) => [x.key, x]));
  assert.equal(h.leitura.auto, true);
  assert.equal(h.meditar.done, true);
  assert.equal(h.treino.done, false);
  assert.equal(h.dieta.done, true); // as duas refeições da rotina feitas
  assert.equal(h.agua.done, false);
});

test("sequência conta de ontem se hoje ainda não foi", () => {
  assert.equal(s.streak("agua", "2026-10-07"), 1); // 06 sim, 05 não
});

test("logbook: séries com vírgula decimal, e a última sessão do exercício", () => {
  assert.deepEqual(s.parseSets("102,5x6, 90x8"), [{ kg: 102.5, reps: 6 }, { kg: 90, reps: 8 }]);
  assert.equal(s.formatSets([{ kg: 102.5, reps: 6 }, { kg: 90, reps: 8 }]), "102,5x6, 90x8");
  assert.deepEqual(s.lastSets("agachamento", "2026-10-07"), { date: "2026-10-01", sets: [{ kg: 100, reps: 6 }, { kg: 90, reps: 8 }] });
  assert.equal(s.lastSets("agachamento", "2026-10-01"), null);
});

test("peso: histórico do Saúde.md + notas do dia, em ordem", () => {
  assert.deepEqual(s.weights(), [{ date: "2026-09-26", kg: 80 }, { date: "2026-10-01", kg: 80.2 }]);
});

test("suplementos: a linha da pilha atual vale no lugar do Manual (mar)", () => {
  const p = s.parsePlan("- **Pilha atual (12/10):** manhã creatina 8 g, maca · pré-treino citrulina, sal ·\n  noite magnésio, boro\n");
  assert.deepEqual(p.supplements.map((x) => x.when), ["Manhã", "Pré-treino", "Noite"]);
  assert.equal(p.supplements[2].items, "magnésio, boro");
});
