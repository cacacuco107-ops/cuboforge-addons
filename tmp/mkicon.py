from PIL import Image, ImageDraw

S = 64
img = Image.new("RGB", (S, S), (16, 9, 28))
px = img.load()

# fondo: degradado morado + halo de luz
for y in range(S):
    for x in range(S):
        dx, dy = (x - 31.5), (y - 38)
        d = (dx * dx + dy * dy) ** 0.5
        glow = max(0.0, 1 - d / 30)
        base = 18 + (1 - y / S) * 22
        r = base + glow * 95
        g = 10 + (1 - y / S) * 8 + glow * 40
        b = 30 + (1 - y / S) * 30 + glow * 105
        px[x, y] = (min(255, int(r)), min(255, int(g)), min(255, int(b)))

d = ImageDraw.Draw(img)

# estrellas
for (sx, sy) in [(9, 12), (52, 9), (7, 40), (56, 33), (13, 24), (48, 47), (26, 6), (38, 51)]:
    d.point((sx, sy), fill=(210, 190, 255))

# aureola
d.ellipse([17, 12, 46, 22], outline=(120, 84, 20), width=3)
d.ellipse([17, 12, 46, 22], outline=(255, 226, 120), width=2)
d.arc([17, 12, 46, 22], 185, 260, fill=(255, 250, 210), width=2)

# corona: silueta con borde oscuro
crown = [
    (13, 51), (13, 41), (15, 41), (18, 30), (21, 41),
    (27, 41), (31, 25), (35, 41), (41, 41), (44, 30),
    (47, 41), (50, 41), (50, 51),
]
d.polygon(crown, fill=(250, 196, 62), outline=(84, 50, 8), width=2)

# brillo superior izquierdo y sombra inferior
d.line([(15, 42), (18, 33), (20, 41)], fill=(255, 236, 168), width=2)
d.line([(31, 27), (33, 34)], fill=(255, 236, 168), width=2)
d.line([(44, 33), (46, 41)], fill=(255, 236, 168), width=2)
d.rectangle([15, 47, 48, 49], fill=(206, 140, 30))

# banda con joyas
d.rectangle([15, 43, 48, 46], fill=(255, 216, 110))
for jx, color in [(20, (226, 38, 56)), (30, (54, 174, 240)), (42, (72, 200, 92))]:
    d.rectangle([jx, 43, jx + 3, 46], fill=(70, 40, 10))
    d.rectangle([jx + 1, 44, jx + 2, 45], fill=color)

# destellos dorados
for (bx, by) in [(24, 56), (40, 57), (33, 59), (11, 47), (53, 45)]:
    d.point((bx, by), fill=(255, 232, 150))

img = img.resize((512, 512), Image.NEAREST)
img.save("assets/icons/modo-dios.png")
print("ok")
