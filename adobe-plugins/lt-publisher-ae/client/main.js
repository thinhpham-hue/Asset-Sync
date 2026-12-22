// LT Publisher — panel trong After Effects cho team animation.
// Quét comp → chọn trường cho phép sửa → thiết lập Essential Graphics → đăng MOGRT lên thư viện chung.
/* global LT */
const { h, toast, callHost, store, fs, path } = LT;
const app = document.getElementById('app');

LT.initHost(['json.jsx', 'publisher.jsx']).catch((e) => toast(e.message, 'error'));

const state = {
  libDir: store.get('libDir', ''),
  scan: null,
  fields: {},          // theo layer index: { include, label, maxChars, multiline }
  meta: { name: '', show: store.get('lastShow', ''), description: '' },
  newShow: false,
  libQuery: '',
  collapsed: store.get('collapsed', {}),   // show → true nếu đang thu gọn
  target: '',                              // "show/id" của template đang cập nhật
  autoWidth: true,
  egMap: {},            // nhãn trường → tên control EG người dùng đã ghép
  egNeed: null,         // khung ghép trường đang mở
  busy: false,
  status: '',
};

function existingTemplates() {
  try { return LT.listTemplates(state.libDir); } catch (e) { return []; }
}

async function scan(keepEdits = false) {
  try {
    const s = await callHost('lt_scan');
    const sameComp = state.scan && state.scan.name === s.name;
    if (!sameComp) { state.egMap = {}; state.egNeed = null; }
    state.scan = s;
    state.meta.name = s.egName || (sameComp && state.meta.name) || s.name;
    const all = existingTemplates();
    const id = LT.slug(state.meta.name);
    const existing = all.find((t) => t.id === id && t.show === state.meta.show) || all.find((t) => t.id === id);
    state.target = existing ? `${existing.show}/${existing.id}` : '';
    if (existing) {
      state.meta.show = existing.show;
      state.meta.description = existing.description || '';
    }
    // Quét lại sau "Thiết lập EG": giữ ô tick, nhãn, giới hạn ký tự người dùng đang đặt.
    const old = keepEdits && sameComp ? state.fields : {};
    state.fields = {};
    s.textLayers.forEach((l) => {
      const prev = existing?.fields?.find((f) => f.layerName === l.name);
      const inEG = s.controllers.find((c) => c === (prev?.label || l.key));
      state.fields[l.index] = {
        include: l.isField || !!inEG,
        label: prev?.label || (l.isField ? l.key.charAt(0).toUpperCase() + l.key.slice(1) : l.name),
        prevLabel: prev?.label || '',
        maxChars: prev?.maxChars || 0,
        // Xuống dòng, đậm, nghiêng, chỉ số trên luôn bật; font đậm/nghiêng tự lấy cùng họ với font đang dùng.
        multiline: true,
        richText: true,
        fonts: guessVariantFonts(l),
      };
      const o = old[l.index];
      if (o) Object.assign(state.fields[l.index], { include: o.include, label: o.label, maxChars: o.maxChars });
    });
    state.status = '';
    render();
  } catch (e) {
    toast(e.message, 'error');
  }
}

