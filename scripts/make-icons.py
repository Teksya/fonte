"""Draws the app icon of Fonte (a cast-iron weight plate seen from the front, off-white on the app's blue) in the sizes
the phones need (public/icons/*.png), and the logo of the menu (plate + name) as SVG for light and dark mode."""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
BLUE = (37, 99, 235)      # accent: blue-600
PLATE = (250, 250, 250)   # glyph: off-white on the blue
SCALE = 4                 # drawn 4 times larger, then reduced: smooth edges

# The plate on a 100 x 100 grid, as (radius, is the plate color): disc, groove, hub, hole for the bar.
RINGS = [(42, True), (29, False), (24, True), (8, False)]


def icon(size: int, padding: float) -> Image.Image:
    big = size * SCALE
    img = Image.new('RGB', (big, big), BLUE)
    d = ImageDraw.Draw(img)
    u = big * (1 - 2 * padding) / 100
    c = big / 2
    for radius, plate in RINGS:
        d.ellipse([c - radius * u, c - radius * u, c + radius * u, c + radius * u], fill=PLATE if plate else BLUE)
    return img.resize((size, size), Image.LANCZOS)


def logo(text_color: str) -> str:
    """Plate mark (blue) and the name, for the top of the menu."""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 132 32" width="132" height="32" role="img" aria-label="Fonte">
<circle cx="16" cy="16" r="14" fill="#2563eb"/>
<circle cx="16" cy="16" r="8.8" fill="none" stroke="#ffffff" stroke-opacity=".55" stroke-width="1.6"/><circle cx="16" cy="16" r="2.8" fill="#ffffff"/>
<text x="40" y="23" font-family="Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif" font-size="20" font-weight="600" letter-spacing="-.3" fill="{text_color}">Fonte</text>
</svg>
'''


os.makedirs(OUT, exist_ok=True)
icon(180, 0.14).save(os.path.join(OUT, 'apple-touch-icon.png'))
icon(192, 0.14).save(os.path.join(OUT, 'icon-192.png'))
icon(512, 0.14).save(os.path.join(OUT, 'icon-512.png'))
icon(512, 0.22).save(os.path.join(OUT, 'icon-maskable-512.png'))
icon(32, 0.06).save(os.path.join(OUT, 'favicon-32.png'))
open(os.path.join(OUT, 'logo.svg'), 'w', encoding='utf-8').write(logo('#18181b'))
open(os.path.join(OUT, 'logo-dark.svg'), 'w', encoding='utf-8').write(logo('#fafafa'))
print('icons written to', os.path.abspath(OUT))
