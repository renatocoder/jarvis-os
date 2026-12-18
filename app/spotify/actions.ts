"use server";
import { ACTIONS, SETTINGS, control, now, playlists, playUri, search, setting, spotifyConnected, spotifyReady, type Setting, type Action, type Now, type Playlist, type Track } from "@/lib/spotify.ts";

export type Music = { ready?: boolean; connected?: boolean; now?: Now | null; playlists?: Playlist[]; tracks?: Track[]; error?: string };
const run = async (f: () => Promise<Music>): Promise<Music> => {
  const base = { ready: spotifyReady(), connected: spotifyConnected() };
  try { return base.connected ? { ...base, ...await f() } : { ...base, error: "Spotify não conectado" }; } catch (e) { return { ...base, error: e instanceof Error ? e.message : String(e) }; }
};

// Estado do player (e as playlists na primeira vez). Chamado de tempos em tempos pelo mini player.
export async function spotifyState(withLists: boolean) {
  return run(async () => ({ now: await now(), playlists: withLists ? await playlists() : undefined }));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function spotifyControl(action: string) {
  return run(async () => {
    if (!(action in ACTIONS)) throw new Error("ação inválida");
    // O Spotify trata "anterior" depois de 3 s de faixa como "voltar ao começo": se já passou disso, aperta duas vezes pra ir à faixa anterior.
    const back = action === "previous" && ((await now())?.progress ?? 0) > 3000;
    await control(action as Action);
    if (back) { await wait(250); await control("previous"); }
    await wait(600); // o Spotify demora um instante a refletir a troca; sem isso a tela mostraria a faixa antiga
    return { now: await now() };
  });
}

export async function spotifySearch(q: string) {
  return run(async () => ({ tracks: q.trim() ? await search(q.trim().slice(0, 100)) : [] }));
}

export async function spotifyPlay(uri: string) {
  return run(async () => {
  await playUri(String(uri));
  await new Promise((r) => setTimeout(r, 600)); // o Spotify demora um instante a refletir a troca
  return { now: await now() };
  });
}

export async function spotifySetting(kind: string, value: string) {
  return run(async () => {
    if (!(SETTINGS as readonly string[]).includes(kind)) throw new Error("ajuste inválido");
    await setting(kind as Setting, String(value));
    return { now: await now() };
  });
}
