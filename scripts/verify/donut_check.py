import sys
from PIL import Image

im = Image.open(sys.argv[1]).convert('RGB')
W, H = im.size
px = im.load()
# ring search region: pass y-range as args[2], args[3] (fallback: full)
y_a = int(sys.argv[2]) if len(sys.argv) > 2 else 0
y_b = int(sys.argv[3]) if len(sys.argv) > 3 else H

def is_colorful(r,g,b):
    mx,mn = max(r,g,b), min(r,g,b)
    return mx-mn > 45 and mx > 80
def is_light(r,g,b): return r+g+b > 330
def gray(r,g,b):
    mx,mn = max(r,g,b), min(r,g,b)
    return mx-mn < 24 and 80 < mx < 160

pts=[]
for y in range(y_a, y_b, 2):
    for x in range(0, W, 2):
        if is_colorful(*px[x,y]): pts.append((x,y))
xs=[p[0] for p in pts]; ys=[p[1] for p in pts]
cx=(min(xs)+max(xs))/2; cy=(min(ys)+max(ys))/2; R=(max(xs)-min(xs))/2
print(f"ring center=({cx:.0f},{cy:.0f}) R={R:.0f} top={cy-R:.0f} bottom={cy+R:.0f}")

# SVG viewport: chart height 208dp -> scale = R/60; top of viewport = cy - 104*scale
scale = R/60
vp_top = cy - 104*scale
vp_bottom = cy + 104*scale
print(f"viewport y ≈ [{vp_top:.0f}, {vp_bottom:.0f}] (scale {scale:.2f})")

def scan_side(xa, xb):
    runs=[]; cur=None
    for y in range(int(max(0,vp_top-20)), int(min(H,vp_bottom+20))):
        cnt = sum(1 for x in range(xa, xb, 2) if is_light(*px[x,y]))
        hit = cnt >= 2
        if hit and cur is None: cur=[y,y]
        elif hit: cur[1]=y
        elif not hit and cur:
            if cur[1]-cur[0] >= 5: runs.append(tuple(cur))
            cur=None
    if cur and cur[1]-cur[0]>=5: runs.append(tuple(cur))
    return runs

right = scan_side(int(cx+R+12), min(W-10, int(cx+R+320)))
left = scan_side(max(10, int(cx-R-320)), int(cx-R-12))
print(f"right labels: {len(right)} centers={[ (r[0]+r[1])//2 for r in right]}")
print(f"left  labels: {len(left)} centers={[ (r[0]+r[1])//2 for r in left]}")

ok = True
for r in right+left:
    c = (r[0]+r[1])/2
    if c - 8 < vp_top - 2 or c + 8 > vp_bottom + 2:
        print(f"  !! label at y={c:.0f} OUTSIDE viewport")
        ok = False
print("VERDICT:", "all labels inside viewport" if ok else "LABEL CLIPPING DETECTED")

# leader lines truncated above viewport? gray pixels above vp_top in side margins
for side,(xa,xb) in [('right',(int(cx+R),min(W-10,int(cx+R+330)))),('left',(max(10,int(cx-R-330)),int(cx-R)))]:
    above=[]
    for y in range(int(max(0,vp_top-60)), int(vp_top)):
        if any(gray(*px[x,y]) for x in range(xa, xb, 3)): above.append(y)
    if above: print(f"  !! {side}: gray leader pixels ABOVE viewport at y={above[:8]}")

