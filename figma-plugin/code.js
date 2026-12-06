/* Bombay Sweets — Figma importer
   Rebuilds the "A Legacy of Taste" site as editable Figma screens with a working
   prototype. All data (layout tree + images) is embedded in ui.html by
   tools/build.py, so the plugin needs no network access.

   Output
   • Page "Desktop — Prototype": 8 screens (1440 wide) + products-menu overlay + 41 product overlays
   • Page "Mobile — Prototype":  8 screens (390 wide)  + menu drawer overlay  + 41 product overlays
   • Page "Design System": colour variables, text styles, product-card components
   Prototype: nav links scroll to sections, category bar / View All / footer
   links switch screens, cards open product overlays, Previous/Next swap
   overlays, close buttons + backdrop close them, external links open URLs. */

figma.showUI(__html__, { width: 420, height: 560, themeColors: true });

var FONT_FALLBACK = 'Inter';
var WEIGHT_NAMES = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
var GAP = 160;

function post(text, pct) { figma.ui.postMessage({ type: 'progress', text: text, pct: pct }); }
function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
function norm(s) { return String(s).toLowerCase().replace(/[\s_-]/g, ''); }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

/* ---------------------------------------------------------------- fonts */
var availableFonts = null;
var fontCache = {};
async function resolveFont(family, weight, italic) {
  var key = family + '|' + weight + '|' + (italic ? 1 : 0);
  if (fontCache[key]) return fontCache[key];
  if (!availableFonts) availableFonts = await figma.listAvailableFontsAsync();
  var want = norm(WEIGHT_NAMES[weight] || 'Regular');
  function pick(fam) {
    var styles = availableFonts.filter(function (f) { return f.fontName.family === fam; }).map(function (f) { return f.fontName.style; });
    if (!styles.length) return null;
    var ok = styles.filter(function (s) { return (/italic/i.test(s)) === !!italic; });
    if (!ok.length) ok = styles;
    var exact = ok.filter(function (s) { return norm(s) === want; });
    if (exact.length) return { family: fam, style: exact[0] };
    /* Fraunces ships optical sizes ("72pt Bold"); prefer the plain or largest one */
    var contains = ok.filter(function (s) { return norm(s).replace(/^\d+pt/, '').replace(/soft|wonk/g, '') === want; });
    if (contains.length) return { family: fam, style: contains.sort().reverse()[0] };
    var loose = ok.filter(function (s) { return norm(s).indexOf(want) >= 0; });
    if (loose.length) return { family: fam, style: loose[0] };
    if (want === 'regular') { var any = ok.filter(function (s) { return /regular|normal|book/i.test(s); }); if (any.length) return { family: fam, style: any[0] }; }
    return null;
  }
  var font = pick(family) || pick(FONT_FALLBACK) || { family: 'Inter', style: 'Regular' };
  try { await figma.loadFontAsync(font); }
  catch (e) { font = { family: 'Inter', style: 'Regular' }; await figma.loadFontAsync(font); }
  fontCache[key] = font;
  return font;
}

/* ---------------------------------------------------------------- paints */
var imageHashes = {};
var colorVars = [];   /* { c:{r,g,b}, v: Variable } */

