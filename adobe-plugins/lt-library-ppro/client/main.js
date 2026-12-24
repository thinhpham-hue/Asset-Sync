// LT Library — panel trong Premiere Pro cho editor.
// Duyệt thư viện template (MOGRT do team animation đăng từ AE), điền text, chèn vào timeline.
/* global LT */
const { h, toast, callHost, store } = LT;
const app = document.getElementById('app');

const hostReady = LT.initHost(['json.jsx', 'library.jsx']);
hostReady.catch((e) => toast(e.message, 'error'));

const state = {
  tab: 'library',
  libDir: store.get('libDir', ''),
  templates: [],
  search: '',
  show: store.get('show', '*'),
  collapsed: store.get('collapsed', {}),   // show → true nếu đang thu gọn
  selectedId: null,
  values: {},          // giá trị đang nhập cho template đang chọn
  ghost: store.get('ghost', true),   // hiện mờ ảnh mẫu của template trong ô canh ảnh
  photos: {},          // nhãn → { path, img, zoom, x, y, dirty } ảnh đang canh cho template có ảnh
  track: 'auto',
  seq: null,
  busy: false,
  // clip lower third đang chọn trên timeline (sửa ngay trong tab Thư viện)
  clip: null,
  clipValues: {},
  // tab Hàng loạt
  batch: { templateId: null, text: '', mode: 'sequence', gap: 1 },
};

let lastShown = '';   // tab|template đã cuộn tới trong khung thư viện

const nfc = (s) => String(s ?? '').normalize('NFC');
const len = (s) => [...nfc(s)].length;
const toHost = (s) => nfc(s).replace(/\r?\n/g, '\r');

/**
 * Thứ tự trường luôn là tên người → chức danh → đơn vị → còn lại, dù layer trong AE xếp thế nào.
 * Quyết định thứ tự ô nhập và dòng nào trong danh sách hàng loạt vào trường nào.
 */
