// Xuất animation thành file nền trong suốt: PNG sequence (.zip), MOV ProRes 4444, WebM VP9 alpha.
// Toàn bộ chạy trong trình duyệt (ffmpeg.wasm), không cần server.
import JSZip from 'jszip';
import { mountAnimation } from './player.js';

function svgToImage(svgString) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không vẽ được khung hình SVG'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString);
  });
}

/**
 * Render toàn bộ khung hình thành PNG có kênh alpha.
 * @returns {Promise<{frames: Uint8Array[], fps: number, width: number, height: number}>}
 */
export async function renderFrames({ data, glows, fontCss, scale = 1, onProgress, signal }) {
  const width = Math.round(data.w * scale / 2) * 2;
  const height = Math.round(data.h * scale / 2) * 2;

  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-99999px;top:0;width:${data.w}px;height:${data.h}px;pointer-events:none;`;
  document.body.appendChild(host);
  const anim = await mountAnimation(host, data, glows, { autoplay: false, loop: false });

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const serializer = new XMLSerializer();
  const frames = [];
  const total = Math.round(data.op - data.ip);

  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
      anim.goToAndStop(i, true);
      const svg = host.querySelector('svg').cloneNode(true);
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svg.setAttribute('width', width);
      svg.setAttribute('height', height);
      svg.removeAttribute('style');
      const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      style.textContent = fontCss;
      svg.insertBefore(style, svg.firstChild);
      const img = await svgToImage(serializer.serializeToString(svg));
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      frames.push(new Uint8Array(await blob.arrayBuffer()));
      onProgress?.((i + 1) / total);
    }
  } finally {
    anim.destroy();
    host.remove();
  }
  return { frames, fps: data.fr, width, height };
}

export async function toPngZip({ frames }, baseName) {
  const zip = new JSZip();
  const dir = zip.folder(baseName);
  frames.forEach((f, i) => dir.file(`${baseName}_${String(i).padStart(5, '0')}.png`, f));
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}

let ffmpegPromise;
async function getFfmpeg() {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const [{ FFmpeg }, { default: coreURL }, { default: wasmURL }] = await Promise.all([
        import('@ffmpeg/ffmpeg'),
        import('@ffmpeg/core?url'),
        import('@ffmpeg/core/wasm?url'),
      ]);
      const ff = new FFmpeg();
      await ff.load({ coreURL, wasmURL });
      return ff;
    })();
    ffmpegPromise.catch(() => { ffmpegPromise = null; });
  }
  return ffmpegPromise;
}

const FORMATS = {
  mov: {
    ext: 'mov', mime: 'video/quicktime',
    args: ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16', '-vendor', 'apl0'],
  },
  webm: {
    ext: 'webm', mime: 'video/webm',
    // VP8 + alpha: mã hóa trong trình duyệt nhanh hơn VP9 nhiều; Chrome, OBS, vMix đều đọc được alpha.
    args: ['-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-b:v', '8M', '-auto-alt-ref', '0', '-deadline', 'realtime', '-cpu-used', '8', '-metadata:s:v:0', 'alpha_mode=1'],
  },
};

/** Ghép khung hình thành video có alpha bằng ffmpeg.wasm. */
export async function encodeVideo({ frames, fps }, format, { onProgress, onStage } = {}) {
  const fmt = FORMATS[format];
  onStage?.('Đang tải bộ mã hóa video (lần đầu ~30MB)…');
  const ff = await getFfmpeg();
  const progress = ({ progress }) => onProgress?.(Math.max(0, Math.min(1, progress)));
  ff.on('progress', progress);
  try {
    onStage?.('Đang ghi khung hình…');
    for (let i = 0; i < frames.length; i++) {
      await ff.writeFile(`f_${String(i).padStart(5, '0')}.png`, frames[i]);
    }
    onStage?.('Đang mã hóa video…');
    const out = `out.${fmt.ext}`;
    const code = await ff.exec(['-y', '-framerate', String(fps), '-i', 'f_%05d.png', ...fmt.args, out]);
    if (code !== 0) throw new Error(`ffmpeg lỗi (mã ${code})`);
    const bytes = await ff.readFile(out);
    await ff.deleteFile(out);
    return new Blob([bytes], { type: fmt.mime });
  } finally {
    ff.off('progress', progress);
    for (let i = 0; i < frames.length; i++) {
      await ff.deleteFile(`f_${String(i).padStart(5, '0')}.png`).catch(() => {});
    }
  }
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
