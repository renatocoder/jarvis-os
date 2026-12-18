# Controle local da Mi Smart Plug (chuangmi.plug.hmi206) pela rede, via python-miio.
# Uso: tomada.py status | on | off | toggle. Imprime {"on": bool}.
import json, os, sys, warnings
warnings.filterwarnings("ignore")
from miio import ChuangmiPlug

p = ChuangmiPlug(os.environ["MIIO_IP"], os.environ["MIIO_TOKEN"], model="chuangmi.plug.hmi206")
a = (sys.argv[1:] or ["status"])[0]
if a == "toggle": a = "off" if p.status().is_on else "on"
if a == "on": p.on()
elif a == "off": p.off()
print(json.dumps({"on": bool(p.status().is_on)}))
