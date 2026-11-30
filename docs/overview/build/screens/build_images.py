"""Turn raw screenshots into document images: full-page shots lose the sidebar and are cut into parts
at empty horizontal gaps (no split through a row). Usage: python3 build_images.py <raw dir> <out dir>"""
import sys, os
from PIL import Image
import numpy as np

raw, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
MAX_H = 2300          # px of one part (2x scale)
SIDEBAR = 560         # main area starts after the sidebar (2x scale)


def uniform(im, y):
    """A row without content: neighbouring pixels differ only a little (a background gradient is fine)."""
    row = np.asarray(im.crop((0, y, im.width, y + 1)).convert('L'), dtype=np.int16)[0]
    return int((np.abs(np.diff(row)) > 10).sum()) <= 8      # card borders give a few edges, text gives many


def save(im, name):
    w = 1920 if im.width > 1920 else im.width
    if im.width != w:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.convert('RGB').save(os.path.join(out, name + '.jpg'), quality=86, optimize=True)
    print(name, im.size)


for f in sorted(os.listdir(raw)):
    if not f.endswith('.png') or not f.startswith('a'):
        continue
    im = Image.open(os.path.join(raw, f)); base = f[:-4]
    if im.height <= 1800:                 # an ordinary viewport shot: keep as is
        save(im, base); continue
    im = im.crop((SIDEBAR, 0, im.width, im.height))
    parts, top = [], 0
    while top < im.height:
        if im.height - top <= MAX_H:
            parts.append((top, im.height)); break
        cut = top + MAX_H
        while cut > top + MAX_H // 2 and not uniform(im, cut):
            cut -= 4
        parts.append((top, cut)); top = cut
    if len(parts) > 1 and parts[-1][1] - parts[-1][0] < 400:      # no tiny tail: join it to the previous part
        parts[-2:] = [(parts[-2][0], parts[-1][1])]
    for i, (a, b) in enumerate(parts, 1):
        save(im.crop((0, a, im.width, b)), base if len(parts) == 1 else f'{base}_{i}')
