"""Makes fonts/HerdrHomeBeam.ttf: the light that runs around the logo, drawn as letters.

The app turns pictures at 30 frames a second but changes letters at 60, so each place of
the light is a letter. Run it again after changing a number: python3 beam.py
Letters: U+E000 is the whole ring; then, for each length in TAILS, STEPS places.
main.js has the same STEPS, the count of TAILS, and BOX/LOGO.
"""
import math, os, struct

STEPS = 112
TAILS = [0.02, 0.04, 0.07] + [0.04 + 0.035 * i for i in range(12)]  # parts of the way round
LOGO, BOX, RING, ROUND = 24, 29, 1.5, 7.5  # px; the letters scale with the logo
EM = 2048
K = EM / BOX

half, r = BOX / 2 - RING / 2, ROUND - RING / 2  # of the ring's middle line
flat = 2 * (half - r)
bend = math.pi / 2 * r
ROUNDTRIP = 4 * (flat + bend)


def at(s):
    """Point and outward normal at s px along the middle line, clockwise from the top left bend's end."""
    s %= ROUNDTRIP
    side, s = divmod(s, flat + bend)
    if s <= flat:
        x, y, a = -flat / 2 + s, half, math.pi / 2
    else:
        a = math.pi / 2 - (s - flat) / r
        x, y = flat / 2 + r * math.cos(a), flat / 2 + r * math.sin(a)
    t = -side * math.pi / 2
    turn = lambda u, v: (u * math.cos(t) - v * math.sin(t), u * math.sin(t) + v * math.cos(t))
    return turn(x, y), turn(math.cos(a), math.sin(a))


def edge(a, b, off):
    stops = {a, b}
    for side in range(-5, 6):
        start = side * (flat + bend) + flat
        stops |= {s for i in range(17) if a < (s := start + bend * i / 16) < b}
    out = []
    for s in sorted(stops):
        (x, y), (nx, ny) = at(s)
        out.append((round((x + nx * off + BOX / 2) * K), round((y + ny * off + BOX / 2) * K)))
    return out


def glyph(contours):
    pts = [p for c in contours for p in c]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    data = struct.pack(">5h", len(contours), min(xs), min(ys), max(xs), max(ys))
    n = -1
    for c in contours:
        n += len(c)
        data += struct.pack(">H", n)
    data += struct.pack(">H", 0) + b"\x01" * len(pts)
    for v in (xs, ys):
        data += b"".join(struct.pack(">h", b - a) for a, b in zip([0] + v, v))
    return data + b"\0" * (-len(data) % 4), len(pts), len(contours), min(xs)


o = RING / 2
whole = [edge(0, ROUNDTRIP - 1e-6, o), edge(0, ROUNDTRIP - 1e-6, -o)[::-1]]
box = [[(0, 0), (0, EM), (EM, EM), (EM, 0)]]
glyphs = [glyph(box), (b"", 0, 0, 0), glyph(box), glyph(whole)]  # .notdef, space, m, ring
for tail in TAILS:
    for i in range(STEPS):
        head = ROUNDTRIP * i / STEPS
        tip = head - ROUNDTRIP * tail
        glyphs.append(glyph([edge(tip, head, o) + edge(tip, head, -o)[::-1]]))

n = len(glyphs)
last = 0xE000 + n - 4
loca, glyf = [0], b""
for g in glyphs:
    glyf += g[0]
    loca.append(len(glyf))
segs = [(0x20, 0x20, 1), (0x6D, 0x6D, 2), (0xE000, last, 3), (0xFFFF, 0xFFFF, 0)]
sub = struct.pack(">HHHH", 8, 8, 2, 0)
sub += b"".join(struct.pack(">H", s[1]) for s in segs) + b"\0\0" + b"".join(struct.pack(">H", s[0]) for s in segs)
sub += b"".join(struct.pack(">H", (s[2] - s[0]) % 65536) for s in segs) + b"\0" * 8
sub = struct.pack(">HHH", 4, len(sub) + 6, 0) + sub
names = {1: "Herdr Home Beam", 2: "Regular", 3: "HerdrHomeBeam 1", 4: "Herdr Home Beam", 5: "Version 1.0", 6: "HerdrHomeBeam"}
text, recs = b"", b""
for i, v in names.items():
    v = v.encode("utf-16-be")
    recs += struct.pack(">6H", 3, 1, 0x409, i, len(v), len(text))
    text += v
tables = {
    b"OS/2": struct.pack(">HhHHH10hh10s4s4sHHHhhhHHIIhhHHH", 4, EM, 400, 5, 0, *([0] * 10), 0, b"\0" * 10, b"\0" * 4, b"HERD",
                         0x40, 0x20, 0xFFFF, EM, 0, 0, EM, 0, 1, 0, EM // 2, EM, 0, 0x20, 1),
    b"cmap": struct.pack(">HHHHI", 0, 1, 3, 1, 12) + sub,
    b"glyf": glyf,
    b"head": struct.pack(">IIIIHHQQ4hHHhhh", 0x10000, 0x10000, 0, 0x5F0F3CF5, 3, EM, 0, 0, 0, 0, EM, EM, 0, 8, 2, 1, 0),
    b"hhea": struct.pack(">I3hH11hH", 0x10000, EM, 0, 0, EM, 0, 0, EM, 1, 0, 0, 0, 0, 0, 0, 0, n),
    b"hmtx": b"".join(struct.pack(">Hh", EM, g[3]) for g in glyphs),
    b"loca": struct.pack(f">{n + 1}I", *loca),
    b"maxp": struct.pack(">I14H", 0x10000, n, max(g[1] for g in glyphs), 2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
    b"name": struct.pack(">HHH", 0, len(names), 6 + len(recs)) + recs + text,
    b"post": struct.pack(">IIhhIIIII", 0x30000, 0, 0, 0, 0, 0, 0, 0, 0),
}
total = lambda d: sum(struct.unpack(f">{len(d) // 4}I", d)) % 2**32
k = 2 ** int(math.log2(len(tables))) * 16
out = struct.pack(">IHHHH", 0x10000, len(tables), k, int(math.log2(k // 16)), len(tables) * 16 - k)
body, start = b"", 12 + 16 * len(tables)
for tag, d in tables.items():
    if tag == b"head":
        where = start + len(body)
    pad = d + b"\0" * (-len(d) % 4)
    out += struct.pack(">4sIII", tag, total(pad), start + len(body), len(d))
    body += pad
out = bytearray(out + body)
struct.pack_into(">I", out, where + 8, (0xB1B0AFBA - total(bytes(out))) % 2**32)
path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts", "HerdrHomeBeam.ttf")
open(path, "wb").write(out)
print(path, n, "letters", len(out), "bytes")
