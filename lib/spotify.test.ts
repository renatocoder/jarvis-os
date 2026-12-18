// npm test — PKCE, renovação do token e erros do Spotify, com fetch de mentira (sem rede, arquivo temporário).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "spotify-"));
process.env.SPOTIFY_FILE = path.join(dir, "spotify.json");
process.env.SPOTIFY_CLIENT_ID = "cid";
const sp = await import("./spotify.ts");

const json = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status });
const mock = (f: (url: string, init?: RequestInit) => Response) => { globalThis.fetch = (async (u: string, i?: RequestInit) => f(String(u), i)) as typeof fetch; };

test("PKCE: verifier de 43–128 chars e challenge = base64url(sha256(verifier))", () => {
  const { verifier, challenge } = sp.pkce();
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
  const u = new URL(sp.authUrl("http://127.0.0.1:3000/api/spotify/callback", "st", challenge));
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("code_challenge"), challenge);
  assert.equal(u.searchParams.get("client_id"), "cid");
});

test("token vencido: renova e grava o refresh novo quando o Spotify gira", async () => {
  writeFileSync(process.env.SPOTIFY_FILE!, JSON.stringify({ refresh: "velho", access: "a", expires: 0 }));
  mock((url) => url.includes("/api/token") ? json({ access_token: "novo", expires_in: 3600, refresh_token: "girado" }) : json({}, 204));
  await sp.control("pause");
  assert.equal(JSON.parse(readFileSync(process.env.SPOTIFY_FILE!, "utf8")).refresh, "girado");
});

test("sem aparelho ativo: erro amigável; tocar tenta o primeiro aparelho aberto", async () => {
  writeFileSync(process.env.SPOTIFY_FILE!, JSON.stringify({ refresh: "r", access: "a", expires: Date.now() + 3_600_000 }));
  const calls: string[] = [];
  mock((url, init) => {
    calls.push(`${init?.method ?? "GET"} ${url.replace("https://api.spotify.com/v1", "")}`);
    if (url.endsWith("/devices")) return json({ devices: [{ id: "d1" }] });
    if (url.endsWith("/play")) return json({ error: { reason: "NO_ACTIVE_DEVICE" } }, 404);
    return json({}, 204);
  });
  await assert.rejects(sp.control("play"), /abra o Spotify/);
  await sp.playUri("spotify:track:abc123");
  assert.deepEqual(calls.slice(-3), ["PUT /me/player/play", "GET /me/player/devices", "PUT /me/player/play?device_id=d1"]);
});

test("URI inválida é recusada antes de chamar o Spotify", async () => {
  mock(() => { throw new Error("não devia chamar"); });
  for (const u of ["", "spotify:user:x", "https://x.com", "spotify:track:a b", "spotify:track:abc\n"]) await assert.rejects(sp.playUri(u), /inválida/);
});

test("now() lê progresso, duração, volume, aleatório e repetição", async () => {
  writeFileSync(process.env.SPOTIFY_FILE!, JSON.stringify({ refresh: "r", access: "a", expires: Date.now() + 3_600_000 }));
  mock(() => json({ is_playing: true, progress_ms: 61000, shuffle_state: true, repeat_state: "track", device: { name: "PC", volume_percent: 40 },
    item: { name: "Faixa", duration_ms: 200000, artists: [{ name: "A" }, { name: "B" }], album: { images: [{ url: "grande" }, { url: "media" }] } } }));
  const n = await sp.now();
  assert.deepEqual(n, { playing: true, title: "Faixa", artist: "A, B", art: "grande", device: "PC", progress: 61000, duration: 200000, volume: 40, shuffle: true, repeat: "track" });
});

test("ajustes: volume, aleatório e repetição inválidos nunca chegam ao Spotify", async () => {
  mock(() => { throw new Error("não devia chamar"); });
  for (const [k, v] of [["volume", "101"], ["volume", "-1"], ["volume", "1.5"], ["volume", "abc"], ["shuffle", "sim"], ["repeat", "all"]] as const) await assert.rejects(sp.setting(k, v), /inválido/);
  const calls: string[] = [];
  mock((url) => { calls.push(url.replace("https://api.spotify.com/v1", "")); return json({}, 204); });
  await sp.setting("volume", "30"); await sp.setting("repeat", "off");
  assert.deepEqual(calls, ["/me/player/volume?volume_percent=30", "/me/player/repeat?state=off"]);
});
