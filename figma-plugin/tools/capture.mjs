/* Capture every screen + overlay of the Bombay Sweets site as a Figma-ready tree.
   Usage: node capture.mjs            (writes ../build/data.json)
   Needs Google Chrome or Edge installed; talks to it over the DevTools protocol. */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '../../index.html');
const outDir = path.resolve(here, '../build');
const EXTRACT = readFileSync(path.join(here, 'extract.js'), 'utf8');
const CHROMES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
];
const chromePath = process.env.CHROME || CHROMES.find(existsSync);
if (!chromePath) throw new Error('Chrome not found; set CHROME=/path/to/chrome');

const VIEWPORTS = {
  desktop: { width: 1440, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true }
};
const CATS = ['chips', 'chanachur', 'beverages', 'spices', 'frozen', 'pasta'];
const TITLES = { chips: 'Chips', chanachur: 'Chanachur', beverages: 'Beverages', spices: 'Spices', frozen: 'Frozen Food', pasta: 'Pasta' };

const port = 9400 + Math.floor(Math.random() * 300);
const profile = path.join(os.tmpdir(), 'bs-capture-' + port);
const chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function targetWs() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { }
    await sleep(250);
  }
  throw new Error('Chrome did not start');
}

const ws = new WebSocket(await targetWs());
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let seq = 0; const pending = new Map(); const waiters = [];
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
  else if (msg.method) waiters.filter(w => w.method === msg.method).forEach(w => { waiters.splice(waiters.indexOf(w), 1); w.res(msg.params); });
});
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const once = method => new Promise(res => waiters.push({ method, res }));
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

const PREP = `(async () => {
  const st = document.createElement('style');
  st.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}';
  document.head.appendChild(st);
  document.querySelectorAll('[data-reveal]').forEach(e => e.classList.add('is-in'));
  document.querySelectorAll('img').forEach(i => { i.loading = 'eager'; });
  document.getElementById('nav').classList.add('is-solid');
  await document.fonts.ready;
  await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  await new Promise(r => setTimeout(r, 150));
  return true;
})()`;
const SETTLE = `(async () => { window.scrollTo(0, 0); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  document.getElementById('nav').classList.add('is-solid');
  document.querySelectorAll('.nav__link').forEach(a => a.classList.toggle('is-active', a.dataset.nav === 'top'));
  document.querySelectorAll('[data-reveal]').forEach(e => e.classList.add('is-in'));
  await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  return true; })()`;

async function load(vp) {
  await send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile });
  const loaded = once('Page.loadEventFired');
  await send('Page.navigate', { url: pathToFileURL(site).href });
  await loaded;
  await evaluate(EXTRACT);
  await evaluate(PREP);
}

const screens = [];
const images = new Set();
async function grab(key, name, kind, js, vp, backdrop) {
  const res = await evaluate(js);
  res.images.forEach(i => images.add(i));
  let tree = res.tree;
  if (kind === 'overlay') {
    const children = [];
    if (backdrop) children.push({ type: 'frame', name: 'Backdrop', x: 0, y: 0, w: vp.width, h: vp.height, children: [], proto: { close: true },
      fills: backdrop.a ? [{ type: 'SOLID', c: backdrop }] : undefined, effects: backdrop.a ? [{ type: 'BACKGROUND_BLUR', blur: 6 }] : undefined, invisibleHit: !backdrop.a });
    children.push(tree);
    tree = { type: 'frame', name, x: 0, y: 0, w: vp.width, h: vp.height, children };
  }
  tree.name = name;
  screens.push({ key, name, kind, device: vp.mobile ? 'mobile' : 'desktop', w: tree.w, h: tree.h, tree });
  console.log(`  ${name.padEnd(46)} ${Math.round(tree.w)}×${Math.round(tree.h)}`);
}
const PAGE = name => `(() => { __materializePseudos(); const r = __extract(document.body, { name: ${JSON.stringify(name)}, ox: 0, oy: 0, liftFixed: true, skip: 'dialog, .drawer, .to-top, .skip-link' });
  r.tree.h = document.documentElement.scrollHeight; r.tree.w = document.documentElement.clientWidth; return r; })()`;