/** Đoán font Bold / Italic / Bold Italic cùng họ với font gốc của layer. */
function guessVariantFonts(l) {
  const v = l.variants || [];
  const norm = (x) => (x || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const find = (...names) => {
    for (const n of names) {
      const hit = v.find((x) => norm(x.style) === norm(n));
      if (hit) return hit.ps;
    }
    return '';
  };
  const base = norm(l.fontStyle);
  const regularish = !base || ['regular', 'book', 'normal', 'roman'].includes(base);
  // Font gốc đã là Bold → "đậm" lấy kiểu nặng hơn (Black, ExtraBold…); không có thì dùng faux bold.
  if (/bold|black|heavy/.test(base)) {
    return {
      bold: find('Black', 'Extra Bold', 'ExtraBold', 'Heavy', 'Ultra Bold', 'UltraBold'),
      italic: find(`${base} Italic`, `${base} Oblique`),
      boldItalic: find('Black Italic', 'Extra Bold Italic', 'ExtraBold Italic', 'Heavy Italic'),
    };
  }
  return {
    bold: find('Bold'),
    italic: regularish ? find('Italic', 'Regular Italic', 'Oblique') : find(`${base} Italic`, `${base} Oblique`, 'Italic'),
    boldItalic: find('Bold Italic', 'Bold Oblique'),
  };
}

function selectedFields() {
  return state.scan.textLayers
    .filter((l) => state.fields[l.index]?.include)
    .map((l) => ({ layer: l, ...state.fields[l.index] }));
}

/** Layer ảnh thay được (#photo…): nhãn lấy theo tên layer. */
function photoFields() {
  return (state.scan.photoLayers || []).map((l) => ({ layer: l, label: l.key.charAt(0).toUpperCase() + l.key.slice(1) }));
}

function validate() {
  const errs = [];
  if (!state.libDir) errs.push('Chưa chọn thư mục thư viện.');
  if (!state.meta.name.trim()) errs.push('Chưa đặt tên template.');
  if (!state.meta.show.trim()) errs.push('Chưa chọn show cho template.');
  if (/[\\/:*?"<>|]/.test(state.meta.show)) errs.push('Tên show không được chứa ký tự \\ / : * ? " < > |');
  const fields = selectedFields();
  const photos = photoFields();
  if (!fields.length && !photos.length) errs.push('Chưa chọn trường nào cho phép sửa.');
  photos.filter((p) => p.layer.problem).forEach((p) => errs.push(`Layer ${p.layer.name}: ${p.layer.problem}.`));
  const labels = [...fields, ...photos].map((f) => f.label.trim());
  if (labels.some((l) => !l)) errs.push('Có trường chưa đặt nhãn.');
  if (new Set(labels).size !== labels.length) errs.push('Nhãn các trường bị trùng nhau.');
  return errs;
}

async function setup() {
  const fields = selectedFields();
  const r = await callHost('lt_setup', {
    templateName: state.meta.name.trim(),
    fields: fields.map((f) => ({
      layerIndex: f.layer.index, label: f.label.trim(), richText: !!f.richText, fonts: f.fonts,
      // Tên cũ có thể của control EG (nhãn lần đăng trước, tên layer, chữ của layer) — để đổi tên cho khớp.
      aliases: [f.prevLabel, f.layer.name, (f.layer.text || '').split(/[\r\n\u0003]/)[0], f.layer.text].filter(Boolean),
      egControl: state.egMap[f.label.trim()] || '',
    })),
    photos: photoFields().map((p) => ({ layerIndex: p.layer.index, label: p.label })),
    autoWidth: state.autoWidth,
  });
  return r;
}

async function runSetup() {
  const errs = validate().filter((e) => !e.startsWith('Chưa chọn thư mục'));
  if (errs.length) return toast(errs[0], 'error');
  try {
    const r = await setup();
    showSetupResult(r);
    const typed = { ...state.meta };
    await scan(true);
    state.meta = typed;
    if (r.unmatched?.length) {
      openEgMapper(r.unmatched, r.controllers || []);
      render();
      return toast(`Trường ${r.unmatched.join(', ')} đã có trong Essential Graphics với tên khác — xem khung bên dưới.`, 'error');
    }
    state.egNeed = null;
    toast('Đã thiết lập Essential Graphics', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

let lastSetup = null;
function showSetupResult(r) { lastSetup = r; }

/**
 * Trường đã có trong EG với tên control khác nhãn, AE không cho biết control nào của layer nào
 * → cho người dùng chọn. Đoán trước: ghép theo độ dài (chữ mặc định ngắn ↔ tên control ngắn).
 */
function openEgMapper(labels, controllers) {
  const fields = selectedFields();
  const used = new Set(fields.map((f) => f.label.trim()).filter((lb) => controllers.includes(lb)));
  photoFields().forEach((p) => used.add(p.label));
  const orphans = controllers.filter((c) => !used.has(c));
  // Ít control hơn số trường → không thể ghép 1-1, hướng dẫn làm lại thay vì cho chọn trùng.
  if (orphans.length < labels.length) { state.egNeed = { labels, orphans, stuck: true }; return; }
  const byLen = (arr, len) => [...arr].sort((a, b) => len(a) - len(b));
  const lf = byLen(labels, (lb) => (fields.find((f) => f.label.trim() === lb)?.layer.text || '').length);
  const oc = byLen(orphans, (c) => c.length);
  const guess = {};
  lf.forEach((lb, i) => { guess[lb] = state.egMap[lb] && orphans.includes(state.egMap[lb]) ? state.egMap[lb] : (oc[i] || ''); });
  state.egNeed = { labels, orphans, choice: guess };
}

function egMapperCard() {
  const need = state.egNeed;
  if (!need) return null;
  const fields = selectedFields();
  if (need.stuck) {
    return h('div', { class: 'notice warn' },
      h('div', { style: 'font-weight:600' }, `AE không cho đưa trường ${need.labels.map((x) => `"${x}"`).join(', ')} vào Essential Graphics`),
      h('div', {}, `Essential Graphics của comp này đang có: ${need.orphans.map((x) => `"${x}"`).join(', ') || 'không có control nào'} — ít hơn số trường nên không ghép được.`),
      h('div', {}, 'Cách xử lý: mở panel Essential Graphics của comp, xoá các mục trên (kể cả nhóm), rồi bấm lại Thiết lập EG.'));
  }
  return h('div', { class: 'card', style: 'border-color:var(--warn, #c9a227)' },
    h('div', { style: 'font-weight:600;margin-bottom:4px' }, 'Ghép trường với Essential Graphics'),
    h('div', { class: 'muted small', style: 'margin-bottom:8px' },
      'Các layer này đã được đưa vào Essential Graphics từ trước với tên khác. Chọn control ứng với từng trường; ' +
      'plugin sẽ đổi tên control thành nhãn của trường (nếu AE cho phép) hoặc ghi nhớ cách ghép này.'),
    need.labels.map((lb) => {
      const f = fields.find((x) => x.label.trim() === lb);
      const sample = (f?.layer.text || '').split(/[\r\n\u0003]/)[0];
      return h('div', { class: 'row', style: 'margin-bottom:6px;align-items:center' },
        h('div', { style: 'width:40%' }, h('div', {}, lb), h('div', { class: 'muted small ellipsis', title: f?.layer.text || '' }, `Layer "${f?.layer.name}": ${sample}`)),
        h('select', { class: 'grow', onChange: (e) => { need.choice[lb] = e.target.value; } },
          h('option', { value: '' }, '— chọn control —'),
          need.orphans.map((c) => h('option', { value: c, selected: need.choice[lb] === c, title: c }, c.length > 48 ? c.slice(0, 48) + '…' : c))));
    }),
    h('div', { class: 'row', style: 'justify-content:flex-end;gap:6px' },
      h('button', { onClick: () => { state.egNeed = null; render(); } }, 'Huỷ'),
      h('button', { class: 'primary', disabled: state.busy, onClick: () => {
        const picks = need.labels.map((lb) => need.choice[lb]);
        if (picks.some((x) => !x)) return toast('Chọn control cho tất cả các trường.', 'error');
        if (new Set(picks).size !== picks.length) return toast('Mỗi control chỉ ghép với một trường.', 'error');
        need.labels.forEach((lb) => { state.egMap[lb] = need.choice[lb]; });
        publish();
      } }, 'Ghép & đăng')));
}

function removePath(p) {
  if (!fs.existsSync(p)) return;
  if (fs.statSync(p).isDirectory()) (fs.rmSync || fs.rmdirSync)(p, { recursive: true, force: true });
  else fs.unlinkSync(p);
}

/**
 * Chép file font của template vào thư mục "fonts" bên cạnh nó. Font Adobe không được phép chép: chỉ ghi lại tên.
 * Trả về { fonts: mọi font cần có, files: [{ ps, file, adobe }] }.
 */
async function packFonts(dir, s) {
  const rich = selectedFields().filter((f) => f.richText).flatMap((f) => Object.values(f.fonts || {}));
  const names = [...new Set([...s.fonts, ...rich])].filter(Boolean);
  const found = await callHost('lt_fontFiles', { names });
  const out = path.join(dir, 'fonts');
  removePath(out);
  const files = found.map((f) => {
    let file = '';
    if (!f.adobe && /\.(ttf|otf|ttc)$/i.test(f.path) && fs.existsSync(f.path)) {
      fs.mkdirSync(out, { recursive: true });
      file = path.basename(f.path);
      fs.copyFileSync(f.path, path.join(out, file));
    }
    return { ps: f.ps, file, adobe: f.adobe || undefined };
  });
  return { fonts: names, files };
}

function waitForFile(file, ms) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      if (fs.existsSync(file) && fs.statSync(file).size > 0) return resolve(true);
      if (Date.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 300);
    };
    tick();
  });
}

/** Thumbnail: thử cách nhanh (saveFrameToPng), không được thì render 1 khung qua Render Queue. */
async function makeThumbnail(tmp) {
  const quick = path.join(tmp, 'thumb.png');
  try {
    await callHost('lt_thumbQuick', { thumbPath: quick.replace(/\\/g, '/') });
    if (await waitForFile(quick, 6000)) { await new Promise((r) => setTimeout(r, 300)); return quick; }
  } catch (e) { /* bản AE không hỗ trợ — dùng Render Queue */ }
  try {
    const f = await callHost('lt_thumbRender', { dir: path.join(tmp, 'rq').replace(/\\/g, '/') });
    if (await waitForFile(f, 5000)) return f;
  } catch (e) {
    toast('Không tạo được thumbnail: ' + e.message, 'error');
  }
  return null;
}

async function publish() {
  const errs = validate();
  if (errs.length) return toast(errs[0], 'error');
  const id = LT.slug(state.meta.name);
  const show = state.meta.show.trim();
  // Không tự tạo lại thư mục thư viện: khi Drive mất kết nối, bản đăng sẽ nằm sai chỗ và không ai thấy.
  if (!fs.existsSync(state.libDir)) return toast('Không truy cập được thư viện. Đăng nhập lại Google Drive rồi đăng lại.', 'error');
  const dir = path.join(state.libDir, show, id);
  const metaPath = path.join(dir, 'template.json');
  let prev = null;
  if (fs.existsSync(metaPath)) {
    try { prev = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch (e) { prev = null; }
    const ok = await LT.confirm(`Template "${prev?.name || id}" đã có trong thư viện (v${prev?.version || 1}). Ghi đè thành v${(prev?.version || 1) + 1}?`, 'Ghi đè');
    if (!ok) return;
  }
  state.busy = true;
  const setStatus = (s) => { state.status = s; render(); };
  try {
    setStatus('Đang thiết lập Essential Graphics…');
    const r = await setup();
    showSetupResult(r);
    // Mọi trường phải ứng với một control trong Essential Graphics, nếu không Premiere sẽ không tìm thấy.
    const controlOf = r.controlOf || {};
    const notInEG = selectedFields().map((f) => f.label.trim())
      .filter((lb) => !(r.controllers || []).includes(lb) && !controlOf[lb]);
    if (notInEG.length) {
      openEgMapper(notInEG, r.controllers || []);
      throw new Error(`Trường ${notInEG.map((x) => `"${x}"`).join(', ')} đã có trong Essential Graphics nhưng với tên khác. ` +
        'Xem hướng dẫn ở khung bên dưới.');
    }
    state.egNeed = null;
    fs.mkdirSync(dir, { recursive: true });
    const mogrtPath = path.join(dir, 'template.mogrt');
    const thumbPath = path.join(dir, 'thumb.png');
    setStatus('Đang xuất MOGRT (có thể mất một lúc)…');
    // AE xuất MOGRT vào một THƯ MỤC (tên file theo tên template) → xuất ra thư mục tạm trên máy,
    // rồi chép sang thư viện với tên cố định template.mogrt.
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lt-export-'));
    await callHost('lt_export', { exportDir: tmp.replace(/\\/g, '/') });
    const exported = fs.readdirSync(tmp).filter((f) => f.toLowerCase().endsWith('.mogrt'));
    if (!exported.length) throw new Error('Không tìm thấy file .mogrt sau khi AE xuất.');
    // Tìm đúng file ảnh trong MOGRT để LT Library thay. Kiểm tra trước khi ghi đè bản đang có trong thư viện.
    const photos = photoFields().map((p) => {
      const entry = LT.mogrtFootage(path.join(tmp, exported[0]), p.layer.file);
      if (!entry) throw new Error(`Không xác định được ảnh "${p.layer.file}" trong MOGRT. Đặt tên file ảnh không dấu và không trùng với file khác trong project, rồi đăng lại.`);
      return { label: p.label, layerName: p.layer.name, entry, width: p.layer.width, height: p.layer.height };
    });
    // capsuleID = tên thư mục Premiere giải nén MOGRT vào → Premiere biết clip nào là bản cũ để cập nhật.
    // Đọc capsuleID của bản cũ trước khi ghi đè để lưu vào lịch sử.
    const prevCapsule = prev ? (prev.capsuleId || (fs.existsSync(mogrtPath) ? LT.mogrtCapsuleId(mogrtPath) : '')) : '';
    removePath(mogrtPath);
    // Trùng cả tên lẫn capsuleID với bản đã chèn thì Premiere báo lỗi import, trùng tên thì ảnh trong template có thể
    // hiện lại bản cũ → mỗi lần đăng một tên và một capsuleID mới.
    const version = (prev?.version || 0) + 1;
    LT.mogrtWithPhotos(path.join(tmp, exported[0]), [], `${state.meta.name.trim()} · ${show} v${version}`.replace(/[\\/:*?"<>|]/g, '-'), mogrtPath);
    const capsuleId = LT.mogrtCapsuleId(mogrtPath);
    const capsuleHistory = [...new Set([...(prev?.capsuleHistory || []), prevCapsule].filter((c) => c && c !== capsuleId))];

    setStatus('Đang tạo ảnh thumbnail…');
    let thumbNote = '';
    const thumbFile = await makeThumbnail(tmp);
    if (thumbFile) {
      removePath(thumbPath);
      fs.copyFileSync(thumbFile, thumbPath);
    } else thumbNote = ' (không tạo được thumbnail)';
    removePath(tmp);
    const s = state.scan;
    setStatus('Đang chép font…');
    const pack = await packFonts(dir, s).catch(() => ({ fonts: s.fonts, files: [] }));
    const noFont = pack.files.filter((f) => !f.file);
    const fontNote = noFont.length ? ` Font không kèm được, editor phải tự có: ${noFont.map((f) => f.ps + (f.adobe ? ' (Adobe Fonts)' : '')).join(', ')}.` : '';
    const meta = {
      id,
      name: state.meta.name.trim(),
      show,
      description: state.meta.description.trim(),
      version,
      createdAt: prev?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      width: s.width, height: s.height, fps: s.fps, duration: s.duration,
      fonts: pack.fonts,
      fontFiles: pack.files,
      effects: s.effects,
      autoWidth: r.autoWidth,
      richVersion: 2,   // 2 = expression có chỉ số trên (^…^)
      capsuleId,
      capsuleHistory,
      photos: photos.length ? photos : undefined,
      fields: selectedFields().map((f) => ({
        label: f.label.trim(),
        // Tên control thật trong MOGRT nếu AE không cho đổi tên cho khớp nhãn — Premiere tìm theo tên này.
        control: controlOf[f.label.trim()] || undefined,
        layerName: f.layer.name,
        maxChars: +f.maxChars || 0,
        multiline: !!f.multiline,
        richText: !!f.richText,
        fonts: f.richText ? f.fonts : undefined,
        defaultValue: (f.layer.text || '').replace(/\r/g, '\n'),
      })),
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
    store.set('lastShow', show);
    state.target = `${show}/${id}`;
    state.status = `Đã đăng "${meta.name}" v${meta.version} lên thư viện.${thumbNote}${fontNote}`;
    toast(state.status, 'success');
  } catch (e) {
    state.status = '';
    toast(e.message, 'error');
  } finally {
    state.busy = false;
    render();
  }
}

/* ---------- UI ---------- */
let refreshDest = () => {};
function renderKeepFocus(el) {
  const pos = el.selectionStart;
  const idx = [...document.querySelectorAll(el.tagName)].indexOf(el);
  render();
  const again = document.querySelectorAll(el.tagName)[idx];
  if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }
}

function setLibDir(d) {
  d = (d || '').trim().replace(/^"|"$/g, '');
  state.libDir = d;
  store.set('libDir', d);
  render();
}

function showPicker() {
  const shows = LT.listShows(state.libDir);
  if (state.meta.show && !shows.includes(state.meta.show)) shows.push(state.meta.show);
  if (state.newShow || !shows.length) {
    return h('div', { class: 'row' },
      h('input', { class: 'grow', value: state.meta.show, placeholder: 'Tên show mới (tạo thư mục khi đăng)',
        onInput: (e) => { state.meta.show = e.target.value; refreshDest(); } }),
      shows.length ? h('button', { onClick: () => { state.newShow = false; state.meta.show = shows[0]; render(); } }, 'Chọn có sẵn') : null);
  }
  return h('select', { onChange: (e) => {
    if (e.target.value === '__new__') { state.newShow = true; state.meta.show = ''; render(); return; }
    state.meta.show = e.target.value;
    refreshDest();
  } },
  h('option', { value: '', selected: !state.meta.show }, '— Chọn show —'),
  shows.map((sh) => h('option', { value: sh, selected: sh === state.meta.show }, sh)),
  h('option', { value: '__new__' }, '+ Tạo show mới…'));
}

/** Chọn một template trong thư viện để đăng bản mới đè lên (lấy tên/show của nó, quét comp đang mở). */
async function pickTarget(t) {
  const key = `${t.show}/${t.id}`;
  if (state.target === key) { state.target = ''; render(); return; }
  Object.assign(state.meta, { name: t.name, show: t.show, description: t.description || '' });
  state.newShow = false;
  await scan();
  Object.assign(state.meta, { name: t.name, show: t.show, description: t.description || '' });
  state.target = key;
  render();
}

/** Cây thư mục: mỗi show một khung, bên trong là lưới thumbnail. */
function librarySection() {
  const nodes = [h('h2', {}, h('span', { class: 'grow' }, 'Thư viện'),
    h('button', { class: 'icon', title: 'Tải lại thư viện', onClick: render }, '↻'))];
  if (!state.libDir) return [...nodes, h('div', { class: 'muted small' }, 'Nhập đường dẫn thư mục Google Drive ở trên.')];
  if (!fs.existsSync(state.libDir)) return [...nodes, h('div', { class: 'notice warn' }, 'Không truy cập được thư viện. Có thể Google Drive đã bị đăng xuất hoặc chưa chạy, hoặc đường dẫn chưa đúng. Sau khi đăng nhập lại, panel sẽ tự kết nối, kể cả khi chữ ổ đĩa thay đổi.')];
  const all = existingTemplates();
  const shows = LT.listShows(state.libDir);
  all.forEach((t) => { if (!shows.includes(t.show)) shows.push(t.show); });
  const list = LT.filterTemplates(all, { show: '*', query: state.libQuery });
  nodes.push(h('input', { style: 'margin-bottom:8px', placeholder: `Tìm trong ${all.length} template (tên, show…)`, value: state.libQuery,
    onInput: (e) => { state.libQuery = e.target.value; renderKeepFocus(e.target); } }));
  if (!all.length && !shows.length) return [...nodes, h('div', { class: 'muted small' }, 'Thư viện chưa có show nào. Đăng template đầu tiên ở dưới.')];

  const searching = !!state.libQuery.trim();
  const tree = h('div', { class: 'tree' });
  shows.sort((a, b) => (a === LT.NO_SHOW) - (b === LT.NO_SHOW) || a.localeCompare(b)).forEach((sh) => {
    const items = list.filter((t) => t.show === sh);
    if (searching && !items.length) return;
    const open = searching || !state.collapsed[sh];
    const head = h('div', { class: 'show-box-head', onClick: () => {
      state.collapsed[sh] = open; store.set('collapsed', state.collapsed); render();
    } },
    h('span', { class: 'caret' }, open ? '▾' : '▸'),
    h('span', { class: 'grow ellipsis' }, LT.showLabel(sh)),
    h('span', { class: 'muted small' }, String(items.length)),
    sh && h('button', { class: 'icon', title: 'Mở thư mục show', onClick: (e) => { e.stopPropagation(); LT.reveal(path.join(state.libDir, sh)); } }, '📂'));
    const body = open && (items.length
      ? h('div', { class: 'grid sm' }, items.map((t) => {
        const key = `${t.show}/${t.id}`;
        return h('div', { class: 'tpl' + (state.target === key ? ' on' : ''), title: `${t.name} · v${t.version}\nBấm để cập nhật template này từ comp đang mở`, onClick: () => pickTarget(t) },
          t.thumbUrl ? h('img', { class: 'thumb', src: t.thumbUrl, onError: (e) => e.target.replaceWith(h('div', { class: 'thumb' })) }) : h('div', { class: 'thumb' }),
          h('div', { class: 'meta' }, h('div', { class: 'name ellipsis' }, t.name),
            h('div', { class: 'muted small ellipsis' }, `v${t.version}`)));
      }))
      : h('div', { class: 'muted small', style: 'padding:4px 2px' }, 'Chưa có template.'));
    tree.append(h('div', { class: 'show-box' }, head, body || null));
  });
  if (searching && !list.length) tree.append(h('div', { class: 'muted small' }, 'Không có template phù hợp.'));
  nodes.push(tree);
  return nodes;
}

function render() {
  const s = state.scan;
  const tpls = existingTemplates();
  const nodes = [];

  // 1. Đường dẫn thư mục Google Drive
  nodes.push(h('h2', {}, 'Thư mục Google Drive'),
    h('div', { class: 'row' },
      h('input', { class: 'grow mono', value: state.libDir, placeholder: 'vd: H:\\My Drive\\LT Library',
        onChange: (e) => setLibDir(e.target.value), onKeydown: (e) => { if (e.key === 'Enter') e.target.blur(); } }),
      h('button', { onClick: () => { const d = LT.pickFolder('Chọn thư mục thư viện lower third'); if (d) setLibDir(d); } }, 'Chọn…')));

  // 2. Cây thư mục theo show
  nodes.push(...librarySection());

  // 3. Đăng template
  const picked = state.target && tpls.find((t) => `${t.show}/${t.id}` === state.target);
  const title = h('span', { class: 'grow' });
  nodes.push(h('h2', {}, title,
    h('button', { class: 'icon', onClick: () => scan(), title: 'Quét comp đang mở' }, s ? '↻ Quét lại comp' : 'Quét comp đang mở')));

  // Nơi sẽ ghi: <show>/<slug(tên)>. Trùng template có sẵn → cập nhật; khác → tạo template mới.
  const destBox = h('div');
  refreshDest = () => {
    const dest = tpls.find((t) => t.show === state.meta.show.trim() && t.id === LT.slug(state.meta.name));
    title.textContent = dest ? 'Cập nhật template' : 'Đăng template mới';
    if (!s) { destBox.replaceChildren(); return; }
    let msg, cls = 'notice info row';
    if (dest) msg = `Cập nhật "${dest.name}" (${LT.showLabel(dest.show)}): v${dest.version} → v${dest.version + 1}. Thumbnail và MOGRT cũ được thay bằng bản mới.`;
    else if (picked) { cls = 'notice warn row'; msg = `Tên hoặc show khác template đã chọn → sẽ tạo template MỚI. "${picked.name}" giữ nguyên.`; }
    else msg = state.meta.name.trim() && state.meta.show.trim() ? `Tạo template mới trong show "${state.meta.show.trim()}".` : 'Đặt tên và chọn show cho template mới.';
    destBox.replaceChildren(h('div', { class: cls, style: 'margin-top:0' },
      h('span', { class: 'grow' }, msg),
      dest && h('button', { class: 'icon', onClick: () => LT.reveal(dest.dir) }, 'Mở thư mục'),
      picked && h('button', { class: 'icon', title: 'Bỏ chọn template, đăng thành template mới', onClick: () => { state.target = ''; render(); } }, '✕')));
  };
  refreshDest();

  if (!s) {
    nodes.push(h('div', { class: 'empty' },
      h('p', {}, 'Mở comp lower third trong AE rồi bấm "Quét comp đang mở".'),
      h('p', { class: 'small' }, 'Layer text cho phép sửa đặt tên bắt đầu bằng ', h('code', {}, '#'),
        ' (vd ', h('code', {}, '#name'), '); thanh nền tự giãn đặt tên ', h('code', {}, '#bg-name'), '.')));
    app.replaceChildren(...nodes.filter((x) => x instanceof Node));
    return;
  }

  // Thông tin template
  nodes.push(h('div', { class: 'card' },
    h('div', { class: 'muted small', style: 'margin-bottom:6px' },
      `Comp: ${s.name} · ${s.width}×${s.height} · ${(+s.fps).toFixed(2).replace(/\.00$/, '')} fps · ${s.duration.toFixed(2)}s`),
    h('label', { class: 'field' }, h('span', {}, 'Tên template'),
      h('input', { value: state.meta.name, onInput: (e) => { state.meta.name = e.target.value; refreshDest(); } })),
    h('label', { class: 'field' }, h('span', {}, 'Show'), showPicker()),
    h('label', { class: 'field', style: 'margin-bottom:0' }, h('span', {}, 'Ghi chú cho editor'),
      h('input', { value: state.meta.description, onInput: (e) => { state.meta.description = e.target.value; } }))),
  destBox);

  // Trường cho phép sửa
  nodes.push(h('h2', {}, `Trường cho phép sửa (${selectedFields().length})`));
  if (!s.textLayers.length) nodes.push(h('div', { class: 'notice warn' }, 'Comp không có layer text nào.'));
  const fieldCard = h('div', { class: 'card' });
  s.textLayers.forEach((l) => {
    const f = state.fields[l.index];
    fieldCard.append(h('div', { class: 'layer-row' },
      h('input', { type: 'checkbox', checked: f.include, onChange: (e) => { f.include = e.target.checked; render(); } }),
      h('div', {},
        h('div', { class: 'row' }, h('code', {}, l.name), h('span', { class: 'muted small ellipsis grow' }, `"${l.text.replace(/[\r\n]+/g, ' ⏎ ')}"`)),
        h('div', { class: 'muted small' }, `${l.font} · ${Math.round(l.fontSize)}px`),
        f.include && h('div', { class: 'cols' },
          h('input', { value: f.label, placeholder: 'Nhãn trong Premiere (vd: Họ tên)', onInput: (e) => { f.label = e.target.value; } }),
          h('input', { type: 'number', min: 0, value: f.maxChars || '', placeholder: 'Max ký', title: 'Giới hạn ký tự (để trống = không giới hạn)',
            onInput: (e) => { f.maxChars = +e.target.value || 0; } })))));
  });
  if (s.textLayers.length) {
    fieldCard.append(h('div', { class: 'muted small', style: 'border-top:1px solid var(--line);padding-top:6px' },
      'Mọi trường đều cho xuống dòng, ', h('b', {}, 'đậm'), ', ', h('i', {}, 'nghiêng'), ', chỉ số trên (x', h('sup', {}, '2'),
      '). Font đậm/nghiêng tự lấy cùng họ với font đang dùng; họ font không có kiểu đó thì dùng giả lập.'));
    nodes.push(fieldCard);
  }

  if (s.photoLayers?.length) {
    nodes.push(h('h2', {}, 'Ảnh thay được'),
      h('div', { class: 'card' },
        photoFields().map((p) => h('div', { class: 'row small', style: 'padding:3px 0' },
          h('code', {}, p.layer.name), h('span', { class: 'muted' }, '→'),
          p.layer.problem ? h('span', { style: 'color:var(--warn)' }, p.layer.problem)
            : h('span', { style: 'color:var(--ok)' }, `khung ${p.layer.width}×${p.layer.height} (${p.layer.file})`))),
        h('div', { class: 'muted small', style: 'margin-top:4px' }, 'Ảnh editor chọn sẽ được cắt đúng kích thước ảnh mẫu này.')));
  }

  // Thanh nền tự giãn (chỉ hiện khi comp có #bg-…)
  if (s.bgLayers.length) {
    nodes.push(h('h2', {}, 'Thanh nền tự giãn theo chữ'),
      h('div', { class: 'card' },
        h('label', { class: 'row small', style: 'margin-bottom:6px' },
          h('input', { type: 'checkbox', checked: state.autoWidth, onChange: (e) => { state.autoWidth = e.target.checked; } }),
          'Gắn expression tự giãn khi thiết lập'),
        s.bgLayers.map((b) => h('div', { class: 'row small', style: 'padding:3px 0' },
          h('code', {}, b.name), h('span', { class: 'muted' }, '→'),
          !b.hasTextLayer ? h('span', { style: 'color:var(--warn)' }, `không có layer #${b.key}`)
            : !b.hasRect ? h('span', { style: 'color:var(--warn)' }, 'không có Rectangle')
              : b.sizeAnimated ? h('span', { style: 'color:var(--warn)' }, 'Size có keyframe — bỏ qua')
                : h('span', { style: 'color:var(--ok)' }, `giãn theo #${b.key}`)))));
  }

  if (s.fonts.length) nodes.push(h('div', { class: 'notice warn' }, 'Font dùng trong comp: ', s.fonts.join(', '), '. Khi đăng, file font được chép kèm template (trừ Adobe Fonts). Chỉ kèm font mà giấy phép cho phép chia sẻ trong team.'));

  if (lastSetup) {
    const r = lastSetup;
    nodes.push(h('div', { class: r.warnings.length ? 'notice warn' : 'notice ok' },
      h('div', {}, `Đã thêm vào Essential Graphics: ${r.added.join(', ') || '—'}`),
      r.existed.length ? h('div', {}, `Đã có sẵn: ${r.existed.join(', ')}`) : null,
      r.renamed?.length ? h('div', {}, `Đã đổi tên control: ${r.renamed.join(', ')}`) : null,
      r.autoWidth.length ? h('div', {}, `Tự giãn: ${r.autoWidth.join(', ')}`) : null,
      r.warnings.length ? h('ul', {}, r.warnings.map((w) => h('li', {}, w))) : null));
  }

  nodes.push(egMapperCard());
  if (state.status) nodes.push(h('div', { class: 'progress-text' }, state.status));

  nodes.push(h('div', { class: 'footer' },
    h('button', { onClick: runSetup, disabled: state.busy, title: 'Đưa các trường vào Essential Graphics và gắn expression (có thể Undo)' }, 'Thiết lập EG'),
    h('button', { class: 'primary', onClick: publish, disabled: state.busy }, state.busy ? 'Đang đăng…' : 'Đăng lên thư viện')));

  app.replaceChildren(...nodes.filter((x) => x instanceof Node));
}

render();

LT.watchLibrary({
  get: () => state.libDir, set: (d) => { state.libDir = d; store.set('libDir', d); }, busy: () => state.busy,
  onChange: (what) => {
    render();
    if (what === 'moved') toast(`Đã tìm lại thư viện ở ${state.libDir}`, 'success');
    if (what === 'back') toast('Đã kết nối lại thư viện', 'success');
  },
});