function orderFields(fields) {
  const rank = (label) => {
    const l = String(label || '').normalize('NFC').toLowerCase();
    if (/company|organi[sz]ation|affiliation|đơn vị|công ty/.test(l)) return 2;
    if (/title|role|position|chức/.test(l)) return 1;
    if (/name|kol|speaker|tên/.test(l)) return 0;
    return 3;
  };
  return fields.map((f, i) => [rank(f.label), i, f]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

function loadTemplates() {
  // Không truy cập được thư mục (thường do Google Drive bị đăng xuất) → giữ lựa chọn hiện tại, chờ có lại.
  state.lost = !!state.libDir && !LT.fs.existsSync(state.libDir);
  try { state.templates = LT.listTemplates(state.libDir); } catch (e) { state.templates = []; state.lost = true; }
  // Template đăng trước khi có chỉ số trên (richVersion < 2): expression không hiểu ^…^.
  state.templates.forEach((t) => (t.fields || []).forEach((f) => { f.sup = (t.richVersion || 1) >= 2; }));
  state.templates.forEach((t) => { t.fields = orderFields(t.fields || []); });
  if (!state.lost && state.selectedId && !state.templates.find((t) => tkey(t) === state.selectedId)) state.selectedId = null;
}

async function refreshSeq() {
  try { state.seq = await callHost('lt_seqInfo'); } catch (e) { state.seq = null; }
}

const tkey = (t) => `${t.show}/${t.id}`;
const current = () => state.templates.find((t) => tkey(t) === state.selectedId);

function selectTemplate(t) {
  state.selectedId = tkey(t);
  const saved = store.get('values.' + tkey(t), null);
  // Đang có clip chọn trên timeline → khung hiện sẵn chữ của clip đó.
  state.values = state.clip ? clipValuesFor(t)
    : Object.fromEntries(t.fields.map((f) => [f.label, saved?.[f.label] ?? f.defaultValue ?? '']));
  render();
}

/** Tách chuỗi có **đậm** / *nghiêng* / ^chỉ số trên^ thành các đoạn — giống hệt expression trong template. */
function parseRich(raw, supOn = true) {
  const segs = [];
  let b = false, it = false, sup = false, cur = '';
  const push = () => { if (cur) segs.push({ text: cur, b, i: it, sup }); cur = ''; };
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\' && (raw[i + 1] === '*' || (supOn && raw[i + 1] === '^'))) { cur += raw[i + 1]; i++; continue; }
    if (c === '^' && supOn) { push(); sup = !sup; continue; }
    if (c === '*') {
      let n = 1;
      while (n < 3 && raw[i + n] === '*') n++;
      push();
      if (n === 3) { b = !b; it = !it; } else if (n === 2) b = !b; else it = !it;
      i += n - 1;
      continue;
    }
    cur += c;
  }
  push();
  return segs;
}

const cleanText = (f, v) => (f.richText ? parseRich(nfc(v), f.sup !== false).map((s) => s.text).join('') : nfc(v));
const fieldLen = (f, v) => [...cleanText(f, v)].length;

function overLimit(tpl, values) {
  return tpl.fields.find((f) => f.maxChars && fieldLen(f, values[f.label]) > f.maxChars);
}

/** Bọc phần chữ đang bôi đen bằng dấu (**, * hoặc ^). */
function wrapSelection(input, mark) {
  const { selectionStart: a, selectionEnd: b, value } = input;
  if (a === b) { toast('Bôi đen chữ cần định dạng trước'); return; }
  input.value = value.slice(0, a) + mark + value.slice(a, b) + mark + value.slice(b);
  input.setSelectionRange(a + mark.length, b + mark.length);
  input.focus();
  input.dispatchEvent(new Event('input'));
}

/** Chữ mặc định của từng trường — để tìm đúng control khi tên control trong MOGRT khác nhãn. */
function hostDefaults(tpl) {
  return Object.fromEntries(tpl.fields.map((f) => [f.control || f.label, toHost(f.defaultValue || '')]));
}

function hostValues(tpl, values) {
  // Tìm trường theo tên control thật trong MOGRT (nếu khác nhãn), giá trị vẫn lấy theo nhãn.
  return Object.fromEntries(tpl.fields.map((f) => [f.control || f.label, toHost(values[f.label])]));
}

/* ---------- Ảnh trong template (intro…) ---------- */
/** Tên riêng cho mỗi bản có ảnh: "<tên template> v<bản> p-<mã>". Trùng tên thì Premiere hiện lại ảnh cũ. */
const safeName = (s) => nfc(s).replace(/[\\/:*?"<>|]/g, '-');
const PHOTO_NAME = /^(.*) v(\d+) p-([0-9a-f]{8})$/;

/** Vẽ ảnh vào canvas đúng khung template. x, y: độ lệch tâm theo tỉ lệ khung; zoom 1 = vừa phủ kín khung. */
function drawPhoto(canvas, spec, p) {
  const W = canvas.width = spec.width, H = canvas.height = spec.height;
  const g = canvas.getContext('2d');
  if (/\.jpe?g$/i.test(spec.entry)) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }
  if (!p?.img) return;
  const iw = p.img.naturalWidth, ih = p.img.naturalHeight;
  const s = Math.max(W / iw, H / ih) * p.zoom;
  // Khung PNG: đặt ảnh tự do, chỉ giữ lại ít nhất 10% khung còn ảnh. Khung JPG không có nền trong suốt → không cho hở mép.
  const jpg = /\.jpe?g$/i.test(spec.entry);
  const mx = jpg ? Math.abs(iw * s - W) / 2 / W : (iw * s + W) / 2 / W - 0.1;
  const my = jpg ? Math.abs(ih * s - H) / 2 / H : (ih * s + H) / 2 / H - 0.1;
  p.x = Math.max(-mx, Math.min(mx, p.x)); p.y = Math.max(-my, Math.min(my, p.y));
  g.imageSmoothingQuality = 'high';
  g.drawImage(p.img, W / 2 + p.x * W - iw * s / 2, H / 2 + p.y * H - ih * s / 2, iw * s, ih * s);
}

/** Đọc ảnh từ đĩa (qua Blob để canvas xuất được). */
async function loadImage(file) {
  const url = URL.createObjectURL(new Blob([LT.fs.readFileSync(file)]));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch (e) { throw new Error('Không mở được ảnh này. Hãy dùng file PNG hoặc JPG.'); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 10000); }
}

async function choosePhoto(label) {
  const file = LT.pickImage('Chọn ảnh');
  if (!file) return;
  try {
    state.photos[label] = { path: file, img: await loadImage(file), zoom: 1, x: 0, y: 0, dirty: true };
    render();
  } catch (e) { toast(e.message, 'error'); }
}

/** Clip có ảnh do panel này tạo: mở lại ảnh và cách canh đã lưu (nếu file ảnh còn trên máy). */
async function restorePhotos(clip) {
  const tag = PHOTO_NAME.exec(clip?.mogrtName || '')?.[3];
  const saved = tag && store.get('photos', {})[tag];
  const out = {};
  for (const [label, p] of Object.entries(saved || {})) {
    try { out[label] = { ...p, img: await loadImage(p.path), dirty: false }; } catch (e) { /* ảnh đã bị chuyển đi */ }
  }
  return out;
}

const photosDirty = (t) => (t.photos || []).some((s) => state.photos[s.label]?.dirty);
const photosMissing = (t) => (t.photos || []).filter((s) => !state.photos[s.label]?.img).map((s) => s.label);

/** Ảnh đã canh của template: { photos: [{ entry, data }], tag, name }. */
async function renderPhotos(t) {
  const B = require('buffer').Buffer;
  const photos = [];
  for (const spec of t.photos) {
    const c = document.createElement('canvas');
    drawPhoto(c, spec, state.photos[spec.label]);
    const blob = await new Promise((r) => c.toBlob(r, /\.jpe?g$/i.test(spec.entry) ? 'image/jpeg' : 'image/png', 0.95));
    photos.push({ entry: spec.entry, data: B.from(await blob.arrayBuffer()) });
  }
  const tag = require('crypto').randomBytes(4).toString('hex');
  return { photos, tag, name: `${safeName(t.name)} v${t.version} p-${tag}` };
}

/** Nhớ ảnh gốc và cách canh của mã này, để chọn lại clip là canh tiếp được. */
function rememberPhotos(t, tag) {
  const all = Object.entries(store.get('photos', {})).slice(-199);
  all.push([tag, Object.fromEntries(t.photos.map((s) => { const p = state.photos[s.label]; return [s.label, { path: p.path, zoom: p.zoom, x: p.x, y: p.y }]; }))]);
  store.set('photos', Object.fromEntries(all));
}

/** Đường dẫn MOGRT để chèn: template có ảnh thì đóng gói một bản riêng chứa ảnh đã canh. */
async function mogrtFor(t) {
  if (!t.photos?.length) return t.mogrtPath;
  const { fs, path } = LT;
  const { photos, tag, name } = await renderPhotos(t);
  const dir = path.join(require('os').tmpdir(), 'lt-library-photo');
  fs.mkdirSync(dir, { recursive: true });
  // Premiere chép MOGRT vào thư mục project lúc chèn → file tạm cũ hơn 1 giờ không còn cần.
  fs.readdirSync(dir).forEach((f) => { try { const q = path.join(dir, f); if (Date.now() - fs.statSync(q).mtimeMs > 3600e3) fs.unlinkSync(q); } catch (e) { /* đang dùng */ } });
  const file = LT.mogrtWithPhotos(t.mogrtPath, photos, name, path.join(dir, tag + '.mogrt'));
  rememberPhotos(t, tag);
  return file;
}

/**
 * Dọn file ảnh cũ của một clip. Giữ bản đang dùng và bản mà một project đã lưu còn trỏ tới (kể cả Auto-Save,
 * bản Save As cùng thư mục): đóng Premiere không lưu vẫn còn hình. Ctrl+Z của Premiere không hoàn tác việc đổi file.
 */
function prunePhotoFiles(dir, project, now) {
  const { fs, path } = LT;
  const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };
  const saves = [];
  const base = path.dirname(project);
  for (const d of [base, path.join(base, 'Adobe Premiere Pro Auto-Save')]) {
    try { fs.readdirSync(d).forEach((f) => { if (/\.prproj$/i.test(f)) saves.push(mtime(path.join(d, f))); }); } catch (e) { /* chưa có Auto-Save */ }
  }
  const files = fs.readdirSync(dir).filter((f) => / p-[0-9a-f]{8}\.aegraphic$/.test(f))
    .map((f) => ({ f: path.join(dir, f), t: mtime(path.join(dir, f)) })).sort((a, b) => a.t - b.t);
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const slack = 5000;
  files.forEach((x, i) => {
    if (same(x.f, now)) return;
    const until = files[i + 1] ? files[i + 1].t : Infinity;
    if (saves.some((s) => s >= x.t - slack && s <= until + slack)) return;
    try { fs.unlinkSync(x.f); } catch (e) { /* Premiere còn giữ, lần sau dọn */ }
  });
}

/** Đổi ảnh ngay trên file của clip đang chọn. Trả về null nếu phải dùng cách chèn thay clip. */
async function swapPhotoInPlace(t) {
  const { fs, path } = LT;
  const target = await callHost('lt_photoTarget');
  // Clip chép ra nhiều chỗ dùng chung một file: đổi file là đổi ảnh của tất cả → chèn bản riêng cho clip này.
  if (target.shared || !/\.aegraphic$/i.test(target.file) || !fs.existsSync(target.file)) return null;
  const { photos, tag, name } = await renderPhotos(t);
  const dir = path.dirname(target.file), file = path.join(dir, name + '.aegraphic');
  LT.aegraphicWithPhotos(target.file, photos, file);
  let r;
  try { r = await callHost('lt_swapPhoto', { nodeId: target.nodeId, file, values: hostValues(t, state.values), defaults: hostDefaults(t) }); }
  catch (e) { try { fs.unlinkSync(file); } catch (e2) { /* để lần dọn sau */ } throw e; }
  if (!r.ok) { try { fs.unlinkSync(file); } catch (e) { /* để lần dọn sau */ } return null; }
  rememberPhotos(t, tag);
  try { prunePhotoFiles(dir, target.project, file); } catch (e) { /* dọn file không được thì thôi */ }
  return r;
}

