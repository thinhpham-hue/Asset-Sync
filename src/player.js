// Phát template bằng lottie-web (SVG) và dựng lại hiệu ứng Glow bằng SVG filter.
import lottie from 'lottie-web';

const SVG_NS = 'http://www.w3.org/2000/svg';
let glowSeq = 0;

function allElements(elements, out = []) {
  (elements || []).forEach((el) => {
    if (!el) return;
    out.push(el);
    if (el.elements) allElements(el.elements, out);
  });
  return out;
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
}

function glowFilter(id, g) {
  const f = document.createElementNS(SVG_NS, 'filter');
  f.setAttribute('id', id);
  f.setAttribute('x', '-100%');
  f.setAttribute('y', '-100%');
  f.setAttribute('width', '300%');
  f.setAttribute('height', '300%');
  f.setAttribute('color-interpolation-filters', 'sRGB');
  const [r, gr, b] = hexToRgb(g.color);
  const k = Math.max(0, g.intensity);
  // Hai lớp blur: một lớp rộng (quầng sáng) + một lớp hẹp (lõi sáng), giống Glow của AE.
  f.innerHTML = `
    <feGaussianBlur in="SourceAlpha" stdDeviation="${g.radius / 2}" result="wide"/>
    <feGaussianBlur in="SourceAlpha" stdDeviation="${Math.max(0.5, g.radius / 7)}" result="core"/>
    <feMerge result="blurs"><feMergeNode in="wide"/><feMergeNode in="core"/></feMerge>
    <feColorMatrix in="blurs" type="matrix"
      values="0 0 0 0 ${r}  0 0 0 0 ${gr}  0 0 0 0 ${b}  0 0 0 ${k} 0" result="glow"/>
    <feMerge><feMergeNode in="glow"/><feMergeNode in="SourceGraphic"/></feMerge>`;
  return f;
}

/** Gắn Glow vào các layer theo tên layer (nm). */
export function applyGlows(anim, glows = {}) {
  const defs = anim.renderer.globalData.defs;
  allElements(anim.renderer.elements).forEach((el) => {
    const g = glows[el.data?.nm];
    if (!g || !g.enabled || !el.layerElement) return;
    const id = `lt-glow-${++glowSeq}`;
    defs.appendChild(glowFilter(id, g));
    const wrap = document.createElementNS(SVG_NS, 'g');
    wrap.setAttribute('filter', `url(#${id})`);
    while (el.layerElement.firstChild) wrap.appendChild(el.layerElement.firstChild);
    el.layerElement.appendChild(wrap);
  });
}

/** Tạo animation trong container, chờ DOM sẵn sàng rồi gắn Glow. */
export function mountAnimation(container, animationData, glows, { autoplay = true, loop = true } = {}) {
  return new Promise((resolve) => {
    const anim = lottie.loadAnimation({
      container,
      renderer: 'svg',
      loop,
      autoplay: false,
      animationData,
      rendererSettings: {
        preserveAspectRatio: 'xMidYMid meet',
        progressiveLoad: false,
        // Vùng filter rộng hơn layer để Drop Shadow / Blur không bị cắt.
        filterSize: { width: '300%', height: '300%', x: '-100%', y: '-100%' },
      },
    });
    anim.addEventListener('DOMLoaded', () => {
      applyGlows(anim, glows);
      if (autoplay) anim.play();
      else anim.goToAndStop(0, true);
      resolve(anim);
    });
  });
}