function solid(c) {
  var p = { type: 'SOLID', color: { r: clamp01(c.r), g: clamp01(c.g), b: clamp01(c.b) }, opacity: c.a === undefined ? 1 : clamp01(c.a) };
  for (var i = 0; i < colorVars.length; i++) {
    var t = colorVars[i].c;
    if (Math.abs(t.r - c.r) < 0.003 && Math.abs(t.g - c.g) < 0.003 && Math.abs(t.b - c.b) < 0.003) {
      try { p = figma.variables.setBoundVariableForPaint(p, 'color', colorVars[i].v); } catch (e) { }
      break;
    }
  }
  return p;
}
function gradientPaint(g) {
  var a = g.a, b = g.b, o = g.o;
  var det = a.x * b.y - b.x * a.y;
  if (Math.abs(det) < 1e-9) return null;
  var t = [
    [b.y / det, -b.x / det, (b.x * o.y - b.y * o.x) / det],
    [-a.y / det, a.x / det, (a.y * o.x - a.x * o.y) / det]
  ];
  return {
    type: g.kind, gradientTransform: t,
    gradientStops: g.stops.map(function (s) { return { position: clamp01(s.p), color: { r: clamp01(s.c.r), g: clamp01(s.c.g), b: clamp01(s.c.b), a: clamp01(s.c.a) } }; })
  };
}
function paints(list) {
  if (!list) return [];
  var out = [];
  list.forEach(function (f) {
    if (f.type === 'SOLID') out.push(solid(f.c));
    else { var g = gradientPaint(f); if (g) out.push(g); }
  });
  return out;
}
function effects(list) {
  if (!list) return [];
  return list.map(function (e) {
    if (e.type === 'BACKGROUND_BLUR') return { type: 'BACKGROUND_BLUR', radius: e.blur, visible: true };
    return {
      type: e.type, color: { r: e.c.r, g: e.c.g, b: e.c.b, a: e.c.a }, offset: { x: e.x, y: e.y },
      radius: e.blur, spread: e.spread || 0, visible: true, blendMode: 'NORMAL'
    };
  });
}
function blendMode(css) { return css ? css.toUpperCase().replace(/-/g, '_') : 'PASS_THROUGH'; }

function applyBox(node, n) {
  if (n.radius) {
    node.topLeftRadius = n.radius[0]; node.topRightRadius = n.radius[1];
    node.bottomRightRadius = n.radius[2]; node.bottomLeftRadius = n.radius[3];
  }
  if (n.stroke) {
    node.strokes = [solid(n.stroke.c)];
    node.strokeAlign = 'INSIDE';
    var w = n.stroke.w;
    if (w[0] === w[1] && w[1] === w[2] && w[2] === w[3]) node.strokeWeight = w[0];
    else { node.strokeTopWeight = w[0]; node.strokeRightWeight = w[1]; node.strokeBottomWeight = w[2]; node.strokeLeftWeight = w[3]; }
    if (n.stroke.dashed) node.dashPattern = [6, 4];
  }
  if (n.effects) { try { node.effects = effects(n.effects); } catch (e) { } }
  if (n.opacity !== undefined) node.opacity = n.opacity;
  if (n.blend) { try { node.blendMode = blendMode(n.blend); } catch (e) { } }
}

/* ---------------------------------------------------------------- text styles */
var textStyles = {};
var textStyleList = [];
async function styleFor(st, lh) {
  var key = [st.family, st.weight, st.size, Math.round(lh * 10) / 10, st.ls].join('|');
  if (textStyles[key]) return textStyles[key];
  var group = st.family === 'Fraunces' ? 'Heading' : st.family === 'Lilita One' ? 'Logo' : 'Body';
  var name = group + '/' + st.size + 'px ' + (WEIGHT_NAMES[st.weight] || st.weight) + ' · ' + Math.round(lh) + 'lh';
  var ts = figma.createTextStyle();
  ts.name = name;
  ts.fontName = await resolveFont(st.family, st.weight, st.italic);
  ts.fontSize = st.size;
  ts.lineHeight = { unit: 'PIXELS', value: lh };
  ts.letterSpacing = { unit: 'PIXELS', value: st.ls || 0 };
  textStyles[key] = ts;
  textStyleList.push({ style: ts, sample: st });
  return ts;
}