/** Ảnh mẫu của template, thu nhỏ để hiện mờ (chỉ trong panel, không xuất ra clip). Nhớ lại theo từng phiên bản. */
const ghosts = new Map();
function ghostUrl(t, spec) {
  const key = [tkey(t), t.version, spec.entry].join('|');
  if (!ghosts.has(key)) {
    ghosts.set(key, (async () => {
      const url = URL.createObjectURL(new Blob([await LT.mogrtPhoto(t.mogrtPath, spec.entry)]));
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const c = document.createElement('canvas');
        const k = Math.min(1, 500 / Math.max(spec.width, spec.height));
        c.width = Math.round(spec.width * k); c.height = Math.round(spec.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/png');
      } finally { URL.revokeObjectURL(url); }
    })().catch(() => { ghosts.delete(key); return ''; }));   // không đọc được thì thôi, vẫn canh ảnh bình thường
  }
  return ghosts.get(key);
}

/** Ô chọn ảnh + canh ảnh: kéo để di chuyển, thanh trượt hoặc lăn chuột để phóng. */
function photoInputs(t) {
  return (t.photos || []).map((spec) => {
    const p = state.photos[spec.label];
    const canvas = h('canvas', { class: 'photo-canvas' + (p ? '' : ' empty'), title: p ? 'Kéo để canh ảnh, lăn chuột để phóng' : 'Bấm để chọn ảnh' });
    drawPhoto(canvas, spec, p);
    const ghost = h('img', { class: 'photo-ghost', alt: '' });
    const showGhost = () => {
      ghost.hidden = true;
      if (state.ghost) ghostUrl(t, spec).then((u) => { if (u && state.ghost) { ghost.src = u; ghost.hidden = false; } });
    };
    showGhost();
    let slider = null, position = null;
    if (p) {
      const k = [spec.width / p.img.naturalWidth, spec.height / p.img.naturalHeight];
      const min = Math.min(...k) / Math.max(...k);
      const wasDirty = photosDirty(t);
      const px = { x: spec.width, y: spec.height }, inputs = {};
      // Ô đang gõ thì không ghi đè số người dùng đang nhập.
      const showPos = (typing) => Object.keys(inputs).forEach((a) => { if (a !== typing) inputs[a].value = Math.round(p[a] * px[a]); });
      const changed = (typing) => { p.dirty = true; drawPhoto(canvas, spec, p); showPos(typing); };
      const settle = () => { if (!wasDirty && p.dirty) render(); };   // nút Cập nhật đổi sang "với ảnh mới"
      slider = h('input', { type: 'range', min, max: 4, step: 0.01, value: p.zoom, title: 'Phóng ảnh',
        onInput: (e) => { p.zoom = +e.target.value; changed(); }, onChange: settle });
      const posInput = (a) => (inputs[a] = h('input', { type: 'number', step: 10, value: Math.round(p[a] * px[a]),
        title: a === 'x' ? 'Số dương: sang phải, số âm: sang trái (pixel)' : 'Số dương: xuống dưới, số âm: lên trên (pixel)',
        onInput: (e) => { const n = parseFloat(e.target.value); if (Number.isFinite(n)) { p[a] = n / px[a]; changed(a); } },
        onChange: (e) => { e.target.value = Math.round(p[a] * px[a]); settle(); } }));
      position = h('div', { class: 'photo-pos' }, h('span', { class: 'muted small' }, 'Vị trí'),
        h('label', {}, 'X', posInput('x')), h('label', {}, 'Y', posInput('y')),
        h('button', { title: 'Đưa ảnh về giữa khung', onClick: () => { p.x = 0; p.y = 0; changed(); settle(); } }, 'Về giữa'));
      canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        let lx = e.clientX, ly = e.clientY;
        const box = canvas.getBoundingClientRect();
        // Khung hiển thị giữ tỉ lệ (object-fit: contain) → đổi pixel màn hình sang tỉ lệ khung.
        const s = Math.min(box.width / spec.width, box.height / spec.height);
        const move = (m) => {
          p.x += (m.clientX - lx) / (spec.width * s); p.y += (m.clientY - ly) / (spec.height * s);
          lx = m.clientX; ly = m.clientY; changed();
        };
        const up = () => { canvas.removeEventListener('pointermove', move); settle(); };
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', up, { once: true });
        canvas.addEventListener('pointercancel', up, { once: true });
      });
      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        p.zoom = Math.max(min, Math.min(4, p.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06)));
        slider.value = p.zoom; changed();
      }, { passive: false });
    } else canvas.addEventListener('click', () => choosePhoto(spec.label));
    const keep = !p && state.clip && matchClip() && tkey(matchClip().t) === tkey(t);
    return h('div', { class: 'field' }, h('span', {}, spec.label, h('span', { class: 'counter' }, `${spec.width}×${spec.height}`)),
      h('div', { class: 'photo-row' }, h('div', { class: 'photo-frame' }, canvas, ghost),
        h('div', { class: 'photo-side' },
          h('button', { onClick: () => choosePhoto(spec.label) }, p ? 'Đổi ảnh…' : 'Chọn ảnh…'),
          slider, position,
          h('label', { class: 'photo-toggle small', title: 'Ảnh mẫu của team animation, chỉ hiện trong panel' },
            h('input', { type: 'checkbox', checked: state.ghost, onChange: (e) => { state.ghost = e.target.checked; store.set('ghost', state.ghost); showGhost(); } }), 'Hiện mờ ảnh mẫu'),
          p ? h('div', { class: 'muted small ellipsis', title: p.path }, LT.path.basename(p.path)) : null,
          h('div', { class: 'muted small' }, p ? 'Kéo ảnh hoặc nhập X, Y để đổi vị trí.' : keep ? 'Clip đang giữ ảnh hiện tại. Chọn ảnh nếu muốn đổi.' : 'Dùng file PNG hoặc JPG.'))));
  });
}

function needPhotos(t) {
  const miss = photosMissing(t);
  if (miss.length) toast(`Chưa chọn ảnh: ${miss.join(', ')}`, 'error');
  return miss.length > 0;
}

