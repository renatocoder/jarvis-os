import path from "node:path";
import { pipeline, env, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

// Whisper local (CPU) para o áudio do chat: o som não sai do PC. O modelo baixa uma vez do Hugging Face para data/modelos.
env.cacheDir = path.join(process.cwd(), "data", "modelos");
const MODEL = process.env.WHISPER_MODEL ?? "onnx-community/whisper-small";
let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

// Recebe PCM mono 16 kHz (o navegador já converte) e devolve o texto em português.
export async function transcribe(pcm: Float32Array) {
  asr ??= pipeline("automatic-speech-recognition", MODEL, { dtype: "q8" }) as Promise<AutomaticSpeechRecognitionPipeline>;
  const out = await (await asr)(pcm, { language: "portuguese", task: "transcribe", chunk_length_s: 30 });
  return (Array.isArray(out) ? out[0] : out).text.trim();
}
