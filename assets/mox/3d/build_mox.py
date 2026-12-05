"""Build the Mox 3D model (curled pose) from signed distance fields.

Mox is modelled as a set of smooth primitives (ellipsoids, swept tubes, extruded 2D shapes) that are
blended together, sampled on a voxel grid and turned into a mesh with marching cubes.

Coordinates: metres are not used; the model is 1 unit tall (ground to horn tips). Y is up, the
camera of the "front view" on the character sheet looks down -Z, the head is on the -X side.

Run:  python3 assets/mox/3d/build_mox.py [--voxel 0.0065]
Needs: numpy, scipy, scikit-image, trimesh, pillow.
Writes mox.glb (charcoal), mox-foil.glb (holographic), mox.stl (print, mm) next to this file.
"""

from __future__ import annotations

import argparse
import math
import os

import numpy as np
import trimesh
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, map_coordinates
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes

HERE = os.path.dirname(os.path.abspath(__file__))
FAR = 1.0  # field value used outside a primitive's bounding box


# ----------------------------------------------------------------------------- helpers


def norm(v):
    v = np.asarray(v, dtype=np.float64)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b * (1 - h) + a * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def rot(yaw=0.0, pitch=0.0, roll=0.0):
    """Rotation matrix (degrees): roll about Z, then pitch about X, then yaw about Y."""
    y, p, r = (math.radians(a) for a in (yaw, pitch, roll))
    ry = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    rx = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    rz = np.array([[math.cos(r), -math.sin(r), 0], [math.sin(r), math.cos(r), 0], [0, 0, 1]])
    return ry @ rx @ rz


def bezier(ctrl, n):
    """Sample a Bezier curve of any degree (Bernstein form)."""
    ctrl = np.asarray(ctrl, dtype=np.float64)
    d = len(ctrl) - 1
    t = np.linspace(0, 1, n)[:, None]
    out = np.zeros((n, ctrl.shape[1]))
    for i, c in enumerate(ctrl):
        out += math.comb(d, i) * (1 - t) ** (d - i) * t**i * c
    return out


def resample(pts, step):
    """Resample a polyline to roughly constant spacing; returns points and arc length."""
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    n = max(2, int(s[-1] / step) + 1)
    si = np.linspace(0, s[-1], n)
    out = np.stack([np.interp(si, s, pts[:, k]) for k in range(pts.shape[1])], axis=1)
    return out, si


# ----------------------------------------------------------------------------- primitives


class Grid:
    def __init__(self, lo, hi, voxel):
        self.lo = np.asarray(lo, dtype=np.float64)
        self.voxel = voxel
        self.shape = tuple(int(math.ceil((h - l) / voxel)) + 1 for l, h in zip(lo, hi))
        axes = [self.lo[i] + voxel * np.arange(self.shape[i]) for i in range(3)]
        X, Y, Z = np.meshgrid(*axes, indexing="ij")
        self.P = np.stack([X.ravel(), Y.ravel(), Z.ravel()], axis=1).astype(np.float32)

    def box_mask(self, lo, hi):
        P = self.P
        return np.all((P >= np.asarray(lo, np.float32)) & (P <= np.asarray(hi, np.float32)), axis=1)


def ellipsoid(P, c, r, R=None):
    q = P - np.asarray(c, np.float32)
    if R is not None:
        q = q @ np.asarray(R, np.float32)  # world -> local (R columns are local axes)
    q = q / np.asarray(r, np.float32)
    k0 = np.linalg.norm(q, axis=1)
    k1 = np.linalg.norm(q / np.asarray(r, np.float32), axis=1)
    return (k0 * (k0 - 1.0) / np.maximum(k1, 1e-6)).astype(np.float32)


def sweep(grid, pts, radii, pad=0.06, kn=6):
    """Tube of varying radius along a densely sampled path (min over nearby spheres)."""
    pts = np.asarray(pts, np.float64)
    radii = np.asarray(radii, np.float64)
    lo = (pts - radii[:, None]).min(0) - pad
    hi = (pts + radii[:, None]).max(0) + pad
    m = grid.box_mask(lo, hi)
    out = np.full(len(grid.P), FAR, np.float32)
    if m.any():
        tree = cKDTree(pts)
        d, i = tree.query(grid.P[m], k=min(kn, len(pts)), workers=-1)
        if d.ndim == 1:
            d, i = d[:, None], i[:, None]
        out[m] = (d - radii[i]).min(1)
    return out