async function insert() {
  const t = current();
  if (!t) return;
  const over = overLimit(t, state.values);
  if (over) return toast(`"${over.label}" vượt quá ${over.maxChars} ký tự`, 'error');
  if (needPhotos(t)) return;
  state.busy = true; render();
  try {
    const firstVal = nfc(state.values[t.fields[0]?.label] || '').split('\n')[0];
    const r = await callHost('lt_insert', {
      mogrtPath: await mogrtFor(t), values: hostValues(t, state.values), defaults: hostDefaults(t), duration: t.duration,
      track: state.track, clipName: firstVal ? `LT · ${firstVal}` : null,
    });
    store.set('values.' + tkey(t), state.values);
    toast(r.missing.length ? `Đã chèn ở V${r.track}, nhưng không tìm thấy trường: ${r.missing.join(', ')}` : `Đã chèn lower third ở V${r.track}`,
      r.missing.length ? 'error' : 'success');
  } catch (e) { toast(e.message, 'error'); }
  state.busy = false;
  await refreshSeq();
  render();
}

/* ---------- Tab: thư viện ---------- */
// Giữ lại thẻ <img> giữa các lần vẽ lại: không phải tải và giải mã lại ảnh mỗi lần bấm chọn template.
const thumbCache = new Map();
function thumbImg(url) {
  let img = thumbCache.get(url);
  if (!img) {
    img = h('img', { class: 'thumb', src: url, onError: (e) => { e.target.replaceWith(h('div', { class: 'thumb' })); } });
    thumbCache.set(url, img);
  }
  return img;
}
/**
 * Khung thư viện dùng chung cho tab Thư viện và Hàng loạt: lọc show, tìm kiếm, các show thu gọn được, thumbnail.
 * Danh sách cuộn riêng trong khung nên phần nhập chữ bên dưới luôn ở gần.
 */
function libraryBox(selectedKey, onPick) {
  const shows = [...new Set(state.templates.map((t) => t.show))]
    .sort((a, b) => (a === LT.NO_SHOW) - (b === LT.NO_SHOW) || a.localeCompare(b));
  if (state.show !== '*' && !shows.includes(state.show)) state.show = '*';
  const inShow = LT.filterTemplates(state.templates, { show: state.show, query: '' });
  const list = LT.filterTemplates(inShow, { query: state.search });
  const groups = shows.map((sh) => [sh, list.filter((t) => t.show === sh)]).filter(([, g]) => g.length);
  // Đang tìm kiếm hoặc đã lọc một show thì luôn mở.
  const forceOpen = !!state.search.trim() || state.show !== '*';
  const allOpen = groups.every(([sh]) => !state.collapsed[sh]);
  const saveCollapsed = () => { store.set('collapsed', state.collapsed); render(); };

  const card = (t) => h('div', { class: 'tpl' + (tkey(t) === selectedKey ? ' on' : ''), onClick: () => onPick(t) },
    t.thumbUrl ? thumbImg(t.thumbUrl) : h('div', { class: 'thumb' }),
    h('div', { class: 'meta' },
      h('div', { class: 'name ellipsis', title: t.name }, t.name),
      h('div', { class: 'muted small ellipsis' }, `${t.duration.toFixed(1)}s · v${t.version}`)));

  return h('div', { class: 'lib-box' },
    h('div', { class: 'lib-bar' },
      h('div', { class: 'row' },
        h('select', { class: 'grow', onChange: (e) => { state.show = e.target.value; store.set('show', state.show); render(); } },
          h('option', { value: '*', selected: state.show === '*' }, `Tất cả show (${state.templates.length})`),
          shows.map((sh) => h('option', { value: sh, selected: sh === state.show }, `${LT.showLabel(sh)} (${state.templates.filter((t) => t.show === sh).length})`))),
        h('button', { class: 'icon', disabled: forceOpen || !groups.length, title: allOpen ? 'Thu gọn tất cả show' : 'Mở tất cả show', onClick: () => {
          groups.forEach(([sh]) => { state.collapsed[sh] = allOpen; });
          saveCollapsed();
        } }, allOpen ? '▸ Thu gọn' : '▾ Mở hết')),
      h('div', { class: 'row' },
        h('input', { class: 'grow', placeholder: 'Tìm theo tên, show…', value: state.search,
          onInput: (e) => { state.search = e.target.value; renderKeepFocus(e.target); } }),
        h('button', { class: 'icon', title: 'Tải lại thư viện', onClick: () => { loadTemplates(); refreshSeq().then(render); } }, '↻'))),
    h('div', { class: 'lib-scroll' },
      groups.length ? h('div', { class: 'tree' }, groups.map(([sh, group]) => {
        const open = forceOpen || !state.collapsed[sh];
        return h('div', { class: 'show-box' + (open ? '' : ' closed') },
          h('div', { class: 'show-box-head', onClick: () => { if (forceOpen) return; state.collapsed[sh] = open; saveCollapsed(); } },
            h('span', { class: 'caret' }, open ? '▾' : '▸'),
            h('span', { class: 'grow ellipsis' }, LT.showLabel(sh)),
            h('span', { class: 'muted small' }, String(group.length))),
          open ? h('div', { class: 'grid' }, group.map(card)) : null);
      })) : h('div', { class: 'empty' }, state.templates.length ? 'Không có template phù hợp.'
        : 'Thư viện chưa có template. Team animation đăng từ panel LT Publisher trong After Effects.')));
}

function lostNotice() {
  return h('div', { class: 'notice warn' },
    h('div', { style: 'font-weight:600' }, 'Không truy cập được thư viện'),
    h('div', { style: 'word-break:break-all' }, state.libDir),
    h('div', {}, 'Có thể Google Drive đã bị đăng xuất hoặc chưa chạy. Mở Google Drive và đăng nhập lại, panel sẽ tự kết nối, kể cả khi chữ ổ đĩa thay đổi.'),
    h('div', {}, 'Lower third đã chèn vẫn dùng và sửa chữ được bình thường.'),
    h('button', { style: 'margin-top:6px', onClick: () => { loadTemplates(); render(); } }, 'Thử lại'));
}

function viewLibrary() {
  if (!state.libDir) {
    return [clipCard(), h('div', { class: 'empty' }, h('p', {}, 'Chưa chọn thư mục thư viện.'), h('button', { class: 'primary', onClick: pickLib }, 'Chọn thư mục thư viện'))];
  }
  if (state.lost) return [clipCard(), lostNotice()];
  const t = current();
  return [clipCard(), libraryBox(state.selectedId, selectTemplate), t ? viewDetail(t) : null];
}

