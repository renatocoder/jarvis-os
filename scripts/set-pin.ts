// npm run pin — cria/troca o PIN do app. Pede no terminal (não aparece nem fica em histórico) e grava
// JARVIS_PIN_HASH e JARVIS_SESSION_SECRET no .env.local. Trocar o PIN gera segredo novo e derruba as sessões.
import { createInterface } from "node:readline";
import { savePin, validPinFormat } from "../lib/auth.ts";

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
// Esconde o que é digitado.
(rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
const ask = (q: string) => new Promise<string>((ok) => { process.stdout.write(q); rl.question("", (a) => { process.stdout.write("\n"); ok(a); }); });

const pin = await ask("Novo PIN (mínimo 6 dígitos): ");
if (!validPinFormat(pin)) { console.error("PIN precisa ter só números e pelo menos 6."); process.exit(1); }
if (pin !== (await ask("Repita o PIN: "))) { console.error("Os PINs não batem."); process.exit(1); }
rl.close();

savePin(pin);
console.log("PIN gravado. Reinicie para valer: npm run build && systemctl --user restart jarvis");
