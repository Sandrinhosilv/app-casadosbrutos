"""Gera os ícones do app instalável a partir da logo (src/assets/logo.png).
Rode só se a logo mudar:  python scripts/gerar-icones.py"""
from PIL import Image, ImageDraw, ImageFont
import os

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(RAIZ, "public")
logo = Image.open(os.path.join(RAIZ, "src", "assets", "logo.png")).convert("RGBA")
w, h = logo.size
# o selo redondo ocupa a imagem inteira (500 x 500): recorta o quadrado central
lado = min(w, h)
cx, cy = w // 2, h // 2
selo = logo.crop((cx - lado // 2, cy - lado // 2, cx + lado // 2, cy + lado // 2))

def icone(tam, escala=1.0, arquivo=None):
    fundo = Image.new("RGBA", (tam, tam), (18, 26, 21, 255))
    t = int(tam * escala)
    s = selo.resize((t, t), Image.LANCZOS)
    fundo.alpha_composite(s, ((tam - t) // 2, (tam - t) // 2))
    fundo.convert("RGB").save(os.path.join(PUB, arquivo), optimize=True)
    print("  ok", arquivo)

icone(192, 1.0, "icon-192.png")
icone(512, 1.0, "icon-512.png")
icone(512, 0.78, "icon-maskable-512.png")  # Android recorta em círculo: deixa margem
icone(180, 0.92, "apple-touch-icon.png")    # iPhone arredonda os cantos sozinho

# selo da notificação no Android: só a silhueta branca (o sistema pinta)
b = Image.new("RGBA", (96, 96), (0, 0, 0, 0))
d = ImageDraw.Draw(b)
d.ellipse((6, 6, 90, 90), outline=(255, 255, 255, 255), width=7)
try:
    fonte = ImageFont.truetype("arialbd.ttf", 34)
except OSError:
    fonte = ImageFont.load_default()
d.text((48, 49), "CB", fill=(255, 255, 255, 255), font=fonte, anchor="mm")
b.save(os.path.join(PUB, "badge-96.png"))
print("  ok badge-96.png")
