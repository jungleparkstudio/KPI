/*
 * Small dependency-free SVG charts with hover tooltips.
 * Colours come from CSS custom properties so light/dark mode swaps in one place.
 */
(function (NS) {
  'use strict';
  const SVG = 'http://www.w3.org/2000/svg';

  function el(tag, attrs, parent) {
    const n = document.createElementNS(SVG, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function niceStep(range, count) {
    const raw = range / count, mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  function ticks(min, max, count = 4) {
    const step = niceStep(max - min || 1, count);
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const out = []; for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
    return out;
  }
  /* bar with rounded data-end, square at the baseline */
  function barPath(x, y, w, h, r, horizontal) {
    r = Math.min(r, horizontal ? h / 2 : w / 2, horizontal ? w : h);
    if (h <= 0 || w <= 0) return '';
    if (horizontal) return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  function frame(container, height) {
    container.innerHTML = '';
    container.classList.add('chart');
    const W = Math.max(280, container.clientWidth), H = height;
    const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img' }, container);
    const tip = document.createElement('div'); tip.className = 'viz-tip'; tip.hidden = true; container.appendChild(tip);
    return { svg, tip, W, H };
  }
  function showTip(tip, container, x, y, html) {
    tip.innerHTML = html; tip.hidden = false;
    const cw = container.clientWidth, tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(0, x - tw / 2), cw - tw) + 'px';
    tip.style.top = Math.max(0, y - tip.offsetHeight - 10) + 'px';
  }
  function yAxis(svg, m, W, H, tk, y, fmt) {
    for (const t of tk) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === tk[0] ? 'axis' : 'grid' }, svg);
      const lab = el('text', { x: m.l - 8, y: y(t), class: 'tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, svg);
      lab.textContent = fmt(t);
    }
  }
  function xLabels(svg, labels, xc, H, m) {
    const every = labels.length > 8 && xc(1) - xc(0) < 44 ? 2 : 1;
    labels.forEach((l, i) => {
      if (i % every) return;
      const t = el('text', { x: xc(i), y: H - m.b + 18, class: 'tick', 'text-anchor': 'middle' }, svg);
      t.textContent = l;
    });
  }

  /* Single-series line with crosshair tooltip */
  function line(container, { labels, values, name, fmt = String, color = 'var(--series-1)', title }) {
    const { svg, tip, W, H } = frame(container, 230);
    el('title', {}, svg).textContent = title || name;
    const m = { l: 52, r: 16, t: 14, b: 28 };
    const lo = Math.min(...values), hi = Math.max(...values), pad = (hi - lo) * 0.25 || hi * 0.05 || 1;
    const tk = ticks(Math.max(0, lo - pad), hi + pad);
    const x = i => m.l + (labels.length === 1 ? 0 : (i * (W - m.l - m.r)) / (labels.length - 1));
    const y = v => H - m.b - ((v - tk[0]) / (tk[tk.length - 1] - tk[0])) * (H - m.t - m.b);
    yAxis(svg, m, W, H, tk, y, fmt);
    xLabels(svg, labels, x, H, m);
    el('path', { d: values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(''), fill: 'none',
      style: `stroke:${color}`, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
    const last = values.length - 1;
    el('circle', { cx: x(last), cy: y(values[last]), r: 4, style: `fill:${color};stroke:var(--surface-1)`, 'stroke-width': 2 }, svg);
    const cross = el('line', { y1: m.t, y2: H - m.b, class: 'crosshair', visibility: 'hidden' }, svg);
    const dot = el('circle', { r: 5, style: `fill:${color};stroke:var(--surface-1)`, 'stroke-width': 2, visibility: 'hidden' }, svg);
    const hit = el('rect', { x: m.l - 10, y: 0, width: W - m.l - m.r + 20, height: H, fill: 'transparent' }, svg);
    function move(evt) {
      const rect = svg.getBoundingClientRect();
      const px = (evt.touches ? evt.touches[0].clientX : evt.clientX) - rect.left;
      const i = Math.max(0, Math.min(last, Math.round(((px - m.l) / (W - m.l - m.r)) * last)));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(values[i])); dot.setAttribute('visibility', 'visible');
      showTip(tip, container, x(i), y(values[i]), `<b>${labels[i]}</b><span>${name}: ${fmt(values[i])}</span>`);
    }
    hit.addEventListener('mousemove', move); hit.addEventListener('touchstart', move, { passive: true });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); });
  }

  /* Grouped vertical bars (2-4 series) with legend + per-column tooltip */
  function groupedBars(container, { labels, series, fmt = String, title }) {
    const { svg, tip, W, H } = frame(container, 230);
    el('title', {}, svg).textContent = title || '';
    const m = { l: 44, r: 12, t: 14, b: 28 };
    const max = Math.max(1, ...series.flatMap(s => s.values));
    const tk = ticks(0, max);
    const y = v => H - m.b - (v / tk[tk.length - 1]) * (H - m.t - m.b);
    const band = (W - m.l - m.r) / labels.length, inner = Math.min(band * 0.7, 40);
    const bw = (inner - 2 * (series.length - 1)) / series.length;
    const xc = i => m.l + band * i + band / 2;
    yAxis(svg, m, W, H, tk, y, fmt);
    xLabels(svg, labels, xc, H, m);
    labels.forEach((l, i) => {
      const g = el('g', { class: 'col' }, svg);
      series.forEach((s, j) => {
        const x0 = xc(i) - inner / 2 + j * (bw + 2);
        el('path', { d: barPath(x0, y(s.values[i]), bw, H - m.b - y(s.values[i]), 4), style: `fill:${s.color}` }, g);
      });
      const hit = el('rect', { x: m.l + band * i, y: m.t, width: band, height: H - m.t - m.b, fill: 'transparent' }, g);
      const show = () => { g.classList.add('hover');
        showTip(tip, container, xc(i), y(Math.max(...series.map(s => s.values[i]))),
          `<b>${l}</b>` + series.map(s => `<span><i style="background:${s.color}"></i>${s.name}: ${fmt(s.values[i])}</span>`).join('')); };
      hit.addEventListener('mouseenter', show); hit.addEventListener('touchstart', show, { passive: true });
      hit.addEventListener('mouseleave', () => { g.classList.remove('hover'); tip.hidden = true; });
    });
  }

  /* Horizontal bars, one row per category; colours per row (entity colours) */
  function hBars(container, { rows, fmt = String, colors, title, target, targetLabel }) {
    const rowH = 34, m = { l: 118, r: 64, t: 8, b: target != null ? 24 : 8 };
    const { svg, tip, W, H } = frame(container, m.t + m.b + rows.length * rowH);
    el('title', {}, svg).textContent = title || '';
    const max = Math.max(1e-9, target || 0, ...rows.map(r => r.value || 0)) * 1.05;
    const x = v => m.l + (v / max) * (W - m.l - m.r);
    rows.forEach((r, i) => {
      const y0 = m.t + i * rowH, bh = 18, by = y0 + (rowH - bh) / 2;
      const g = el('g', { class: 'col' }, svg);
      const lab = el('text', { x: m.l - 10, y: y0 + rowH / 2, class: 'label', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, g);
      lab.textContent = r.label;
      if (r.value != null) {
        el('path', { d: barPath(m.l, by, x(r.value) - m.l, bh, 4, true), style: `fill:${colors ? colors[i] : 'var(--series-1)'}` }, g);
        const v = el('text', { x: x(r.value) + 8, y: y0 + rowH / 2, class: 'value', 'dominant-baseline': 'middle' }, g);
        v.textContent = fmt(r.value);
      }
      const hit = el('rect', { x: 0, y: y0, width: W, height: rowH, fill: 'transparent' }, g);
      hit.addEventListener('mouseenter', () => { g.classList.add('hover');
        showTip(tip, container, x(r.value || 0), by, `<b>${r.label}</b><span>${r.value == null ? 'n/a' : fmt(r.value)}</span>`); });
      hit.addEventListener('mouseleave', () => { g.classList.remove('hover'); tip.hidden = true; });
    });
    el('line', { x1: m.l, x2: m.l, y1: m.t, y2: H - m.b, class: 'axis' }, svg);
    if (target != null) {
      el('line', { x1: x(target), x2: x(target), y1: m.t, y2: H - m.b + 4, class: 'target' }, svg);
      const t = el('text', { x: x(target), y: H - 6, class: 'tick', 'text-anchor': 'middle' }, svg);
      t.textContent = targetLabel || `Target ${fmt(target)}`;
    }
  }

  NS.charts = { line, groupedBars, hBars };
})(window.HRKPI);
