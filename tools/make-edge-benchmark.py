#!/usr/bin/env python3
"""Write app/edge-benchmark.stl: Kiln Fire's own small test model for the
Kiln Edge hand-over (drawn here, no outside model). One closed solid: a
profile extruded 20 mm deep, with a 14 mm bridge between two legs, a 45
degree overhang on the right, flat top and sharp corners. About 36 x 20 x
24 mm, binary STL, Z up, sitting on Z=0.

usage: python3 tools/make-edge-benchmark.py [OUT]
"""
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEPTH = 20.0
# the profile in X (right) and Z (up), counter-clockwise
PROFILE = [(0, 0), (8, 0), (8, 10), (22, 10), (22, 0), (30, 0), (30, 14),
           (36, 20), (36, 24), (0, 24)]


def area2(poly):
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(poly, poly[1:] + poly[:1]))


def inside(p, a, b, c):
    def s(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
    d1, d2, d3 = s(p, a, b), s(p, b, c), s(p, c, a)
    return not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0))


def ears(poly):
    """Ear-clipping triangulation of a simple counter-clockwise polygon."""
    idx = list(range(len(poly)))
    out = []
    while len(idx) > 3:
        for i in range(len(idx)):
            a, b, c = idx[i - 1], idx[i], idx[(i + 1) % len(idx)]
            pa, pb, pc = poly[a], poly[b], poly[c]
            if area2([pa, pb, pc]) <= 0:
                continue
            if any(inside(poly[j], pa, pb, pc) for j in idx if j not in (a, b, c)):
                continue
            out.append((a, b, c))
            idx.pop(i)
            break
        else:
            raise ValueError("not a simple polygon")
    out.append(tuple(idx))
    return out


def triangles():
    assert area2(PROFILE) > 0
    def v(p, y):          # profile (x, z) at depth y
        return (float(p[0]), float(y), float(p[1]))
    tris = []
    for a, b, c in ears(PROFILE):
        # seen from the front (-Y) the profile is counter-clockwise (x
        # cross z is -y): the front cap takes it as is, the back reversed
        tris.append((v(PROFILE[a], 0), v(PROFILE[b], 0), v(PROFILE[c], 0)))
        tris.append((v(PROFILE[a], DEPTH), v(PROFILE[c], DEPTH), v(PROFILE[b], DEPTH)))
    n = len(PROFILE)
    for i in range(n):
        p, q = PROFILE[i], PROFILE[(i + 1) % n]
        tris.append((v(p, 0), v(q, DEPTH), v(q, 0)))
        tris.append((v(p, 0), v(p, DEPTH), v(q, DEPTH)))
    return tris


def normal(t):
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = t
    ux, uy, uz = bx - ax, by - ay, bz - az
    vx, vy, vz = cx - ax, cy - ay, cz - az
    nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
    ln = (nx * nx + ny * ny + nz * nz) ** 0.5 or 1.0
    return nx / ln, ny / ln, nz / ln


def stl(tris):
    out = bytearray(b"Kiln Fire test model for Kiln Edge".ljust(80, b" "))
    out += struct.pack("<I", len(tris))
    for t in tris:
        out += struct.pack("<3f", *normal(t))
        for p in t:
            out += struct.pack("<3f", *p)
        out += b"\0\0"
    return bytes(out)


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "app", "edge-benchmark.stl")
    with open(path, "wb") as f:
        f.write(stl(triangles()))
    print("%s: %d triangles" % (os.path.normpath(path), len(triangles())))
