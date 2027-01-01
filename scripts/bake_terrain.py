"""Bake the elevation data the 3D scene uses. Run it after adding a new place to src/data.js.

    pip install numpy pillow scipy pyshp
    node scripts/places.mjs | python3 scripts/bake_terrain.py

Writes public/terrain/globe.webp, one <slug>.webp per place, and src/terrain.json.
Elevation: Terrain Tiles on AWS Open Data (Mapzen/Tilezen, terrarium encoding).
Coastlines and lakes: Natural Earth 1:50m (public domain).
"""
import io, json, math, sys, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import shapefile
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, map_coordinates

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "terrain"
TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
NE = "https://naturalearth.s3.amazonaws.com/50m_physical/ne_50m_{}.zip"
SIZE_KM = 48      # ground distance across a place's terrain
PATCH = 256       # pixels across a place's terrain
GLOBE_W = 2048


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()


def tile(z, x, y):
    n = 2 ** z
    rgb = np.asarray(Image.open(io.BytesIO(fetch(TILES.format(z=z, x=x % n, y=y)))).convert("RGB"), float)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768


def mosaic(z, x0, x1, y0, y1):
    with ThreadPoolExecutor(8) as ex:
        rows = [list(ex.map(lambda x: tile(z, x, y), range(x0, x1 + 1))) for y in range(y0, y1 + 1)]
    return np.block(rows)


def to_px(lat, lon, z):
    n = 256 * 2 ** z
    lat = np.radians(lat)
    return (lon + 180) / 360 * n, (1 - np.arcsinh(np.tan(lat)) / math.pi) / 2 * n


def mask(names, w, h):
    """Supersampled equirectangular mask of Natural Earth polygons, 0 to 1."""
    s = 4
    img = Image.new("L", (w * s, h * s), 0)
    d = ImageDraw.Draw(img)
    for name, fill in names:
        z = zipfile.ZipFile(io.BytesIO(fetch(NE.format(name))))
        part = lambda ext: io.BytesIO(z.read(f"ne_50m_{name}.{ext}"))
        for shp in shapefile.Reader(shp=part("shp"), shx=part("shx"), dbf=part("dbf")).shapes():
            ends = list(shp.parts[1:]) + [len(shp.points)]
            for a, b in zip(shp.parts, ends):
                ring = shp.points[a:b]
                area = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(ring, ring[1:]))
                # Shapefile outer rings run clockwise (negative area), holes the other way.
                value = fill if area < 0 else 255 - fill
                d.polygon([((x + 180) / 360 * w * s, (90 - y) / 180 * h * s) for x, y in ring], fill=value)
    return np.asarray(img.resize((w, h), Image.BOX), float) / 255


def globe():
    w, h = GLOBE_W, GLOBE_W // 2
    z = 3
    m = mosaic(z, 0, 7, 0, 7)
    lon = (np.arange(w) + 0.5) / w * 360 - 180
    lat = 90 - (np.arange(h) + 0.5) / h * 180
    px, py = to_px(np.clip(lat, -84.9, 84.9)[:, None], lon[None, :], z)
    py = np.broadcast_to(py, (h, w)); px = np.broadcast_to(px, (h, w))
    e = map_coordinates(m, [py - 0.5, px - 0.5], order=1, mode="nearest")
    land = mask([("land", 255), ("lakes", 0)], w, h)
    # One channel: 0-110 is water (deep to shallow), 140-255 is land (low to high).
    # The gap between the two keeps the coast crisp when the GPU interpolates.
    water = 110 * (1 - np.sqrt(np.clip(-e, 0, 6000) / 6000))
    ground = 140 + 115 * np.sqrt(np.clip(gaussian_filter(e, 0.6), 0, 5500) / 5500)
    v = land * ground + (1 - land) * water
    Image.fromarray(np.clip(v, 0, 255).astype("uint8")).save(OUT / "globe.webp", quality=62, method=6)


def patch(p):
    z = 11
    half_lat = SIZE_KM / 2 / 110.574
    half_lon = SIZE_KM / 2 / (111.320 * math.cos(math.radians(p["lat"])))
    lat = np.linspace(p["lat"] + half_lat, p["lat"] - half_lat, PATCH)[:, None]
    lon = np.linspace(p["lon"] - half_lon, p["lon"] + half_lon, PATCH)[None, :]
    px, py = to_px(lat, lon, z)
    x0, x1 = int(px.min() // 256), int(px.max() // 256)
    y0, y1 = int(py.min() // 256), int(py.max() // 256)
    m = gaussian_filter(mosaic(z, x0, x1, y0, y1), 1.2)
    yy, xx = np.broadcast_arrays(py, px)
    e = map_coordinates(m, [yy - y0 * 256 - 0.5, xx - x0 * 256 - 0.5], order=1)
    lo, hi = float(e.min()), float(e.max())
    Image.fromarray(((e - lo) / (hi - lo) * 255).round().astype("uint8")).save(
        OUT / f"{p['slug']}.webp", quality=95, method=6)
    return {"min": round(lo), "max": round(hi)}


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    places = json.load(sys.stdin)
    if "--skip-globe" not in sys.argv:
        globe()
    meta = {"sizeKm": SIZE_KM, "places": {p["slug"]: patch(p) for p in places}}
    (ROOT / "src" / "terrain.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(json.dumps(meta))
