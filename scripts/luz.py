# Controle local da lâmpada Tuya (Kabum Smart, "device22": declarar os dps antes de ler).
# Uso: luz.py status | on | off | toggle | bright N | temp N | color H S V | mode white|colour|scene
# N em 0-100, H em 0-360, S e V em 0-100. Imprime o estado: {"on","mode","bright","temp","h","s","v"}.
import json, os, sys, tinytuya

ID, CACHE = os.environ["TUYA_DEVICE_ID"], os.path.join("data", "luz-ip")
pct = lambda v: max(10, min(1000, round(float(v) * 10)))  # dps 22/23: 10-1000 (abaixo de 10 a lâmpada apaga)

def abrir(ip):
    d = tinytuya.Device(ID, ip, os.environ["TUYA_LOCAL_KEY"], dev_type="device22", version=float(os.environ.get("TUYA_VERSION", "3.3")))
    d.set_socketTimeout(3)
    d.set_socketRetryLimit(1)
    d.set_dpsUsed({str(i): None for i in range(20, 27)})  # direto: detect_available_dps levava ~30 s
    return d

def achar_ip():  # o roteador troca o IP da lâmpada (DHCP): procura pelo ID na rede e guarda o novo
    for ip, info in tinytuya.deviceScan(False, 8).items():
        if info.get("gwId") == ID:
            os.makedirs("data", exist_ok=True)
            open(CACHE, "w").write(ip)
            return ip

ip = open(CACHE).read().strip() if os.path.exists(CACHE) else os.environ["TUYA_DEVICE_IP"]
d = abrir(ip)
st = d.status()
if "dps" not in st:
    novo = achar_ip()
    if not novo: sys.exit(1)
    d = abrir(novo)
    st = d.status()
dps = st["dps"]

a = sys.argv[1:] or ["status"]
if a[0] == "toggle": d.set_value(20, not dps["20"])
elif a[0] in ("on", "off"): d.set_value(20, a[0] == "on")
elif a[0] == "bright": d.set_multiple_values({20: True, 21: "white" if dps["21"] == "scene" else dps["21"], 22: pct(a[1])})
elif a[0] == "temp": d.set_multiple_values({20: True, 21: "white", 23: max(0, min(1000, round(float(a[1]) * 10)))})
elif a[0] == "color":
    h, s, v = float(a[1]), float(a[2]), float(a[3])
    d.set_multiple_values({20: True, 21: "colour", 24: "%04x%04x%04x" % (round(h) % 360, round(s * 10), round(v * 10))})
elif a[0] == "mode": d.set_multiple_values({20: True, 21: a[1]})
dps = d.status()["dps"]
c = dps["24"]
print(json.dumps({"on": bool(dps["20"]), "mode": dps["21"], "bright": round(dps["22"] / 10), "temp": round(dps["23"] / 10),
                  "h": int(c[0:4], 16), "s": round(int(c[4:8], 16) / 10), "v": round(int(c[8:12], 16) / 10)}))
