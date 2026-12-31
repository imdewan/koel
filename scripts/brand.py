"""Draw the Magpie mark: a bird in fine ordered dither, black to white. Run: python3 scripts/brand.py"""
import math, os, subprocess, tempfile
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..")
S = 1024
BAYER = [[0,32,8,40,2,34,10,42],[48,16,56,24,50,18,58,26],[12,44,4,36,14,46,6,38],[60,28,52,20,62,30,54,22],
         [3,35,11,43,1,33,9,41],[51,19,59,27,49,17,57,25],[15,47,7,39,13,45,5,37],[63,31,55,23,61,29,53,21]]
TILT = math.radians(-38)

def lens(cx, cy, length, width, angle):
    a, b = length / 2, width / 2
    r = (a * a + b * b) / (2 * b)
    d, t0, n = r - b, math.asin(a / ((a * a + b * b) / (2 * b))), 80
    pts = [(r * math.sin(-t0 + 2 * t0 * i / n), -(r * math.cos(-t0 + 2 * t0 * i / n) - d)) for i in range(n + 1)]
    pts += [(r * math.sin(t0 - 2 * t0 * i / n), r * math.cos(t0 - 2 * t0 * i / n) - d) for i in range(n + 1)]
    c, s = math.cos(angle), math.sin(angle)
    return [(cx + x * c - y * s, cy + x * s + y * c) for x, y in pts]

def shape(points=None, circle=None):
    im = Image.new("L", (S * 2, S * 2), 0)
    d = ImageDraw.Draw(im)
    if points: d.polygon([(x * 2, y * 2) for x, y in points], fill=255)
    if circle:
        x, y, r = circle
        d.ellipse([(x - r) * 2, (y - r) * 2, (x + r) * 2, (y + r) * 2], fill=255)
    return im.resize((S, S), Image.LANCZOS)

BODY = shape(lens(588, 500, 600, 352, TILT))
HEAD = shape(circle=(752, 318, 130))
BEAK = shape([(850, 232), (1000, 318), (866, 362)])
TAIL = shape([(450, 560), (560, 690), (92, 1000), (36, 930)])
WING = shape(lens(486, 560, 560, 200, math.radians(-46)))
EYE = (790, 292, 22)

def luminance(n):
    """Brightness of each cell from 0 to 1, or None outside the bird. Brightest at the head, gone at the tail."""
    layers = [m.resize((n, n), Image.BOX).load() for m in (BODY, HEAD, BEAK, TAIL, WING)]
    k, out = S / n, []
    for y in range(n):
        row = []
        for x in range(n):
            px, py = (x + .5) * k, (y + .5) * k
            b, h, bk, t, w = [l[x, y] > 127 for l in layers]
            u = max(0, min(1, ((px - 60) * math.cos(TILT) + (py - 965) * math.sin(TILT)) / 1060))
            v = None
            if t: v = .10 + .95 * u
            if b: v = .35 + .8 * u
            if h: v = 1.0
            if bk: v = .55
            if w: v = max(.05, (u - .12) * .75)
            r = EYE[2] if n >= 48 else 34
            if (px - EYE[0]) ** 2 + (py - EYE[1]) ** 2 < r ** 2: v = 0
            row.append(None if v is None else min(1, v))
        out.append(row)
    return out

def dither(n):
    return [[v is not None and v > (BAYER[y % 8][x % 8] + .5) / 64 for x, v in enumerate(row)] for y, row in enumerate(luminance(n))]

def path(grid):
    d = []
    for y, row in enumerate(grid):
        x = 0
        while x < len(row):
            if row[x]:
                e = x
                while e < len(row) and row[e]: e += 1
                d.append(f"M{x} {y}h{e - x}v1h-{e - x}z")
                x = e
            else: x += 1
    return "".join(d)

def svg(n, fg, bg=None, radius=0, pad=0):
    size = n + pad * 2
    back = f'<rect width="{size}" height="{size}" rx="{radius}" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges">{back}<path transform="translate({pad} {pad})" fill="{fg}" d="{path(dither(n))}"/></svg>'