/* ---------------------------------------------------------------- node builders */
async function buildText(n, px, py) {
  var t = figma.createText();
  var first = n.styles[n.runs[0].si];
  t.fontName = await resolveFont(first.family, first.weight, first.italic);
  t.characters = n.chars;
  t.name = n.name || n.chars.slice(0, 40);
  t.fontSize = first.size;
  t.lineHeight = { unit: 'PIXELS', value: n.lh };
  t.letterSpacing = { unit: 'PIXELS', value: first.ls || 0 };
  t.textAutoResize = 'WIDTH_AND_HEIGHT';
  t.textAlignHorizontal = n.align === 'JUSTIFIED' ? 'LEFT' : n.align;
  for (var i = 0; i < n.runs.length; i++) {
    var r = n.runs[i], st = n.styles[r.si];
    if (r.e <= r.s) continue;
    t.setRangeFontName(r.s, r.e, await resolveFont(st.family, st.weight, st.italic));
    t.setRangeFontSize(r.s, r.e, st.size);
    t.setRangeLetterSpacing(r.s, r.e, { unit: 'PIXELS', value: st.ls || 0 });
    t.setRangeFills(r.s, r.e, [solid(st.c)]);
    if (st.underline) t.setRangeTextDecoration(r.s, r.e, 'UNDERLINE');
  }
  if (n.runs.length === 1) {
    try { var ts = await styleFor(first, n.lh); await t.setTextStyleIdAsync(ts.id); } catch (e) { }
  }
  t.x = n.x - px; t.y = n.y - py;
  return t;
}

function imagePaint(n) {
  var hash = imageHashes[n.src];
  if (!hash) return null;
  var p = { type: 'IMAGE', imageHash: hash, scaleMode: 'FILL' };
  if (n.fit === 'contain') p.scaleMode = 'FIT';
  else if (n.fit === 'cover') {
    var s = Math.max(n.w / n.nw, n.h / n.nh), dw = n.nw * s, dh = n.nh * s;
    var pos = (n.pos || '50% 50%').split(' ');
    function frac(v, free) { if (/%$/.test(v)) return parseFloat(v) / 100; var num = parseFloat(v) || 0; return free ? -num / free : 0.5; }
    var ox = (n.w - dw) * frac(pos[0], n.w - dw), oy = (n.h - dh) * frac(pos[1] || '50%', n.h - dh);
    if (!/%$/.test(pos[0])) ox = parseFloat(pos[0]) || 0;
    if (pos[1] && !/%$/.test(pos[1])) oy = parseFloat(pos[1]) || 0;
    p.scaleMode = 'CROP';
    p.imageTransform = [[n.w / dw, 0, -ox / dw], [0, n.h / dh, -oy / dh]];
  }
  return p;
}

function buildImage(n, px, py) {
  var rect = figma.createRectangle();
  rect.name = n.name || 'image';
  rect.resize(Math.max(n.w, 0.01), Math.max(n.h, 0.01));
  var p = imagePaint(n);
  rect.fills = p ? [p] : [{ type: 'SOLID', color: { r: 0.93, g: 0.89, b: 0.83 } }];
  applyBox(rect, n);
  if (!n.mask) { rect.x = n.x - px; rect.y = n.y - py; return rect; }
  /* CSS mask-image gradient → alpha mask layer */
  var wrap = figma.createFrame();
  wrap.name = rect.name; wrap.fills = []; wrap.clipsContent = false;
  wrap.resize(rect.width, rect.height);
  wrap.x = n.x - px; wrap.y = n.y - py;
  var m = figma.createRectangle();
  m.name = 'Fade mask'; m.resize(rect.width, rect.height);
  var g = gradientPaint(n.mask); m.fills = g ? [g] : [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }];
  wrap.appendChild(m); m.isMask = true;
  wrap.appendChild(rect); rect.x = 0; rect.y = 0;
  if (n.blend) { try { wrap.blendMode = blendMode(n.blend); rect.blendMode = 'NORMAL'; } catch (e) { } }
  return wrap;
}

function buildSvg(n, px, py) {
  try {
    var s = figma.createNodeFromSvg(n.svg);
    s.name = n.name || 'icon';
    s.x = n.x - px; s.y = n.y - py;
    return s;
  } catch (e) { return null; }
}

