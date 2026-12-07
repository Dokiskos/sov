"""Generates the profile background scenes in app/src/assets/art/scene-*.webp.

Each scene is a floating isometric voxel island in one biome, drawn on the right so the left side
stays dark for the profile's name. Blocks carry 8x8 pixel textures (SVG patterns mapped onto the
isometric faces), with distant islands, clouds and light for depth. Deterministic per biome seed.

    python scripts/gen-art.py      (needs Chrome and ffmpeg: the SVG is drawn once, then saved as WebP)
"""
import math
import random
import subprocess
import tempfile
from pathlib import Path

W, H = 1170, 500
TW = 12.5
TH = TW * 0.5774      # true isometric half height
BH = 2 * TH           # cube height: keeps every face on the texture lattice
PX = 8                # texture pixels per block edge
OUT = Path(__file__).resolve().parent.parent / "app" / "src" / "assets" / "art"


def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def hexc(r, g, b):
    return "#%02x%02x%02x" % tuple(max(0, min(255, round(c))) for c in (r, g, b))


def shade(h, f):
    r, g, b = rgb(h)
    if f <= 1:
        return hexc(r * f, g * f, b * f)
    k = f - 1
    return hexc(r + (255 - r) * k, g + (255 - g) * k, b + (255 - b) * k)


# ---------- textures: an 8x8 grid of colours per material ----------

def tex_noise(rng, base, spread=0.12, specks=None):
    grid = []
    for _ in range(PX):
        row = []
        for _ in range(PX):
            c = shade(base, 1 + rng.uniform(-spread, spread * 0.7))
            if specks and rng.random() < specks[1]:
                c = specks[0]
            row.append(c)
        grid.append(row)
    return grid


def tex_grass_side(rng, dirt, grass):
    g = tex_noise(rng, dirt)
    for x in range(PX):
        drop = 2 + (rng.random() < 0.45)  # the green hangs a pixel lower here and there
        for y in range(drop):
            g[y][x] = shade(grass, 1 + rng.uniform(-0.1, 0.06))
    return g


def tex_log(rng, bark):
    return [[shade(bark, (0.82 if x % 3 == 0 else 1.0) + rng.uniform(-0.06, 0.06)) for x in range(PX)] for _ in range(PX)]


def tex_log_top(rng, bark):
    ring = shade(bark, 1.35)
    g = tex_noise(rng, shade(bark, 1.2), 0.05)
    for y in range(PX):
        for x in range(PX):
            d = max(abs(x - 3.5), abs(y - 3.5))
            if d > 3:
                g[y][x] = shade(bark, 0.85)
            elif round(d) == 2:
                g[y][x] = ring
    return g


def tex_leaf(rng, leaf):
    g = tex_noise(rng, leaf, 0.18)
    for y in range(PX):
        for x in range(PX):
            if rng.random() < 0.16:
                g[y][x] = shade(leaf, 0.62)
    return g


def tex_liquid(rng, base):
    g = tex_noise(rng, base, 0.06)
    for y in range(PX):
        if rng.random() < 0.5:
            x0 = rng.randrange(PX - 3)
            for x in range(x0, x0 + 3):
                g[y][x] = shade(base, 1.28)
    return g


def pattern(pid, grid, matrix):
    s = 1 / PX
    cells = "".join(
        f'<rect x="{x * s:.3f}" y="{y * s:.3f}" width="{s + 0.004:.3f}" height="{s + 0.004:.3f}" fill="{c}"/>'
        for y, row in enumerate(grid) for x, c in enumerate(row)
    )
    a, b, c, d, e, f = matrix
    return (f'<pattern id="{pid}" width="1" height="1" patternUnits="userSpaceOnUse" '
            f'patternTransform="matrix({a:.3f} {b:.3f} {c:.3f} {d:.3f} {e:.3f} {f:.3f})">{cells}</pattern>')


