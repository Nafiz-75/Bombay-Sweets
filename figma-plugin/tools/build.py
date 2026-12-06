"""Bundle build/data.json + every referenced image into ../ui.html.
Usage: python tools/build.py   (run after node tools/capture.mjs)"""
import base64, io, json, pathlib
from PIL import Image

here = pathlib.Path(__file__).resolve().parent
plugin = here.parent
site = plugin.parent
data = json.loads((plugin / 'build' / 'data.json').read_text(encoding='utf-8'))

images = {}
total = 0
for src in data['images']:
    f = site / src
    im = Image.open(f)
    buf = io.BytesIO()
    if f.suffix.lower() in ('.jpg', '.jpeg'):
        im.convert('RGB').save(buf, 'JPEG', quality=88, optimize=True)
    else:
        if im.mode not in ('RGBA', 'RGB', 'LA', 'L'):
            im = im.convert('RGBA')
        im.save(buf, 'PNG', optimize=True)
    b = buf.getvalue()
    total += len(b)
    images[src] = base64.b64encode(b).decode('ascii')

counts = {}
for s in data['screens']:
    counts[(s['device'], s['kind'])] = counts.get((s['device'], s['kind']), 0) + 1
summary = ', '.join(f"{d} {k}s: {n}" for (d, k), n in sorted(counts.items()))

template = (here / 'ui.template.html').read_text(encoding='utf-8')
html = (template
        .replace('/*__DATA__*/null', json.dumps(data, separators=(',', ':')).replace('</', r'<\/'))
        .replace('/*__IMAGES__*/null', json.dumps(images))
        .replace('__SUMMARY__', summary)
        .replace('__CAPTURED__', data['captured'][:16].replace('T', ' ')))
(plugin / 'ui.html').write_text(html, encoding='utf-8')
print(f"ui.html: {len(html)/1e6:.1f} MB ({len(images)} images, {total/1e6:.1f} MB raw) — {summary}")