for (const [dev, vp] of Object.entries(VIEWPORTS)) {
  const D = dev === 'desktop' ? 'Desktop' : 'Mobile';
  console.log(`\n${D} ${vp.width}×${vp.height}`);

  await load(vp); await evaluate(SETTLE);
  await grab('home', `${D} / Home`, 'screen', PAGE(`${D} / Home`), vp);

  await load(vp);
  await evaluate(`document.getElementById('explore-all').click()`); await evaluate(SETTLE);
  await grab('all', `${D} / All products`, 'screen', PAGE(`${D} / All products`), vp);

  for (const c of CATS) {
    await load(vp);
    await evaluate(`document.querySelector('[data-filter="${c}"]').click()`); await evaluate(SETTLE);
    await evaluate(`(() => { const s = document.querySelector('.catbar'); s.scrollLeft = 0; document.querySelector('[data-filter="${c}"]').scrollIntoView({ block: 'nearest', inline: 'center' }); window.scrollTo(0, 0); })()`);
    await grab('cat:' + c, `${D} / Products – ${TITLES[c]}`, 'screen', PAGE(`${D} / Products – ${TITLES[c]}`), vp);
  }

  if (!vp.mobile) {
    await load(vp);
    await evaluate(SETTLE);
    await evaluate(`document.getElementById('products-menu').classList.add('is-open')`);
    await grab('menu', `${D} / Overlay – Products menu`, 'overlay',
      `(() => { __materializePseudos(); const m = document.getElementById('menu-list'); m.dataset.figmaName = 'Products menu'; return __extract(m, { ox: 0, oy: 0 }); })()`, vp, { r: 0, g: 0, b: 0, a: 0 });
  } else {
    await load(vp); await evaluate(SETTLE);
    await evaluate(`document.getElementById('burger').click()`);
    await sleep(100);
    await grab('drawer', `${D} / Overlay – Menu`, 'overlay', `(() => { __materializePseudos(); return __extract(document.getElementById('drawer'), { ox: 0, oy: 0 }); })()`, vp);
  }

  await load(vp); await evaluate(SETTLE);
  await evaluate('__materializePseudos()');
  const counts = await evaluate(`Object.fromEntries(Object.entries(PRODUCT_DATA).map(([k, v]) => [k, v.products.map(p => p.name)]))`);
  for (const c of CATS) {
    for (let i = 0; i < counts[c].length; i++) {
      await evaluate(`(async () => { const m = document.getElementById('product-modal'); if (m.open) m.close();
        document.querySelector('.card[data-cat="${c}"][data-index="${i}"]').click();
        await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
        await new Promise(r => setTimeout(r, 30)); return true; })()`);
      await grab(`product:${c}:${i}`, `${D} / Overlay – ${TITLES[c]} – ${counts[c][i]}`, 'overlay',
        `(() => { const r = __extract(document.getElementById('product-modal'), { ox: 0, oy: 0 }); r.tree.name = 'Product modal'; return r; })()`, vp, { r: 31 / 255, g: 18 / 255, b: 13 / 255, a: 0.6 });
    }
  }
}

/* design tokens from :root */
await load(VIEWPORTS.desktop);
const tokens = await evaluate(`(() => { const cs = getComputedStyle(document.documentElement); const out = {};
  for (const sheet of document.styleSheets) { try { for (const rule of sheet.cssRules) { if (rule.selectorText === ':root') { for (const p of rule.style) if (p.startsWith('--')) out[p] = cs.getPropertyValue(p).trim(); } } } catch (e) {} }
  return out; })()`);

mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, 'data.json'), JSON.stringify({ version: 1, captured: new Date().toISOString(), tokens, images: [...images].sort(), screens }));
console.log(`\n${screens.length} frames, ${images.size} images → build/data.json`);
ws.close(); chrome.kill();
await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch { }
