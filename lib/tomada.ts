import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";

// Mi Smart Plug pela rede local: scripts/tomada.py via uvx (python-miio). Caminhos montados em runtime (Turbopack).
const UVX = join(homedir(), ".local", "bin", "uvx");
const SCRIPT = ["scripts", "tomada.py"].join("/");
const executar = promisify(execFile);

export type TomadaCmd = "status" | "on" | "off" | "toggle";

// Roda um comando e devolve o estado depois dele, ou null se a tomada não respondeu / não está configurada.
export async function tomada(cmd: TomadaCmd): Promise<{ on: boolean } | null> {
  if (!process.env.MIIO_TOKEN) return null;
  let stdout: string;
  try {
    ({ stdout } = await executar(UVX, ["--from", "python-miio", "python", SCRIPT, cmd], { cwd: process.cwd(), encoding: "utf8", timeout: 20000 }));
  } catch (err) {
    if (!err || typeof err !== "object" || !("stdout" in err) || typeof err.stdout !== "string") return null;
    stdout = err.stdout;
  }
  try { return JSON.parse(stdout.trim().split("\n").pop() ?? "") as { on: boolean }; } catch { return null; }
}
