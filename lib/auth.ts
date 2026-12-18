import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

// PIN do app: o hash (scrypt) e o segredo da sessão ficam no .env.local; o navegador guarda só um cookie assinado.
export const COOKIE = "jarvis_auth";
export const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;

const hex = (b: Buffer) => b.toString("hex");
const safeEq = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

// Indica se o PIN já pode ser usado; sem configuração, só /pin permite criar o primeiro PIN.
export const pinEnabled = () => !!process.env.JARVIS_PIN_HASH && !!process.env.JARVIS_SESSION_SECRET;

// Só uma das duas peças (hash ou segredo da sessão) = configuração quebrada: falha fechada, nunca "aberto".
export const pinParcial = () => !!process.env.JARVIS_PIN_HASH !== !!process.env.JARVIS_SESSION_SECRET;
export const MSG_PIN_PARCIAL = "Configuração do PIN incompleta (falta JARVIS_PIN_HASH ou JARVIS_SESSION_SECRET no .env.local). Acesso bloqueado: rode `npm run pin` no PC para recriar o PIN.";

export function hashPin(pin: string) {
  const salt = randomBytes(16);
  return `${hex(salt)}:${hex(scryptSync(pin, salt, 32))}`;
}

function pinMatches(pin: string) {
  const [salt, hash] = (process.env.JARVIS_PIN_HASH ?? "").split(":");
  if (!salt || !hash) return false;
  return safeEq(scryptSync(pin, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}

const sign = (exp: string) => createHmac("sha256", process.env.JARVIS_SESSION_SECRET ?? "").update(exp).digest("hex");

export function makeToken(now = Date.now()) {
  const exp = String(now + SESSION_DAYS * 864e5);
  return `${exp}.${sign(exp)}`;
}

export function validToken(token: string | undefined, now = Date.now()) {
  if (!process.env.JARVIS_SESSION_SECRET) return false;
  const [exp, sig] = (token ?? "").split(".");
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < now) return false;
  return safeEq(Buffer.from(sign(exp)), Buffer.from(sig));
}

// Trava global (app de um usuário só): 5 erros seguidos → 15 min sem aceitar nem o PIN certo.
const state = ((globalThis as { __pinLock?: { fails: number; until: number } }).__pinLock ??= { fails: 0, until: 0 });

export function tryPin(pin: string, now = Date.now()): { ok: true } | { ok: false; waitMin?: number } {
  if (now < state.until) return { ok: false, waitMin: Math.ceil((state.until - now) / 60_000) };
  if (pinMatches(pin)) { state.fails = 0; return { ok: true }; }
  if (++state.fails >= MAX_FAILS) { state.fails = 0; state.until = now + LOCK_MS; return { ok: false, waitMin: LOCK_MS / 60_000 }; }
  return { ok: false };
}

export const resetLock = () => { state.fails = 0; state.until = 0; };

const setEnv = (txt: string, k: string, v: string) => {
  const re = new RegExp(`^${k}=.*$`, "m");
  return re.test(txt) ? txt.replace(re, `${k}=${v}`) : `${txt.replace(/\n*$/, "\n")}${k}=${v}\n`;
};

// Cria/troca o PIN: grava hash + segredo novo no .env.local (0600) e já vale no processo atual, sem reiniciar.
export function savePin(pin: string, file = process.env.JARVIS_ENV_FILE ?? ".env.local") {
  const hash = hashPin(pin), secret = randomBytes(32).toString("hex");
  let env = existsSync(file) ? readFileSync(file, "utf8") : "";
  env = setEnv(setEnv(env, "JARVIS_PIN_HASH", hash), "JARVIS_SESSION_SECRET", secret);
  writeFileSync(file, env, { mode: 0o600 });
  chmodSync(file, 0o600);
  process.env.JARVIS_PIN_HASH = hash;
  process.env.JARVIS_SESSION_SECRET = secret;
  resetLock();
}

export const validPinFormat = (pin: string) => /^\d{6,}$/.test(pin);