def frames(pts):
    """Tangents of a polyline."""
    t = np.gradient(pts, axis=0)
    return norm(t)


# ----------------------------------------------------------------------------- the model


def build(voxel):
    grid = Grid(lo=(-0.98, -0.0531, -0.72), hi=(1.12, 1.08, 1.02), voxel=voxel)
    P = grid.P
    details = []  # fields of the engraved / light-coloured face details

    # --- body --------------------------------------------------------------------------
    torso = ellipsoid(P, (0.2, 0.33, -0.02), (0.46, 0.35, 0.36))
    chest = ellipsoid(P, (-0.17, 0.31, 0.05), (0.28, 0.3, 0.3))
    body = smin(torso, chest, 0.12)
    # Haunches: big round thighs; the viewer side shows the round haunch of the sheet.
    haunches = []
    for side, s in ((1, 1.0), (-1, 0.95)):
        h = ellipsoid(P, (0.36, 0.28, side * 0.17), (0.27 * s, 0.27 * s, 0.2 * s))
        haunches.append(h)
        body = smin(body, h, 0.03)
    # Hind paws: flat, along the ground in front of each haunch.
    paws = []
    for side in (1, -1):
        a = np.array([0.1, 0.07, side * 0.27])
        b = np.array([0.46, 0.058, side * 0.31])
        path, _ = resample(np.stack([a, b]), voxel * 0.5)
        r = np.linspace(0.07, 0.064, len(path))
        paws.append(sweep(grid, path, r))
    # Front paws: tucked in front of the chest, under the chin.
    for a, b in (
        ((-0.1, 0.09, 0.2), (-0.46, 0.072, 0.36)),
        ((-0.15, 0.09, -0.01), (-0.52, 0.072, 0.15)),
    ):
        path = bezier([a, ((a[0] + b[0]) / 2, 0.085, (a[2] + b[2]) / 2 + 0.03), b], 80)
        path, _ = resample(path, voxel * 0.5)
        r = 0.078 + 0.004 * np.linspace(0, 1, len(path)) ** 4
        paws.append(sweep(grid, path, r))

    # --- head --------------------------------------------------------------------------
    hc = np.array([-0.38, 0.5, 0.16])
    HR = rot(yaw=-30, pitch=8, roll=-7)  # face looks toward the viewer, slightly to the left, chin down
    HS = 1.18  # head scale: all head-local numbers below are multiplied by it

    def hl(p):  # head-local -> world
        return hc + HR @ (HS * np.asarray(p, dtype=np.float64))

    def hl_many(ps):
        return hc + (HS * np.asarray(ps)) @ HR.T

    def head_field(Q):
        f = ellipsoid(Q, hc, HS * np.array([0.255, 0.215, 0.235]), HR)
        for sx in (1, -1):  # cheeks
            f = smin(f, ellipsoid(Q, hl((sx * 0.12, -0.075, 0.07)), HS * np.array([0.14, 0.11, 0.13]), HR), 0.05)
        return smin(f, ellipsoid(Q, hl((0, -0.075, 0.175)), HS * np.array([0.085, 0.06, 0.07]), HR), 0.04)

    head = head_field(P)
    neck = ellipsoid(P, (-0.3, 0.4, 0.06), (0.2, 0.2, 0.2))
    body = smin(body, neck, 0.08)
    body = smin(body, head, 0.05)

    # Ears: pointed and flat, at the outer top of the head.
    for sx in (1, -1):
        base = np.array([sx * 0.15, 0.1, -0.01])
        tip = np.array([sx * 0.31, 0.34, -0.03])
        path = bezier([base, (sx * 0.24, 0.2, 0.0), tip], 80)
        path, _ = resample(path, voxel * 0.5)
        r = 0.11 * (1 - np.linspace(0, 1, len(path))) ** 1.1 + 0.005
        ear = sweep(grid, hl_many(path), r)
        # flatten: keep a slab around the ear plane
        n_ear = HR @ norm([sx * 0.12, -0.05, 1.0])
        slab = np.abs((P - hl(base).astype(np.float32)) @ n_ear.astype(np.float32)) - 0.035
        ear = smax(ear, slab.astype(np.float32), 0.02)
        body = smin(body, ear, 0.025)

    # Horns: crescents that rise between the ears and curve inward; taller than the ears.
    for sx in (1, -1):
        ctrl = [
            (sx * 0.085, 0.15, -0.02),
            (sx * 0.2, 0.3, -0.04),
            (sx * 0.17, 0.42, -0.06),
            (sx * 0.06, 0.47, -0.06),
        ]
        path, s = resample(bezier(ctrl, 200), voxel * 0.5)
        t = s / s[-1]
        r = 0.05 * (1 - t) ** 0.85 + 0.004
        horn = sweep(grid, hl_many(path), r)
        body = smin(body, horn, 0.02)

    # --- negative-space seams: thin gaps around the haunches and paws, as on the sheet ---------
    for f in haunches:
        shell = np.abs(f - 0.012) - 0.009
        body = smax(body, -np.maximum(shell, -body - 0.035), 0.004)
    for f in paws:
        shell = np.abs(f - 0.012) - 0.008
        shell = np.maximum(shell, 0.1 - P[:, 1])  # only the upper side: a gap between paw and body
        body = smax(body, -np.maximum(shell, -body - 0.045), 0.004)
        body = smin(body, f, 0.02)

    # --- face details (engraved) -------------------------------------------------------
    def on_face(x, y, lift=0.0):
        """Point on the head surface in head-local coordinates (ray cast along local +Z)."""
        p = np.array([x, y, 0.5])
        d = np.array([0, 0, -1.0])
        for _ in range(64):  # sphere tracing on the head surface
            f = head_field(hl(p)[None].astype(np.float32))
            step = float(f[0])
            p = p + d * step * 0.8 / HS
            if abs(step) < 1e-4:
                break
        return p + np.array([0, 0, lift])

    for sx in (1, -1):  # sleepy closed crescent eyes
        xs = np.linspace(0.045, 0.165, 60) * sx
        tt = np.linspace(0, 1, 60)
        ys = 0.03 - 0.018 * np.sin(np.pi * tt) - 0.022 * tt  # outer end droops: sleepy, not cross
        pts = np.array([on_face(x, y) for x, y in zip(xs, ys)])
        path, _ = resample(hl_many(pts), voxel * 0.4)
        n = len(path)
        r = 0.005 + 0.009 * np.sin(np.linspace(0, np.pi, n)) ** 0.7
        details.append(sweep(grid, path, r * HS))
    # nose: a small soft triangle at the tip of the muzzle
    nose_pts = []
    for y in np.linspace(-0.035, -0.06, 12):
        w = 0.026 * (y + 0.06) / 0.025 + 0.004
        for x in np.linspace(-w, w, 7):
            nose_pts.append(on_face(x, y))
    nose_pts = hl_many(np.array(nose_pts))
    details.append(sweep(grid, nose_pts, np.full(len(nose_pts), 0.011 * HS)))
    # smile: two small arcs under the nose
    for sx in (1, -1):
        tt = np.linspace(0, 1, 30)
        xs = sx * 0.045 * tt
        ys = -0.075 - 0.012 * np.sin(np.pi * tt)
        pts = np.array([on_face(x, y) for x, y in zip(xs, ys)])
        path, _ = resample(hl_many(pts), voxel * 0.4)
        details.append(sweep(grid, path, np.full(len(path), 0.0065 * HS)))

    # --- tail ----------------------------------------------------------------------------
    tail_ctrl = [
        (0.7, 0.24, -0.12),
        (0.98, 0.1, -0.05),
        (1.02, 0.08, 0.4),
        (0.72, 0.075, 0.72),
        (0.2, 0.07, 0.8),
        (-0.22, 0.075, 0.66),
        (-0.36, 0.1, 0.5),
    ]
    tpath, ts = resample(bezier(tail_ctrl, 600), voxel * 0.5)
    tt = ts / ts[-1]
    tr = 0.14 * (1 - tt) ** 0.85 + 0.012
    tube = sweep(grid, tpath, tr, pad=0.2)
    tail = tube
    # Spike fin on the outer edge (sawtooth, pointing toward the tip), tilted up.
    T = frames(tpath)
    centre = np.array([0.3, 0.0, 0.15])
    out = tpath - centre
    out[:, 1] = 0
    out = norm(out - (out * T).sum(1, keepdims=True) * T)
    up = norm(np.cross(T, out))
    up *= np.sign(up[:, 1:2] + 1e-9)
    tilt = math.radians(55)
    D = norm(out * math.cos(tilt) + up * math.sin(tilt))
    E = np.cross(T, D)
    m = grid.box_mask(tpath.min(0) - 0.3, tpath.max(0) + 0.3)
    q = P[m].astype(np.float64)
    _, idx = cKDTree(tpath).query(q, workers=-1)
    rel = q - tpath[idx]
    w = (rel * D[idx]).sum(1)
    e = (rel * E[idx]).sum(1)
    period = 0.12
    phase = (ts[idx] - 0.04) / period
    frac = phase - np.floor(phase)
    amp = 0.17 * np.clip(np.sin(np.pi * np.clip(tt[idx] * 1.12, 0, 1)) ** 0.6, 0, 1)
    top = tr[idx] + amp * (1 - frac) ** 1.15  # saw tooth: tall leading edge, slope back
    rise = np.clip((w - tr[idx]) / np.maximum(top - tr[idx], 1e-3), 0, 1)
    thick = 0.03 * (1 - rise) + 0.004
    fin = np.maximum(np.abs(e) - thick, w - top)
    fin = np.maximum(fin, -w)
    fin = np.where(amp > 0.01, fin, FAR)  # no fin on the last bit: the tail ends in a point
    fin_full = np.full(len(P), FAR, np.float32)
    fin_full[m] = fin
    tail = smin(tail, fin_full, 0.012)
    body = smin(body, tail, 0.05)

    # --- spine plates (head to tail) -------------------------------------------------------
    spine_ctrl = [(-0.38, 0.7, -0.02), (-0.15, 0.7, 0.0), (0.2, 0.71, -0.02), (0.55, 0.62, -0.03), (0.74, 0.38, -0.08)]
    spath, ss = resample(bezier(spine_ctrl, 300), voxel * 0.5)
    sT = frames(spath)
    sD = np.tile([0, 1.0, 0], (len(spath), 1))
    sD = norm(sD - (sD * sT).sum(1, keepdims=True) * sT)
    sE = np.cross(sT, sD)
    m = grid.box_mask(spath.min(0) - 0.15, spath.max(0) + 0.15)
    q = P[m].astype(np.float64)
    _, idx = cKDTree(spath).query(q, workers=-1)
    rel = q - spath[idx]
    w = (rel * sD[idx]).sum(1)
    e = (rel * sE[idx]).sum(1)
    st = ss[idx] / ss[-1]
    period = 0.085
    phase = ss[idx] / period
    frac = phase - np.floor(phase)
    tooth = 1 - np.abs(2 * frac - 1)  # triangle wave
    amp = 0.055 * np.sin(np.pi * np.clip(st, 0, 1)) ** 0.5 + 0.005
    top = 0.035 + amp * tooth
    rise = np.clip(w / np.maximum(top, 1e-3), 0, 1)
    thick = 0.022 * (1 - rise) + 0.003
    plate = np.maximum(np.abs(e) - thick, w - top)
    plate = np.maximum(plate, -w - 0.06)
    plates = np.full(len(P), FAR, np.float32)
    plates[m] = plate
    body = smin(body, plates, 0.01)

    # --- wings -------------------------------------------------------------------------
    body = smin(body, wings(grid, voxel), 0.03)

    # --- engrave face details ------------------------------------------------------------
    det = details[0]
    for d in details[1:]:
        det = np.minimum(det, d)
    # The nose is raised, eyes and smile are cut in.
    nose = details[2]
    cut = np.minimum(np.minimum(details[0], details[1]), np.minimum(details[3], details[4]))
    body = smax(body, -cut, 0.004)
    body = smin(body, nose + 0.004, 0.006)

    # --- ground: flatten the underside so the model stands ---------------------------------
    body = np.maximum(body, -(P[:, 1] - 0.0))

    vol = body.reshape(grid.shape)
    verts, faces, _, _ = marching_cubes(vol, level=0.0, spacing=(voxel,) * 3)
    verts = verts + grid.lo
    mesh = trimesh.Trimesh(verts, faces, process=False)
    mesh.merge_vertices()
    # keep the largest piece (drop specks)
    parts = mesh.split(only_watertight=False)
    print('pieces (faces):', sorted((len(p.faces) for p in parts), reverse=True)[:6])
    mesh = max(parts, key=lambda p: len(p.faces))
    if mesh.volume < 0:
        mesh.invert()

    # detail mask per vertex (for colour)
    detv = sample(det.reshape(grid.shape), grid, mesh.vertices)
    return mesh, detv


