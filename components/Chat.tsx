"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { IconImage, IconMic, IconStop, IconX } from "./Icons";
import LuzControles from "./LuzControles";
import TomadaControles from "./TomadaControles";
import { blocks, type Inline } from "@/lib/md";
import { Linked } from "./Linked";
import { Linha } from "./ui";
import { CONVERSA, encerraConversa, fimDeFala, paraFala, type Amostra } from "@/lib/conversa";
import { iniciarSintese } from "@/lib/conversa-sintese";

type Msg = { role: "user" | "assistant"; content: string; images?: string[]; falha?: string };

const RESULT = "\n\u0001RESULT:";
function split(raw: string): string {
  const i = raw.indexOf(RESULT);
  if (i < 0) return raw;
  try { return JSON.parse(raw.slice(i + RESULT.length)) as string; }
  catch { return raw.slice(0, i); }
}

// Foto reduzida no navegador (lado maior 1280 px, JPEG): o modelo enxerga ~900 px e o envio fica leve.
async function shrink(file: File) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

// Áudio gravado (webm/opus) → PCM mono 16 kHz, o formato do Whisper; assim o servidor não precisa de ffmpeg.
async function toPcm16k(blob: Blob) {
  const ctx = new AudioContext();
  const audio = await (async () => {
    try { return await ctx.decodeAudioData(await blob.arrayBuffer()); }
    finally { await ctx.close(); }
  })();
  const off = new OfflineAudioContext(1, Math.ceil(audio.duration * 16000), 16000);
  const src = off.createBufferSource();
  src.buffer = audio;
  src.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0);
}

async function transcrever(blob: Blob, atual: () => boolean): Promise<string> {
  const pcm = await toPcm16k(blob);
  if (!atual()) return "";
  const resposta = await fetch("/api/transcribe", { method: "POST", body: pcm.buffer as ArrayBuffer });
  if (!resposta.ok) throw new Error("Falha na transcrição");
  const res = await resposta.json();
  if (res.error) throw new Error(res.error);
  return atual() && typeof res.text === "string" ? res.text.trim() : "";
}

function Inlines({ parts }: { parts: Inline[] }) {
  return <>{parts.map((p, i) => p.kind === "bold" ? <strong key={i}>{p.text}</strong>
    : p.kind === "code" ? <code key={i} className="break-all rounded bg-raised px-1 text-[0.85em]">{p.text}</code>
    : <Linked key={i} text={p.text} />)}</>;
}

function Rich({ text }: { text: string }) {
  return <div className="space-y-2">{blocks(text).map((b, i) => b.kind === "p"
    ? <p key={i}><Inlines parts={b.inline} /></p>
    : b.kind === "ul"
      ? <ul key={i} className="list-disc space-y-1 pl-5">{b.items.map((it, j) => <li key={j}><Inlines parts={it} /></li>)}</ul>
      : <ol key={i} className="list-decimal space-y-1 pl-5">{b.items.map((it, j) => <li key={j}><Inlines parts={it} /></li>)}</ol>)}</div>;
}

const SUGGESTIONS =["Crie uma tarefa para hoje", "Acende a luz", "Muda o prazo da prova de ...", "Registre um hábito no diário"];

const tool = "grid size-11 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-fg disabled:opacity-50";

