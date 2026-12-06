/* In-page extractor. Evaluated inside the rendered site by capture.mjs.
   window.__extract(rootEl, opts) returns a JSON tree that code.js turns into
   Figma layers: frames (fills, strokes, radii, shadows, clipping), text (exact
   line breaks + style runs), images (fit/crop, masks, blend), SVG icons, and
   prototype metadata (scroll targets, screens, overlays). */
(function () {
  'use strict';
  const FAMILIES = ['Fraunces', 'Plus Jakarta Sans', 'Lilita One'];
  const FRAME_TAGS = new Set(['SECTION', 'HEADER', 'FOOTER', 'NAV', 'MAIN', 'ARTICLE', 'FORM', 'BUTTON', 'A', 'UL', 'OL', 'LI', 'DIALOG', 'FIGURE']);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'LINK', 'META', 'OPTION', 'BR']);
  const px = v => parseFloat(v) || 0;
  const r2 = v => Math.round(v * 100) / 100;

  function color(s) {
    if (!s || s === 'transparent') return null;
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    const c = { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: p.length > 3 ? p[3] : 1 };
    return c.a <= 0.001 ? null : c;
  }

  /* split on top-level commas */
  function splitTop(s) {
    const out = []; let depth = 0, cur = '';
    for (const ch of s) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function parseStops(parts) {
    const stops = [];
    parts.forEach(p => {
      const m = p.match(/(rgba?\([^)]+\))\s*([\d.]+%)?(?:\s+([\d.]+%))?/);
      if (!m) return;
      const c = color(m[1]) || { r: 0, g: 0, b: 0, a: 0 };
      if (m[2]) stops.push({ c, p: px(m[2]) / 100 });
      else stops.push({ c, p: null });
      if (m[3]) stops.push({ c, p: px(m[3]) / 100 });
    });
    if (!stops.length) return stops;
    if (stops[0].p === null) stops[0].p = 0;
    if (stops[stops.length - 1].p === null) stops[stops.length - 1].p = 1;
    for (let i = 1; i < stops.length - 1; i++) if (stops[i].p === null) {
      let j = i; while (stops[j].p === null) j++;
      const a = stops[i - 1].p, b = stops[j].p;
      for (let k = i; k < j; k++) stops[k].p = a + (b - a) * (k - i + 1) / (j - i + 1);
    }
    return stops;
  }

  /* gradient → { kind, stops, a,b,o } where a,b,o are the gradient-space axes in
     normalised node coords (code.js inverts this into gradientTransform) */
  function gradient(str, W, H) {
    let m = str.match(/^(repeating-)?linear-gradient\((.*)\)$/s);
    if (m) {
      if (m[1]) return null;
      const parts = splitTop(m[2]);
      let ang = 180;
      if (/^-?[\d.]+deg$/.test(parts[0])) { ang = px(parts.shift()); }
      else if (/^to /.test(parts[0])) {
        const t = parts.shift();
        ang = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top right': 45, 'to bottom right': 135, 'to bottom left': 225, 'to top left': 315 }[t] ?? 180;
      }
      const th = ang * Math.PI / 180, dx = Math.sin(th), dy = -Math.cos(th);
      const L = Math.abs(W * dx) + Math.abs(H * dy);
      const p0 = { x: W / 2 - dx * L / 2, y: H / 2 - dy * L / 2 }, p1 = { x: W / 2 + dx * L / 2, y: H / 2 + dy * L / 2 };
      const a = { x: (p1.x - p0.x) / W, y: (p1.y - p0.y) / H };
      const b = { x: (-dy * L) / W, y: (dx * L) / H };
      return { kind: 'GRADIENT_LINEAR', stops: parseStops(parts), a, b, o: { x: p0.x / W - b.x / 2, y: p0.y / H - b.y / 2 } };
    }
    m = str.match(/^(repeating-)?radial-gradient\((.*)\)$/s);
    if (m) {
      if (m[1]) return null;
      const parts = splitTop(m[2]);
      let shape = 'ellipse farthest-corner at 50% 50%';
      if (!/^rgba?\(/.test(parts[0])) shape = parts.shift();
      let cx = W / 2, cy = H / 2;
      const at = shape.match(/at\s+(\S+)\s+(\S+)/);
      const pos = (v, S) => v.endsWith('%') ? px(v) / 100 * S : v === 'center' ? S / 2 : v === 'left' || v === 'top' ? 0 : v === 'right' || v === 'bottom' ? S : px(v);
      if (at) { cx = pos(at[1], W); cy = pos(at[2], H); }
      const size = shape.replace(/at\s+.*/, '').trim();
      let rx, ry;
      const sz = size.match(/([\d.]+(?:px|%))\s+([\d.]+(?:px|%))/);
      const fx = Math.max(cx, W - cx), fy = Math.max(cy, H - cy);
      if (sz) { rx = pos(sz[1], W); ry = pos(sz[2], H); }
      else if (/circle/.test(size)) { const single = size.match(/([\d.]+)px/); rx = ry = single ? px(single[1]) : Math.hypot(fx, fy); }
      else { rx = fx * Math.SQRT2; ry = fy * Math.SQRT2; }
      return { kind: 'GRADIENT_RADIAL', stops: parseStops(parts), a: { x: 2 * rx / W, y: 0 }, b: { x: 0, y: 2 * ry / H }, o: { x: (cx - rx) / W, y: (cy - ry) / H } };
    }
    return null;
  }

  function shadows(s, kind) {
    if (!s || s === 'none') return [];
    return splitTop(s).map(p => {
      const c = color((p.match(/rgba?\([^)]+\)/) || [])[0]);
      const nums = p.replace(/rgba?\([^)]+\)/, '').replace('inset', '').trim().split(/\s+/).map(px);
      if (!c) return null;
      return { type: /inset/.test(p) ? 'INNER_SHADOW' : kind || 'DROP_SHADOW', c, x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0 };
    }).filter(Boolean);
  }
  function dropShadowFilter(f) {
    if (!f || f === 'none') return [];
    const out = [];
    const re = /drop-shadow\((rgba?\([^)]+\))\s+([-\d.]+)px\s+([-\d.]+)px\s+([\d.]+)px\)/g; let m;
    while ((m = re.exec(f))) out.push({ type: 'DROP_SHADOW', c: color(m[1]), x: px(m[2]), y: px(m[3]), blur: px(m[4]), spread: 0 });
    return out;
  }

  function visuals(el, cs, rect) {
    const v = {};
    const W = rect.width, H = rect.height;
    const fills = [];
    const bg = color(cs.backgroundColor);
    if (bg) fills.push({ type: 'SOLID', c: bg });
    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      splitTop(cs.backgroundImage).reverse().forEach(layer => {
        if (layer.startsWith('url(')) return;            /* paper texture / svg data – skipped */
        const g = gradient(layer, W, H);
        if (g && g.stops.length) fills.push(g);
      });
    }
    if (fills.length) v.fills = fills;
    const bw = ['Top', 'Right', 'Bottom', 'Left'].map(s => px(cs['border' + s + 'Width']));
    const bc = ['Top', 'Right', 'Bottom', 'Left'].map(s => color(cs['border' + s + 'Color']));
    const bs = ['Top', 'Right', 'Bottom', 'Left'].map(s => cs['border' + s + 'Style']);
    const sides = bw.map((w, i) => (w > 0 && bc[i] && bs[i] !== 'none' && bs[i] !== 'hidden') ? w : 0);
    if (sides.some(Boolean)) {
      const ci = sides.findIndex(Boolean);
      v.stroke = { c: bc[ci], w: sides, dashed: bs[ci] === 'dashed' };
    }
    const rad = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map(k => Math.min(px(cs['border' + k + 'Radius']), W / 2, H / 2));
    if (rad.some(Boolean)) v.radius = rad.map(r2);
    const eff = shadows(cs.boxShadow).concat(dropShadowFilter(cs.filter));
    const bdf = cs.backdropFilter || cs.webkitBackdropFilter;
    if (bdf && /blur\(([\d.]+)px\)/.test(bdf) && fills.length) eff.push({ type: 'BACKGROUND_BLUR', blur: px(RegExp.$1) });
    if (eff.length) v.effects = eff;
    return v;
  }

  function maskOf(cs, W, H) {
    const m = cs.webkitMaskImage || cs.maskImage;
    if (!m || m === 'none') return null;
    return gradient(m, W, H);
  }

  function styleKey(el) {
    const cs = getComputedStyle(el);
    let fam = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    if (!FAMILIES.includes(fam)) fam = 'Plus Jakarta Sans';
    return {
      family: fam, weight: Math.round(px(cs.fontWeight) || 400), size: r2(px(cs.fontSize)),
      italic: cs.fontStyle === 'italic', ls: cs.letterSpacing === 'normal' ? 0 : r2(px(cs.letterSpacing)),
      c: color(cs.color) || { r: 0, g: 0, b: 0, a: 1 }, upper: cs.textTransform === 'uppercase',
      underline: (cs.textDecorationLine || '').includes('underline')
    };
  }

  /* -------- text: nearest non-inline ancestor groups inline runs into one text layer -------- */
  function blockOf(node) {
    let e = node.parentElement;
    while (e && getComputedStyle(e).display === 'inline') e = e.parentElement;
    return e;
  }
  function hiddenByAncestor(el, stop) {
    for (let e = el; e && e !== stop.parentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || px(cs.opacity) === 0) return true;
    }
    return false;
  }

  function textGroup(container, root) {
    const nodes = [];
    const tw = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) {
      if (!n.data.trim() && !/\S/.test(n.data) && n.data.indexOf(' ') < 0) { if (blockOf(n) === container) nodes.push(n); continue; }
      if (n.parentElement.closest('svg,select,textarea')) continue;
      if (blockOf(n) !== container) continue;
      if (hiddenByAncestor(n.parentElement, container)) continue;
      nodes.push(n);
    }
    if (!nodes.some(x => x.data.trim())) return null;
    const styles = [], skeys = [];
    const range = document.createRange();
    const chars = [];
    nodes.forEach(node => {
      const st = styleKey(node.parentElement), k = JSON.stringify(st);
      let si = skeys.indexOf(k); if (si < 0) { si = skeys.length; skeys.push(k); styles.push(st); }
      for (let i = 0; i < node.data.length; i++) {
        range.setStart(node, i); range.setEnd(node, i + 1);
        const rs = range.getClientRects();
        let ch = node.data[i];
        if (st.upper) ch = ch.toUpperCase();
        if (!rs.length || (rs[0].width === 0 && /\s/.test(ch))) { chars.push({ ch: ' ', ghost: true, si }); continue; }
        const r = rs[0];
        chars.push({ ch: /\s/.test(ch) ? ' ' : ch, l: r.left, rt: r.right, t: r.top, b: r.bottom, si });
      }
    });
    const lines = [];
    let cur = null;
    chars.forEach(c => {
      if (c.ghost) { if (cur) cur.chars.push(c); return; }
      if (!cur || c.t > cur.t + (cur.b - cur.t) * 0.6) { cur = { t: c.t, b: c.b, chars: [] }; lines.push(cur); }
      cur.chars.push(c); cur.b = Math.max(cur.b, c.b); cur.t = Math.min(cur.t, c.t);
    });
    const ccs = getComputedStyle(container);
    /* truncation: line-clamp and text-overflow: ellipsis */
    const clamp = parseInt(ccs.webkitLineClamp, 10);
    const cr = container.getBoundingClientRect();
    const contentRight = cr.right - px(ccs.paddingRight) - px(ccs.borderRightWidth);
    let truncated = false;
    if (clamp > 0 && lines.length > clamp) { lines.length = clamp; truncated = true; }
    if (ccs.textOverflow === 'ellipsis' && container.scrollWidth > container.clientWidth + 1) truncated = true;
    const out = [];
    lines.forEach((ln, li) => {
      let cs2 = ln.chars;
      if (truncated && li === lines.length - 1) {
        const ell = styles[cs2[0].si].size * 0.9;
        cs2 = cs2.filter(c => c.ghost || c.rt <= contentRight - ell);
        cs2.push({ ch: '…', si: cs2.length ? cs2[cs2.length - 1].si : 0, ghost: true });
      }
      /* collapse whitespace, trim ends */
      let text = '', runs = [], left = Infinity, right = -Infinity;
      cs2.forEach(c => {
        if (c.ch === ' ' && (text === '' || text.endsWith(' '))) return;
        if (!c.ghost || c.ch === '…') { if (c.l !== undefined) { left = Math.min(left, c.l); right = Math.max(right, c.rt); } }
        const last = runs[runs.length - 1];
        if (last && last.si === c.si) last.e++; else runs.push({ si: c.si, s: text.length, e: text.length + 1 });
        text += c.ch;
      });
      while (text.endsWith(' ')) { text = text.slice(0, -1); const last = runs[runs.length - 1]; last.e--; if (last.e <= last.s) runs.pop(); }
      if (!text) return;
      out.push({ text, l: left, r: right, t: ln.t, b: ln.b, runs });
    });
    if (!out.length) return null;
    const main = styles[out[0].runs[0].si];
    let lh;
    if (out.length > 1) lh = (out[out.length - 1].t - out[0].t) / (out.length - 1);
    else lh = ccs.lineHeight === 'normal' ? (out[0].b - out[0].t) : px(ccs.lineHeight);
    if (ccs.lineHeight !== 'normal' && out.length === 1) lh = px(ccs.lineHeight);
    const contentH = out[0].b - out[0].t;
    const align = { center: 'CENTER', right: 'RIGHT', end: 'RIGHT', justify: 'JUSTIFIED' }[ccs.textAlign] || 'LEFT';
    const x = Math.min(...out.map(o => o.l));
    const y = out[0].t - (lh - contentH) / 2;
    /* flatten into characters + runs */
    let chars2 = '', runs2 = [];
    out.forEach((o, i) => {
      if (i) chars2 += '\n';
      const base = chars2.length;
      o.runs.forEach(rn => runs2.push({ si: rn.si, s: base + rn.s, e: base + rn.e }));
      chars2 += o.text;
    });
    /* newline chars inherit previous run */
    const merged = [];
    runs2.forEach(rn => { const l = merged[merged.length - 1]; if (l && l.si === rn.si && l.e >= rn.s - 1) l.e = rn.e; else merged.push({ ...rn }); });
    return {
      type: 'text', name: chars2.split('\n')[0].slice(0, 40), x: r2(x - root.ox), y: r2(y - root.oy),
      w: r2(Math.max(...out.map(o => o.r)) - x), h: r2(lh * out.length), chars: chars2,
      runs: merged, styles, lh: r2(lh), align, lines: out.length, base: main.family
    };
  }

  function placeholderText(el, root) {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    let txt = '', colorStr = cs.color;
    if (el.tagName === 'SELECT') txt = el.options[el.selectedIndex] ? el.options[el.selectedIndex].text : '';
    else if (el.value) txt = el.value;
    else { txt = el.placeholder || ''; colorStr = getComputedStyle(el, '::placeholder').color; }
    if (!txt) return null;
    const st = styleKey(el); st.c = color(colorStr) || st.c;
    const size = st.size, lh = size * 1.26;
    const x = r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft);
    const y = el.tagName === 'TEXTAREA' ? r.top + px(cs.borderTopWidth) + px(cs.paddingTop) : r.top + (r.height - lh) / 2;
    return { type: 'text', name: txt, x: r2(x - root.ox), y: r2(y - root.oy), w: 0, h: r2(lh), chars: txt, runs: [{ si: 0, s: 0, e: txt.length }], styles: [st], lh: r2(lh), align: 'LEFT', lines: 1, base: st.family };
  }

  function protoOf(el) {
    const p = {};
    if (el.matches('[data-jump]')) p.screen = 'cat:' + el.dataset.jump;
    else if (el.matches('[data-filter]')) p.screen = el.dataset.filter === 'all' ? 'home' : 'cat:' + el.dataset.filter;
    else if (el.matches('[data-view]')) p.screen = 'cat:' + el.closest('.row').dataset.cat;
    else if (el.id === 'explore-all') p.screen = 'all';
    else if (el.matches('.card')) p.overlay = 'product:' + el.dataset.cat + ':' + el.dataset.index;
    else if (el.matches('[data-step]')) p.swap = +el.dataset.step;
    else if (el.matches('[data-modal-close],[data-drawer-close]')) p.close = true;
    else if (el.id === 'burger') p.overlay = 'drawer';
    else if (el.matches('#products-menu > button')) p.overlay = 'menu';
    else if (el.matches('a[href]')) {
      const h = el.getAttribute('href');
      if (h.startsWith('#')) p.scroll = h.slice(1) || 'top';
      else p.url = el.href;
      if (el.matches('[data-drawer-link]')) p.close = true;
    }
    return Object.keys(p).length ? p : null;
  }

  function nameOf(el) {
    if (el.dataset.figmaName) return el.dataset.figmaName;
    const cls = (el.getAttribute('class') || '').split(/\s+/).filter(c => c && !c.startsWith('is-'))[0];
    const base = el.id ? '#' + el.id : cls ? cls : el.tagName.toLowerCase();
    if (el.matches('.card')) return 'Product card / ' + el.getAttribute('aria-label').replace(', view details', '');
    if (el.tagName === 'SECTION' && el.querySelector('h1,h2,h3')) return 'Section / ' + el.querySelector('h1,h2,h3').textContent.trim().slice(0, 40);
    return base;
  }

  function svgString(el) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const clone = el.cloneNode(true);
    clone.setAttribute('width', r2(r.width)); clone.setAttribute('height', r2(r.height));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.removeAttribute('class');
    let s = clone.outerHTML.replace(/currentColor/g, cs.color);
    /* computed stroke/fill not on attributes */
    return s;
  }

  window.__extract = function (rootEl, opts) {
    opts = opts || {};
    const rr = rootEl.getBoundingClientRect();
    const root = { ox: opts.ox !== undefined ? opts.ox : rr.left, oy: opts.oy !== undefined ? opts.oy : rr.top };
    const emitted = new Set();
    const images = new Set();
    const fixed = [];
    const sizeOf = r => ({ x: r2(r.left - root.ox), y: r2(r.top - root.oy), w: r2(r.width), h: r2(r.height) });

    function walk(el, owner, isRoot) {
      if (SKIP_TAGS.has(el.tagName)) return;
      if (!isRoot && opts.skip && el.matches(opts.skip)) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      if (px(cs.opacity) === 0) return;
      const rect = el.getBoundingClientRect();
      if (!isRoot && rect.width <= 1.5 && rect.height <= 1.5) return;   /* sr-only */
      if (el.tagName === 'IMG') {
        if (!el.complete || !el.naturalWidth) return;
        const src = el.getAttribute('src'); images.add(src);
        const node = Object.assign({ type: 'image', name: el.alt || src.split('/').pop(), src, fit: cs.objectFit, nw: el.naturalWidth, nh: el.naturalHeight, pos: cs.objectPosition }, sizeOf(rect));
        const v = visuals(el, cs, rect); if (v.radius) node.radius = v.radius; if (v.effects) node.effects = v.effects;
        const mk = maskOf(cs, rect.width, rect.height); if (mk) node.mask = mk;
        if (cs.mixBlendMode !== 'normal') node.blend = cs.mixBlendMode;
        if (px(cs.opacity) < 1) node.opacity = px(cs.opacity);
        owner.children.push(node); return;
      }
      if (el.tagName === 'svg') {
        if (rect.width < 1) return;
        owner.children.push(Object.assign({ type: 'svg', name: 'icon', svg: svgString(el) }, sizeOf(rect)));
        return;
      }
      const v = visuals(el, cs, rect);
      const clip = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
      const proto = protoOf(el);
      const isFrame = isRoot || v.fills || v.stroke || v.effects || clip || el.id || FRAME_TAGS.has(el.tagName) || proto || ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) || el.matches('[data-frame]') ||
        (el.className && typeof el.className === 'string' && /(^|\s)(card__|row__|org|feature|info|field|modal__|catbar|stock__|heritage__|hero__|footer__|brand|flogo|intro|companies__|contact__|nav__)/.test(el.className));
      let me = owner;
      if (isFrame) {
        me = Object.assign({ type: 'frame', name: isRoot && opts.name ? opts.name : nameOf(el), children: [] }, sizeOf(rect), v);
        if (clip) me.clip = true;
        if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) me.scrollX = true;
        if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1 && !isRoot) me.scrollY = true;
        if (px(cs.opacity) < 1) me.opacity = px(cs.opacity);
        if (cs.mixBlendMode !== 'normal') me.blend = cs.mixBlendMode;
        if (el.id) me.domId = el.id;
        if (proto) me.proto = proto;
        if (cs.position === 'fixed' && !isRoot) { me.fixed = true; }
        if (el.tagName === 'BUTTON' || el.tagName === 'A') me.cursor = true;
        if (me.fixed && opts.liftFixed) fixed.push(me); else owner.children.push(me);
      }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
        const t = placeholderText(el, root); if (t) me.children.push(t);
        if (el.tagName === 'SELECT') me.children.push({ type: 'svg', name: 'chevron', x: r2(rect.right - 24 - root.ox), y: r2(rect.top + rect.height / 2 - 6 - root.oy), w: 12, h: 12, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#1F120D" stroke-width="2.5" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>' });
        return;
      }
      for (const child of el.childNodes) {
        if (child.nodeType === 3) {
          if (!child.data.trim()) continue;
          const container = blockOf(child);
          if (!container || emitted.has(container)) continue;
          emitted.add(container);
          const t = textGroup(container, root);
          if (t) me.children.push(t);
        } else if (child.nodeType === 1) {
          walk(child, me, false);
        }
      }
    }

    const top = { children: [] };
    walk(rootEl, top, true);
    const tree = top.children[0];
    if (opts.liftFixed) fixed.forEach(f => tree.children.push(f));
    return { tree, images: [...images] };
  };

  /* Turn ::before/::after boxes into real spans so they can be measured. */
  window.__materializePseudos = function () {
    const style = document.createElement('style');
    style.textContent = '[data-pb]::before{content:none!important;display:none!important}[data-pa]::after{content:none!important;display:none!important}';
    document.head.appendChild(style);
    const all = document.querySelectorAll('body *');
    all.forEach(el => {
      if (el.closest('svg')) return;
      ['::before', '::after'].forEach(pe => {
        const cs = getComputedStyle(el, pe);
        if (!cs.content || cs.content === 'none' || cs.content === 'normal') return;
        if (cs.display === 'none') return;
        const span = document.createElement('span');
        span.setAttribute('aria-hidden', 'true');
        span.dataset.figmaName = (el.getAttribute('class') || el.tagName.toLowerCase()).split(' ')[0] + pe.replace('::', ' ');
        span.dataset.frame = '';
        for (let i = 0; i < cs.length; i++) {
          const prop = cs[i];
          if (prop === 'content') continue;
          span.style.setProperty(prop, cs.getPropertyValue(prop));
        }
        const txt = cs.content.replace(/^["']|["']$/g, '');
        if (txt && txt !== cs.content && !/^attr\(/.test(cs.content)) span.textContent = txt;
        if (pe === '::before') { el.insertBefore(span, el.firstChild); el.dataset.pb = ''; }
        else { el.appendChild(span); el.dataset.pa = ''; }
      });
    });
  };
})();