BIOMES = {
    "plains": dict(sky=("#0d2230", "#070d12"), glow="#8fd6ff", grass="#5fae48", dirt="#7a5534", stone="#6a6a72",
                   tree="oak", leaf="#3f8f36", log="#6b4a2e", motes="#d9f99d", fall="#4aa3e8", seed=11),
    "desert": dict(sky=("#2a1a0e", "#0d0907"), glow="#ffb35c", grass="#e8d394", dirt="#d6bf7c", stone="#b89c5e",
                   tree="cactus", leaf="#4f8a3c", log="#4f8a3c", motes="#ffd9a0", seed=23, sandy=True),
    "snow": dict(sky=("#13202e", "#080b10"), glow="#bfe3ff", grass="#f1f6fa", dirt="#7d6248", stone="#7c818a",
                 tree="spruce", leaf="#2f5a3c", log="#4a3423", motes="#ffffff", fall="#9fd8ff", seed=37),
    "nether": dict(sky=("#240a0a", "#0b0505"), glow="#ff5a2a", grass="#9b3434", dirt="#7a2828", stone="#4f1d1d",
                   tree="fungus", leaf="#b3262e", log="#5b2a3f", motes="#ffb36b", pools="#ff7a1a", fall="#ff8a2a",
                   seed=41, sandy=True),
    "end": dict(sky=("#160d22", "#07050c"), glow="#c58cff", grass="#e5e2a6", dirt="#d2ce92", stone="#b3ae74",
                tree="pillar", leaf="#1b1424", log="#1d1628", motes="#e9d5ff", seed=53, sandy=True, stars=True),
    "cherry": dict(sky=("#26121f", "#0c070b"), glow="#ff9fd1", grass="#62b04a", dirt="#7a5534", stone="#6a6a72",
                   tree="cherry", leaf="#f4a6cf", log="#4a2e2a", motes="#ffd1e8", fall="#6fb8f0", seed=67),
    "ocean": dict(sky=("#0a1f2c", "#05090d"), glow="#5fe3e0", grass="#e8d9a0", dirt="#d3c18a", stone="#8f8a78",
                  tree="palm", leaf="#3c9a52", log="#7a5a3a", motes="#b6f5ff", pools="#2f8fd6", fall="#3fa0e8",
                  seed=79, sandy=True),
}


def build(b, rng, R, trees=True):
    """Heights, underside depth, pools and tree blocks of one floating island."""
    ph = rng.uniform(0, 6.28)
    heights, under = {}, {}
    n = int(R) + 3
    for x in range(-n, n + 1):
        for y in range(-n, n + 1):
            d = math.hypot(x * 0.95, y * 1.1)
            if d > R + math.sin(math.atan2(y, x) * 5 + ph) * 0.9:
                continue
            hill = math.sin(x * 0.42 + ph) + math.cos(y * 0.37 - ph) * 0.8 + (R - d) * 0.22
            heights[(x, y)] = max(1, 1 + round(hill * 0.9))
            under[(x, y)] = 1 + round(max(0.0, R - d) ** 1.15 * 0.75 + rng.uniform(0, 1.2))
    pools = set()
    if b.get("pools"):
        pools = {p for p, h in heights.items() if math.hypot(*p) < R - 3 and h <= 2 and rng.random() < 0.55}
    feats = {}
    if trees:
        spots = [p for p in heights if math.hypot(*p) < R - 2.5 and p not in pools]
        rng.shuffle(spots)
        count = {"pillar": 4, "cactus": 7}.get(b["tree"], 6) if R > 5 else 2
        used = []
        for (x, y) in spots:
            if count == 0:
                break
            if any(abs(x - ux) < 3 and abs(y - uy) < 3 for ux, uy in used):
                continue
            used.append((x, y))
            count -= 1
            h = heights[(x, y)]
            t = b["tree"]
            if t == "cactus":
                for z in range(h, h + rng.randint(2, 3)):
                    feats[(x, y, z)] = "cactus"
            elif t == "pillar":
                for z in range(h, h + rng.randint(4, 7)):
                    feats[(x, y, z)] = "log"
            else:
                trunk = {"oak": 3, "cherry": 3, "spruce": 4, "palm": 4, "fungus": 3}[t]
                for z in range(h, h + trunk):
                    feats[(x, y, z)] = "log"
                top = h + trunk
                wide = 1 if t == "cherry" else 0
                if t == "spruce":
                    layers = ((-2, 1), (-1, 1), (0, 0), (1, 0))
                elif t == "palm":
                    layers = ((0, 0),)
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (2, 0), (0, 2), (-2, 0), (0, -2)):
                        feats.setdefault((x + dx, y + dy, top - (1 if abs(dx) + abs(dy) == 2 else 0)), "leaf")
                else:
                    layers = ((-1, 1), (0, 1), (1, 0))
                for dz, rad in layers:
                    for dx in range(-rad - wide, rad + 1 + wide):
                        for dy in range(-rad - wide, rad + 1 + wide):
                            if abs(dx) + abs(dy) <= rad + wide and (dx, dy, dz) != (0, 0, -1):
                                feats.setdefault((x + dx, y + dy, top + dz), "leaf")
    return heights, under, pools, feats


SIDE = {"grass": "gside", "pool": "pool", "dirt": "dirt", "stone": "stone", "log": "log", "leaf": "leaf", "cactus": "cactus"}
TOP = {"grass": "grass", "pool": "pool", "dirt": "dirt", "stone": "stone", "log": "logtop", "leaf": "leaf", "cactus": "cactus"}


