// Phân tích file Lottie (Bodymovin) thành template, và dựng lại dữ liệu
// animation từ template + nội dung text người dùng nhập.
import { defaultFontConfig, loadFont } from './fonts.js';

// Effect mà lottie-web (SVG) render được, theo mã "ty" của Bodymovin.
const SUPPORTED_EFFECTS = {
  20: 'Tint', 21: 'Fill', 22: 'Stroke', 23: 'Tritone', 24: 'Levels', 25: 'Drop Shadow',
  28: 'Set Matte', 29: 'Gaussian Blur', 35: 'Transform',
};
const GLOW_MN = 'ADBE Glo2';

/** Duyệt mọi layer, kể cả trong precomp. */
function eachLayer(data, fn) {
  const visit = (layers, path) => layers?.forEach((l, i) => fn(l, `${path}[${i}]`));
  visit(data.layers, 'layers');
  data.assets?.forEach((a, ai) => visit(a.layers, `assets[${ai}].layers`));
}

const fieldKey = (nm) => nm.trim().slice(1).trim();
const isFieldLayer = (l) => l.ty === 5 && /^#/.test(l.nm || '') && !/^#bg-/i.test(l.nm);
const isBgLayer = (l) => /^#bg-/i.test(l.nm || '');

function textDoc(layer) {
  return layer.t.d.k[0].s;
}

function readEffectValue(group, names) {
  const p = group.ef?.find((e) => names.some((n) => (e.nm || '').toLowerCase() === n || (e.mn || '').endsWith(n)));
  if (!p) return undefined;
  const k = p.v?.k;
  if (p.v?.a === 1 && Array.isArray(k)) return k[0].s; // lấy keyframe đầu nếu có animate
  return k;
}

function readGlow(effect) {
  const radius = readEffectValue(effect, ['glow radius', '-0003']);
  const intensity = readEffectValue(effect, ['glow intensity', '-0004']);
  const color = readEffectValue(effect, ['color a', '-0010']);
  const num = (v, d) => (Array.isArray(v) ? v[0] : v) ?? d;
  const c = Array.isArray(color) ? color : [1, 1, 1, 1];
  return {
    enabled: true,
    radius: num(radius, 20),
    intensity: num(intensity, 1),
    color: rgbToHex(c),
  };
}