def rounded(size, radius, box):
    m = Image.new("L", (size * 2, size * 2), 0)
    ImageDraw.Draw(m).rounded_rectangle([v * 2 for v in box], radius=radius * 2, fill=255)
    return m.resize((size, size), Image.LANCZOS)

def icon(size, n, mac=False):
    """App icon. macOS icons sit on an 824 pixel tile inside a 1024 canvas; others fill the square."""
    canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    tile = 824 if mac else 1024
    off = (1024 - tile) // 2
    back = Image.new("L", (1, tile))
    for y in range(tile): back.putpixel((0, y), int(30 - 22 * y / tile))
    back = back.resize((tile, tile)).convert("RGBA")
    grid = dither(n)
    rows = [i for i, r in enumerate(grid) if any(r)]
    cols = [i for i in range(n) if any(r[i] for r in grid)]
    grid = [r[cols[0]:cols[-1] + 1] for r in grid[rows[0]:rows[-1] + 1]]
    cell = round(tile * .75 / len(grid[0]))
    w, h = len(grid[0]) * cell, len(grid) * cell
    art = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(art)
    for y, row in enumerate(grid):
        for x, on in enumerate(row):
            if on: d.rectangle([x * cell, y * cell, x * cell + cell - 1, y * cell + cell - 1], fill=(255, 255, 255, 255))
    back.alpha_composite(art, ((tile - w) // 2, (tile - h) // 2))
    canvas.paste(back, (off, off), rounded(tile, 185 if mac else 0, (0, 0, tile, tile)) if mac else None)
    return canvas.resize((size, size), Image.LANCZOS)

def write(name, text):
    with open(os.path.join(ROOT, name), "w") as f: f.write(text)

if __name__ == "__main__":
    write("brand/magpie-white.svg", svg(96, "#fff"))
    write("brand/magpie-black.svg", svg(96, "#0a0a0a"))
    write("brand/magpie-tile.svg", svg(96, "#fff", "#0a0a0a", 28, 13))
    write("public/favicon.svg", svg(32, "#fff", "#0a0a0a", 9, 5))
    for size, name in ((192, "icon-192"), (512, "icon-512"), (180, "apple-touch-icon")): icon(size, 96).convert("RGB").save(os.path.join(ROOT, f"public/{name}.png"), optimize=True)
    icon(1024, 96, mac=True).save(os.path.join(ROOT, "brand/icon-mac.png"), optimize=True)
    icon(1024, 96).save(os.path.join(ROOT, "brand/icon.png"), optimize=True)
    # macOS menu bar template image: 18 points, one colour, drawn on a coarse grid so it stays crisp.
    for scale in (1, 2):
        n = 18 * scale
        im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
        for y, row in enumerate(dither(n)):
            for x, on in enumerate(row):
                if on: im.putpixel((x, y), (0, 0, 0, 255))
        im.save(os.path.join(ROOT, f"brand/trayTemplate{'@2x' if scale == 2 else ''}.png"))
    with tempfile.TemporaryDirectory() as tmp:
        sets = os.path.join(tmp, "icon.iconset")
        os.mkdir(sets)
        for s in (16, 32, 128, 256, 512):
            grid = 32 if s <= 32 else 48 if s <= 128 else 96
            icon(s, grid, mac=True).save(os.path.join(sets, f"icon_{s}x{s}.png"))
            icon(s * 2, 32 if s < 32 else 48 if s < 128 else 96, mac=True).save(os.path.join(sets, f"icon_{s}x{s}@2x.png"))
        subprocess.run(["iconutil", "-c", "icns", sets, "-o", os.path.join(ROOT, "brand/icon.icns")], check=True)
    # Brightness map for the animated bird in the app: one letter per cell, '.' outside.
    A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    n = 128
    cells = "".join("." if v is None else A[min(63, int(v * 63.999))] for row in luminance(n) for v in row)
    small = [path(dither(g)) for g in (32, 48)]
    write("src/brand/bird.ts", "\n".join([
        "// Generated by scripts/brand.py. Do not edit.",
        f"export const BIRD_SIZE = {n};",
        f'export const BIRD = "{cells}";',
        f'export const MARK_32 = "{small[0]}";',
        f'export const MARK_48 = "{small[1]}";', ""]))
