import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { criarExecucoes, TTL } from "./execucoes.ts";

test("reserva durável deduplica concorrência, reload, running e falha ambígua", async () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-")), arquivo = join(dir, "execucoes.json");
  try {
    const r = criarExecucoes(arquivo); let chamadas = 0;
    let liberar!: (s: string) => void;
    const primeiro = r.umaVez("id", "acao", () => { chamadas++; return new Promise<string>((resolve) => { liberar = resolve; }); });
    const segundo = await criarExecucoes(arquivo).umaVez("id", "acao", async () => { chamadas++; return "duplicado"; });
    assert.equal(segundo.status, "running"); assert.equal(chamadas, 1);
    liberar("feito"); assert.equal((await primeiro).msg, "feito");
    assert.equal((await r.umaVez("id", "acao", async () => { chamadas++; return "duplicado"; })).msg, "feito");
    await r.umaVez("erro", "acao", async () => { chamadas++; throw new Error("timeout depois do efeito"); });
    assert.equal((await r.umaVez("erro", "acao", async () => { chamadas++; return "duplicado"; })).status, "failed");
    assert.equal(chamadas, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("TTL de 24 horas expira sem esperar tempo real", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-ttl-")); let agora = 0;
  try {
    const r = criarExecucoes(join(dir, "execucoes.json"), () => agora);
    assert.equal(r.reservar("id", "flow").nova, true);
    agora = TTL - 1; assert.equal(r.reservar("id", "flow").nova, false);
    agora = TTL; assert.equal(r.reservar("id", "flow").nova, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("trava registra o pid do processo durante a alteração e é liberada depois", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-pid-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  try {
    const r = criarExecucoes(arquivo, () => {
      assert.equal(readFileSync(join(trava, "pid"), "utf8"), String(process.pid));
      return Date.now();
    });
    assert.equal(r.reservar("id", "acao").nova, true);
    assert.equal(existsSync(trava), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("trava com mais de 30 segundos é recolhida mesmo com pid vivo", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-velha-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  try {
    mkdirSync(trava);
    writeFileSync(join(trava, "pid"), String(process.pid));
    const antiga = new Date(Date.now() - 60_000);
    utimesSync(trava, antiga, antiga);
    assert.equal(criarExecucoes(arquivo).reservar("id", "acao").nova, true);
    assert.equal(existsSync(trava), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("trava recente de processo morto é recolhida", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-morta-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  try {
    let pid = 999999;
    for (;;) {
      try { process.kill(pid, 0); }
      catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") break; }
      pid++;
    }
    mkdirSync(trava);
    writeFileSync(join(trava, "pid"), String(pid));
    assert.equal(criarExecucoes(arquivo).reservar("id", "acao").nova, true);
    assert.equal(existsSync(trava), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("trava viva e recente espera e falha fechada sem alterar o registro", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-viva-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  try {
    const r = criarExecucoes(arquivo);
    r.reservar("existente", "acao");
    const antes = readFileSync(arquivo, "utf8");
    mkdirSync(trava);
    writeFileSync(join(trava, "pid"), String(process.pid));
    const inicio = Date.now();
    assert.throws(() => r.reservar("id", "acao"), { code: "EEXIST" });
    const espera = Date.now() - inicio;
    assert.ok(espera >= 1900 && espera < 5000, `espera de ${espera} ms`);
    assert.equal(readFileSync(arquivo, "utf8"), antes);
    assert.equal(readFileSync(join(trava, "pid"), "utf8"), String(process.pid));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("trava sem pid só é recolhida depois de 30 segundos", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-sem-pid-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  try {
    mkdirSync(trava);
    assert.throws(() => criarExecucoes(arquivo).reservar("id", "acao"), { code: "EEXIST" });
    assert.equal(existsSync(trava), true);
    assert.equal(existsSync(join(trava, "pid")), false);
    assert.equal(existsSync(arquivo), false);
    const antiga = new Date(Date.now() - 60_000);
    utimesSync(trava, antiga, antiga);
    assert.equal(criarExecucoes(arquivo).reservar("id", "acao").nova, true);
    assert.equal(existsSync(trava), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("recolher uma trava observada não apaga outra que ocupou o mesmo caminho", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-trocada-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  const retirada = join(dir, "trava-retirada");
  const morto = 123456789;
  try {
    mkdirSync(trava);
    writeFileSync(join(trava, "pid"), String(morto));
    t.mock.method(process, "kill", (pid: number) => {
      if (pid === morto) {
        // Outro coletor já recolheu a trava antiga e um escritor adquiriu a nova.
        renameSync(trava, retirada);
        mkdirSync(trava);
        writeFileSync(join(trava, "pid"), String(process.pid));
        throw Object.assign(new Error("Processo morto"), { code: "ESRCH" });
      }
      assert.equal(pid, process.pid);
      return true;
    });
    assert.throws(() => criarExecucoes(arquivo).reservar("id", "acao"), { code: "EEXIST" });
    assert.equal(readFileSync(join(trava, "pid"), "utf8"), String(process.pid));
    assert.equal(existsSync(arquivo), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("trava removida durante a alteração não mascara uma reserva concluída", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-removida-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  try {
    const r = criarExecucoes(arquivo, () => {
      rmSync(trava, { recursive: true, force: true });
      return Date.now();
    });
    assert.equal(r.reservar("id", "acao").nova, true);
    assert.equal(JSON.parse(readFileSync(arquivo, "utf8"))[0].id, "id");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("liberação de uma trava substituída preserva o novo dono", () => {
  const dir = mkdtempSync(join(tmpdir(), "execucoes-trava-novo-dono-"));
  const arquivo = join(dir, "execucoes.json"), trava = `${arquivo}.lock`;
  try {
    const r = criarExecucoes(arquivo, () => {
      renameSync(trava, join(dir, "trava-antiga"));
      mkdirSync(trava);
      writeFileSync(join(trava, "pid"), String(process.pid));
      return Date.now();
    });
    assert.equal(r.reservar("id", "acao").nova, true);
    assert.equal(readFileSync(join(trava, "pid"), "utf8"), String(process.pid));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
