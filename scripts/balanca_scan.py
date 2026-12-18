"""Passo 1 da balança: escuta anúncios BLE por N segundos e mostra o que mudou (a balança só anuncia quando alguém sobe nela).
Uso: ~/.local/share/jarvis-balanca/venv/bin/python scripts/balanca_scan.py [segundos]   (suba na balança descalço, parado, durante a escuta)"""
import asyncio, sys
from bleak import BleakScanner

vistos: dict[str, set[str]] = {}
nomes: dict[str, str] = {}


def ao_ver(dev, adv):
    nomes[dev.address] = adv.local_name or dev.name or nomes.get(dev.address, "")
    for cid, dado in adv.manufacturer_data.items():
        vistos.setdefault(dev.address, set()).add(f"mfr {cid:#06x}: {dado.hex()}")
    for uuid, dado in adv.service_data.items():
        vistos.setdefault(dev.address, set()).add(f"svc {uuid}: {dado.hex()}")


async def main(seg: float):
    async with BleakScanner(ao_ver):
        await asyncio.sleep(seg)
    # quem manda dados que MUDAM durante a escuta é candidato (a balança varia o peso a cada anúncio)
    for end, dados in sorted(vistos.items(), key=lambda kv: -len(kv[1])):
        print(f"{end}  {nomes.get(end) or '(sem nome)'}  variações={len(dados)}")
        for d in sorted(dados)[:6]:
            print("   ", d)


asyncio.run(main(float(sys.argv[1]) if len(sys.argv) > 1 else 40))