function fieldInputs(tpl, values, onChange) {
  return tpl.fields.map((f) => {
    const counter = h('span', { class: 'counter' });
    const input = h(f.multiline ? 'textarea' : 'input', {
      value: values[f.label] ?? '', rows: 2, placeholder: f.defaultValue,
      onInput: (e) => { values[f.label] = e.target.value; update(); onChange?.(); },
    });
    const preview = f.richText ? h('div', { class: 'rich-preview' }) : null;
    const supWarn = f.richText && f.sup === false ? h('div', { class: 'notice warn', hidden: true },
      'Template này đăng trước khi có chỉ số trên, nên dấu ^ sẽ hiện nguyên. Nhờ team animation đăng lại template từ AE.') : null;
    function update() {
      const n = fieldLen(f, values[f.label]);
      const over = f.maxChars && n > f.maxChars;
      counter.textContent = f.maxChars ? `${n}/${f.maxChars}` : String(n);
      counter.classList.toggle('over', !!over);
      input.classList.toggle('over', !!over);
      if (preview) {
        const segs = parseRich(nfc(values[f.label]), f.sup !== false);
        if (supWarn) supWarn.hidden = f.sup !== false || !/\^/.test(values[f.label] || '');
        preview.replaceChildren(...segs.map((sg) => {
          let node = sg.text;
          if (sg.i) node = h('i', {}, node);
          if (sg.b) node = h('b', {}, node);
          if (sg.sup) node = h('sup', {}, node);
          return typeof node === 'string' ? h('span', {}, node) : node;
        }));
        preview.hidden = !segs.some((sg) => sg.b || sg.i || sg.sup);
      }
    }
    update();
    const tools = f.richText ? h('span', { class: 'rich-tools' },
      h('button', { class: 'icon', title: 'In đậm chữ đang bôi đen (**…**)', onMousedown: (e) => { e.preventDefault(); wrapSelection(input, '**'); } }, h('b', {}, 'B')),
      h('button', { class: 'icon', title: 'In nghiêng chữ đang bôi đen (*…*)', onMousedown: (e) => { e.preventDefault(); wrapSelection(input, '*'); } }, h('i', {}, 'I')),
      h('button', { class: 'icon' + (f.sup === false ? ' off' : ''),
        title: f.sup === false ? 'Template này chưa hỗ trợ chỉ số trên — cần đăng lại từ AE' : 'Chỉ số trên cho chữ đang bôi đen (^…^), vd: 1^st^, m^2^',
        onMousedown: (e) => {
          e.preventDefault();
          if (f.sup === false) { toast('Template này đăng trước khi có chỉ số trên. Nhờ team animation đăng lại từ AE.', 'error'); return; }
          wrapSelection(input, '^');
        } }, 'x', h('sup', {}, '2'))) : null;
    return h('div', { class: 'field' },
      h('span', {}, h('span', {}, f.label, tools), counter), input, preview, supWarn);
  });
}

function trackSelect() {
  const n = state.seq?.videoTracks || 3;
  return h('select', { onChange: (e) => { state.track = e.target.value; } },
    h('option', { value: 'auto', selected: state.track === 'auto' }, 'Tự động (track trống từ V2)'),
    Array.from({ length: n }, (_, i) => h('option', { value: i, selected: String(state.track) === String(i) }, `V${i + 1}`)));
}

function viewDetail(t) {
  const c = state.clip;
  const m = c ? matchClip() : null;
  const same = !!(m && tkey(m.t) === tkey(t));
  const insertLabel = !state.seq?.open ? 'Mở một sequence để chèn' : state.busy ? 'Đang chèn…'
    : `${c ? 'Chèn bản mới' : 'Chèn'} tại playhead${state.seq ? ` (${fmt(state.seq.playhead)})` : ''}`;
  const insertBtn = (primary) => h('button', { class: (primary ? 'primary ' : '') + 'block', style: primary ? '' : 'margin-top:6px',
    disabled: state.busy || !state.seq?.open, onClick: insert }, insertLabel);
  const many = c && c.count > 1 ? ` (${c.count} clip)` : '';
  let actions;
  if (!c) actions = [insertBtn(true)];
  else if (same && !m.old && photosDirty(t)) {
    actions = [h('button', { class: 'primary block', disabled: state.busy || !state.seq?.open, onClick: () => upgradeSelected(t, true),
      title: 'Thay ảnh và chữ ngay trên clip này, không thêm layer.' }, 'Cập nhật clip với ảnh mới'), insertBtn(false)];
  } else if (same && !m.old) {
    actions = [h('button', { class: 'primary block', disabled: state.busy, onClick: () => applyClip(t) }, 'Cập nhật clip'), insertBtn(false)];
  } else {
    // Template khác, hoặc bản mới hơn của chính template clip đang dùng → tạo clip mới ở track trên, giữ clip cũ.
    actions = [
      h('button', { class: 'primary block', disabled: state.busy || !state.seq?.open, onClick: () => upgradeSelected(t),
        title: 'Tạo clip mới bằng template này ở track phía trên, dùng chữ trong khung. Clip cũ giữ nguyên.' },
      same ? `Cập nhật clip lên bản mới v${t.version}${many}` : `Đổi clip sang template này${many}`),
      same ? h('button', { class: 'block', style: 'margin-top:6px', disabled: state.busy, onClick: () => applyClip(t) }, 'Chỉ sửa chữ, giữ bản cũ') : null,
      insertBtn(false)];
  }
  return h('div', { class: 'card' + (c ? ' editing' : ''), style: 'margin-top:10px' + (c ? ';border-color:var(--accent)' : '') },
    c ? h('div', { class: 'row', style: 'margin-bottom:8px' },
      h('div', { class: 'grow' },
        h('div', { class: 'muted small' }, `Clip đang chọn${many}`),
        h('div', { style: 'font-weight:600' }, c.clipName),
        h('div', { class: 'muted small' }, `bắt đầu ${fmt(c.start)}` +
          (same ? (m.old ? ' · đang dùng bản cũ của template này' : '') : m ? ` · đang dùng "${m.t.name}"` : ' · MOGRT ngoài thư viện'))),
      h('button', { class: 'icon', title: 'Đọc lại clip đang chọn', onClick: () => readClip() }, '↻'),
      h('button', { class: 'icon', title: 'Thôi sửa clip này', onClick: closeClip }, '✕')) : null,
    h('div', { style: 'font-weight:600;font-size:13px' }, t.name + (t.show ? ` · ${LT.showLabel(t.show)}` : '') + ` · v${t.version}`),
    t.description && h('div', { class: 'muted small' }, t.description),
    h('div', { style: 'margin-top:10px' }, photoInputs(t), fieldInputs(t, state.values)),
    h('label', { class: 'field' }, h('span', {}, 'Track (khi chèn)'), trackSelect()),
    fontNotice(t),
    ...actions);
}

