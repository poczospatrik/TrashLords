"""
Kártyaképek előkészítése a játékhoz.

Használat (a projekt gyökeréből):
    python tools/optimize_images.py

Mit csinál az assets/cards/ mappában lévő képekkel (png/jpg/jpeg/webp)?
  1. Ha a kép nagyobb, mint MAX_HEIGHT, az eredetit áthelyezi az
     assets/cards/eredeti/ mappába (nem vész el semmi).
  2. Levágja az átlátszó (vagy fehér) szegélyt, hogy a figura kitöltse a keretet.
  3. Arányosan lekicsinyíti MAX_HEIGHT magasságra, és <id>.png néven elmenti.
A már feldolgozott (kicsi) képeket kihagyja, így bármikor újrafuttatható.
Szükséges: Pillow (pip install pillow)
"""
from pathlib import Path
import shutil
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parent.parent
CARDS = ROOT / "assets" / "cards"
ORIGINALS = CARDS / "eredeti"
MAX_HEIGHT = 640
PADDING = 0.03  # a levágott figura köré hagyott szegély (a méret arányában)
EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def content_bbox(img: Image.Image):
    """Az átlátszó vagy (átlátszóság híján) fehér háttér nélküli tartalom befoglaló doboza."""
    if img.mode == "RGBA":
        alpha = img.getchannel("A").point(lambda a: 255 if a > 16 else 0)
        bbox = alpha.getbbox()
        if bbox:
            return bbox
    rgb = img.convert("RGB")
    bg = Image.new("RGB", rgb.size, (255, 255, 255))
    diff = ImageChops.difference(rgb, bg).convert("L").point(lambda v: 255 if v > 24 else 0)
    return diff.getbbox() or (0, 0, img.width, img.height)


def process(path: Path):
    with Image.open(path) as im:
        im.load()
        if im.height <= MAX_HEIGHT and path.suffix.lower() == ".png":
            return f"kihagyva (már kész): {path.name}"
        img = im.convert("RGBA")

    ORIGINALS.mkdir(exist_ok=True)
    original = ORIGINALS / path.name
    if not original.exists():
        shutil.move(str(path), original)

    left, top, right, bottom = content_bbox(img)
    pad = int(max(right - left, bottom - top) * PADDING)
    box = (max(0, left - pad), max(0, top - pad), min(img.width, right + pad), min(img.height, bottom + pad))
    img = img.crop(box)

    if img.height > MAX_HEIGHT:
        w = round(img.width * MAX_HEIGHT / img.height)
        img = img.resize((w, MAX_HEIGHT), Image.LANCZOS)

    out = CARDS / (path.stem + ".png")
    img.save(out, optimize=True)
    return f"kész: {out.name}  {img.width}x{img.height}  {out.stat().st_size // 1024} KB"


def main():
    files = [p for p in sorted(CARDS.iterdir()) if p.is_file() and p.suffix.lower() in EXTS]
    if not files:
        print("Nincs feldolgozandó kép az assets/cards/ mappában.")
    for p in files:
        print(process(p))


if __name__ == "__main__":
    main()
