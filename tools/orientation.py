"""Decide which EXP y direction matches the Bernina thumbnails (run: python3 -I tools/orientation.py SAMPLE_DIR)."""
import struct, glob, sys, os
d = sys.argv[1]
def exp_pts(p):
    b = open(p, 'rb').read(); i = 0; x = y = 0; pts = []
    while i < len(b) - 1:
        if b[i] == 0x80:
            c = b[i+1]
            if c in (1, 2, 4) :
                if c == 1: i += 2; continue
                dx, dy = struct.unpack('bb', b[i+2:i+4]); x += dx; y += dy; i += 4; continue
            i += 2; continue
        dx, dy = struct.unpack('bb', b[i:i+2]); x += dx; y += dy; pts.append((x, y)); i += 2
    return pts
def ink(p):
    b = open(p, 'rb').read(); px = b[1078:1078+10000]; pts = []
    for r in range(100):
        for c in range(100):
            if px[(99 - r) * 100 + c] != 255: pts.append((c, r))   # r = visual row from top
    return pts
def rel_centroid(pts):
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    w = (max(xs) - min(xs)) or 1; h = (max(ys) - min(ys)) or 1
    cx = (sum(xs)/len(xs) - (max(xs)+min(xs))/2) / w
    cy = (sum(ys)/len(ys) - (max(ys)+min(ys))/2) / h
    return cx, cy
score = {'file y == visual down': 0, 'file y == visual up': 0}; used = 0
for e in sorted(glob.glob(d + '/*.EXP')):
    base = e[:-4]
    if not os.path.exists(base + '.bmp'): continue
    s = exp_pts(e); t = ink(base + '.bmp')
    if len(s) < 50 or len(t) < 50: continue
    sx, sy = rel_centroid(s); tx, ty = rel_centroid(t)
    if abs(ty) < 0.02 or abs(sy) < 0.02: continue          # too symmetric to tell
    used += 1
    same = (sy > 0) == (ty > 0)
    score['file y == visual down' if same else 'file y == visual up'] += 1
    print(os.fsencode(os.path.basename(base)).decode('ascii', 'replace')[:22].ljust(22), 'file cy % .3f  thumb cy % .3f  x: % .3f % .3f' % (sy, ty, sx, tx))
print(used, 'usable files ->', score)