/** Báo font còn thiếu trên máy này và cho cài font kèm theo template. */
function fontNotice(t) {
  if (!t.fonts?.length) return null;
  const box = h('div', { class: 'muted small', style: 'margin-bottom:8px' }, 'Font: ', t.fonts.join(', '));
  LT.missingFonts(t).then((miss) => {
    if (!miss.length) return;
    const can = miss.filter((f) => f.file), cannot = miss.filter((f) => !f.file);
    const btn = can.length ? h('button', { style: 'margin-top:6px', onClick: async () => {
      btn.disabled = true; btn.textContent = 'Đang cài…';
      try {
        await LT.installFonts(can.map((f) => LT.path.join(t.dir, 'fonts', f.file)));
        toast(`Đã cài font. Lưu project rồi mở lại ${window.LTR ? 'panel' : 'Premiere'} để chữ hiện đúng.`, 'success');
      } catch (e) { toast(e.message, 'error'); }
      render();
    } }, `Cài ${can.length} font còn thiếu`) : null;
    box.className = 'notice warn';
    box.replaceChildren(h('div', {}, 'Máy này thiếu font: ', miss.map((f) => f.ps).join(', '), '. Chữ sẽ hiện sai kiểu.'),
      ...(cannot.length ? [h('div', { class: 'small', style: 'margin-top:4px' }, cannot.map((f) => f.ps + (f.adobe ? ' (bật trong Creative Cloud › Fonts)' : ' (hỏi team animation)')).join(', '))] : []),
      ...(btn ? [btn] : []));
  }).catch(() => {});
  return box;
}

/** Ghi chữ trong khung vào clip đang chọn (cùng template). */
async function applyClip(t) {
  const over = overLimit(t, state.values);
  if (over) return toast(`"${over.label}" vượt quá ${over.maxChars} ký tự`, 'error');
  try {
    const r = await callHost('lt_applySelected', { values: hostValues(t, state.values), defaults: hostDefaults(t) });
    toast(r.missing.length ? `Không tìm thấy: ${r.missing.join(', ')}` : 'Đã cập nhật clip', r.missing.length ? 'error' : 'success');
    await readClip(true);
  } catch (e) { toast(e.message, 'error'); }
}

function closeClip() {
  state.clip = null;
  state.photos = {};
  const t = current();
  if (t) { const saved = store.get('values.' + tkey(t), null); state.values = Object.fromEntries(t.fields.map((f) => [f.label, saved?.[f.label] ?? f.defaultValue ?? ''])); }
  render();
}

/**
 * Tạo clip mới bằng template t cho mỗi lower third đang chọn trên timeline, giữ nội dung; clip cũ giữ nguyên.
 * inPlace: đổi ảnh của chính clip đang chọn → thay ngay trên clip đó.
 */
async function upgradeSelected(t, inPlace = false) {
  const over = overLimit(t, state.values);
  if (over) return toast(`"${over.label}" vượt quá ${over.maxChars} ký tự`, 'error');
  if (needPhotos(t)) return;
  if (t.photos?.length && state.clip?.count > 1) return toast('Template có ảnh: chọn từng clip một để mỗi người đúng ảnh của mình.', 'error');
  state.busy = true; render();
  try {
    const swapped = inPlace && await swapPhotoInPlace(t);
    if (swapped) {
      toast(swapped.missing?.length ? `Đã đổi ảnh, nhưng không tìm thấy trường: ${swapped.missing.join(', ')}` : 'Đã cập nhật clip với ảnh mới',
        swapped.missing?.length ? 'error' : 'success');
      state.busy = false;
      await readClip(true);
      render();
      return;
    }
    const r = await callHost('lt_upgradeSelected', { mogrtPath: await mogrtFor(t), duration: t.duration || 0,
      values: state.clip ? hostValues(t, state.values) : null, inPlace });
    const one = inPlace && r.created[0];
    if (one) {
      toast(one.inPlace ? 'Đã cập nhật clip với ảnh mới'
        : one.kept ? `Clip ${one.kept}, thay tại chỗ sẽ mất phần đó. Đã tạo clip mới ở V${one.track}, clip cũ giữ nguyên.`
          : `Đã cập nhật clip. Sát bên có clip khác nên clip chuyển lên V${one.track}.`, one.kept ? 'error' : 'success');
      if (r.notes.length) setTimeout(() => toast(r.notes.join(' · '), 'error'), 3500);
      state.busy = false;
      await refreshSeq();
      if (one.kept) render(); else await readClip(true);
      render();
      return;
    }
    const where = [...new Set(r.created.map((c) => `V${c.track}`))].join(', ');
    toast(r.created.length ? `Đã tạo ${r.created.length} clip mới bằng "${t.name}" ở ${where}. Clip cũ vẫn giữ nguyên.` : 'Không tạo được clip nào.',
      r.created.length ? 'success' : 'error');
    if (r.notes.length) setTimeout(() => toast(r.notes.join(' · '), 'error'), 3500);
  } catch (e) { toast(e.message, 'error'); }
  state.busy = false;
  await refreshSeq();
  render();
}

