"""Leitor da balança OK International (OKOK/Chipsea) por anúncio BLE, passivo e local.
Quadro (15 bytes): c0 <contador> <peso x0,01 kg, 2 bytes big-endian> <b4b5> 0a 01 <flag> <MAC>. flag 0x25 = peso travado (confirmado: visor 79,70 = 0x1f22).
Envia o peso travado ao webhook da Saúde (mesmo do relógio) com JARVIS_HEALTH_KEY do .env.local. Dado de saúde só vai ao 127.0.0.1.
Uso: ~/.local/share/jarvis-balanca/venv/bin/python scripts/balanca.py        (fica escutando; --testa roda a autochecagem)"""
import asyncio, json, os, sys, time, urllib.request
from datetime import datetime, timezone
from pathlib import Path

MAC = os.environ.get("JARVIS_BALANCA_MAC", "00:11:22:33:44:55").upper()
RAIZ = Path(__file__).resolve().parent.parent
URL = os.environ.get("JARVIS_URL", "http://127.0.0.1:3000") + "/api/saude/health"


def decodifica(b: bytes) -> tuple[float, bool] | None:
    """(kg, travado) ou None se o quadro não é desta balança. Pesos fora de 20–300 kg são lixo de ruído."""
    if len(b) < 15 or b[0] != 0xC0 or b[6:8] != b"\x0a\x01" or b[9:15] != bytes.fromhex(MAC.replace(":", "")):
        return None
    kg = int.from_bytes(b[2:4], "big") / 100
    return (kg, b[8] & 1 == 1) if 20 <= kg <= 300 else None


def chave() -> str:
    for linha in (RAIZ / ".env.local").read_text().splitlines():
        if linha.startswith("JARVIS_HEALTH_KEY="):
            return linha.split("=", 1)[1].strip().strip("'\"")
    raise SystemExit("JARVIS_HEALTH_KEY ausente no .env.local")


def envia(kg: float):
    corpo = json.dumps({"weight": [{"kilograms": kg, "time": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}]}).encode()
    req = urllib.request.Request(URL, data=corpo, method="POST", headers={"Content-Type": "application/json", "x-api-key": chave()})
    print(time.strftime("%H:%M:%S"), f"{kg:.2f} kg ->", urllib.request.urlopen(req, timeout=10).read().decode(), flush=True)


async def escuta():
    from bleak import BleakScanner
    vistos, ultimo = set(), (0.0, 0.0)  # BlueZ acumula por "company id": só vale quadro novo

    def ao_ver(dev, adv):
        nonlocal ultimo
        if dev.address.upper() != MAC:
            return
        for cid, dado in adv.manufacturer_data.items():
            if (cid, dado) in vistos:
                continue
            vistos.add((cid, dado))
            r = decodifica(cid.to_bytes(2, "little") + dado)
            if r and r[1] and not (abs(r[0] - ultimo[0]) < 0.3 and time.time() - ultimo[1] < 120):  # mesma pesagem não repete
                ultimo = (r[0], time.time())
                try:
                    envia(r[0])
                except Exception as e:
                    print("falha ao enviar:", e, flush=True)
        if len(vistos) > 5000:
            vistos.clear()

    async with BleakScanner(ao_ver):
        await asyncio.Event().wait()


def testa():
    mac = bytes.fromhex(MAC.replace(":", ""))
    assert decodifica(bytes.fromhex("c0161f2200000a0124") + mac) == (79.7, False)       # pesando, ainda oscila
    assert decodifica(bytes.fromhex("c0581f2217700a0125") + mac) == (79.7, True)        # travado (visor: exemplo)
    assert decodifica(bytes.fromhex("c0111eff00000a0124") + mac) == (79.35, False)
    assert decodifica(bytes.fromhex("c003000000000a0124") + mac) is None                # zerada
    assert decodifica(bytes.fromhex("c0581f2217700a0125") + b"\x00" * 6) is None        # outro aparelho
    print("ok balanca")


if __name__ == "__main__":
    testa() if "--testa" in sys.argv else asyncio.run(escuta())
