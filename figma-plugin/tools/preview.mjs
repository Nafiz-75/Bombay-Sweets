/* Re-render captured frames from build/data.json as plain HTML, so the capture
   can be compared with the live site before importing into Figma.
   Usage: node preview.mjs "Desktop / Home" [more names...]  → build/preview-*.png */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.resolve(here, '../build');
const siteDir = path.resolve(here, '../..');
const data = JSON.parse(readFileSync(path.join(build, 'data.json'), 'utf8'));
const chrome = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(existsSync);

const rgba = c => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;
const W = { 400: 400, 500: 500, 600: 600, 700: 700, 800: 800 };
function fillCss(f) {
  if (f.type === 'SOLID') return rgba(f.c);
  const stops = f.stops.map(s => `${rgba(s.c)} ${(s.p * 100).toFixed(1)}%`).join(',');
  if (f.kind === 'GRADIENT_LINEAR') {
    const ang = Math.atan2(f.a.x, -f.a.y) * 180 / Math.PI; return `linear-gradient(${ang}deg,${stops})`;
  }
  return `radial-gradient(${(f.a.x * 50).toFixed(1)}% ${(f.b.y * 50).toFixed(1)}% at ${((f.o.x + f.a.x / 2) * 100).toFixed(1)}% ${((f.o.y + f.b.y / 2) * 100).toFixed(1)}%,${stops})`;
}
function node(n, px, py) {
  const x = n.x - px, y = n.y - py;
  const base = `position:absolute;left:${x}px;top:${y}px;`;
  if (n.type === 'text') {
    let html = '';
    for (const r of n.runs) {
      const st = n.styles[r.si];
      html += `<span style="font-family:'${st.family}';font-weight:${st.weight};font-size:${st.size}px;letter-spacing:${st.ls}px;color:${rgba(st.c)}">${n.chars.slice(r.s, r.e).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`;
    }
    const s0 = n.styles[n.runs[0].si];
    return `<div style="${base}white-space:pre;font-family:'${s0.family}';font-size:${s0.size}px;line-height:${n.lh}px;text-align:${n.align.toLowerCase()};outline:1px solid rgba(0,160,255,.0)">${html}</div>`;
  }
  if (n.type === 'image') {
    const fit = n.fit === 'contain' ? 'contain' : n.fit === 'cover' ? 'cover' : 'fill';
    return `<img src="${pathToFileURL(path.join(siteDir, n.src)).href}" style="${base}width:${n.w}px;height:${n.h}px;object-fit:${fit};object-position:${n.pos};${n.blend ? 'mix-blend-mode:' + n.blend + ';' : ''}${n.radius ? 'border-radius:' + n.radius.join('px ') + 'px;' : ''}">`;
  }
  if (n.type === 'svg') return `<div style="${base}width:${n.w}px;height:${n.h}px">${n.svg}</div>`;
  const bg = (n.fills || []).slice().reverse().map(fillCss).map((c, i, a) => i === a.length - 1 && !c.includes('gradient') ? `linear-gradient(${c},${c})` : c).join(',');
  const st = n.stroke ? `border-style:solid;border-color:${rgba(n.stroke.c)};border-width:${n.stroke.w.join('px ')}px;box-sizing:border-box;` : '';
  const rad = n.radius ? `border-radius:${n.radius.join('px ')}px;` : '';
  const sh = (n.effects || []).filter(e => e.type.endsWith('SHADOW')).map(e => `${e.type === 'INNER_SHADOW' ? 'inset ' : ''}${e.x}px ${e.y}px ${e.blur}px ${e.spread}px ${rgba(e.c)}`).join(',');
  const kids = (n.children || []).map(c => node(c, n.x, n.y)).join('');
  return `<div style="${base}width:${n.w}px;height:${n.h}px;${bg ? 'background:' + bg + ';' : ''}${st}${rad}${sh ? 'box-shadow:' + sh + ';' : ''}${n.clip ? 'overflow:hidden;' : ''}${n.opacity ? 'opacity:' + n.opacity + ';' : ''}">${kids}</div>`;
}
const names = process.argv.slice(2);
for (const name of names) {
  const s = data.screens.find(x => x.name === name);
  if (!s) { console.error('no screen', name); continue; }
  const t = s.tree;
  const html = `<!DOCTYPE html><html><head><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Lilita+One&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet"><style>body{margin:0}</style></head><body><div style="position:relative;width:${t.w}px;height:${t.h}px;overflow:hidden;background:#FBF3E6">${node({ ...t, x: 0, y: 0 }, 0, 0)}</div></body></html>`;
  const slug = name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  const file = path.join(build, `preview-${slug}.html`);
  writeFileSync(file, html);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--window-size=${Math.max(500, t.w)},${Math.ceil(t.h)}`, '--virtual-time-budget=5000', '--allow-file-access-from-files', `--screenshot=${path.join(build, `preview-${slug}.png`)}`, pathToFileURL(file).href], { stdio: 'ignore' });
  console.log('preview', name);
}
