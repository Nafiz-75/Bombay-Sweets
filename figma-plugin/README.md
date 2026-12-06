# Bombay Sweets — Figma design importer

A Figma plugin that rebuilds the whole Bombay Sweets homepage concept (`../index.html`)
as editable Figma layers **with a working prototype**. Everything it needs (layout tree,
text, 52 images) is bundled in `ui.html`, so it works offline.

## Install & run

1. Figma desktop app → **Plugins → Development → Import plugin from manifest…**
2. Pick `figma-plugin/manifest.json`.
3. Open (or create) a design file → **Plugins → Development → Bombay Sweets — Design Importer**.
4. Choose what to import and press **Import into this file** (a full import takes about a minute).
5. Open the **Desktop — Prototype** or **Mobile — Prototype** page and press **Present ▶**.

Fonts used: Fraunces, Plus Jakarta Sans and Lilita One (all Google Fonts, available in Figma).
If a font is missing the plugin falls back to Inter.

## What gets imported

| Page | Contents |
|---|---|
| Desktop — Prototype | 8 screens at 1440 px: Home, All products, Chips, Chanachur, Beverages, Spices, Frozen Food, Pasta · Products-menu overlay · 41 product overlays |
| Mobile — Prototype | The same 8 screens at 390 px · menu-drawer overlay · 41 product overlays |
| Design System | 12 colour variables (collection “Bombay Sweets / Tokens”, bound to the fills), 50 text styles, Product Card components (every card on the screens is an instance) |

**Prototype interactions** (1,151 hotspots):
- Navbar, hero, footer and CTA links smoothly **scroll to** their section; the navbar stays fixed while scrolling.
- Category bar, **View All**, the Products menu and footer product links **navigate** between the category screens; **Explore All Products** opens the expanded screen.
- Each product card **opens its overlay**; **Previous / Next** swap to the neighbouring product; **×** or the backdrop closes it.
- On mobile, the burger opens the drawer; its links close it and its product chips switch screens.
- Mobile category bar and card rows scroll horizontally, like the site.
- Facebook / YouTube / phone / email links open as URLs.

## Rebuilding after the site changes

Requires Node 22+, Python 3 with Pillow, and Google Chrome (or Edge).

```bash
cd figma-plugin
node tools/capture.mjs      # renders every screen + overlay in headless Chrome → build/data.json
python tools/build.py       # bundles data + images into ui.html
node tools/dryrun.mjs       # runs code.js against a strict mock of the Figma API (must say "no errors")
node tools/preview.mjs "Desktop / Home"   # optional: re-renders a captured frame as PNG in build/
```

`tools/extract.js` is the in-page extractor: it reads computed styles and turns the DOM into
frames (fills, gradients, borders, radii, shadows, clipping, masks, blend modes), text layers
with the exact line breaks the browser produced, images (fit/crop) and SVG icons, plus the
prototype metadata for every link and button.

## Notes

- Photography in `images/design/` was cropped from the design mockup and upscaled; replace it
  with the original high-resolution files, rebuild, and re-import for sharper results.
- The navbar is captured in its solid (scrolled) state so it stays readable while fixed.