/* ---------------------------------------------------------------- components */
var cardMains = {};          /* signature → ComponentNode */
var designSystemPage = null;
function cardSignature(n, device) { return device + ':' + Math.round(n.w) + 'x' + Math.round(n.h) + ':' + shape(n); }
function shape(n) { return (n.children || []).map(function (c) { return c.type[0] + (c.children ? '(' + shape(c) + ')' : ''); }).join(''); }

async function applyOverrides(data, inst) {
  /* walk data + instance in parallel; same structure is guaranteed by the signature */
  if (data.type === 'text' && inst.type === 'TEXT') {
    if (inst.characters !== data.chars) {
      var st = data.styles[data.runs[0].si];
      inst.fontName = await resolveFont(st.family, st.weight, st.italic);
      inst.characters = data.chars;
    }
    inst.name = data.name;
    return;
  }
  if (data.type === 'image' && inst.type === 'RECTANGLE') {
    var p = imagePaint(data); if (p) inst.fills = [p];
    inst.name = data.name;
    return;
  }
  if (data.children && 'children' in inst) {
    for (var i = 0; i < data.children.length && i < inst.children.length; i++) await applyOverrides(data.children[i], inst.children[i]);
  }
}

/* ---------------------------------------------------------------- tree */
var ctx = null;  /* per-frame registry: { ids:{domId:node}, protos:[{node,proto}] , device } */

async function buildNode(n, px, py, parent) {
  var node = null;
  if (n.type === 'text') node = await buildText(n, px, py);
  else if (n.type === 'image') node = buildImage(n, px, py);
  else if (n.type === 'svg') node = buildSvg(n, px, py);
  else if (n.type === 'frame') {
    var isCard = /^Product card \//.test(n.name) && ctx.device;
    if (isCard) {
      var sig = cardSignature(n, ctx.device);
      var main = cardMains[sig];
      if (!main) {
        main = figma.createComponent();
        main.name = 'Product Card / ' + (ctx.device === 'mobile' ? 'Mobile' : 'Desktop') + ' / ' + Math.round(n.w) + 'w';
        await fillFrame(main, n, true);
        main.setPluginData('sig', sig);
        cardMains[sig] = main;
        designSystemPage.appendChild(main);
      }
      node = main.createInstance();
      node.name = n.name;
      await applyOverrides(n, node);
      node.x = n.x - px; node.y = n.y - py;
    } else {
      node = figma.createFrame();
      await fillFrame(node, n, false);
      node.x = n.x - px; node.y = n.y - py;
    }
    if (n.domId) ctx.ids[n.domId] = node;
    if (n.proto) ctx.protos.push({ node: node, proto: n.proto });
  }
  if (node && parent) parent.appendChild(node);
  return node;
}

async function fillFrame(node, n, standalone) {
  node.name = n.name;
  node.resize(Math.max(n.w, 0.01), Math.max(n.h, 0.01));
  node.fills = n.invisibleHit ? [] : paints(n.fills);
  node.clipsContent = !!n.clip;
  applyBox(node, n);
  if (n.scrollX) { try { node.overflowDirection = 'HORIZONTAL'; node.clipsContent = true; } catch (e) { } }
  else if (n.scrollY) { try { node.overflowDirection = 'VERTICAL'; node.clipsContent = true; } catch (e) { } }
  var kids = n.children || [];
  for (var i = 0; i < kids.length; i++) {
    await buildNode(kids[i], n.x, n.y, node);
    if (i % 40 === 39) await tick();
  }
}

/* ---------------------------------------------------------------- prototype */
var failedLinks = 0;
var NAV_T = { type: 'DISSOLVE', easing: { type: 'EASE_OUT' }, duration: 0.3 };
var OVERLAY_T = { type: 'DISSOLVE', easing: { type: 'EASE_OUT' }, duration: 0.25 };
var SCROLL_T = { type: 'SCROLL_ANIMATE', easing: { type: 'EASE_IN_AND_OUT' }, duration: 0.6 };

