// The hero photograph: "Dülmen, Kirchspiel, Marienkapelle Visbeck, Lichteinfall des Fensters" (window light on a
// chapel floor) by Dietmar Rabich, CC BY-SA 4.0, via Wikimedia Commons. Graded to candlelight on blue-black. The word
// PRVC lies on the floor and is multiplied into it, so it only shows where the window light falls; the mullion
// shadows cross it. Dust drifts through the light. Planes move a little with scroll; static under reduced motion.
const P = { w: 3840, h: 2560, sizes: [1280, 2048, 3200] };
type View = [number, number, number, number];
const WIDE: View = [0, 260, 3840, 2080];
const NARROW: View = [900, 420, 2600, 2100];
const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrowQ = window.matchMedia('(max-width: 640px)');

function srcset(ext: string) {
  return P.sizes.map((s) => `/img/prvc-base-${s}.${ext} ${s}w`).join(', ');
}

export function mountScene(host: HTMLElement) {
  host.innerHTML = `
    <div class="sc-plane" data-depth="0.02"><div class="sc-img"><picture>
      <source type="image/avif" srcset="${srcset('avif')}" sizes="100vw">
      <source type="image/webp" srcset="${srcset('webp')}" sizes="100vw">
      <img src="/img/prvc-base-2048.webp" width="${P.w}" height="${P.h}" alt="" decoding="async" fetchpriority="high">
    </picture></div></div>
    <svg class="sc-plane sc-word" data-depth="0.02" aria-hidden="true"><text text-anchor="middle">PRVC</text></svg>
    <canvas class="sc-plane sc-fx" aria-hidden="true"></canvas>
    <div class="sc-grain" aria-hidden="true"></div>`;
  const imgBox = host.querySelector<HTMLElement>('.sc-img')!;
  const svg = host.querySelector<SVGSVGElement>('svg')!;
  const text = svg.querySelector('text')!;
  const canvas = host.querySelector<HTMLCanvasElement>('canvas')!;
  let v: View = WIDE;
  const layout = () => {
    v = narrowQ.matches ? NARROW : WIDE;
    const [vl, vt, vw, vh] = v;
    host.style.aspectRatio = `${vw} / ${vh}`;
    Object.assign(imgBox.style, { left: `${(-vl / vw) * 100}%`, top: `${(-vt / vh) * 100}%`, width: `${(P.w / vw) * 100}%`, height: `${(P.h / vh) * 100}%` });
    svg.setAttribute('viewBox', `${vl} ${vt} ${vw} ${vh}`);
    // the word lies along the floor, under the window's light
    const [x, y, size, rot] = narrowQ.matches ? [2330, 1640, 700, -7] : [2240, 1650, 1080, -7];
    text.setAttribute('x', String(x)); text.setAttribute('y', String(y));
    text.setAttribute('transform', `rotate(${rot} ${x} ${y}) skewX(-14)`);
    text.style.fontSize = `${size}px`;
  };
  layout();
  narrowQ.addEventListener('change', layout);

  // dust in the light: slow motes, brightest where they cross the window's beam
  const ctx = canvas.getContext('2d');
  let seed = 9;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const motes = Array.from({ length: 70 }, () => ({ x: rand() * P.w, y: rand() * P.h, r: 2 + rand() * 4, v: 0.3 + rand() * 0.8, ph: rand() * 6.28, a: 0.2 + rand() * 0.5 }));
  let raf = 0, visible = true;
  const draw = (sec: number) => {
    if (!ctx) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const [vl, vt, vw] = v, k = (w / vw) * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(k, 0, 0, k, -vl * k, -vt * k);
    ctx.globalCompositeOperation = 'lighter';
    for (const m of motes) {
      const y = (((m.y - sec * 22 * m.v) % P.h) + P.h) % P.h, x = m.x + Math.sin(sec * 0.4 * m.v + m.ph) * 30;
      const a = m.a * (0.6 + 0.4 * Math.sin(sec * 1.3 + m.ph)) * Math.sin((y / P.h) * Math.PI);
      const g = ctx.createRadialGradient(x, y, 0, x, y, m.r * 3);
      g.addColorStop(0, `rgba(255, 232, 196, ${(a * 0.5).toFixed(3)})`); g.addColorStop(1, 'rgba(255, 232, 196, 0)');
      ctx.fillStyle = g; ctx.fillRect(x - m.r * 3, y - m.r * 3, m.r * 6, m.r * 6);
    }
  };
  const frame = (now: number) => { raf = 0; draw(now / 1000); if (visible && !document.hidden) raf = requestAnimationFrame(frame); };
  const start = () => { if (!reduce() && !raf && visible && !document.hidden) raf = requestAnimationFrame(frame); };
  draw(2.4);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); }).observe(host);
  document.addEventListener('visibilitychange', start);
  start();

  // scroll depth: the floor and the word drift at slightly different speeds
  if (!reduce()) {
    const planes = [...host.querySelectorAll<HTMLElement | SVGElement>('[data-depth]')];
    let pending = 0;
    const update = () => {
      pending = 0;
      const r = host.getBoundingClientRect(), vh = window.innerHeight;
      const q = Math.min(1, Math.max(0, (vh - r.top) / (vh + r.height))) - 0.35;
      planes.forEach((p, i) => { p.style.transform = `translate3d(0, ${(-q * (i ? 0.035 : 0.02) * r.height * 2).toFixed(2)}px, 0)`; });
    };
    addEventListener('scroll', () => { if (!pending) pending = requestAnimationFrame(update); }, { passive: true });
    update();
  }
}
