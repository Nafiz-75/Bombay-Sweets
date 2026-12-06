/* Dry-run code.js against a strict mock of the Figma Plugin API.
   Catches runtime errors, invalid paints/effects, unloaded fonts, bad sizes and
   prototype links that point nowhere. Usage: node tools/dryrun.mjs */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = path.resolve(here, '..');
const html = readFileSync(path.join(plugin, 'ui.html'), 'utf8');
const grab = (a, b) => { const i = html.indexOf(a) + a.length; return html.slice(i, html.indexOf(b, i)).trim().replace(/;$/, ''); };
const DATA = JSON.parse(grab('const DATA = ', 'const IMAGES').split('<\\/').join('</'));
const IMAGES = JSON.parse(grab('const IMAGES = ', 'const $ ='));

const errors = [], warnings = [];
const fail = m => { if (errors.length < 40) errors.push(m); };
let idSeq = 0;
const all = new Map();
const loaded = new Set();
const FONTS = [];
['Fraunces', 'Plus Jakarta Sans', 'Inter'].forEach(f => ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold'].forEach(s => FONTS.push({ fontName: { family: f, style: s } })));
FONTS.push({ fontName: { family: 'Lilita One', style: 'Regular' } });
const fk = f => f.family + '/' + f.style;
const finite = v => typeof v === 'number' && Number.isFinite(v);

function checkPaints(ps, where) {
  if (!Array.isArray(ps)) return fail(`${where}: paints not array`);
  ps.forEach(p => {
    if (p.type === 'SOLID') { if (!['r', 'g', 'b'].every(k => finite(p.color.r) && p.color[k] >= 0 && p.color[k] <= 1)) fail(`${where}: bad solid ${JSON.stringify(p)}`); if ('a' in p.color) fail(`${where}: solid color must not have a`); }
    else if (p.type.startsWith('GRADIENT')) {
      const t = p.gradientTransform;
      if (!t || t.length !== 2 || t.some(r => r.length !== 3 || r.some(v => !finite(v)))) fail(`${where}: bad gradientTransform`);
      if (!p.gradientStops.length || p.gradientStops.some(s => !finite(s.position) || s.position < 0 || s.position > 1 || !finite(s.color.a))) fail(`${where}: bad stops`);
    } else if (p.type === 'IMAGE') {
      if (!p.imageHash) fail(`${where}: image without hash`);
      if (p.scaleMode === 'CROP' && (!p.imageTransform || p.imageTransform.flat().some(v => !finite(v)))) fail(`${where}: bad imageTransform`);
    } else fail(`${where}: unknown paint ${p.type}`);
  });
}

class Node {
  constructor(type) { this.id = `1:${++idSeq}`; this.type = type; this.name = type; this.children = []; this.parent = null; this.x = 0; this.y = 0; this.width = 100; this.height = 100; this._fills = []; this.reactions = []; this.plugin = {}; all.set(this.id, this); }
  set fills(v) { checkPaints(v, this.type + ' ' + this.name); this._fills = v; }
  get fills() { return this._fills; }
  set strokes(v) { checkPaints(v, 'strokes ' + this.name); }
  set effects(v) { v.forEach(e => { if (e.type.endsWith('SHADOW') && (!finite(e.radius) || !finite(e.offset.x) || e.color.a === undefined)) fail('bad shadow ' + this.name); if (e.type === 'BACKGROUND_BLUR' && !finite(e.radius)) fail('bad blur'); }); }
  resize(w, h) { if (!(w >= 0.01 && h >= 0.01) || !finite(w) || !finite(h)) fail(`resize ${this.name} ${w}x${h}`); this.width = w; this.height = h; }
  appendChild(c) { if (c.parent) c.parent.children.splice(c.parent.children.indexOf(c), 1); c.parent = this; this.children.push(c); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setPluginData(k, v) { this.plugin[k] = v; }
  async setReactionsAsync(r) {
    r.forEach(re => re.actions.forEach(a => {
      if (a.type === 'NODE') {
        const d = all.get(a.destinationId);
        if (!d) return fail(`${this.name}: dangling destination`);
        if (a.navigation === 'SCROLL_TO') { let top = this; while (top.parent && top.parent.type !== 'PAGE') top = top.parent; let dt = d; while (dt.parent && dt.parent.type !== 'PAGE') dt = dt.parent; if (top !== dt) fail(`${this.name}: SCROLL_TO outside its frame`); }
        else if (!d.parent || d.parent.type !== 'PAGE') fail(`${this.name}: ${a.navigation} to non top-level frame`);
        else { let top = this; while (top.parent && top.parent.type !== 'PAGE') top = top.parent; if (top.parent !== d.parent) fail(`${this.name}: link across pages`); }
      }
    }));
    this.reactions = r; stats.reactions++;
  }
}
class TextNode extends Node {
  constructor() { super('TEXT'); this._font = { family: 'Inter', style: 'Regular' }; this._chars = ''; }
  set fontName(f) { if (!loaded.has(fk(f))) fail('fontName not loaded ' + fk(f)); this._font = f; }
  get fontName() { return this._font; }
  set characters(s) { if (!loaded.has(fk(this._font))) fail('characters with unloaded font ' + fk(this._font)); this._chars = s; this.width = s.length * 7; this.height = 20; }
  get characters() { return this._chars; }
  setRangeFontName(s, e, f) { if (!loaded.has(fk(f))) fail('range font not loaded ' + fk(f)); this.rng(s, e); }
  rng(s, e) { if (!(s >= 0 && e <= this._chars.length && s < e)) fail(`bad range ${s}-${e} of ${this._chars.length} in "${this._chars.slice(0, 20)}"`); }
  setRangeFontSize(s, e) { this.rng(s, e); } setRangeLetterSpacing(s, e) { this.rng(s, e); } setRangeFills(s, e, p) { this.rng(s, e); checkPaints(p, 'text range'); } setRangeTextDecoration(s, e) { this.rng(s, e); }
  async setTextStyleIdAsync(id) { if (!styles.has(id)) fail('unknown text style'); }
}
class Component extends Node {
  constructor() { super('COMPONENT'); }
  createInstance() { const inst = cloneTree(this, 'INSTANCE'); inst.mainComponent = this; stats.instances++; return inst; }
}
function cloneTree(n, type) {
  const c = n.type === 'TEXT' ? new TextNode() : new Node(type || n.type);
  Object.assign(c, { name: n.name, width: n.width, height: n.height, x: n.x, y: n.y });
  if (n.type === 'TEXT') { c._font = n._font; c._chars = n._chars; }
  c._fills = n._fills;
  n.children.forEach(k => c.appendChild(cloneTree(k)));
  return c;
}
const styles = new Map();
const stats = { reactions: 0, instances: 0 };
const page0 = new Node('PAGE');
const pages = [page0];
const messages = [];
let resolveDone;
const done = new Promise(r => { resolveDone = r; });

const figma = {
  showUI() { }, notify() { }, closePlugin() { },
  ui: { postMessage(m) { messages.push(m); if (m.type === 'done' || m.type === 'error') resolveDone(m); }, onmessage: null },
  listAvailableFontsAsync: async () => FONTS,
  loadFontAsync: async f => { if (!FONTS.some(x => fk(x.fontName) === fk(f))) throw new Error('no font ' + fk(f)); loaded.add(fk(f)); },
  createFrame: () => new Node('FRAME'), createRectangle: () => new Node('RECTANGLE'), createText: () => new TextNode(), createComponent: () => new Component(),
  createPage: () => { const p = new Node('PAGE'); pages.push(p); return p; },
  createNodeFromSvg: s => { if (!/^<svg[\s>]/.test(s)) throw new Error('bad svg'); const n = new Node('FRAME'); const m = s.match(/width="([\d.]+)"/); return n; },
  createImage: b => { if (!(b instanceof Uint8Array) || b.length < 50) fail('bad image bytes'); return { hash: 'h' + (++idSeq) }; },
  createTextStyle: () => { const s = { id: 'S:' + (++idSeq), name: '' }; styles.set(s.id, s); return s; },
  setCurrentPageAsync: async () => { }, viewport: { scrollAndZoomIntoView() { } },
  variables: {
    createVariableCollection: n => ({ name: n, modes: [{ modeId: 'm1' }], renameMode() { } }),
    createVariable: (n, c, t) => ({ id: 'V:' + (++idSeq), name: n, setValueForMode(m, v) { if (t === 'COLOR' && !finite(v.r)) fail('bad var'); } }),
    setBoundVariableForPaint: (p, f, v) => Object.assign({}, p, { boundVariables: { color: { id: v.id } } })
  }
};
const sandbox = { figma, __html__: '', setTimeout, console, Math, JSON, Object, Array, String, Number, Promise, RegExp, Error };
vm.createContext(sandbox);
vm.runInContext(readFileSync(path.join(plugin, 'code.js'), 'utf8'), sandbox, { filename: 'code.js' });

const images = {}; for (const k in IMAGES) images[k] = Uint8Array.from(Buffer.from(IMAGES[k], 'base64'));
const t0 = Date.now();
figma.ui.onmessage({ type: 'import', data: DATA, images, options: { desktop: true, mobile: true, overlays: true } });
const result = await done;

/* checks: every proto in the data should have produced a reaction */
const count = t => [...all.values()].filter(n => n.type === t).length;
const withReactions = [...all.values()].filter(n => n.reactions.length);
const actionTypes = {};
withReactions.forEach(n => n.reactions.forEach(r => r.actions.forEach(a => { const k = a.type === 'NODE' ? a.navigation : a.type; actionTypes[k] = (actionTypes[k] || 0) + 1; })));
let protoCount = 0; const walk = n => { if (n.proto) protoCount++; (n.children || []).forEach(walk); };
DATA.screens.forEach(s => walk(s.tree));
console.log(result.type === 'done' ? '✓ ' + result.text : '✗ ' + result.text);
console.log(`pages ${pages.length - 1}, frames ${count('FRAME')}, texts ${count('TEXT')}, rects ${count('RECTANGLE')}, components ${count('COMPONENT')}, instances ${count('INSTANCE')}, text styles ${styles.size}`);
console.log(`prototype: ${withReactions.length} hotspots for ${protoCount} interactive elements →`, actionTypes);
pages.slice(1).forEach(p => console.log(`  page "${p.name}": ${p.children.length} top-level nodes`, p.flowStartingPoints ? 'flow: ' + p.flowStartingPoints.map(f => f.name).join(', ') : ''));
console.log(`fonts loaded: ${[...loaded].join(', ')}`);
console.log(`${Date.now() - t0} ms`);
if (errors.length) { console.log(`\n${errors.length} errors:`); errors.forEach(e => console.log('  ✗ ' + e)); process.exit(1); }
console.log('no errors');
