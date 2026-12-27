from PIL import Image, ImageDraw
import math

G = 128          # rejilla de dibujo
S = 512          # tamaño final
img = Image.new("RGB", (G, G), (12, 8, 18))
px = img.load()

cx, cy = 64, 58

# fondo con rayos dorados
d0 = ImageDraw.Draw(img)
for i in range(28):
    a1 = (i / 28) * 2 * math.pi
    a2 = ((i + 0.55) / 28) * 2 * math.pi
    r = 200
    col = (52, 36, 10) if i % 2 == 0 else (30, 20, 6)
    d0.polygon([
        (cx, cy),
        (cx + math.cos(a1) * r, cy + math.sin(a1) * r),
        (cx + math.cos(a2) * r, cy + math.sin(a2) * r),
    ], fill=col)

# brillo central
for y in range(G):
    for x in range(G):
        dx, dy = x - cx, y - cy
        d = (dx * dx + dy * dy) ** 0.5
        glow = max(0.0, 1 - d / 70)
        if glow <= 0:
            continue
        r, g, b = px[x, y]
        px[x, y] = (
            min(255, int(r + glow * 90)),
            min(255, int(g + glow * 70)),
            min(255, int(b + glow * 20)),
        )

d = ImageDraw.Draw(img)

GOLD = (243, 197, 61)
GOLD_HI = (255, 226, 130)
GOLD_LO = (188, 138, 26)
DARK = (78, 52, 8)
EYE = (34, 22, 8)


def box(x1, y1, x2, y2, fill):
    d.rectangle([x1, y1, x2, y2], fill=fill)


def step(x1, y1, x2, y2, fill):
    """bloque con borde oscuro"""
    d.rectangle([x1 - 1, y1 - 1, x2 + 1, y2 + 1], fill=DARK)
    d.rectangle([x1, y1, x2, y2], fill=fill)


# cabeza
step(46, 26, 81, 50, GOLD)
box(46, 26, 49, 50, GOLD_HI)
box(78, 26, 81, 50, GOLD_LO)
box(46, 26, 81, 28, GOLD_HI)
# ojos
box(52, 33, 58, 39, EYE)
box(69, 33, 75, 39, EYE)
box(52, 33, 53, 35, (90, 66, 20))
box(69, 33, 70, 35, (90, 66, 20))
# boca / dientes
box(58, 43, 70, 47, GOLD_HI)
for tx in range(58, 71, 4):
    box(tx, 43, tx + 1, 47, GOLD_LO)

# cuerpo
step(48, 51, 79, 78, GOLD)
box(48, 51, 51, 78, GOLD_HI)
box(76, 51, 79, 78, GOLD_LO)
for seam in (56, 62, 68, 74):
    box(50, seam, 77, seam, GOLD_LO)

# brazos
step(28, 53, 47, 64, GOLD)
box(28, 53, 31, 64, GOLD_HI)
box(41, 62, 47, 70, GOLD)
step(80, 53, 99, 64, GOLD)
box(96, 53, 99, 64, GOLD_LO)
box(80, 62, 86, 70, GOLD)

# piernas
step(49, 79, 62, 101, GOLD)
box(49, 79, 53, 101, GOLD_HI)
step(65, 79, 78, 101, GOLD)
box(74, 79, 78, 101, GOLD_LO)

# destellos
for (sx, sy) in [(22, 30), (104, 26), (16, 70), (110, 66), (34, 20), (94, 92), (26, 92), (60, 16), (78, 12)]:
    d.rectangle([sx, sy, sx + 1, sy + 1], fill=(255, 240, 170))

img = img.resize((S, S), Image.NEAREST)

# texto pixel: MODO DIOS
FONT = {
    "M": ["10001", "11011", "10101", "10001", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    " ": ["00000"] * 7,
}

text = "MODO DIOS"
cell = 8
pitch = 6 * cell
width = pitch * len(text) - cell
start_x = (S - width) // 2
start_y = S - 76


def draw_text(ox, oy, color):
    dd = ImageDraw.Draw(img)
    for i, ch in enumerate(text):
        rows = FONT[ch]
        gx = start_x + i * pitch
        for ry, row in enumerate(rows):
            for rx, bit in enumerate(row):
                if bit == "1":
                    x = gx + rx * cell + ox
                    y = start_y + ry * cell + oy
                    dd.rectangle([x, y, x + cell - 1, y + cell - 1], fill=color)


draw_text(4, 4, (58, 36, 0))
draw_text(0, 0, (255, 214, 46))

# marco
frame = ImageDraw.Draw(img)
frame.rectangle([0, 0, S - 1, S - 1], outline=(6, 4, 10), width=10)
frame.rectangle([7, 7, S - 8, S - 8], outline=(124, 88, 24), width=2)

img.save("assets/icons/modo-dios.png")
print("ok")
