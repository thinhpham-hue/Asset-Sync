// Quản lý font: tải Google Font hoặc font upload, đăng ký vào trình duyệt
// và tạo CSS @font-face (dạng data URL) để nhúng vào khung hình khi xuất file.

export const GOOGLE_FONTS = [
  'Be Vietnam Pro', 'Montserrat', 'Roboto', 'Inter', 'Open Sans', 'Noto Sans', 'Noto Serif',
  'Lexend', 'Nunito', 'Oswald', 'Playfair Display', 'Raleway', 'Barlow', 'Barlow Condensed',
  'Roboto Condensed', 'Source Sans 3', 'Merriweather', 'Lora', 'Josefin Sans', 'Quicksand',
];

const STYLE_WEIGHTS = [
  ['thin', 100], ['extralight', 200], ['ultralight', 200], ['light', 300], ['regular', 400],
  ['book', 400], ['normal', 400], ['medium', 500], ['semibold', 600], ['demibold', 600],
  ['extrabold', 800], ['ultrabold', 800], ['bold', 700], ['black', 900], ['heavy', 900],
];

export function guessWeight(style = '') {
  const s = style.toLowerCase().replace(/[\s_-]/g, '');
  for (const [k, w] of STYLE_WEIGHTS) if (s.includes(k)) return w;
  return 400;
}

export function guessItalic(style = '') {
  return /italic|oblique/i.test(style);
}

/** Cấu hình font mặc định cho một font trong file Lottie. */
export function defaultFontConfig(font) {
  const fam = GOOGLE_FONTS.find((g) => g.toLowerCase() === (font.fFamily || '').toLowerCase());
  return {
    source: 'google',
    family: fam || 'Be Vietnam Pro',
    weight: guessWeight(font.fStyle),
    italic: guessItalic(font.fStyle),
  };
}

const cache = new Map();

function blobToDataUrl(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

async function googleFaces(family, weight, italic) {
  const fam = family.trim().replace(/ /g, '+');
  const url = `https://fonts.googleapis.com/css2?family=${fam}:ital,wght@${italic ? 1 : 0},${weight}&display=block`;
  const css = await (await fetch(url)).text();
  const blocks = css.match(/@font-face\s*{[^}]*}/g) || [];
  if (!blocks.length) throw new Error(`Không tải được Google Font "${family}" (${weight})`);
  return Promise.all(blocks.map(async (b) => {
    const src = b.match(/url\(([^)]+)\)/)[1].replace(/['"]/g, '');
    const range = (b.match(/unicode-range:\s*([^;]+);/) || [])[1];
    const dataUrl = await blobToDataUrl(await (await fetch(src)).blob());
    return { dataUrl, unicodeRange: range };
  }));
}

/**
 * Đăng ký font dưới một tên bí danh (alias) duy nhất, với weight "normal",
 * để lottie-web dùng đúng font mà không bị trình duyệt tự làm đậm giả.
 * Trả về { alias, css } — css là @font-face nhúng sẵn để dùng khi xuất.
 */
export async function loadFont(alias, cfg) {
  const key = alias + JSON.stringify(cfg);
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    const faces = cfg.source === 'file'
      ? [{ dataUrl: cfg.dataUrl }]
      : await googleFaces(cfg.family, cfg.weight, cfg.italic);
    const css = faces.map((f) =>
      `@font-face{font-family:"${alias}";src:url(${f.dataUrl});font-weight:normal;font-style:normal;${f.unicodeRange ? `unicode-range:${f.unicodeRange};` : ''}}`,
    ).join('\n');
    await Promise.all(faces.map(async (f) => {
      const ff = new FontFace(alias, `url(${f.dataUrl})`, f.unicodeRange ? { unicodeRange: f.unicodeRange } : {});
      await ff.load();
      document.fonts.add(ff);
    }));
    return { alias, css };
  })();
  cache.set(key, p);
  try { return await p; } catch (e) { cache.delete(key); throw e; }
}

export async function fileToDataUrl(file) {
  return blobToDataUrl(file);
}
