"""Bake the real terrain and satellite imagery for each 3D scene.

    pip install numpy pillow scipy rasterio pyproj mgrs
    node scripts/scenes.mjs | python3 scripts/bake_scenes.py [scene id ...]

With no ids, every scene is baked. For each one this picks the clearest recent summer
Sentinel-2 pass and writes to public/terrain: <id>.webp (heights), <id>-l.webp and
<id>-s.webp (imagery, large and small). Dates and heights go to src/terrain.json.

Imagery: Copernicus Sentinel-2 L2A, from the sentinel-cogs bucket on AWS Open Data.
Elevation: Terrain Tiles on AWS Open Data (Mapzen/Tilezen).
"""
import datetime, io, json, math, os, re, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "4")
if os.environ.get("CURL_CA_BUNDLE"):  # rasterio ignores it otherwise
    os.environ.setdefault("GDAL_CURL_CA_BUNDLE", os.environ["CURL_CA_BUNDLE"])
import mgrs
import numpy as np
import rasterio
from PIL import Image
from pyproj import CRS, Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from scipy.ndimage import gaussian_filter, map_coordinates

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "terrain"
META = ROOT / "src" / "terrain.json"
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/"
TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
LARGE, SMALL, DEM = 1536, 768, 512
BANDS = {"natural": ["B04", "B03", "B02"], "swir": ["B12", "B08", "B04"]}
CLOUDY = [3, 8, 9, 10]  # scene classes: shadow, cloud, cirrus


def fetch(url, tries=4):
    for left in reversed(range(tries)):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError:
            raise
        except OSError:
            if not left:
                raise
            time.sleep(1)


def local_crs(s):
    return CRS.from_proj4(f"+proj=aeqd +lat_0={s['lat']} +lon_0={s['lon']} +datum=WGS84 +units=m")


def to_lonlat(s):
    return Transformer.from_crs(local_crs(s), 4326, always_xy=True)


def grid_tiles(s):
    """Sentinel-2 tiles under the scene, each as (zone, band options, square)."""
    half, t, found = s["km"] * 500, to_lonlat(s), {}
    for x in (-1, 0, 1):
        for y in (-1, 0, 1):
            lon, lat = t.transform(x * half, y * half)
            zone, band, square = re.match(r"(\d+)(\w)(\w\w)", mgrs.MGRS().toMGRS(lat, lon, MGRSPrecision=0)).groups()
            found[(int(zone), square)] = band
    return [(z, b, sq) for (z, sq), b in found.items()]


def listing(zone, band, square, year, month):
    # A tile that straddles a latitude band is filed under one of the two letters.
    letters = "CDEFGHJKLMNPQRSTUVWX"
    i = letters.index(band)
    for b in (band, letters[min(i + 1, 19)], letters[max(i - 1, 0)]):
        xml = fetch(f"{S2}?list-type=2&prefix=sentinel-s2-l2a-cogs/{zone}/{b}/{square}/{year}/{month}/&delimiter=/").decode()
        keys = re.findall(r"<CommonPrefixes><Prefix>([^<]*)", xml)
        if keys:
            return keys
    return []


def passes(s):
    """Acquisition dates with their tiles, clearest first."""
    today = datetime.date.today()
    lo = s.get("from") or f"{today.year - 4}-06-01"
    hi = s.get("to") or today.isoformat()
    months = [
        (y, m) for y in range(int(lo[:4]), int(hi[:4]) + 1) for m in range(6, 10) if lo[:7] <= f"{y}-{m:02}" <= hi[:7]
    ]
    jobs = [(*t, y, m) for t in grid_tiles(s) for y, m in months]
    with ThreadPoolExecutor(12) as ex:
        keys = sorted({k for ks in ex.map(lambda j: listing(*j), jobs) for k in ks})

        def info(key):
            name = key.rstrip("/").split("/")[-1]
            try:
                p = json.loads(fetch(f"{S2}{key}{name}.json"))["properties"]
                return (
                    key, p["datetime"][:10], p["eo:cloud_cover"], p["view:sun_azimuth"], p["view:sun_elevation"], p.get("s2:nodata_pixel_percentage", 0),
                )
            except (urllib.error.HTTPError, KeyError):
                return None

        rows = [r for r in ex.map(info, keys) if r and lo <= r[1] <= hi]
    dates = {}
    for r in rows:
        dates.setdefault(r[1], []).append(r)
    return sorted(dates.items(), key=lambda d: (sum(r[2] for r in d[1]) / len(d[1]), d[0]))