def sample(vol, grid, pts):
    idx = ((pts - grid.lo) / grid.voxel).T
    return map_coordinates(vol, idx, order=1, mode="nearest")


def wings(grid, voxel):
    """Two small bat wings: smooth leading edge, scalloped trailing edge, a little curved."""
    P = grid.P
    # 2D outline in (u, v): u along the body (+X), v up. Units = model units.
    lead = bezier([(0.0, 0.66), (0.06, 0.9), (0.3, 0.99), (0.58, 0.97), (0.82, 0.86)], 120)
    tip = np.array([0.82, 0.86])
    f1 = np.array([0.6, 0.775])
    f2 = np.array([0.36, 0.73])
    root = np.array([0.0, 0.5])
    poly = np.concatenate([lead, [tip, f1, f2, root]])
    res = 0.002
    u0, v0, u1, v1 = -0.1, 0.4, 0.95, 1.05
    W, H = int((u1 - u0) / res), int((v1 - v0) / res)
    img = Image.new("L", (W, H), 0)
    dr = ImageDraw.Draw(img)

    def px(p):
        return ((p[0] - u0) / res, (v1 - p[1]) / res)

    dr.polygon([px(p) for p in poly], fill=255)
    # scallops: carve circles under each trailing-edge chord
    for a, b, sag in ((tip, f1, 0.05), (f1, f2, 0.045), (f2, np.array([0.1, 0.62]), 0.04)):
        mid = (a + b) / 2
        L = np.linalg.norm(b - a)
        n = np.array([-(b - a)[1], (b - a)[0]]) / L
        if n[1] < 0:
            n = -n  # point into the wing (up)
        R = (L * L / 4 + sag * sag) / (2 * sag)
        c = mid + n * sag - n * R
        cx, cy = px(c)
        rr = R / res
        dr.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=0)
    inside = np.array(img) > 127
    sdf2 = (distance_transform_edt(~inside) - distance_transform_edt(inside)) * res  # (rows=v, cols=u)

    out = np.full(len(P), FAR, np.float32)
    for side in (1, -1):
        x0 = -0.05
        m = grid.box_mask((x0 - 0.15, 0.38, -0.6 if side < 0 else -0.1), (x0 + 1.0, 1.08, 0.6 if side > 0 else 0.1))
        q = P[m].astype(np.float64)
        u = q[:, 0] - x0
        v = q[:, 1]
        # membrane surface: z = side*(0.1 + 0.14*u) - side*0.1*u^2 (fans out, tips fold back in)
        zc = side * (0.1 + 0.16 * u - 0.12 * u * u + 0.05 * (v - 0.6))
        dz = (q[:, 2] - zc) / math.sqrt(1 + 0.16**2)
        rows = (v1 - v) / res
        cols = (u - u0) / res
        d2 = map_coordinates(sdf2, np.stack([rows, cols]), order=1, mode="constant", cval=0.3)
        dw = np.abs(dz) - 0.012  # membrane half-thickness
        dd = np.stack([np.maximum(d2, 0), np.maximum(dw, 0)], 1)
        d = np.linalg.norm(dd, axis=1) + np.minimum(np.maximum(d2, dw), 0) - 0.006
        out[m] = np.minimum(out[m], d)
        # leading-edge bone
        lead3 = np.stack(
            [
                lead[:, 0] + x0,
                lead[:, 1],
                side * (0.1 + 0.16 * lead[:, 0] - 0.12 * lead[:, 0] ** 2 + 0.05 * (lead[:, 1] - 0.6)),
            ],
            1,
        )
        lp, ls = resample(lead3, voxel * 0.5)
        lr = 0.026 * (1 - ls / ls[-1]) + 0.01
        out = np.minimum(out, sweep(grid, lp, lr))
    return out


