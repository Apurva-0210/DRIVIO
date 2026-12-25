#!/usr/bin/env python3
"""Convert all JPG/JPEG/PNG assets in fleetease-web/public/assets to optimized WebP."""
import os
from PIL import Image

ASSETS_DIR = os.path.join(os.path.dirname(__file__), '..', '..', 'fleetease-web', 'public', 'assets')
MAX_WIDTH = 1280
QUALITY = 76

for name in sorted(os.listdir(ASSETS_DIR)):
    if not name.lower().endswith(('.jpg', '.jpeg', '.png')):
        continue
    src = os.path.join(ASSETS_DIR, name)
    dst = os.path.join(ASSETS_DIR, os.path.splitext(name)[0] + '.webp')
    im = Image.open(src).convert('RGB')
    if im.size[0] > MAX_WIDTH:
        ratio = MAX_WIDTH / im.size[0]
        im = im.resize((MAX_WIDTH, int(im.size[1] * ratio)), Image.LANCZOS)
    im.save(dst, 'WEBP', quality=QUALITY, method=6)
    orig_kb = os.path.getsize(src) // 1024
    new_kb = os.path.getsize(dst) // 1024
    print(f'{name}: {orig_kb}KB -> {os.path.basename(dst)}: {new_kb}KB')