def draw_island(b, rng, ox, oy, R, prefix, trees=True):
    heights, under, pools, feats = build(b, rng, R, trees)

    def occupied(x, y, z):
        h = heights.get((x, y))
        return (h is not None and -under[(x, y)] <= z < h) or (x, y, z) in feats

    cubes = []
    for (x, y), h in heights.items():
        for z in range(-under[(x, y)], h):
            kind = ("pool" if (x, y) in pools else "grass") if z == h - 1 else "dirt" if z >= max(0, h - 3) else "stone"
            cubes.append((x, y, z, kind))
    cubes += [(x, y, z, k) for (x, y, z), k in feats.items()]
    cubes.sort(key=lambda q: (q[0] + q[1], q[2], q[0]))

    out = []
    for x, y, z, kind in cubes:
        show = (not occupied(x, y + 1, z), not occupied(x + 1, y, z), not occupied(x, y, z + 1))
        if not any(show):
            continue
        cx = ox + (x - y) * TW
        cy = oy + (x + y) * TH - z * BH
        # The underside darkens with depth so the island melts into the sky.
        dim = f' opacity="{max(0.35, 1 + z * 0.07):.2f}"' if z < -1 else ""
        if show[0]:
            out.append(f'<path d="M{cx - TW:.1f} {cy:.1f}L{cx:.1f} {cy + TH:.1f}L{cx:.1f} {cy + TH + BH:.1f}L{cx - TW:.1f} {cy + BH:.1f}Z" fill="url(#{prefix}{SIDE[kind]}-l)"{dim}/>')
        if show[1]:
            out.append(f'<path d="M{cx + TW:.1f} {cy:.1f}L{cx:.1f} {cy + TH:.1f}L{cx:.1f} {cy + TH + BH:.1f}L{cx + TW:.1f} {cy + BH:.1f}Z" fill="url(#{prefix}{SIDE[kind]}-r)"{dim}/>')
        if show[2]:
            out.append(f'<path d="M{cx:.1f} {cy - TH:.1f}L{cx + TW:.1f} {cy:.1f}L{cx:.1f} {cy + TH:.1f}L{cx - TW:.1f} {cy:.1f}Z" fill="url(#{prefix}{TOP[kind]}-t)" stroke="#fff" stroke-opacity="0.07" stroke-width="0.6"/>')
    return out, heights


def patterns(b, rng, ox, oy, prefix, share=None):
    """Every material in three orientations, anchored on that island's block lattice. With `share`,
    the pixels come from that island's patterns (href) and only the placement is new."""
    faces = {"t": (1.0, (TW, TH, -TW, TH, ox, oy - TH)),
             "l": (0.8, (TW, TH, 0, BH, ox - TW, oy)),
             "r": (0.63, (TW, -TH, 0, BH, ox, oy + TH))}
    if share:
        return [f'<pattern id="{prefix}{name}-{f}" href="#{share}{name}-{f}" '
                f'patternTransform="matrix({" ".join(f"{v:.3f}" for v in m)})"/>'
                for name in set(SIDE.values()) | set(TOP.values()) for f, (_, m) in faces.items()]
    mats = {
        "grass": tex_noise(rng, b["grass"], 0.14),
        "gside": tex_noise(rng, b["dirt"], 0.1) if b.get("sandy") else tex_grass_side(rng, b["dirt"], b["grass"]),
        "dirt": tex_noise(rng, b["dirt"], 0.13),
        "stone": tex_noise(rng, b["stone"], 0.12, (shade(b["stone"], 0.7), 0.06)),
        "log": tex_log(rng, b["log"]),
        "logtop": tex_log_top(rng, b["log"]),
        "leaf": tex_leaf(rng, b["leaf"]),
        "cactus": tex_log(rng, b["leaf"]),
        "pool": tex_liquid(rng, b.get("pools", "#2f8fd6")),
    }
    return [pattern(f"{prefix}{name}-{f}", [[shade(c, light) for c in row] for row in grid], m)
            for name, grid in mats.items() for f, (light, m) in faces.items()]


