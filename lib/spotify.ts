import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Spotify (Premium): mini player no Hoje. OAuth com PKCE (app sem secret): só SPOTIFY_CLIENT_ID no .env.local.
// Tokens em data/spotify.json (0600). O Spotify só toca num aparelho com o app aberto (PC ou celular).
const file = () => process.env.SPOTIFY_FILE ?? path.join(process.cwd(), "data", "spotify.json");
const SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private";
const NO_DEVICE = "abra o Spotify em algum aparelho";

type State = { refresh?: string; access?: string; expires?: number };
const state = (): State => (existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : {});
function save(s: State) {
  mkdirSync(path.dirname(file()), { recursive: true });
  writeFileSync(file(), JSON.stringify(s), { mode: 0o600 });
  chmodSync(file(), 0o600); // o mode só vale na criação: garante também num arquivo que já existia
}

export const spotifyReady = () => !!process.env.SPOTIFY_CLIENT_ID;
export const spotifyConnected = () => !!state().refresh;
// O Spotify só aceita loopback por IP (não "localhost").
export const spotifyRedirect = (port: string) => `http://127.0.0.1:${port || 80}/api/spotify/callback`;

export function pkce() {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export const authUrl = (redirect: string, st: string, challenge: string) =>
  `https://accounts.spotify.com/authorize?${new URLSearchParams({
    client_id: process.env.SPOTIFY_CLIENT_ID!, response_type: "code", redirect_uri: redirect,
    scope: SCOPES, state: st, code_challenge_method: "S256", code_challenge: challenge,
  })}`;

async function token(params: Record<string, string>) {
  const r = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: process.env.SPOTIFY_CLIENT_ID!, ...params }),
  }).then((r) => r.json());
  if (!r.access_token) throw new Error(r.error === "invalid_grant" ? "acesso ao Spotify expirou, conecte de novo" : r.error_description ?? r.error ?? "Spotify recusou");
  return r as { access_token: string; expires_in: number; refresh_token?: string };
}

export async function connectSpotify(code: string, verifier: string, redirect: string) {
  const t = await token({ grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier });
  if (!t.refresh_token) throw new Error("o Spotify não devolveu o refresh token; tente conectar de novo");
  save({ refresh: t.refresh_token, access: t.access_token, expires: Date.now() + t.expires_in * 1000 });
}

async function access() {
  const s = state();
  if (!s.refresh) throw new Error("Spotify não conectado");
  if (s.access && (s.expires ?? 0) > Date.now() + 60_000) return s.access;
  const t = await token({ grant_type: "refresh_token", refresh_token: s.refresh });
  // O Spotify pode girar o refresh token: se veio um novo, o antigo deixa de valer.
  save({ refresh: t.refresh_token ?? s.refresh, access: t.access_token, expires: Date.now() + t.expires_in * 1000 });
  return t.access_token;
}

async function api<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`https://api.spotify.com/v1${url}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${await access()}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (r.status === 204) return undefined as T;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.error?.reason === "NO_ACTIVE_DEVICE") throw new Error(NO_DEVICE);
    if (j.error?.reason === "PREMIUM_REQUIRED") throw new Error("o Spotify só deixa controlar a música com Premium");
    throw new Error(`Spotify ${r.status}: ${j.error?.message ?? "erro"}`);
  }
  return j as T;
}

export type Now = { playing: boolean; title: string; artist: string; art?: string; device?: string; progress: number; duration: number; volume?: number; shuffle: boolean; repeat: Repeat };
export type Repeat = "off" | "track" | "context";
export type Track = { uri: string; title: string; artist: string };
export type Playlist = { uri: string; name: string };

export async function now(): Promise<Now | null> {
  const p = await api<{ is_playing: boolean; progress_ms?: number; shuffle_state?: boolean; repeat_state?: Repeat; item?: { name: string; duration_ms?: number; artists: { name: string }[]; album?: { images: { url: string }[] } }; device?: { name: string; volume_percent?: number | null } } | undefined>("/me/player");
  if (!p?.item) return null;
  const imgs = p.item.album?.images ?? [];
  return {
    playing: p.is_playing, title: p.item.name, artist: p.item.artists.map((a) => a.name).join(", "), art: imgs[0]?.url, device: p.device?.name,
    progress: p.progress_ms ?? 0, duration: p.item.duration_ms ?? 0, volume: p.device?.volume_percent ?? undefined, shuffle: !!p.shuffle_state, repeat: p.repeat_state ?? "off",
  };
}

export const ACTIONS = { play: ["PUT", "/me/player/play"], pause: ["PUT", "/me/player/pause"], next: ["POST", "/me/player/next"], previous: ["POST", "/me/player/previous"] } as const;
export type Action = keyof typeof ACTIONS;
export const URI = /^spotify:(track|playlist|album):[A-Za-z0-9]+$/;

export async function control(action: Action) {
  const [method, url] = ACTIONS[action];
  await api(url, { method });
}

// Sem aparelho ativo, o Spotify devolve NO_ACTIVE_DEVICE: tenta de novo no primeiro aparelho aberto.
export async function playUri(uri: string) {
  if (!URI.test(uri)) throw new Error("música inválida");
  const body = uri.startsWith("spotify:track:") ? { uris: [uri] } : { context_uri: uri };
  try { await api("/me/player/play", { method: "PUT", body }); } catch (e) {
    if ((e as Error).message !== NO_DEVICE) throw e;
    const { devices } = await api<{ devices: { id: string }[] }>("/me/player/devices");
    if (!devices[0]) throw e;
    await api(`/me/player/play?device_id=${devices[0].id}`, { method: "PUT", body });
  }
}

export async function search(q: string): Promise<Track[]> {
  const r = await api<{ tracks: { items: { uri: string; name: string; artists: { name: string }[] }[] } }>(`/search?${new URLSearchParams({ q, type: "track", limit: "10" })}`);
  return r.tracks.items.map((t) => ({ uri: t.uri, title: t.name, artist: t.artists.map((a) => a.name).join(", ") }));
}

export async function playlists(): Promise<Playlist[]> {
  const r = await api<{ items: ({ uri: string; name: string } | null)[] }>("/me/playlists?limit=20");
  return r.items.filter((p): p is Playlist => !!p).map((p) => ({ uri: p.uri, name: p.name }));
}

// Volume (0–100), aleatório e repetição: o valor vem do cliente, então é validado antes de ir pro Spotify.
export const SETTINGS = ["volume", "shuffle", "repeat"] as const;
export type Setting = (typeof SETTINGS)[number];
export async function setting(kind: Setting, value: string) {
  const q = (name: string, v: string) => api(`/me/player/${kind}?${new URLSearchParams({ [name]: v })}`, { method: "PUT" });
  if (kind === "volume") {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error("volume inválido");
    return q("volume_percent", String(n));
  }
  if (kind === "shuffle") {
    if (value !== "true" && value !== "false") throw new Error("valor inválido");
    return q("state", value);
  }
  if (kind === "repeat") {
    if (!["off", "track", "context"].includes(value)) throw new Error("valor inválido");
    return q("state", value);
  }
  throw new Error("ajuste inválido");
}
