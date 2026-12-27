from PIL import Image, ImageDraw
import math

S = 512
K = 4                      # supersampling
B = S * K

# degradado diagonal azul (se hace a 512 y se amplía)
base = Image.new("RGB", (S, S))
px = base.load()
c1 = (16, 38, 92)
c2 = (26, 116, 194)
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * S)
        px[x, y] = (
            int(c1[0] + (c2[0] - c1[0]) * t),
            int(c1[1] + (c2[1] - c1[1]) * t),
            int(c1[2] + (c2[2] - c1[2]) * t),
        )

img = base.resize((B, B), Image.BILINEAR)
d = ImageDraw.Draw(img)

# lemniscata de Bernoulli (infinito ancho)
a = 186 * K
cx, cy = B // 2, B // 2
rad = 17 * K
N = 1600
GOLD = (242, 201, 58)
for i in range(N + 1):
    t = 2 * math.pi * i / N
    s = math.sin(t)
    den = 1 + s * s
    x = cx + a * math.cos(t) / den
    y = cy + a * 1.6 * (s * math.cos(t)) / den
    d.ellipse([x - rad, y - rad, x + rad, y + rad], fill=GOLD)

# bordes
d.rectangle([0, 0, B - 1, B - 1], outline=(10, 24, 60), width=10 * K)
d.rectangle([10 * K, 10 * K, B - 1 - 10 * K, B - 1 - 10 * K], outline=(255, 255, 255), width=4 * K)

img = img.resize((S, S), Image.LANCZOS)
img.save("assets/icons/titan-breaker.png")
print("ok")