def scene(name, b):
    rng = random.Random(b["seed"])
    a, z2 = b["sky"]
    defs = []

    ox, oy = 850, 215
    defs += patterns(b, rng, ox, oy, "m")
    main, heights = draw_island(b, rng, ox, oy, 10.5, "m")

    # Distant islands: small, hazy, behind the main one, wearing its textures.
    far = []
    for i, (fx, fy, r) in enumerate(((585, 110, 3.2), (1085, 345, 2.6))):
        defs += patterns(b, rng, fx, fy, f"f{i}", share="m")
        paths, _ = draw_island(b, rng, fx, fy, r, f"f{i}")
        far.append(f'<g opacity="0.42" filter="url(#haze)">{"".join(paths)}</g>')

    # A waterfall (or lavafall) off the front edge.
    fall = ""
    if b.get("fall"):
        x, y = max((p for p in heights if abs(p[0] - p[1]) < 2), key=lambda p: p[0] + p[1])
        cx = ox + (x - y) * TW
        cy = oy + (x + y) * TH - (heights[(x, y)] - 1) * BH + TH
        fall = (f'<rect x="{cx - 5:.1f}" y="{cy:.1f}" width="10" height="{H - cy:.1f}" fill="url(#fall)"/>'
                f'<rect x="{cx - 2:.1f}" y="{cy:.1f}" width="3" height="{H - cy:.1f}" fill="#fff" opacity="0.18"/>')

    clouds = [f'<ellipse cx="{rng.uniform(520, 1170):.0f}" cy="{rng.uniform(40, 460):.0f}" rx="{rng.uniform(60, 130):.0f}" '
              f'ry="{rng.uniform(10, 22):.0f}" fill="#fff" opacity="{rng.uniform(0.04, 0.09):.2f}" filter="url(#soft)"/>'
              for _ in range(5)]
    rays = [f'<path d="M{940 + i * 55} -20 L{680 - i * 5} {H} L{740 - i * 5} {H} Z" fill="{b["glow"]}" opacity="0.035"/>'
            for i in range(5)]
    motes = [f'<rect x="{rng.uniform(430, 1170):.0f}" y="{rng.uniform(15, 485):.0f}" width="{s:.1f}" height="{s:.1f}" '
             f'fill="{b["motes"]}" opacity="{rng.uniform(0.12, 0.55):.2f}"/>'
             for s in (rng.uniform(1.6, 3.8) for _ in range(46))]
    stars = [f'<circle cx="{rng.uniform(0, W):.0f}" cy="{rng.uniform(0, H):.0f}" r="{rng.uniform(0.4, 1.3):.1f}" '
             f'fill="#fff" opacity="{rng.uniform(0.2, 0.8):.2f}"/>' for _ in range(90 if b.get("stars") else 0)]

    fall_col = b.get("fall", "#4aa3e8")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice"><defs>
<linearGradient id="sky" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{z2}"/></linearGradient>
<radialGradient id="glow" cx="0.7" cy="0.42" r="0.62"><stop offset="0" stop-color="{b["glow"]}" stop-opacity="0.42"/><stop offset="0.45" stop-color="{b["glow"]}" stop-opacity="0.11"/><stop offset="1" stop-color="{b["glow"]}" stop-opacity="0"/></radialGradient>
<linearGradient id="fade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="{z2}" stop-opacity="0.9"/><stop offset="0.45" stop-color="{z2}" stop-opacity="0"/></linearGradient>
<linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0.6" stop-color="{z2}" stop-opacity="0"/><stop offset="1" stop-color="{z2}" stop-opacity="0.85"/></linearGradient>
<linearGradient id="fall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{fall_col}" stop-opacity="0.95"/><stop offset="1" stop-color="{fall_col}" stop-opacity="0"/></linearGradient>
<filter id="haze" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter>
<filter id="soft" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="14"/></filter>
{"".join(defs)}
</defs><rect width="{W}" height="{H}" fill="url(#sky)"/>{"".join(stars)}<rect width="{W}" height="{H}" fill="url(#glow)"/>{"".join(rays)}
{"".join(far)}{"".join(clouds[:2])}{fall}
<g>{"".join(main)}</g>
{"".join(clouds[2:])}{"".join(motes)}
<rect width="{W}" height="{H}" fill="url(#fade)"/><rect width="{W}" height="{H}" fill="url(#floor)"/></svg>
"""


CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"


def rasterize(svg, webp, tmp):
    """SVG -> 2x WebP: the app shows a picture, not thousands of patterned shapes to repaint."""
    png = tmp / (svg.stem + ".png")
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={tmp / 'profile'}",
                    f"--screenshot={png}", f"--window-size={W * 2},{H * 2}", svg.as_uri()],
                   check=True, capture_output=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(png), "-c:v", "libwebp", "-quality", "86", str(webp)],
                   check=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        for name, b in BIOMES.items():
            svg = tmp / f"scene-{name}.svg"
            svg.write_bytes(scene(name, b).encode("utf-8"))
            webp = OUT / f"scene-{name}.webp"
            rasterize(svg, webp, tmp)
            print(webp.name, webp.stat().st_size)
