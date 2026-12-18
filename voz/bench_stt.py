"""Compara motores de transcrição nos mesmos WAVs (16 kHz mono) de uma pasta. Uso: bench_stt.py pasta modelo [modelo...]
Sem pasta de áudio real, gera frases com o Piper. Só local."""
import os, sys, time, wave, subprocess, glob
from pathlib import Path
import numpy as np
from logica import carrega_cuda
carrega_cuda()
from faster_whisper import WhisperModel
from logica import VOCABULARIO, corrige_nome

def vram():
    return subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader"], capture_output=True, text=True).stdout.strip()

def ler(p):
    with wave.open(p) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        return x if w.getframerate() == 16000 else x[:: w.getframerate() // 16000]

pasta, modelos = sys.argv[1], sys.argv[2:]
wavs = sorted(glob.glob(pasta + "/*.wav"))
for nome in modelos:
    dev, tipo = ("cpu", "int8") if nome.endswith(":cpu") else ("cuda", "int8_float16")
    t = time.time(); m = WhisperModel(nome.split(":")[0], device=dev, compute_type=tipo); print(f"== {nome} carga {time.time()-t:.0f}s, VRAM {vram()}")
    for w in wavs:
        t = time.time()
        segs, _ = m.transcribe(ler(w), language="pt", beam_size=5, initial_prompt=VOCABULARIO, hotwords="Jarvis", vad_filter=True, condition_on_previous_text=False); segs = list(segs)
        print(f"  {time.time()-t:4.1f}s  {os.path.basename(w)[:22]:22} -> {corrige_nome(' '.join(s.text.strip() for s in segs))}")
    del m
