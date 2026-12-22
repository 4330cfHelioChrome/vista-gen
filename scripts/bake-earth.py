"""Bake the small world maps used by Real Earth mode into public/earth/.

    pip install numpy scipy pillow numcodecs
    python3 scripts/bake-earth.py public/earth

climate.png  576 x 361 RGB, north first, from longitude -180: mean temperature of the year and of
             the warmest month, reduced to sea level, (C + 70) * 2; yearly rain, sqrt(mm) * 2.2.
             Source: NASA POWER / MERRA-2 climatology (AWS Open Data).
land.png     7200 x 3600, 2 bits: 0 sea, 1 land within about 5 km of the coast, 2 inland.
             Source: Natural Earth 1:10m land (public domain).
"""
import concurrent.futures as cf
import io
import itertools
import json
import math
import sys
import urllib.error
import urllib.request

import numpy as np
from numcodecs import get_codec
from PIL import Image, ImageDraw
from scipy import ndimage as nd

OUT = sys.argv[1]
POWER = 'https://nasa-power.s3.us-west-2.amazonaws.com/merra2/temporal/power_merra2_climatology_temporal_lst.zarr/'
LAND = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson'
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'


def fetch(url):
    return urllib.request.urlopen(url, timeout=60).read()


META = json.loads(fetch(POWER + '.zmetadata'))['metadata']


def variable(name):
    """Read one Zarr array (missing chunks stay NaN)."""
    a = META[name + '/.zarray']
    codec, filters, chunks = get_codec(a['compressor']), [get_codec(f) for f in a['filters'] or []], a['chunks']
    out = np.full(a['shape'], np.nan, a['dtype'])

    def one(ix):
        try:
            d = fetch(POWER + name + '/' + '.'.join(map(str, ix)))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return
            raise
        x = np.frombuffer(bytearray(codec.decode(d)), a['dtype'])
        for f in reversed(filters):
            x = f.decode(x)
        s = tuple(slice(i * c, min((i + 1) * c, n)) for i, c, n in zip(ix, chunks, a['shape']))
        out[s] = np.asarray(x).reshape(chunks)[tuple(slice(0, q.stop - q.start) for q in s)]

    with cf.ThreadPoolExecutor(24) as ex:
        list(ex.map(one, itertools.product(*[range(-(-n // c)) for n, c in zip(a['shape'], chunks)])))
    return out


# --- climate; index 12 of the time axis is the yearly mean
lat, lon, temp, rain = variable('lat'), variable('lon'), variable('T2M'), variable('PRECTOTCORR')
Z = 4
n = 2 ** Z


def tile(a):
    y, x = a
    q = np.asarray(Image.open(io.BytesIO(fetch(f'{TILES}/{Z}/{x}/{y}.png'))).convert('RGB')).astype(float)
    return a, q[..., 0] * 256 + q[..., 1] + q[..., 2] / 256 - 32768


ground = np.zeros((n * 256, n * 256))
with cf.ThreadPoolExecutor(24) as ex:
    for (y, x), q in ex.map(tile, [(y, x) for y in range(n) for x in range(n)]):
        ground[y * 256:y * 256 + 256, x * 256:x * 256 + 256] = q
# Mean height of each climate cell, to reduce its temperature to sea level (6.5 C per km).
ground = nd.gaussian_filter(np.maximum(ground, 0), (3, 3), mode=('nearest', 'wrap'))
my = (1 - np.arcsinh(np.tan(np.radians(np.clip(lat, -85, 85)))) / math.pi) / 2 * n * 256
mx = (lon + 180) / 360 * n * 256
yy, xx = np.meshgrid(my, mx, indexing='ij')
lapse = .0065 * nd.map_coordinates(ground, [yy - .5, xx - .5], order=1, mode='grid-wrap')


def code(t):
    return np.clip(np.round((t + 70) / .5), 0, 255).astype(np.uint8)


wet = np.clip(np.round(np.sqrt(rain[12] * 365.25) * 2.2), 0, 255).astype(np.uint8)
rgb = np.dstack([code(temp[12] + lapse), code(temp[:12].max(0) + lapse), wet])[::-1]
Image.fromarray(rgb).save(OUT + '/climate.png', optimize=True)

# --- land mask
im = Image.new('L', (7200, 3600), 0)
draw = ImageDraw.Draw(im)
for f in json.loads(fetch(LAND))['features']:
    g = f['geometry']
    for poly in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]):
        for k, ring in enumerate(poly):
            draw.polygon([((p[0] + 180) * 20, (90 - p[1]) * 20) for p in ring], fill=0 if k else 1)
land = np.asarray(im).astype(bool)
inland = nd.binary_erosion(land, np.ones((3, 3)), border_value=1)
out = Image.fromarray(np.where(inland, 2, land).astype(np.uint8), mode='P')
out.putpalette([0, 0, 0, 128, 128, 128, 255, 255, 255, 255, 0, 0])
out.save(OUT + '/land.png', bits=2, optimize=True)
