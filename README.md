# Bombay Sweets — concept site

Single-file site: open `index.html` in a browser (or view it on GitHub Pages).

## Product images

Product images (restored from Internet Archive copies) are served locally from `images/products/`.
They used to be hot-linked from bombaysweetsbd.com, but that site now puts every
request behind a bot-protection challenge page, so the remote `<img>` URLs return
HTML instead of PNGs and never render.

The exact filenames the page expects are listed in `images/products/FILES.txt`.
Drop a PNG with each of those names into `images/products/` and it will appear.
Any image that's missing falls back to the product's initials, so the layout never breaks.

## Figma importer

`figma-plugin/` is a Figma plugin that imports this whole design — desktop and mobile
screens, product overlays, colour variables, text styles, card components and a fully
wired prototype. See [`figma-plugin/README.md`](figma-plugin/README.md).
