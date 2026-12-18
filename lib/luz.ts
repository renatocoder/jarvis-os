import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";

// Lâmpada Tuya pela rede local: scripts/luz.py via uvx (tinytuya). Caminhos montados em runtime (Turbopack).
const UVX = join(homedir(), ".local", "bin", "uvx");
const SCRIPT = ["scripts", "luz.py"].join("/");
const executar = promisify(execFile);

export type Luz = { on: boolean; mode: string; bright: number; temp: number; h: number; s: number; v: number };
export type LuzCmd = "status" | "on" | "off" | "toggle" | "bright" | "temp" | "color" | "mode";

// Roda um comando e devolve o estado depois dele, ou null se a lâmpada não respondeu / não está configurada.
export async function luz(cmd: LuzCmd, ...args: number[] | string[]): Promise<Luz | null> {
  if (!process.env.TUYA_LOCAL_KEY) return null;
  let stdout: string;
  try {
    ({ stdout } = await executar(UVX, ["--from", "tinytuya", "python", SCRIPT, cmd, ...args.map(String)], { cwd: process.cwd(), encoding: "utf8", timeout: 30000 }));
  } catch (err) {
    if (!err || typeof err !== "object" || !("stdout" in err) || typeof err.stdout !== "string") return null;
    stdout = err.stdout;
  }
  try { return JSON.parse(stdout.trim().split("\n").pop() ?? "") as Luz; } catch { return null; }
}
