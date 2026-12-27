from PIL import Image, ImageDraw
import math

G = 128
S = 512
img = Image.new("RGB", (G, G), (16, 10, 28))
d = ImageDraw.Draw(img)

cx, cy = 64, 44

# rayos morados de fondo
for i in range(28):
    a1 = (i / 28) * 2 * math.pi
    a2 = ((i + 0.55) / 28) * 2 * math.pi
    r = 200
    col = (58, 34, 96) if i % 2 == 0 else (30, 18, 52)
    d.polygon([
        (cx, cy),
        (cx + math.cos(a1) * r, cy + math.sin(a1) * r),
        (cx + math.cos(a2) * r, cy + math.sin(a2) * r),
    ], fill=col)

# brillo central
px = img.load()
for y in range(G):
    for x in range(G):
        dd = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
        glow = max(0.0, 1 - dd / 62)
        if glow <= 0:
            continue
        r, g, b = px[x, y]
        px[x, y] = (
            min(255, int(r + glow * 80)),
            min(255, int(g + glow * 40)),
            min(255, int(b + glow * 110)),
        )

d = ImageDraw.Draw(img)

# --- pico ---
CY_HI = (190, 246, 255)
CYAN = (86, 222, 250)
CY_LO = (30, 140, 176)
OUT = (8, 34, 52)
WOOD = (150, 96, 44)
WOOD_HI = (192, 132, 70)
WOOD_LO = (92, 56, 22)
WOOD_OUT = (40, 22, 8)

# mango vertical
d.rectangle([57, 28, 71, 102], fill=WOOD_OUT)
d.rectangle([59, 30, 69, 100], fill=WOOD)
d.rectangle([59, 30, 62, 100], fill=WOOD_HI)
d.rectangle([66, 30, 69, 100], fill=WOOD_LO)
# arandela
d.rectangle([56, 44, 72, 50], fill=WOOD_OUT)
d.rectangle([58, 45, 70, 49], fill=WOOD_HI)

# cabeza del pico (arco)
d.rectangle([30, 18, 98, 36], fill=OUT)
d.rectangle([30, 36, 50, 52], fill=OUT)
d.rectangle([78, 36, 98, 52], fill=OUT)
d.rectangle([32, 20, 96, 34], fill=CYAN)
d.rectangle([32, 36, 48, 50], fill=CYAN)
d.rectangle([80, 36, 96, 50], fill=CYAN)
# luces y sombras
d.rectangle([32, 20, 96, 22], fill=CY_HI)
d.rectangle([32, 36, 34, 50], fill=CY_HI)
d.rectangle([32, 32, 96, 34], fill=CY_LO)
d.rectangle([46, 36, 48, 50], fill=CY_LO)
d.rectangle([94, 36, 96, 50], fill=CY_LO)
# brillo en el centro de la cabeza
d.rectangle([60, 24, 68, 28], fill=CY_HI)

# --- bloques rotos ---
STONE = (120, 120, 132)
STONE_HI = (168, 168, 182)
STONE_LO = (74, 74, 88)
STONE_OUT = (26, 22, 34)


def block(x1, y1, x2, y2, crack):
    d.rectangle([x1 - 1, y1 - 1, x2 + 1, y2 + 1], fill=STONE_OUT)
    d.rectangle([x1, y1, x2, y2], fill=STONE)
    d.rectangle([x1, y1, x2, y1 + 2], fill=STONE_HI)
    d.rectangle([x1, y1, x1 + 2, y2], fill=STONE_HI)
    d.rectangle([x1, y2 - 2, x2, y2], fill=STONE_LO)
    d.rectangle([x2 - 2, y1, x2, y2], fill=STONE_LO)
    if crack == 1:
        d.line([x1 + 4, y1 + 2, x1 + 9, y1 + 10, x1 + 6, y2 - 3], fill=STONE_OUT, width=2)
        d.line([x1 + 9, y1 + 10, x2 - 3, y1 + 8], fill=STONE_OUT, width=2)
    elif crack == 2:
        d.line([x2 - 4, y1 + 2, x2 - 9, y1 + 9, x2 - 5, y2 - 2], fill=STONE_OUT, width=2)
        d.line([x2 - 9, y1 + 9, x1 + 3, y1 + 7], fill=STONE_OUT, width=2)
    elif crack == 3:
        d.line([x1 + 3, y2 - 3, x1 + 8, y1 + 8, x2 - 4, y1 + 9], fill=STONE_OUT, width=2)
        d.line([x1 + 8, y1 + 8, x2 - 3, y2 - 4], fill=STONE_OUT, width=2)


block(12, 66, 40, 94, 1)
block(46, 80, 74, 108, 2)
block(80, 70, 108, 98, 3)

# escombros
for (bx, by, bw) in [(8, 54, 5), (16, 44, 4), (108, 56, 5), (102, 40, 4), (38, 104, 5), (84, 106, 4), (60, 60, 4), (72, 56, 3)]:
    d.rectangle([bx, by, bx + bw, by + bw], fill=STONE)
    d.rectangle([bx, by, bx + bw, by + 1], fill=STONE_HI)

# chispas
for (sx, sy) in [(24, 30), (100, 24), (18, 96), (112, 104), (98, 44), (30, 22), (58, 12), (76, 10), (120, 70), (4, 78)]:
    d.rectangle([sx, sy, sx + 1, sy + 1], fill=(230, 250, 255))

img = img.resize((S, S), Image.NEAREST)

FONT = {
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    " ": ["00000"] * 7,
}

text = "TITAN BREAKER"
cell = 6
pitch = 6 * cell
width = pitch * len(text) - cell
start_x = (S - width) // 2
start_y = S - 52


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


draw_text(3, 3, (16, 8, 34))
draw_text(0, 0, (110, 236, 255))

frame = ImageDraw.Draw(img)
frame.rectangle([0, 0, S - 1, S - 1], outline=(6, 4, 10), width=10)
frame.rectangle([7, 7, S - 8, S - 8], outline=(126, 76, 200), width=2)

img.save("assets/icons/titan-breaker.png")
print("ok")
