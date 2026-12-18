"""Captura em ordem os anúncios BLE da balança (filtro por MAC) em data/balanca-frames.jsonl (fora do git).
Uso: ~/.local/share/jarvis-balanca/venv/bin/python scripts/balanca_captura.py [segundos] [MAC]
Serve para calibrar o decodificador: anote o peso que o visor mostrou em cada pesagem."""
import asyncio, json, sys, time
from pathlib import Path
from bleak import BleakScanner

MAC = (sys.argv[2] if len(sys.argv) > 2 else "00:11:22:33:44:55").upper()
SAIDA = Path(__file__).resolve().parent.parent / "data" / "balanca-frames.jsonl"
t0, n, vistos = time.time(), 0, set()  # BlueZ junta tudo num mapa por 'company id': só vale o que é novo


def ao_ver(dev, adv):
    global n
    if dev.address.upper() != MAC:
        return
    for cid, dado in adv.manufacturer_data.items():
        if (cid, dado) in vistos:
            continue
        vistos.add((cid, dado))
        bruto = cid.to_bytes(2, "little") + dado  # o BlueZ separa os 2 primeiros bytes como "company id"
        with SAIDA.open("a") as f:
            f.write(json.dumps({"t": round(time.time() - t0, 2), "em": time.strftime("%F %T"), "bruto": bruto.hex()}) + "\n")
        n += 1
        print(f"{time.time() - t0:5.1f}s  {bruto.hex()}")


async def main(seg):
    async with BleakScanner(ao_ver):
        await asyncio.sleep(seg)
    print(f"{n} anúncios gravados em {SAIDA}")


SAIDA.parent.mkdir(exist_ok=True)
asyncio.run(main(float(sys.argv[1]) if len(sys.argv) > 1 else 45))