async function setClick(node, actions) {
  if (!actions.length) return;
  var reactions = [{ trigger: { type: 'ON_CLICK' }, actions: actions }];
  try {
    if (node.setReactionsAsync) await node.setReactionsAsync(reactions);
    else node.reactions = reactions;
  } catch (e) {
    /* stricter / older API: drop optional fields, then fall back to a single action */
    var lean = actions.map(function (a) {
      if (a.type !== 'NODE') return a;
      return { type: 'NODE', destinationId: a.destinationId, navigation: a.navigation, transition: a.navigation === 'SCROLL_TO' ? null : a.transition, preserveScrollPosition: false };
    });
    try { await node.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: lean }]); }
    catch (e2) { try { await node.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: [lean[lean.length - 1]] }]); } catch (e3) { failedLinks++; } }
  }
}

async function wire(device, frames) {
  var screens = frames.screens, overlays = frames.overlays;
  var productCounts = {};
  Object.keys(overlays).forEach(function (k) { var m = k.match(/^product:(\w+):(\d+)$/); if (m) productCounts[m[1]] = Math.max(productCounts[m[1]] || 0, +m[2] + 1); });
  for (var i = 0; i < frames.list.length; i++) {
    var f = frames.list[i];
    for (var j = 0; j < f.ctx.protos.length; j++) {
      var item = f.ctx.protos[j], p = item.proto, acts = [];
      if (p.screen && screens[p.screen]) {
        if (screens[p.screen] !== f.node) acts.push({ type: 'NODE', destinationId: screens[p.screen].id, navigation: 'NAVIGATE', transition: NAV_T, resetScrollPosition: false });
        else if (f.ctx.ids.products) acts.push({ type: 'NODE', destinationId: f.ctx.ids.products.id, navigation: 'SCROLL_TO', transition: SCROLL_T });
      } else if (p.overlay && overlays[p.overlay]) {
        acts.push({ type: 'NODE', destinationId: overlays[p.overlay].id, navigation: 'OVERLAY', transition: OVERLAY_T });
      } else if (p.swap !== undefined && f.key.indexOf('product:') === 0) {
        var m = f.key.match(/^product:(\w+):(\d+)$/), n = productCounts[m[1]];
        var dest = overlays['product:' + m[1] + ':' + ((+m[2] + p.swap + n) % n)];
        if (dest) acts.push({ type: 'NODE', destinationId: dest.id, navigation: 'SWAP', transition: OVERLAY_T });
      } else if (p.scroll) {
        if (f.kind === 'overlay') acts.push({ type: 'CLOSE' });
        else {
          var target = f.ctx.ids[p.scroll];
          if (p.scroll === 'top') target = f.node;
          if (target === f.node) acts.push({ type: 'NODE', destinationId: (f.ctx.ids.top || f.node).id, navigation: 'SCROLL_TO', transition: SCROLL_T });
          else if (target) acts.push({ type: 'NODE', destinationId: target.id, navigation: 'SCROLL_TO', transition: SCROLL_T });
        }
      } else if (p.url) acts.push({ type: 'URL', url: p.url });
      if (p.close && !acts.some(function (a) { return a.type === 'CLOSE'; })) acts.unshift({ type: 'CLOSE' });
      await setClick(item.node, acts);
    }
  }
}

/* ---------------------------------------------------------------- design system page */
function hexToRgb(h) {
  h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 };
}
async function makeVariables(tokens) {
  var coll = figma.variables.createVariableCollection('Bombay Sweets / Tokens');
  var mode = coll.modes[0].modeId;
  coll.renameMode(mode, 'Light');
  Object.keys(tokens).forEach(function (k) {
    var rgb = hexToRgb(tokens[k]);
    if (rgb) {
      var v = figma.variables.createVariable('color/' + k.replace(/^--/, ''), coll, 'COLOR');
      v.setValueForMode(mode, { r: rgb.r, g: rgb.g, b: rgb.b, a: 1 });
      colorVars.push({ c: rgb, v: v, name: k });
    } else if (/^-?\d+(\.\d+)?px$/.test(tokens[k])) {
      var fv = figma.variables.createVariable('size/' + k.replace(/^--/, ''), coll, 'FLOAT');
      fv.setValueForMode(mode, parseFloat(tokens[k]));
    }
  });
}

