// Shared by the static brand kits: places a photo's planes (base, the word, front planes) inside an element, in the
// photo's own pixel space, cover-fitted to the element.  kitPhoto(el, { img: (name) => url, w, h, view, layers, word })
function kitPhoto(el, o) {
  const W = el.clientWidth || innerWidth, H = el.clientHeight || innerHeight, [vl, vt, vw, vh] = o.view;
  const k = Math.max(W / vw, H / vh), ox = (W - vw * k) / 2, oy = (H - vh * k) / 2;
  const add = (name) => { const i = new Image(); i.src = o.img(name); Object.assign(i.style, { position: 'absolute', maxWidth: 'none', left: (-vl * k + ox) + 'px', top: (-vt * k + oy) + 'px', width: o.w * k + 'px', height: o.h * k + 'px' }); el.appendChild(i); return i; };
  const b = add(o.layers[0]);
  if (o.feather) { // fade the ground into the page colour where a wide crop runs past the photograph's edges
    const m = 'linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent), linear-gradient(0deg, transparent, #000 12%, #000 88%, transparent)';
    Object.assign(b.style, { webkitMaskImage: m, maskImage: m, webkitMaskComposite: 'source-in', maskComposite: 'intersect' });
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `${vl} ${vt} ${vw} ${vh}`); svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  Object.assign(svg.style, { position: 'absolute', inset: 0, width: '100%', height: '100%' });
  if (o.word) svg.innerHTML = `<text x="${o.word.x}" y="${o.word.y}" text-anchor="middle" style="font-size:${o.word.size}px"${o.word.transform ? ` transform="${o.word.transform}"` : ''}>${o.word.t}</text>`;
  el.appendChild(svg);
  o.layers.slice(1).forEach(add);
  return svg;
}
