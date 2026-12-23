#!/usr/bin/env python3
"""Makes public/earth/names.json (country and city names, borders) for the world map picker.

Usage: python3 bake-map.py <folder with Natural Earth GeoJSON files> <out.json>
Needs ne_50m_admin_0_countries, ne_50m_populated_places_simple and
ne_50m_admin_0_boundary_lines_land from https://github.com/nvkelso/natural-earth-vector (public domain).
"""
import json
import sys


def load(folder, name):
    with open(f"{folder}/{name}.geojson", encoding="utf-8") as f:
        return json.load(f)["features"]


def simplify(pts, eps):
    """Douglas-Peucker."""
    if len(pts) < 3:
        return pts
    (x0, y0), (x1, y1) = pts[0], pts[-1]
    dx, dy = x1 - x0, y1 - y0
    n = (dx * dx + dy * dy) ** 0.5
    far, at = 0, 0
    for i in range(1, len(pts) - 1):
        x, y = pts[i][0] - x0, pts[i][1] - y0
        d = abs(x * dy - y * dx) / n if n else (x * x + y * y) ** 0.5
        if d > far:
            far, at = d, i
    if far < eps:
        return [pts[0], pts[-1]]
    return simplify(pts[: at + 1], eps)[:-1] + simplify(pts[at:], eps)


folder, out = sys.argv[1:3]
usable = lambda lat: -60 < lat < 84  # noqa: E731 - the map ends there

countries = []
for f in load(folder, "ne_50m_admin_0_countries"):
    p = f["properties"]
    if usable(p["LABEL_Y"]):
        countries.append([p["NAME"], round(p["LABEL_Y"], 2), round(p["LABEL_X"], 2), round(p["MIN_LABEL"], 1)])
countries.sort(key=lambda c: c[3])

cities = []
for f in load(folder, "ne_50m_populated_places_simple"):
    p = f["properties"]
    if usable(p["latitude"]):
        cities.append([p["name"], round(p["latitude"], 2), round(p["longitude"], 2), p["scalerank"]])
cities.sort(key=lambda c: c[3])

borders = []
for f in load(folder, "ne_50m_admin_0_boundary_lines_land"):
    g = f["geometry"]
    for line in g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]:
        pts = simplify([(p[0], p[1]) for p in line], 0.03)
        # Hundredths of a degree: start point, then steps.
        q = [(round(x * 100), round(y * 100)) for x, y in pts]
        flat = [*q[0]]
        for a, b in zip(q, q[1:]):
            flat += [b[0] - a[0], b[1] - a[1]]
        borders.append(flat)

with open(out, "w", encoding="utf-8") as f:
    json.dump({"countries": countries, "cities": cities, "borders": borders}, f, ensure_ascii=False, separators=(",", ":"))
print(len(countries), "countries", len(cities), "cities", len(borders), "borders")