export function rgbToHex([r, g, b]) {
  const h = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Phân tích file Lottie vừa upload → mô tả template (field, font, glow, cảnh báo). */
export function analyzeLottie(data) {
  if (!data || !Array.isArray(data.layers) || !data.w || !data.h) {
    throw new Error('File không phải Lottie JSON hợp lệ (thiếu layers / w / h).');
  }
  const fields = [];
  const glows = {};
  const warnings = [];
  const bgLayers = [];
  const unsupported = new Set();
  const layerNames = [];
  let hasExpressions = false;

  eachLayer(data, (l) => {
    if (l.nm && !layerNames.includes(l.nm)) layerNames.push(l.nm);
    if (isFieldLayer(l)) {
      const key = fieldKey(l.nm);
      if (!fields.find((f) => f.key === key)) {
        const d = textDoc(l);
        fields.push({
          key,
          label: key.charAt(0).toUpperCase() + key.slice(1),
          defaultValue: (d.t || '').replace(/\r/g, '\n'),
          maxChars: 0,
          multiline: /\r/.test(d.t || ''),
          font: d.f,
          size: d.s,
        });
      }
    }
    if (isBgLayer(l)) bgLayers.push(l.nm.slice(4));
    l.ef?.forEach((e) => {
      if (e.mn === GLOW_MN || /glow/i.test(e.nm || '')) {
        glows[l.nm] = readGlow(e);
      } else if (!SUPPORTED_EFFECTS[e.ty]) {
        unsupported.add(e.nm || e.mn || `ty ${e.ty}`);
      }
    });
    if (JSON.stringify(l.ks || {}).includes('"x":"')) hasExpressions = true;
  });

  if (!fields.length) {
    warnings.push('Không tìm thấy layer text nào có tên bắt đầu bằng "#". Hãy đặt tên layer, ví dụ #name, #title.');
  }
  if (data.chars?.length) {
    warnings.push('File được xuất ở chế độ Glyphs (chữ thành hình vẽ) — text sẽ KHÔNG sửa được. Hãy xuất lại với tùy chọn Glyphs tắt.');
  }
  if (unsupported.size) {
    warnings.push(`Các effect sau không chạy trên web và sẽ bị bỏ qua: ${[...unsupported].join(', ')}.`);
  }
  if (hasExpressions) {
    warnings.push('File có expression — lottie-web chỉ hỗ trợ một phần, hãy kiểm tra kỹ bản xem trước.');
  }
  const missingBg = bgLayers.filter((k) => !fields.find((f) => f.key === k));
  if (missingBg.length) warnings.push(`Layer nền không khớp field nào: ${missingBg.map((k) => '#bg-' + k).join(', ')}.`);

  const fonts = (data.fonts?.list || []).map((f) => ({
    fName: f.fName, fFamily: f.fFamily, fStyle: f.fStyle, config: defaultFontConfig(f),
  }));

  return {
    name: data.nm || 'Lower third',
    width: data.w, height: data.h, fps: data.fr,
    duration: (data.op - data.ip) / data.fr,
    fields, glows, fonts, warnings, layerNames,
    autoWidth: bgLayers.filter((k) => fields.find((f) => f.key === k)),
  };
}

/** Nạp toàn bộ font của template, trả về map fName → { alias, css }. */
export async function loadTemplateFonts(tpl) {
  const out = {};
  await Promise.all(tpl.fonts.map(async (f, i) => {
    out[f.fName] = await loadFont(`LT-${tpl.id}-${i}`, f.config);
  }));
  return out;
}

const measureCtx = document.createElement('canvas').getContext('2d');
function measureText(text, family, size, tracking) {
  measureCtx.font = `${size}px "${family}"`;
  const lines = text.split(/\r|\n/);
  return Math.max(...lines.map((ln) => measureCtx.measureText(ln).width + (tracking / 1000) * size * Math.max(0, [...ln].length - 1)));
}

function findRect(items) {
  for (const it of items || []) {
    if (it.ty === 'rc') return it;
    if (it.ty === 'gr') {
      const r = findRect(it.it);
      if (r) return r;
    }
  }
  return null;
}

/**
 * Dựng dữ liệu animation cuối cùng: thay text, đổi font sang alias đã nạp,
 * kéo giãn thanh nền #bg-<field> theo độ dài chữ, gỡ Glow (website tự vẽ lại).
 */
export function buildAnimationData(tpl, values, fontMap) {
  const data = structuredClone(tpl.data);

  if (data.fonts?.list) {
    data.fonts.list.forEach((f) => {
      const fm = fontMap[f.fName];
      if (!fm) return;
      f.fFamily = fm.alias;
      f.fStyle = 'Regular';
      f.fWeight = 'normal';
      f.origin = 0;
      delete f.fPath;
      delete f.fOrigin;
      delete f.fClass;
    });
  }

  const deltas = {};
  eachLayer(data, (l) => {
    if (isFieldLayer(l)) {
      const key = fieldKey(l.nm);
      if (!(key in values)) return;
      const newText = String(values[key] ?? '').replace(/\n/g, '\r');
      const d0 = textDoc(l);
      const family = fontMap[d0.f]?.alias || 'sans-serif';
      const oldW = measureText(d0.t || '', family, d0.s, d0.tr || 0);
      const newW = measureText(newText, family, d0.s, d0.tr || 0);
      deltas[key] = { delta: newW - oldW, justify: d0.j || 0 };
      l.t.d.k.forEach((k) => { k.s.t = newText; });
    }
    if (l.ef) l.ef = l.ef.filter((e) => !(e.mn === GLOW_MN || /glow/i.test(e.nm || '')));
  });

  eachLayer(data, (l) => {
    if (!isBgLayer(l)) return;
    const info = deltas[l.nm.slice(4)];
    if (!info || Math.abs(info.delta) < 0.5) return;
    const rc = findRect(l.shapes);
    if (!rc) return;
    const shift = info.justify === 1 ? -info.delta / 2 : info.justify === 2 ? 0 : info.delta / 2;
    if (rc.s.a === 0) {
      rc.s.k[0] = Math.max(0, rc.s.k[0] + info.delta);
    } else {
      rc.s.k.forEach((k) => { if (k.s) k.s[0] = Math.max(0, k.s[0] + info.delta); });
    }
    if (rc.p.a === 0) rc.p.k[0] += shift;
    else rc.p.k.forEach((k) => { if (k.s) k.s[0] += shift; });
  });

  return data;
}

/** CSS @font-face nhúng dùng khi xuất khung hình. */
export function fontCss(fontMap) {
  return Object.values(fontMap).map((f) => f.css).join('\n');
}
