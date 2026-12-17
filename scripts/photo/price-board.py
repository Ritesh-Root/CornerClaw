# Draw the fictional price board used by `npm run e2e -- --photo`.
# Run: uv run --with pillow==13.0.0 python -I scripts/photo/price-board.py
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROWS = [
    ("Woollen gloves", "199", "10 pcs"),
    ("Kids winter cap", "149", "6 pcs"),
    ("Knitted muffler", "249", "4 pcs"),
]
out = Path(__file__).with_name("price-board.png")
img = Image.new("RGB", (1000, 560), (28, 52, 40))
draw = ImageDraw.Draw(img)
try:
    big = ImageFont.truetype("/System/Library/Fonts/Supplemental/Chalkboard.ttc", 54)
    font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Chalkboard.ttc", 44)
except OSError:
    big = font = ImageFont.load_default(size=44)
draw.rectangle((14, 14, 986, 546), outline=(150, 105, 60), width=14)
draw.text((500, 70), "TODAY'S PRICES", font=big, fill="white", anchor="mm")
for i, (item, price, qty) in enumerate(ROWS):
    y = 190 + i * 110
    draw.text((70, y), item, font=font, fill=(245, 245, 230), anchor="lm")
    draw.text((540, y), "Rs " + price, font=font, fill=(255, 230, 120), anchor="lm")
    draw.text((930, y), qty, font=font, fill=(200, 230, 255), anchor="rm")
img.save(out, optimize=True)
print(out, img.size)