async function label(text, size, weight, color) {
  var t = figma.createText();
  t.fontName = await resolveFont('Plus Jakarta Sans', weight || 700, false);
  t.characters = text; t.fontSize = size || 14;
  t.fills = [{ type: 'SOLID', color: color || { r: 0.12, g: 0.07, b: 0.05 } }];
  return t;
}

async function buildDesignSystem(page) {
  var title = await label('Bombay Sweets — Design System', 40, 800);
  page.appendChild(title); title.x = 0; title.y = -420;
  var sub = await label('Colour variables (collection “Bombay Sweets / Tokens”), text styles and the product card components used across both prototypes.', 16, 500, { r: 0.45, g: 0.38, b: 0.35 });
  page.appendChild(sub); sub.x = 0; sub.y = -360;
  /* swatches */
  var y = -280, x = 0;
  for (var i = 0; i < colorVars.length; i++) {
    var cv = colorVars[i];
    var sw = figma.createFrame(); sw.name = 'Swatch / ' + cv.name; sw.resize(150, 150); sw.cornerRadius = 16;
    sw.fills = [figma.variables.setBoundVariableForPaint({ type: 'SOLID', color: cv.c }, 'color', cv.v)];
    sw.strokes = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0.08 }];
    page.appendChild(sw); sw.x = x; sw.y = y;
    var l = await label(cv.name.replace('--', ''), 13, 700); page.appendChild(l); l.x = x; l.y = y + 160;
    x += 170;
  }
  /* text styles */
  var ty = y + 240;
  var head = await label('Text styles', 24, 800); page.appendChild(head); head.x = 0; head.y = ty; ty += 50;
  textStyleList.sort(function (a, b) { return b.sample.size - a.sample.size; });
  for (var k = 0; k < textStyleList.length; k++) {
    var ts = textStyleList[k];
    var t = figma.createText();
    t.fontName = ts.style.fontName; t.characters = ts.style.name.split('/')[0] + ' — Bangladesh has been snacking on us';
    await t.setTextStyleIdAsync(ts.style.id);
    page.appendChild(t); t.x = 0; t.y = ty;
    var cap = await label(ts.style.name, 11, 600, { r: 0.45, g: 0.38, b: 0.35 }); page.appendChild(cap); cap.x = 0; cap.y = ty + t.height + 2;
    ty += t.height + 26;
  }
  /* components */
  var cx = 1500, cy = -280;
  var ch = await label('Components', 24, 800); page.appendChild(ch); ch.x = cx; ch.y = cy - 50;
  Object.keys(cardMains).forEach(function (sig) {
    var c = cardMains[sig]; c.x = cx; c.y = cy; cx += c.width + 60;
  });
}