# ----------------------------------------------------------------------------- colour + export

CHARCOAL = np.array([0x1E, 0x1D, 0x24]) / 255
OFFWHITE = np.array([0xF5, 0xF5, 0xF2]) / 255
FOIL = [
    (0.0, "#f27ac8"),
    (0.14, "#a57cff"),
    (0.28, "#5cbcff"),
    (0.42, "#5fe8bd"),
    (0.56, "#fbe36e"),
    (0.70, "#ffa877"),
    (0.84, "#f27ac8"),
    (1.0, "#7f95ff"),
]


def hex2rgb(h):
    return np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)]) / 255


def foil_colors(v):
    # diagonal top-left -> bottom-right as seen from the front, plus some depth so the sides vary too
    s = (v[:, 0] - v[:, 1] * 1.1 + v[:, 2] * 0.35)
    s = (s - s.min()) / (s.max() - s.min())
    stops = np.array([o for o, _ in FOIL])
    cols = np.array([hex2rgb(c) for _, c in FOIL])
    rgb = np.stack([np.interp(s, stops, cols[:, k]) for k in range(3)], 1)
    # soft white sheen bands across the other diagonal
    t = (v[:, 0] + v[:, 1] * 1.3) * 1.6
    band = np.clip(1 - np.abs(((t % 1.0) - 0.5) / 0.08), 0, 1) ** 2 * 0.35
    return rgb * (1 - band[:, None]) + band[:, None]


