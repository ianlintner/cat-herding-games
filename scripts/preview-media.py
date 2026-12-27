#!/usr/bin/env python3
"""Make the pictures a game needs on the arcade floor. Needs Pillow and ffmpeg.

  preview-media.py still SLUG FRAME --crop X,Y,W         site/thumbnails/SLUG.webp
  preview-media.py clip  SLUG FRAMES FIRST LAST --crop…  site/clips/SLUG.webm
  preview-media.py sign  SLUG PICTURE                    site/signs/SLUG.webp
  preview-media.py share --font Orbitron.ttf             site/share/*.jpg

FRAME is one recorded picture of real play and FRAMES a folder of them, 30 a
second, named 0000.png/.jpg upwards. The crop is the left edge, top edge and
width in percent of the picture; the height follows from 16:9. NES pictures
(256 pixels wide) are enlarged in whole steps so their pixels stay square.
`share` draws the link previews from the finished cabinets, signs and stills.
"""
import argparse
import json
import re
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont

LANCZOS, NEAREST = Image.Resampling.LANCZOS, Image.Resampling.NEAREST
ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
STILL_LIMIT, CLIP_LIMIT = 150 * 1024, 400 * 1024
SIGN = (1040, 200)
SHARE = (1200, 630)


def cut(path, crop, lift, wide):
    """One 16:9 piece of a frame, `wide` pixels across or a little more for NES."""
    im = Image.open(path).convert("RGB")
    x, y, w = (v / 100 for v in crop)
    width = round(im.width * w)
    height = round(width * 9 / 16)
    left = min(max(0, round(im.width * x)), im.width - width)
    top = min(max(0, round(im.height * y)), im.height - height)
    piece = im.crop((left, top, left + width, top + height))
    if im.width == 256:
        step = -(-wide // width)
        piece = piece.resize((width * step, height * step), NEAREST)
    else:
        piece = piece.resize((wide, wide * 9 // 16), LANCZOS)
    return ImageEnhance.Brightness(piece).enhance(lift) if lift != 1 else piece


def save_webp(im, path, limit):
    path.parent.mkdir(parents=True, exist_ok=True)
    for quality in (88, 84, 80, 74, 68, 60, 50):
        im.save(path, "WEBP", quality=quality, method=6)
        if path.stat().st_size <= limit:
            print(f"{path.relative_to(ROOT)}: {im.size}, {path.stat().st_size // 1024} KB, quality {quality}")
            return
    raise SystemExit(f"{path.name} does not fit into {limit // 1024} KB")


def still(a):
    save_webp(cut(a.frame, a.crop, a.lift, a.wide), SITE / "thumbnails" / f"{a.slug}.webp", STILL_LIMIT)


def clip(a):
    out = SITE / "clips" / f"{a.slug}.webm"
    out.parent.mkdir(parents=True, exist_ok=True)
    names = sorted(p for p in a.frames.iterdir() if p.suffix in (".png", ".jpg") and a.first <= int(p.stem) <= a.last)
    with tempfile.TemporaryDirectory() as tmp:
        for i, p in enumerate(names):
            cut(p, a.crop, a.lift, 640).save(f"{tmp}/{i:04d}.png")
        for crf in range(30, 52, 3):
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-framerate", "30", "-i", f"{tmp}/%04d.png", "-an",
                 "-c:v", "libvpx-vp9", "-crf", str(crf), "-b:v", "0", "-deadline", "good", "-cpu-used", "1", "-row-mt", "1",
                 "-pix_fmt", "yuv420p", "-map_metadata", "-1", str(out)],
                check=True,
            )
            if out.stat().st_size <= CLIP_LIMIT:
                break
        else:
            raise SystemExit(f"{out.name} does not fit into {CLIP_LIMIT // 1024} KB")
    print(f"{out.relative_to(ROOT)}: {len(names) / 30:.1f} s, {out.stat().st_size // 1024} KB, crf {crf}")


def sign(a):
    """Cut the lit sign out of its dark surround."""
    im = Image.open(a.picture).convert("RGB")
    lit = im.convert("L").point(lambda v: 255 if v > 50 else 0)
    rows = [y for y in range(im.height) if sum(lit.crop((0, y, im.width, y + 1)).histogram()[255:]) > im.width * 0.35]
    band = lit.crop((0, rows[0], im.width, rows[-1] + 1))
    cols = [x for x in range(im.width) if sum(band.crop((x, 0, x + 1, band.height)).histogram()[255:]) > band.height * 0.35]
    pad = 4  # the slim metal edge is dark
    box = (max(0, cols[0] - pad), max(0, rows[0] - pad), min(im.width, cols[-1] + 1 + pad), min(im.height, rows[-1] + 1 + pad))
    ratio = (box[2] - box[0]) / (box[3] - box[1])
    if not 4.9 < ratio < 5.6:
        raise SystemExit(f"{a.slug}: the sign is {ratio:.2f} times as wide as high; it should be about 5.2")
    save_webp(im.crop(box).resize(SIGN, LANCZOS), SITE / "signs" / f"{a.slug}.webp", 60 * 1024)


# ---------- Link previews ----------

def light(base, picture, at):
    """Add a picture painted on black as if it were light."""
    layer = Image.new("RGB", base.size)
    layer.paste(picture, at)
    return ImageChops.lighter(base, layer)


def machine(slug, rect, width):
    """The painted cabinet with the game running on its screen."""
    art = Image.open(SITE / "cabinets" / f"{slug}.webp").convert("RGB")
    art = art.resize((width, round(width * art.height / art.width)), LANCZOS)
    x, y = round(art.width * rect["left"] / 100), round(art.height * rect["top"] / 100)
    w, h = round(art.width * rect["width"] / 100), round(art.height * rect["height"] / 100)
    inset = max(2, round(w * 0.03))
    w, h = w - 2 * inset, h - 2 * inset
    game = Image.open(SITE / "thumbnails" / f"{slug}.webp").convert("RGB")
    side = round(game.height * w / h)
    game = game.crop(((game.width - side) // 2, 0, (game.width + side) // 2, game.height)).resize((w, h), LANCZOS)
    glass = Image.new("L", (w * 4, h * 4))
    ImageDraw.Draw(glass).rounded_rectangle((0, 0, w * 4 - 1, h * 4 - 1), radius=w // 3, fill=255)
    art.paste(game, (x + inset, y + inset), glass.resize((w, h), LANCZOS))
    return art


def share(a):
    meta = json.loads((SITE / "cabinet/games-meta.json").read_text())
    out = SITE / "share"
    out.mkdir(exist_ok=True)

    def font(size):
        f = ImageFont.truetype(str(a.font), size)
        f.set_variation_by_axes([900])
        return f

    def save(im, name):
        im.save(out / name, quality=86, optimize=True, progressive=True)
        print(f"site/share/{name}: {(out / name).stat().st_size // 1024} KB")

    for g in meta["games"]:
        slug, accent = g["slug"], g["accent"]
        game = Image.open(SITE / "thumbnails" / f"{slug}.webp").convert("RGB")
        room = ImageEnhance.Brightness(game.resize((1200, 675), LANCZOS).crop((0, 22, 1200, 652)).filter(ImageFilter.GaussianBlur(30))).enhance(0.3)
        cab = machine(slug, g["screenRect"], 350)
        im = light(room, cab, (838, (SHARE[1] - cab.height) // 2))
        # The sign over the screen, like the card on the floor.
        box = (36, 24, 816, 24 + 150 + 439)
        glow = Image.new("RGB", SHARE)
        ImageDraw.Draw(glow).rounded_rectangle((box[0] - 6, box[1] - 6, box[2] + 6, box[3] + 6), 22, fill=accent)
        im = ImageChops.lighter(im, ImageEnhance.Brightness(glow.filter(ImageFilter.GaussianBlur(18))).enhance(0.7))
        front = Image.new("RGB", (780, 589), "#05040b")
        front.paste(Image.open(SITE / "signs" / f"{slug}.webp").convert("RGB").resize((780, 150), LANCZOS), (0, 0))
        front.paste(game.resize((780, 439), LANCZOS), (0, 150))
        mask = Image.new("L", (780 * 2, 589 * 2))
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, 1559, 1177), 32, fill=255)
        ImageDraw.Draw(im).rounded_rectangle((box[0] - 4, box[1] - 4, box[2] + 3, box[3] + 3), 19, fill=accent)
        im.paste(front, box[:2], mask.resize(front.size, LANCZOS))
        save(im, f"{slug}.jpg")

    # The floor: a row of machines under the arcade's name.
    im = Image.new("RGB", SHARE, "#07060f")
    haze = Image.new("RGB", SHARE)
    d = ImageDraw.Draw(haze)
    for x, colour in ((150, "#3b2160"), (600, "#4a1235"), (1050, "#073c48")):
        d.ellipse((x - 330, -230, x + 330, 330), fill=colour)
    im = ImageChops.lighter(im, haze.filter(ImageFilter.GaussianBlur(110)))
    row = [g for slug in a.row for g in meta["games"] if g["slug"] == slug]
    step = (SHARE[0] - 24) / len(row)
    for i, g in enumerate(row):
        cab = machine(g["slug"], g["screenRect"], 252)
        im = light(im, cab, (round(12 + step * i + (step - 252) / 2), 184))
    emblem = Image.open(SITE / "emblem.webp").convert("RGB").resize((132, 132), LANCZOS)
    im = light(im, emblem, (44, 26))
    title, line = font(66), font(25)
    neon = Image.new("RGB", SHARE)
    ImageDraw.Draw(neon).text((200, 40), "CAT HERDING GAMES", font=title, fill="#ff2a85")
    im = ImageChops.add(im, neon.filter(ImageFilter.GaussianBlur(9)))
    d = ImageDraw.Draw(im)
    d.text((200, 40), "CAT HERDING GAMES", font=title, fill="#f7f3ff")
    d.text((203, 122), f"{len(meta['games'])} free arcade games in your browser", font=line, fill="#ffc83d")
    save(im, "arcade.jpg")


def crop(text):
    if not re.fullmatch(r"[\d.]+,[\d.]+,[\d.]+", text):
        raise argparse.ArgumentTypeError("use X,Y,W in percent")
    return tuple(float(v) for v in text.split(","))


p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
sub = p.add_subparsers(required=True)
c = sub.add_parser("still")
c.add_argument("slug"), c.add_argument("frame", type=Path), c.set_defaults(run=still)
c.add_argument("--crop", type=crop, default=(0, 0, 100)), c.add_argument("--lift", type=float, default=1)
c.add_argument("--wide", type=int, default=960, help="pixels across; the featured game is shown larger")
c = sub.add_parser("clip")
c.add_argument("slug"), c.add_argument("frames", type=Path), c.add_argument("first", type=int), c.add_argument("last", type=int)
c.add_argument("--crop", type=crop, default=(0, 0, 100)), c.add_argument("--lift", type=float, default=1), c.set_defaults(run=clip)
c = sub.add_parser("sign")
c.add_argument("slug"), c.add_argument("picture", type=Path), c.set_defaults(run=sign)
c = sub.add_parser("share")
c.add_argument("--font", type=Path, required=True), c.set_defaults(run=share)
c.add_argument("--row", nargs="+", default=["space-tycoon", "nyan-noodle", "cat-herding", "shark-city-showdown", "monster-league-arcade"])
args = p.parse_args()
args.run(args)