/* ---------------------------------------------------------------- main */
async function buildDevice(data, device, opts, pageName) {
  var page = figma.createPage();
  page.name = pageName;
  var list = data.screens.filter(function (s) { return s.device === device && (s.kind === 'screen' || opts.overlays || !/^product:/.test(s.key)); });
  var frames = { screens: {}, overlays: {}, list: [] };
  var x = 0, maxH = 0;
  var screensOnly = list.filter(function (s) { return s.kind === 'screen'; });
  var overlaysOnly = list.filter(function (s) { return s.kind === 'overlay'; });
  var total = list.length, done = 0;
  async function one(s, fx, fy) {
    post((device === 'desktop' ? 'Desktop' : 'Mobile') + ': ' + s.name.split(' / ').slice(1).join(' / '), (done++) / total);
    ctx = { ids: {}, protos: [], device: device };
    var f = figma.createFrame();
    page.appendChild(f);
    await fillFrame(f, s.tree, true);
    f.name = s.name;
    f.x = fx; f.y = fy;
    if (s.kind === 'screen') {
      f.clipsContent = true;
      /* fixed navbar: lifted to the end of the frame by capture.mjs */
      var fixedCount = s.tree.children.filter(function (c) { return c.fixed; }).length;
      try { f.numberOfFixedChildren = fixedCount; } catch (e) { }
      for (var i = 0; i < fixedCount; i++) { var child = f.children[f.children.length - 1 - i]; try { child.scrollBehavior = 'FIXED'; } catch (e) { } }
      try { f.overflowDirection = 'VERTICAL'; } catch (e) { }
      frames.screens[s.key] = f;
    } else {
      f.fills = [];
      frames.overlays[s.key] = f;
    }
    frames.list.push({ node: f, ctx: ctx, key: s.key, kind: s.kind });
    await tick();
    return f;
  }
  for (var i = 0; i < screensOnly.length; i++) {
    var f = await one(screensOnly[i], x, 0);
    x += f.width + GAP; maxH = Math.max(maxH, f.height);
  }
  var oy = maxH + 600, ox = 0, col = 0, perRow = device === 'desktop' ? 6 : 10;
  var heading = await label('Overlays — products menu / drawer and product details (opened from the screens above)', 48, 800);
  page.appendChild(heading); heading.x = 0; heading.y = oy - 160;
  for (var k = 0; k < overlaysOnly.length; k++) {
    var of = await one(overlaysOnly[k], ox, oy);
    col++; ox += of.width + 80;
    if (col === perRow) { col = 0; ox = 0; oy += of.height + 120; }
  }
  post('Wiring prototype…', 0.98);
  await wire(device, frames);
  var start = frames.screens.home;
  if (start) {
    try { page.flowStartingPoints = [{ nodeId: start.id, name: (device === 'desktop' ? 'Desktop' : 'Mobile') + ' — Bombay Sweets' }]; } catch (e) { }
  }
  return page;
}

figma.ui.onmessage = async function (msg) {
  if (msg.type === 'close') { figma.closePlugin(); return; }
  if (msg.type !== 'import') return;
  try {
    var data = msg.data, opts = msg.options || {};
    post('Loading fonts…', 0);
    await resolveFont('Fraunces', 700); await resolveFont('Fraunces', 600);
    await resolveFont('Plus Jakarta Sans', 400); await resolveFont('Plus Jakarta Sans', 700); await resolveFont('Lilita One', 400);
    post('Uploading images…', 0.02);
    var keys = Object.keys(msg.images);
    for (var i = 0; i < keys.length; i++) imageHashes[keys[i]] = figma.createImage(msg.images[keys[i]]).hash;
    post('Creating variables…', 0.04);
    await makeVariables(data.tokens || {});
    designSystemPage = figma.createPage();
    designSystemPage.name = 'Design System';
    var made = [];
    if (opts.desktop !== false) made.push(await buildDevice(data, 'desktop', opts, 'Desktop — Prototype'));
    if (opts.mobile !== false) made.push(await buildDevice(data, 'mobile', opts, 'Mobile — Prototype'));
    post('Design system page…', 0.99);
    await buildDesignSystem(designSystemPage);
    if (made.length) {
      await figma.setCurrentPageAsync(made[0]);
      var home = made[0].children.filter(function (c) { return /Home$/.test(c.name); })[0];
      if (home) figma.viewport.scrollAndZoomIntoView([home]);
    }
    var nFrames = made.reduce(function (a, p) { return a + p.children.filter(function (c) { return c.type === 'FRAME'; }).length; }, 0);
    figma.ui.postMessage({ type: 'done', text: 'Imported ' + nFrames + ' frames, ' + Object.keys(cardMains).length + ' card components, ' + textStyleList.length + ' text styles, ' + colorVars.length + ' colour variables' + (failedLinks ? ', ' + failedLinks + ' links skipped' : '') + '. Press Present (▶) on a Prototype page to try it.' });
    figma.notify('Bombay Sweets imported ✓');
  } catch (e) {
    figma.ui.postMessage({ type: 'error', text: String(e && e.stack || e) });
  }
};