function fmt(s) {
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

/* ---------- Clip đang chọn (nằm trong tab Thư viện) ---------- */
const clipSig = (c) => (c ? [c.clipName, c.mogrtName, c.start, ...c.params.map((p) => p.label + '=' + p.text)].join('|') : '');

/**
 * Đọc clip lower third đang chọn trên timeline. quiet = true khi tự đọc lúc bấm vào panel:
 * không báo lỗi, chỉ vẽ lại khi clip đổi (để không làm mất cú click vào ô nhập).
 */
async function readClip(quiet = false) {
  let clip = null;
  try { clip = await callHost('lt_readSelected'); } catch (e) { if (!quiet) toast(e.message, 'error'); }
  if (quiet && clipSig(clip) === clipSig(state.clip)) return;
  const photos = clip ? await restorePhotos(clip) : {};
  state.clip = clip;
  if (clip) state.photos = photos;
  state.clipValues = clip ? Object.fromEntries(clip.params.map((p) => [p.label, p.text.replace(/\r/g, '\n')])) : {};
  const m = matchClip();
  if (m) {
    // Chọn sẵn template của clip trong thư viện (mở show nếu đang thu gọn) và đổ chữ của clip vào khung.
    state.selectedId = tkey(m.t);
    if (state.collapsed[m.t.show]) { state.collapsed[m.t.show] = false; store.set('collapsed', state.collapsed); }
    state.values = clipValuesFor(m.t);
  } else if (!clip) closeClip();
  render();
  if (m) document.querySelector('.card.editing')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Template của clip đang chọn: theo capsuleID (biết cả bản cũ), rồi theo tên MOGRT, rồi theo tên trường. */
function matchClip() {
  const c = state.clip;
  if (!c) return null;
  const T = state.templates;
  let t = c.capsule && T.find((x) => x.capsuleId === c.capsule);
  if (t) return { t, old: false };
  t = c.capsule && T.find((x) => (x.capsuleHistory || []).includes(c.capsule));
  if (t) return { t, old: true };
  // Clip có ảnh mang mã riêng, nhận ra template và số bản qua tên MOGRT.
  const ph = PHOTO_NAME.exec(nfc(c.mogrtName));
  if (ph) {
    const same = T.filter((x) => x.photos?.length && safeName(x.name) === ph[1]);
    t = same.find((x) => tkey(x) === state.selectedId) || same[0];
    if (t) return { t, old: +ph[2] < t.version };
  }
  const byName = T.filter((x) => c.mogrtName && (c.mogrtName === x.name || c.mogrtName.startsWith(x.name)));
  const labels = c.params.map((p) => p.label);
  t = byName.find((x) => tkey(x) === state.selectedId) || byName[0]
    || T.find((x) => x.fields.length && x.fields.every((f) => labels.includes(f.control || f.label)));
  return t ? { t, old: false } : null;
}

/** Chữ của clip đang chọn, xếp vào các trường của template t (theo tên control/nhãn, không có thì theo thứ tự). */
function clipValuesFor(t) {
  const ps = orderFields(state.clip.params);
  const byName = t.fields.map((f) => ps.find((x) => x.label === (f.control || f.label)) || ps.find((x) => x.label === f.label));
  // Trường không trùng tên thì ghép lần lượt với các trường còn lại của clip.
  const rest = ps.filter((x) => !byName.includes(x));
  return Object.fromEntries(t.fields.map((f, i) => {
    const p = byName[i] || rest.shift();
    return [f.label, p ? p.text.replace(/\r/g, '\n') : (f.defaultValue || '')];
  }));
}

/** Clip ngoài thư viện: sửa chữ trực tiếp theo các trường text của clip. */
function clipCard() {
  if (!state.clip) {
    return h('div', { class: 'row', style: 'margin-bottom:8px' },
      h('span', { class: 'muted small grow' }, 'Sửa clip có sẵn: chọn lower third trên timeline.'),
      h('button', { class: 'icon', title: 'Đọc clip lower third đang chọn trên timeline', onClick: () => readClip() }, 'Đọc clip'));
  }
  if (matchClip()) return null;   // clip của template trong thư viện → sửa ngay trong khung template bên dưới
  const pseudo = {
    fields: state.clip.params.map((p) => ({ label: p.label, maxChars: 0, multiline: /\r/.test(p.text), richText: false, defaultValue: '' })),
  };
  return h('div', { class: 'card', style: 'margin-bottom:10px;border-color:var(--accent)' },
    h('div', { class: 'row' },
      h('div', { class: 'grow' },
        h('div', { class: 'muted small' }, 'Clip đang chọn · MOGRT ngoài thư viện'),
        h('div', { style: 'font-weight:600' }, state.clip.clipName)),
      h('button', { class: 'icon', title: 'Đọc lại clip đang chọn', onClick: () => readClip() }, '↻'),
      h('button', { class: 'icon', title: 'Đóng', onClick: closeClip }, '✕')),
    pseudo.fields.length ? fieldInputs(pseudo, state.clipValues) : h('div', { class: 'muted' }, 'Clip không có trường text.'),
    pseudo.fields.length ? h('button', { class: 'primary block', disabled: state.busy, onClick: async () => {
      try {
        const r = await callHost('lt_applySelected', { values: hostValues(pseudo, state.clipValues) });
        toast(r.missing.length ? `Không tìm thấy: ${r.missing.join(', ')}` : 'Đã cập nhật clip', r.missing.length ? 'error' : 'success');
        await readClip(true);
      } catch (e) { toast(e.message, 'error'); }
    } }, 'Cập nhật clip') : null);
}

/* ---------- Tab: hàng loạt ---------- */
/**
 * Hai cách dán danh sách:
 *  - Theo khối (mặc định): mỗi người một khối, các khối cách nhau bằng dòng trống.
 *    Dòng 1 → trường 1, dòng 2 → trường 2…; dòng dư dồn vào trường cuối (xuống dòng).
 *  - Theo dòng: mỗi dòng một người, các trường cách nhau bằng "|".
 */
function batchMode(text, tpl) {
  if (/\|/.test(text)) return 'pipe';
  if (tpl.fields.length === 1 && !/\n[ \t]*\n/.test(text)) return 'pipe';
  return 'block';
}

function parseBatch(tpl) {
  const text = nfc(state.batch.text).replace(/\r\n?/g, '\n');
  const n = tpl.fields.length;
  const toRow = (parts) => Object.fromEntries(tpl.fields.map((f, i) => [f.label,
    i < n - 1 ? (parts[i] ?? '') : parts.slice(n - 1).join('\n')]));
  if (batchMode(text, tpl) === 'pipe') {
    return text.split('\n').map((l) => l.trim()).filter(Boolean)
      .map((line) => toRow(line.split('|').map((x) => x.trim())));
  }
  return text.split(/\n[ \t]*\n/)
    .map((block) => block.split('\n').map((l) => l.trim()).filter((l) => l && !/^(\.{3}|…)$/.test(l)))
    .filter((lines) => lines.length)
    .map(toRow);
}

/** Bảng xem trước: mỗi người một thẻ, hiện giá trị từng trường. */
function batchPreview(tpl, rows) {
  if (!rows.length) return null;
  return h('div', { class: 'batch-list' }, rows.map((r, i) => {
    const over = overLimit(tpl, r);
    return h('div', { class: 'batch-item' + (over ? ' over' : '') },
      h('div', { class: 'batch-no' }, String(i + 1)),
      h('div', { class: 'grow', style: 'min-width:0' }, tpl.fields.map((f) => h('div', { class: 'batch-field' },
        h('span', { class: 'muted' }, f.label), h('span', { class: 'batch-val' + (r[f.label] ? '' : ' empty') }, cleanText(f, r[f.label] || '') || '(trống)')))));
  }));
}

function viewBatch() {
  const nodes = [];
  if (state.lost) return [lostNotice()];
  if (!state.templates.length) return [h('div', { class: 'empty' }, 'Thư viện chưa có template.')];
  const b = state.batch;
  const tpl = state.templates.find((t) => tkey(t) === b.templateId) || current() || state.templates[0];
  b.templateId = tkey(tpl);
  if (tpl.photos?.length || !tpl.fields.length) {
    return [libraryBox(tkey(tpl), (t) => { b.templateId = tkey(t); render(); }),
      h('div', { class: 'notice info', style: 'margin-top:10px' }, `"${tpl.name}" ${tpl.photos?.length ? 'có ảnh, mỗi người một ảnh riêng' : 'không có trường chữ'}. Hãy chèn từng cái ở tab Thư viện.`)];
  }
  const rows = parseBatch(tpl);
  const errors = rows.map((r, i) => {
    const o = overLimit(tpl, r);
    return o ? `Người ${i + 1}: "${o.label}" quá ${o.maxChars} ký tự` : null;
  }).filter(Boolean);
  const markers = state.seq?.markers?.length || 0;

  nodes.push(
    libraryBox(tkey(tpl), (t) => { b.templateId = tkey(t); render(); }),
    h('div', { style: 'font-weight:600;font-size:13px;margin:10px 0 6px' }, `${tpl.name} · ${LT.showLabel(tpl.show)} · v${tpl.version}`),
    h('label', { class: 'field' }, h('span', {}, 'Danh sách', h('span', { class: 'counter' }, `${rows.length} người`)),
      h('textarea', { rows: 9, value: b.text, placeholder: tpl.fields.map((f) => String(f.defaultValue || f.label).replace(/\r\n?/g, '\n')).join('\n') + '\n\n…',
        onInput: (e) => { b.text = e.target.value; renderKeepFocus(e.target); } })),
    errors.length ? h('div', { class: 'notice warn' }, h('ul', {}, errors.map((e) => h('li', {}, e)))) : null,
    batchPreview(tpl, rows),
    h('h2', {}, 'Vị trí chèn'),
    h('label', { class: 'row small', style: 'margin-bottom:4px' }, h('input', { type: 'radio', name: 'mode', checked: b.mode === 'sequence', onChange: () => { b.mode = 'sequence'; render(); } }),
      'Nối tiếp từ playhead, cách nhau', h('input', { type: 'number', min: 0, step: 0.5, value: b.gap, style: 'width:60px', onInput: (e) => { b.gap = +e.target.value || 0; } }), 'giây'),
    h('label', { class: 'row small', style: 'margin-bottom:8px' }, h('input', { type: 'radio', name: 'mode', checked: b.mode === 'markers', onChange: () => { b.mode = 'markers'; render(); } }),
      `Tại từng marker của sequence (${markers} marker)`),
    h('label', { class: 'field' }, h('span', {}, 'Track'), trackSelect()),
    h('button', { class: 'primary block', disabled: state.busy || !rows.length || errors.length > 0 || !state.seq?.open, onClick: async () => {
      state.busy = true; render();
      try {
        const r = await callHost('lt_batch', {
          mogrtPath: tpl.mogrtPath, duration: tpl.duration, track: state.track, mode: b.mode, gap: b.gap,
          rows: rows.map((v) => hostValues(tpl, v)), defaults: hostDefaults(tpl),
          clipNames: rows.map((v) => `LT · ${nfc(v[tpl.fields[0].label]).split('\n')[0]}`),
        });
        const miss = [...new Set(r.results.flatMap((x) => x.missing))];
        toast(`Đã chèn ${r.inserted} lower third${r.skipped ? `, bỏ qua ${r.skipped} dòng (thiếu marker)` : ''}` +
          (miss.length ? `, nhưng không tìm thấy trường: ${miss.join(', ')} — template cần đăng lại từ AE` : ''), miss.length ? 'error' : 'success');
      } catch (e) { toast(e.message, 'error'); }
      state.busy = false;
      await refreshSeq();
      render();
    } }, state.busy ? 'Đang chèn…' : `Chèn ${rows.length} lower third`));
  return nodes;
}

/* ---------- khung ---------- */
function pickLib() {
  const d = LT.pickFolder('Chọn thư mục thư viện lower third');
  if (d) { state.libDir = d; store.set('libDir', d); loadTemplates(); render(); }
}

function renderKeepFocus(el) {
  const pos = el.selectionStart;
  const tag = el.tagName;
  const idx = [...document.querySelectorAll(tag)].indexOf(el);
  render();
  const again = document.querySelectorAll(tag)[idx];
  if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }
}

function render() {
  const tabs = h('div', { class: 'tabs' },
    [['library', 'Thư viện'], ['batch', 'Hàng loạt']].map(([k, label]) =>
      h('button', { class: state.tab === k ? 'on' : '', onClick: () => { state.tab = k; refreshSeq().then(render); } }, label)));
  const body = state.tab === 'batch' ? viewBatch() : viewLibrary();
  const foot = h('div', { class: 'muted small row', style: 'margin-top:14px' },
    h('span', { class: 'grow ellipsis', title: state.libDir }, state.libDir ? `Thư viện: ${state.libDir}` : ''),
    h('button', { class: 'icon', onClick: pickLib }, 'Đổi thư mục'));
  const oldTop = document.querySelector('.lib-scroll')?.scrollTop || 0;
  app.replaceChildren(...[tabs, ...body, foot].filter((x) => x instanceof Node));
  keepLibScroll(oldTop);
}

/** Vẽ lại không làm nhảy danh sách; khi template đang chọn đổi (hoặc đổi tab) thì cuộn tới nó nếu bị khuất. */
function keepLibScroll(top) {
  const box = document.querySelector('.lib-scroll');
  if (!box) return;
  box.scrollTop = top;
  const key = state.tab + '|' + (state.tab === 'batch' ? state.batch.templateId : state.selectedId);
  if (key === lastShown) return;
  lastShown = key;
  const on = box.querySelector('.tpl.on');
  if (!on) return;
  const b = box.getBoundingClientRect(), r = on.getBoundingClientRect();
  if (r.top < b.top) box.scrollTop -= b.top - r.top + 8;
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
}

loadTemplates();
render();
refreshSeq().then(render);
// Khi quay lại panel: chỉ vẽ lại nếu thư viện có thay đổi (tránh làm mất cú click vào ô nhập).
const sig = () => state.templates.map((t) => t.id + t.updatedAt).join('|');
let lastLoad = 0;
window.addEventListener('focus', () => {
  // Đọc lại thư viện sau cú click (không chặn nó), và không quá 1 lần / 5 giây.
  setTimeout(() => {
    if (Date.now() - lastLoad > 5000) {
      lastLoad = Date.now();
      const before = sig();
      loadTemplates();
      if (sig() !== before) render();
    }
    refreshSeq();
    if (state.tab === 'library') readClip(true);
  }, 50);
});

LT.watchLibrary({
  get: () => state.libDir, set: (d) => { state.libDir = d; store.set('libDir', d); }, busy: () => state.busy,
  onChange: (what) => {
    loadTemplates(); render();
    if (what === 'moved') toast(`Đã tìm lại thư viện ở ${state.libDir}`, 'success');
    if (what === 'back') toast('Đã kết nối lại thư viện', 'success');
  },
});

// Chọn clip khác trên timeline → panel tự đọc clip ngay (không cần bấm vào panel).
let selTimer = null;
const onSelection = () => {
  clearTimeout(selTimer);
  selTimer = setTimeout(() => { if (state.tab === 'library' && !state.busy) readClip(true); }, 120);
};
hostReady.then(() => callHost('lt_watchSelection')).then((r) => {
  if (r === 'ok' && window.__adobe_cep__?.addEventListener) window.__adobe_cep__.addEventListener('com.ltstudio.selection', onSelection);
  else throw new Error(r);
}).catch(() => {
  // Không gắn được sự kiện → hỏi định kỳ một chữ ký rất nhẹ của vùng chọn.
  let last = null;
  setInterval(async () => {
    if (document.hidden || state.busy || state.tab !== 'library') return;
    const s = await callHost('lt_selSig').catch(() => null);
    if (s !== null && s !== last) { last = s; onSelection(); }
  }, 1000);
});
