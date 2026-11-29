#!/usr/bin/env python3
"""Build the launcher icons from the school's Quran cover artwork.

    python make_icon.py <cover image> <quran module dir>

The icon keeps the cream paper, the gold ornament rule and the "القرآن"
calligraphy — the part that still reads at 48 px. The lower half of the cover
(publisher panel, book photo) is left out because it is unreadable as an icon.
"""
import sys
import os
from PIL import Image

SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
CANVAS = 512
ART_LIMIT = 0.92


def build(im):
    w, h = im.size
    # The ornament + calligraphy block of the cover, as fractions of the page.
    box = (int(w * 0.04), int(h * 0.055), int(w * 0.96), int(h * 0.43))
    art = im.crop(box)
    bg = im.getpixel((int(w * 0.02), int(h * 0.02)))

    canvas = Image.new("RGB", (CANVAS, CANVAS), bg)
    aw, ah = art.size
    scale = min((CANVAS * ART_LIMIT) / aw, (CANVAS * ART_LIMIT) / ah)
    art = art.resize((max(1, int(aw * scale)), max(1, int(ah * scale))), Image.LANCZOS)
    canvas.paste(art, ((CANVAS - art.size[0]) // 2, (CANVAS - art.size[1]) // 2))
    return canvas, bg


def main():
    src, module = sys.argv[1], sys.argv[2]
    res = os.path.join(module, "src", "main", "res")
    icon, bg = build(Image.open(src).convert("RGB"))

    for name, size in SIZES.items():
        folder = os.path.join(res, "mipmap-" + name)
        os.makedirs(folder, exist_ok=True)
        icon.resize((size, size), Image.LANCZOS).save(os.path.join(folder, "ic_launcher.png"))

    fg_dir = os.path.join(res, "drawable-nodpi")
    os.makedirs(fg_dir, exist_ok=True)
    icon.resize((432, 432), Image.LANCZOS).save(os.path.join(fg_dir, "ic_launcher_foreground.png"))

    values = os.path.join(res, "values")
    os.makedirs(values, exist_ok=True)
    with open(os.path.join(values, "ic_launcher_background.xml"), "w", encoding="utf-8") as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
            '    <color name="ic_launcher_background">#%02X%02X%02X</color>\n'
            "</resources>\n" % bg
        )

    icon.resize((512, 512), Image.LANCZOS).save(os.path.join(module, "play-icon-512.png"))
    print("icons written; background", bg)


if __name__ == "__main__":
    main()