export default function Chat() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"conversa" | "dispositivos">("conversa");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [rec, setRec] = useState<"idle" | "recording" | "transcribing">("idle");
  const [conversa, setConversa] = useState<"off" | "ouvindo" | "transcrevendo" | "pensando" | "falando">("off");
  const encerrarVoz = useRef<(() => void) | null>(null);
  const interromperVoz = useRef<(() => void) | null>(null);
  const mensagens = useRef(msgs);
  const imagem = useRef(image);
  const recorder = useRef<MediaRecorder | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const ocupado = useRef(false);
  const gravando = useRef(false);
  const cancelarAudio = useRef(false);
  const montado = useRef(true);
  const audioGeracao = useRef(0);
  const campo = useRef<HTMLInputElement>(null);
  const botaoFechar = useRef<HTMLButtonElement>(null);
  const origem = useRef<HTMLElement | null>(null);

  const fechar = useCallback(() => {
    encerrarVoz.current?.();
    cancelarAudio.current = true;
    if (recorder.current?.state === "recording") recorder.current.stop();
    setOpen(false);
    if (origem.current?.isConnected) origem.current.focus();
  }, []);

  // Os turnos automáticos precisam do histórico e da foto atuais, sem capturar o primeiro render.
  useEffect(() => { mensagens.current = msgs; imagem.current = image; }, [msgs, image]);

  // Aberto pelo menu (lateral no PC, ícone no celular); abrir já aquece o modelo.
  useEffect(() => {
    const show = (e: Event) => {
      const botao = (e as CustomEvent<HTMLElement>).detail;
      origem.current = botao instanceof HTMLElement ? botao
        : document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setTab("conversa");
      setOpen(true);
      fetch("/api/chat");
    };
    window.addEventListener("jarvis:chat", show);
    return () => window.removeEventListener("jarvis:chat", show);
  }, []);

  useEffect(() => {
    if (!open) return;
    // Durante uma resposta ou gravação, o campo está desabilitado.
    if (campo.current && !campo.current.disabled) campo.current.focus();
    else botaoFechar.current?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) {
        e.preventDefault();
        fechar();
      }
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, fechar]);

  useEffect(() => {
    montado.current = true;
    const ocultar = () => {
      if (document.hidden) {
        encerrarVoz.current?.();
        cancelarAudio.current = true;
        if (recorder.current?.state === "recording") recorder.current.stop();
      }
    };
    document.addEventListener("visibilitychange", ocultar);
    return () => {
      montado.current = false;
      encerrarVoz.current?.();
      cancelarAudio.current = true;
      if (recorder.current?.state === "recording") recorder.current.stop();
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
      document.removeEventListener("visibilitychange", ocultar);
    };
  }, []);

  async function mic() {
    if (encerrarVoz.current) return;
    if (rec === "recording") return recorder.current?.stop();
    if (gravando.current || ocupado.current) return;
    const sessao = ++audioGeracao.current;
    gravando.current = true; cancelarAudio.current = false;
    setRec("transcribing");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!montado.current || document.hidden || cancelarAudio.current) {
        stream.getTracks().forEach((t) => t.stop());
        gravando.current = false; setRec("idle"); return;
      }
    } catch {
      gravando.current = false; setRec("idle");
      return setMsgs((m) => [...m, { role: "assistant", content: "Sem acesso ao microfone. Libere a permissão no navegador." }]);
    }
    let r: MediaRecorder;
    try { r = new MediaRecorder(stream); }
    catch {
      stream.getTracks().forEach((t) => t.stop()); gravando.current = false; setRec("idle");
      setMsgs((m) => [...m, { role: "assistant", content: "O navegador não conseguiu iniciar a gravação." }]); return;
    }
    const parts: Blob[] = [];
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      if (sessao !== audioGeracao.current || !montado.current) return;
      setRec("transcribing");
      try {
        if (cancelarAudio.current) return;
        const atual = () => !cancelarAudio.current && montado.current && sessao === audioGeracao.current;
        const texto = await transcrever(new Blob(parts, { type: r.mimeType }), atual);
        if (texto && atual()) await send(texto, true);
      } catch (e) {
        console.error(e);
        if (sessao === audioGeracao.current && montado.current) setMsgs((m) => [...m, { role: "assistant", content: "Não deu certo. Tente de novo." }]);
      } finally { if (sessao === audioGeracao.current && montado.current) { gravando.current = false; setRec("idle"); } }
    };
    recorder.current = r;
    const falhaGravacao = () => {
      if (sessao !== audioGeracao.current || !montado.current) return;
      cancelarAudio.current = true; stream.getTracks().forEach((t) => t.stop());
      gravando.current = false; setRec("idle");
      setMsgs((m) => [...m, { role: "assistant", content: "A gravação falhou. Confira o microfone do navegador." }]);
    };
    r.onerror = falhaGravacao;
    try { r.start(); setRec("recording"); }
    catch { falhaGravacao(); }
  }

  async function conversar() {
    if (encerrarVoz.current) { encerrarVoz.current(); return; }
    if (gravando.current || ocupado.current) return;
    gravando.current = true;
    let ativa = true;
    let fase: typeof conversa = "ouvindo";
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let r: MediaRecorder | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let cancelarSintese: (() => void) | null = null;
    let retornoEscuta: ReturnType<typeof setTimeout> | undefined;
    let amostras: Amostra[] = [];
    let calibracao: Amostra[] = [];
    let inicio = 0;
    let deslocamento = 0;
    let posResposta = false;
    const atual = () => ativa && montado.current && !document.hidden;
    const mudar = (valor: typeof conversa) => { fase = valor; if (montado.current) setConversa(valor); };
    const soltarFala = () => {
      clearTimeout(retornoEscuta);
      interromperVoz.current = null;
      cancelarSintese?.();
      cancelarSintese = null;
    };
    const encerrar = () => {
      if (!ativa) return;
      ativa = false;
      clearInterval(timer);
      soltarFala();
      if (r) {
        r.onstop = null; r.onerror = null; r.ondataavailable = null;
        if (r.state !== "inactive") { try { r.stop(); } catch { /* As tracks também são encerradas abaixo. */ } }
      }
      stream?.getTracks().forEach((t) => t.stop());
      if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
      encerrarVoz.current = null;
      gravando.current = false;
      mudar("off");
    };
    const falhar = (content: string) => {
      if (!atual()) return;
      encerrar();
      setMsgs((m) => [...m, { role: "assistant", content }]);
    };
    encerrarVoz.current = encerrar;
    mudar("ouvindo");

    function escutar(depoisDaResposta = false) {
      if (!atual() || !stream) return;
      soltarFala();
      posResposta = depoisDaResposta;
      inicio = performance.now();
      // Reutiliza o ruído inicial para não calibrar novamente sobre a fala do usuário.
      amostras = [...calibracao];
      deslocamento = calibracao.length ? CONVERSA.calibraMs : 0;
      const partes: Blob[] = [];
      let gravacao: MediaRecorder;
      try { gravacao = new MediaRecorder(stream); }
      catch { falhar("O navegador não conseguiu iniciar a gravação."); return; }
      r = gravacao;
      gravacao.ondataavailable = (e) => partes.push(e.data);
      gravacao.onerror = () => falhar("A gravação falhou. Confira o microfone do navegador.");
      gravacao.onstop = async () => {
        if (!atual()) return;
        const resultado = fimDeFala(amostras);
        if (!resultado.ouviuFala) { encerrar(); return; }
        mudar("transcrevendo");
        try {
          const texto = await transcrever(new Blob(partes, { type: gravacao.mimeType }), atual);
          if (!atual()) return;
          if (!texto || encerraConversa(texto)) { encerrar(); return; }
          mudar("pensando");
          const resposta = await send(texto, true, encerrar);
          if (atual()) falar(resposta);
        } catch (e) {
          console.error(e);
          falhar("Não deu certo. Tente de novo.");
        }
      };
      try { gravacao.start(); mudar("ouvindo"); }
      catch { falhar("A gravação falhou. Confira o microfone do navegador."); }
    }

    function falar(resposta: string) {
      if (!atual()) return;
      const texto = paraFala(resposta);
      if (!texto || !("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
        escutar(true); return;
      }
      soltarFala();
      const utterance = new SpeechSynthesisUtterance(texto);
      mudar("falando");
      // Sem detector durante o TTS: o microfone também recebe a voz do alto-falante.
      // O toque começa a captura imediatamente, sem esperar 200 ms de fala.
      interromperVoz.current = () => escutar();
      const terminou = () => {
        if (!atual()) return;
        // Deixa a cauda do alto-falante desaparecer antes da escuta automática.
        retornoEscuta = setTimeout(() => escutar(true), 300);
      };
      try { cancelarSintese = iniciarSintese(window.speechSynthesis, utterance, terminou); }
      catch { terminou(); }
    }

    try {
      // Criado pelo toque para liberar áudio também nos navegadores móveis.
      ctx = new AudioContext();
      if ("speechSynthesis" in window) window.speechSynthesis.getVoices();
      await ctx.resume();
    } catch { falhar("O navegador não conseguiu iniciar a gravação."); return; }
    if (!atual()) return;
    try {
      const obtido = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!atual()) { obtido.getTracks().forEach((t) => t.stop()); return; }
      stream = obtido;
    } catch { falhar("Sem acesso ao microfone. Libere a permissão no navegador."); return; }
    try {
      const analisador = ctx.createAnalyser();
      analisador.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(analisador);
      const dados = new Float32Array(analisador.fftSize);
      const nivelAtual = () => {
        analisador.getFloatTimeDomainData(dados);
        return Math.min(1, Math.sqrt(dados.reduce((soma, n) => soma + n * n, 0) / dados.length));
      };
      stream.getTracks().forEach((t) => t.addEventListener("ended", () => falhar("A gravação falhou. Confira o microfone do navegador."), { once: true }));
      escutar();
      if (!atual()) return;
      // A amostra zero fixa o relógio da calibração e os limites da primeira captura.
      amostras.push({ t: 0, nivel: nivelAtual() });
      timer = setInterval(() => {
        if (!atual()) { encerrar(); return; }
        if (fase !== "ouvindo") return;
        const agora = performance.now();
        const nivel = nivelAtual();
        if (r?.state === "recording") {
          const t = agora - inicio + deslocamento;
          amostras.push({ t, nivel });
          if (!calibracao.length && t >= CONVERSA.calibraMs) calibracao = amostras.filter((a) => a.t < CONVERSA.calibraMs);
          const resultado = fimDeFala(amostras);
          const esperaVazia = posResposta && !resultado.ouviuFala && agora - inicio < CONVERSA.escutaPosRespostaMs;
          if (resultado.parar && !esperaVazia) {
            mudar("transcrevendo");
            try { r.stop(); } catch { falhar("A gravação falhou. Confira o microfone do navegador."); }
          }
        }
      }, 50);
    } catch { falhar("O navegador não conseguiu iniciar a gravação."); }
  }

  async function send(text: string, deAudio = false, aoFalhar?: () => void): Promise<string> {
    const foto = imagem.current;
    if ((!text.trim() && !foto) || ocupado.current || (gravando.current && !deAudio)) return "";
    ocupado.current = true;
    const reqId = crypto.randomUUID();
    const user: Msg = { role: "user", content: text.trim() || "O que tem nesta imagem?", ...(foto ? { images: [foto] } : {}) };
    setImage(null);
    const next: Msg[] = [...mensagens.current, user];
    setMsgs([...next, { role: "assistant", content: "" }]);
    setBusy(true);
    // Só as últimas 12 mensagens, e só a última leva foto: respeita os limites do servidor.
    const envio = next.slice(-12).map((m, i, a) => (i === a.length - 1 ? { role: m.role, content: m.content, images: m.images } : { role: m.role, content: m.content }));
    try {
      if (!user.images?.length) {
        const rota = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reqId, pedido: user.content, messages: next.slice(0, -1).slice(-6).map(({ role, content }) => ({ role, content })) }) });
        if (!rota.ok) throw new Error("Roteador indisponível");
        const decisao = await rota.json();
        if (decisao.rota !== "chat") {
          const texto = decisao.rota === "flow" ? decisao.msg : decisao.pergunta;
          setMsgs([...next, { role: "assistant", content: texto }]);
          return texto;
        }
      }
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reqId, messages: envio }) });
      if (!res.ok) {
        const erro = (await res.text()).trim() || `HTTP ${res.status}`;
        setMsgs([...next, { role: "assistant", content: "", falha: `Erro: ${erro}` }]);
        aoFalhar?.();
        return erro;
      }
      if (!res.body) throw new Error("sem corpo");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let acc = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        acc += value;
        setMsgs([...next, { role: "assistant", content: split(acc) }]);
        end.current?.scrollIntoView({ block: "end" });
      }
      return split(acc);
    } catch {
      const texto = "Não foi possível concluir o pedido. Confira a /ia e o estado das ações antes de enviar novamente.";
      setMsgs([...next, { role: "assistant", content: texto }]);
      aoFalhar?.();
      return texto;
    } finally { ocupado.current = false; setBusy(false); }
  }

  const statusVoz = conversa === "ouvindo" ? "Ouvindo…"
    : conversa === "transcrevendo" ? "Transcrevendo no seu PC…"
    : conversa === "pensando" ? "Pensando…"
    : conversa === "falando" ? "Falando… use Interromper e falar para responder"
    : rec === "recording" ? "Gravando… toque no quadrado para enviar"
    : rec === "transcribing" ? "Transcrevendo no seu PC…" : "";

  return <>
    {open && (
    <section
      id="jarvis-chat"
      role="dialog"
      aria-label="Chat com o Jarvis"
      className="fixed inset-0 z-40 flex flex-col bg-panel md:inset-x-auto md:right-0 md:w-[26rem] md:border-l border-line"
    >
      <header className="border-b border-line px-5 pt-4">
        <div className="flex items-start justify-between">
          <div><div className="font-medium">Jarvis</div><details className="mt-1 max-w-[17rem] text-xs text-muted"><summary className="min-h-11 cursor-pointer content-center">O que posso pedir</summary><p>Tarefas, lembretes, eventos, mercado, estudo, hábitos, diário, prazos da faculdade e controle da luz. Envie foto ou áudio.</p></details></div>
        <button ref={botaoFechar} onClick={fechar} aria-label="Fechar chat" className="grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-raised hover:text-fg"><IconX /></button>
        </div>
        <div role="tablist" aria-label="Painel do Jarvis" className="mt-3 flex gap-4">
          {([["conversa", "Conversa"], ["dispositivos", "Dispositivos"]] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => { if (id === "dispositivos") encerrarVoz.current?.(); setTab(id); }} className={`min-h-11 border-b-2 px-1 pb-2 text-sm transition-colors motion-reduce:transition-none ${tab === id ? "border-ink text-ink" : "border-transparent text-muted hover:text-fg"}`}>{label}</button>)}
        </div>
      </header>
      {tab === "dispositivos" ? <div className="flex-1 space-y-4 overflow-y-auto p-5"><LuzControles /><TomadaControles /></div> : <>
      <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
        {!msgs.length && (
          <div className="space-y-2">
            <p className="text-muted">Peça tarefas, lembretes, eventos, itens de mercado, registros de estudo, hábitos e diário; consulte ou altere prazos da faculdade e controle a luz. Você também pode enviar uma foto ou áudio.</p>
            <ul>{SUGGESTIONS.map((s) => (
              <Linha as="li" key={s}><button onClick={() => send(s)} disabled={busy || rec !== "idle" || conversa !== "off"} className="min-h-[var(--hit)] w-full text-left text-fg transition-colors hover:bg-raised">
                {s}
              </button></Linha>
            ))}</ul>
          </div>
        )}
        {msgs.map((m, i) => (
          <div
            key={i}
            className={`rounded-xl px-3 py-2 leading-relaxed break-words ${m.role === "user" ? "ml-8 whitespace-pre-wrap bg-raised" : "mr-4"}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- data: URL local, sem otimização */}
            {m.images?.map((b, j) => <img key={j} src={`data:image/jpeg;base64,${b}`} alt="Imagem enviada" className="mb-2 max-h-48 rounded-lg" />)}
            {m.falha ? <p className="text-muted">{m.falha}</p> : m.role === "user" ? m.content : m.content ? <Rich text={m.content} /> : <span className="text-muted">Pensando…</span>}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (gravando.current || ocupado.current) return;
          const input = e.currentTarget.elements.namedItem("q") as HTMLInputElement;
          send(input.value);
          input.value = "";
        }}
        className="border-t border-line p-3"
      >
        {image && (
          <div className="mb-2 flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- data: URL local */}
            <img src={`data:image/jpeg;base64,${image}`} alt="Imagem a enviar" className="size-14 rounded-lg object-cover" />
            <button type="button" onClick={() => setImage(null)} aria-label="Remover imagem" className={tool}><IconX /></button>
          </div>
        )}
        <p role="status" aria-live="polite" className={statusVoz ? "mb-2 text-muted" : "sr-only"}>{statusVoz}</p>
        {conversa === "falando" && <button type="button" onClick={() => interromperVoz.current?.()}
          className="mb-2 min-h-11 w-full bg-raised px-4 py-2 font-medium text-fg">Interromper e falar</button>}
        <button type="button" onClick={conversar} aria-label="Conversar por voz" aria-pressed={conversa !== "off"}
          disabled={conversa === "off" && (busy || rec !== "idle")}
          className={`mb-2 flex min-h-11 w-full items-center justify-center gap-2 px-4 py-2 font-medium disabled:opacity-50 ${conversa === "off" ? "bg-raised text-fg" : "bg-down text-on-accent"}`}>
          {conversa === "off" ? <IconMic /> : <IconStop />}{conversa === "off" ? "Falar" : "Encerrar conversa"}
        </button>
        <div className="flex gap-1.5">
          <label className={`${tool} cursor-pointer`} aria-label="Enviar imagem">
            <IconImage />
            <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) setImage(await shrink(f));
            }} />
          </label>
          <input ref={campo} name="q" aria-label="Mensagem" disabled={busy || rec !== "idle" || conversa !== "off"} placeholder={image ? "Pergunte sobre a imagem…" : "Escreva sua pergunta…"} className="min-w-0 flex-1 disabled:opacity-50" autoComplete="off" />
          <button type="button" onClick={mic} disabled={busy || rec === "transcribing" || conversa !== "off"} aria-label={rec === "recording" ? "Parar e enviar áudio" : "Gravar áudio"}
            className={`${tool} ${rec === "recording" ? "bg-down text-on-accent hover:bg-down hover:text-on-accent" : ""}`}>
            {rec === "recording" ? <IconStop /> : <IconMic />}
          </button>
          <button disabled={busy || rec !== "idle" || conversa !== "off"} className="btn-primary min-h-11 px-4 disabled:opacity-50">Enviar</button>
        </div>
      </form>
      </>}
    </section>
    )}
  </>;
}