def export(mesh, detv):
    detail = np.clip(1 - (detv - 0.0005) / 0.0035, 0, 1)[:, None] ** 0.7  # 1 on the engraved details
    os.makedirs(HERE, exist_ok=True)

    def glb(rgb, name, rough, metal):
        m = mesh.copy()
        cols = np.clip(rgb * (1 - detail) + OFFWHITE * detail, 0, 1)
        cols = np.where(cols <= 0.04045, cols / 12.92, ((cols + 0.055) / 1.055) ** 2.4)  # glTF colours are linear
        m.visual = trimesh.visual.ColorVisuals(m, vertex_colors=(np.c_[cols, np.ones(len(cols))] * 255).astype(np.uint8))
        mat = trimesh.visual.material.PBRMaterial(
            baseColorFactor=[255, 255, 255, 255], roughnessFactor=rough, metallicFactor=metal, doubleSided=False
        )
        m.visual.material = mat  # type: ignore[attr-defined]
        scene = trimesh.Scene()
        scene.add_geometry(m, node_name="Mox", geom_name="Mox")
        data = trimesh.exchange.gltf.export_glb(scene, include_normals=True)
        with open(os.path.join(HERE, name), "wb") as f:
            f.write(data)

    v = mesh.vertices
    glb(np.tile(CHARCOAL, (len(v), 1)), "mox.glb", 0.55, 0.0)
    glb(foil_colors(v), "mox-foil.glb", 0.35, 0.15)

    # Print file: 60 mm tall, millimetres, Z up (slicers expect Z up).
    p = mesh.copy()
    p.apply_scale(60.0)
    p.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0]))
    p.export(os.path.join(HERE, "mox.stl"))
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--voxel", type=float, default=0.0055)
    ap.add_argument("--faces", type=int, default=160000, help="decimate to about this many faces")
    args = ap.parse_args()
    mesh, detv = build(args.voxel)
    # light smoothing to remove voxel steps, then decimate-free export
    trimesh.smoothing.filter_taubin(mesh, lamb=0.5, nu=-0.53, iterations=6)
    if len(mesh.faces) > args.faces:
        keep = mesh.vertices.copy()
        mesh = mesh.simplify_quadric_decimation(face_count=args.faces, aggression=2)
        # carry the detail mask over to the new vertices
        from scipy.spatial import cKDTree as _T
        detv = detv[_T(keep).query(mesh.vertices)[1]]
    p = export(mesh, detv)
    print(
        f"faces={len(mesh.faces)} watertight={mesh.is_watertight} "
        f"size={np.round(mesh.extents, 3)} print_mm={np.round(p.extents, 1)}"
    )


if __name__ == "__main__":
    main()