def read(s, keys, band, size, how):
    half = s["km"] * 500
    transform = from_origin(-half, half, 2 * half / size, 2 * half / size)
    out = np.zeros((size, size), "float32")
    for key in keys:
        with rasterio.open(f"/vsicurl/{S2}{key}{band}.tif") as src, WarpedVRT(
            src, crs=local_crs(s), transform=transform, width=size, height=size, resampling=how, src_nodata=0, nodata=0
        ) as vrt:
            a = vrt.read(1).astype("float32")
        out = np.where(out == 0, a, out)
    return out


def imagery(s):
    for date, rows in passes(s)[:60]:
        keys = [r[0] for r in sorted(rows, key=lambda r: r[5])]  # fullest files first
        try:
            scl = read(s, keys, "SCL", 256, Resampling.nearest)
        except rasterio.errors.RasterioIOError as error:
            if "404" not in str(error):
                raise
            continue  # a few passes lack some files
        # Bright sandstone can be classed as cloud, so a pass that is clear overall is trusted.
        clear = np.isin(scl, CLOUDY).mean() < 0.01 or max(r[2] for r in rows) < 0.05
        if (scl == 0).mean() < 0.001 and clear:
            break
    else:
        raise SystemExit(f"No clear pass found for {s['id']}")
    with ThreadPoolExecutor(3) as ex:
        b = np.stack(list(ex.map(lambda n: read(s, keys, n, LARGE, Resampling.cubic), BANDS[s["bands"]])), -1)
    # One stretch for all three bands keeps natural colours natural.
    if s["bands"] == "natural":
        lo = np.array([np.percentile(b[..., i], 0.3) for i in range(3)])
        # Half of the way to a per-band white point, which takes out some of the warm cast.
        hi = (np.percentile(b - lo, 99.4) + np.percentile(b - lo, 99.4, axis=(0, 1))) / 2
    else:
        lo = np.percentile(b, 0.5, axis=(0, 1))
        hi = np.percentile(b - lo, 99, axis=(0, 1))
    v = np.clip((b - lo) / hi, 0, 1) ** (1 / 1.7)
    if s["bands"] == "swir":
        v = 0.3 * v.mean(-1, keepdims=True) + 0.7 * v  # false colour, toned down
    img = Image.fromarray((v * 255).round().astype("uint8"))
    img.save(OUT / f"{s['id']}-l.webp", quality=66, method=6)
    img.resize((SMALL, SMALL), Image.LANCZOS).save(OUT / f"{s['id']}-s.webp", quality=66, method=6)
    return {"date": date, "sun": [round(rows[0][3]), round(rows[0][4])]}


def heights(s):
    half, z = s["km"] * 500, 13 if s["km"] <= 20 else 12
    c = (np.arange(DEM) + 0.5) / DEM * 2 * half - half
    lon, lat = to_lonlat(s).transform(*np.meshgrid(c, -c))
    n = 256 * 2**z
    px = (lon + 180) / 360 * n
    py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n
    x0, x1, y0, y1 = (int(v // 256) for v in (px.min() - 2, px.max() + 2, py.min() - 2, py.max() + 2))

    def tile(x, y):
        rgb = np.asarray(Image.open(io.BytesIO(fetch(TILES.format(z=z, x=x, y=y)))).convert("RGB"), float)
        return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768

    with ThreadPoolExecutor(8) as ex:
        m = np.block([list(ex.map(lambda x: tile(x, y), range(x0, x1 + 1))) for y in range(y0, y1 + 1)])
    e = map_coordinates(gaussian_filter(m, 1.5), [py - y0 * 256 - 0.5, px - x0 * 256 - 0.5], order=1)
    lo, hi = float(e.min()), float(e.max())
    Image.fromarray(((e - lo) / (hi - lo) * 255).round().astype("uint8")).save(OUT / f"{s['id']}.webp", quality=90, method=6)
    return {"min": round(lo), "max": round(hi)}


def bake(s):
    row = {"km": s["km"], **heights(s), **imagery(s)}
    print(s["id"], row, file=sys.stderr)
    return s["id"], row


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    scenes = json.load(sys.stdin)
    meta = json.loads(META.read_text()) if META.exists() else {}
    wanted = sys.argv[1:] or [s["id"] for s in scenes]
    with ThreadPoolExecutor(4) as ex:
        for id_, row in ex.map(bake, [s for s in scenes if s["id"] in wanted]):
            meta[id_] = row
            META.write_text(json.dumps(meta, indent=2) + "\n")
    meta = {s["id"]: meta[s["id"]] for s in scenes if s["id"] in meta}
    META.write_text(json.dumps(meta, indent=2) + "\n")
