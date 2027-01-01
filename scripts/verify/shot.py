import sys, colorsys
from PIL import Image

path = sys.argv[1]
im = Image.open(path).convert('RGB')
W, H = im.size
px = im.load()

cols, rows = 100, 46
x0, x1 = 0, W
out = []
for ry in range(rows):
    ya = H*ry//rows; yb = H*(ry+1)//rows
    line = ""
    for rx in range(cols):
        xa = W*rx//cols; xb = W*(rx+1)//cols
        cell = {'c':0,'t':0,'g':0}
        for y in range(ya, yb, max(1,(yb-ya)//4)):
            for x in range(xa, xb, max(1,(xb-xa)//3)):
                r,g,b = px[x,y]
                mx,mn = max(r,g,b), min(r,g,b)
                if mx-mn > 40 and mx > 80: cell['c']+=1
                elif r+g+b > 330: cell['t']+=1
                elif 85 < mx < 150 and mx-mn < 24: cell['g']+=1
        if cell['c']>=2: ch='#'
        elif cell['t']>=2: ch='@'
        elif cell['g']>=1: ch='.'
        else: ch=' '
        line += ch
    out.append(f"{H*ry//rows:4d} {line}")
print(f"{path} {W}x{H}  #=color @=light .=gray")
print("\n".join(out))

