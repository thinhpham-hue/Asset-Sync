import './styles.css';
import { templates, instances } from './store.js';
import { analyzeLottie, buildAnimationData, loadTemplateFonts, fontCss } from './template.js';
import { GOOGLE_FONTS, fileToDataUrl } from './fonts.js';
import { mountAnimation } from './player.js';
import { renderFrames, toPngZip, encodeVideo, downloadBlob } from './exporter.js';

/* ---------- helpers ---------- */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const slug = (s) => (s || 'lower-third').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
  .replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'lower-third';
const fmtTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

function toast(msg, type = 'info') {
  const t = h('div', { class: `toast toast-${type}` }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3200);
}

const app = document.getElementById('app');
let cleanup = [];
function onLeave(fn) { cleanup.push(fn); }

/* ---------- live preview ---------- */
async function createPreview(stage, tpl, getValues, { autoplay = true, onFrame } = {}) {
  const fontMap = await loadTemplateFonts(tpl);
  let anim = null;
  let destroyed = false;
  const render = async (keepFrame = true) => {
    const frame = anim ? anim.currentFrame : 0;
    const playing = anim ? !anim.isPaused : autoplay;
    const data = buildAnimationData(tpl, getValues(), fontMap);
    const holder = h('div', { class: 'lottie-holder' });
    stage.append(holder);
    const next = await mountAnimation(holder, data, tpl.glows, { autoplay: false });
    if (destroyed) { next.destroy(); holder.remove(); return; }
    if (keepFrame) next.goToAndStop(frame, true);
    if (playing) next.play();
    if (onFrame) next.addEventListener('enterFrame', () => onFrame(next));
    const old = anim;
    anim = next;
    if (old) { old.destroy(); old.wrapper?.remove(); }
    onFrame?.(anim);
  };
  await render(false);
  return {
    get anim() { return anim; },
    fontMap,
    update: debounce(() => render(true), 120),
    destroy() { destroyed = true; anim?.destroy(); stage.innerHTML = ''; },
  };
}

function stageBox(tpl, bg = 'checker') {
  const stage = h('div', { class: `stage bg-${bg}`, style: { aspectRatio: `${tpl.width} / ${tpl.height}` } });
  return stage;
}

/* ---------- views ---------- */
async function viewLibrary() {
  const list = await templates.list();
  const grid = h('div', { class: 'grid' });
  const page = h('section', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Thư viện lower third'),
        h('p', { class: 'muted' }, 'Chọn một template để tạo bản mới với nội dung của bạn.')),
      h('a', { class: 'btn', href: '#/upload' }, '+ Upload template')),
    grid);
  app.replaceChildren(page);

  if (!list.length) {
    grid.replaceWith(h('div', { class: 'empty' },
      h('p', {}, 'Chưa có template nào.'),
      h('button', { class: 'btn primary', onClick: async () => { await seedSample(); route(); } }, 'Thêm template mẫu')));
    return;
  }

  for (const tpl of list) {
    const stage = stageBox(tpl, 'dark');
    const card = h('article', { class: 'card' },
      stage,
      h('div', { class: 'card-body' },
        h('div', { class: 'card-title' }, tpl.name),
        h('div', { class: 'muted small' },
          `${tpl.width}×${tpl.height} · ${tpl.fps} fps · ${tpl.duration.toFixed(1)}s · ${tpl.fields.length} trường`),
        h('div', { class: 'card-actions' },
          h('a', { class: 'btn primary', href: `#/new/${tpl.id}` }, 'Tạo bản'),
          h('a', { class: 'btn ghost', href: `#/tpl/${tpl.id}` }, 'Cài đặt'),
          h('button', {
            class: 'btn ghost danger', title: 'Xóa template',
            onClick: async () => {
              if (!confirm(`Xóa template "${tpl.name}"?`)) return;
              await templates.remove(tpl.id); route();
            },
          }, 'Xóa'))));
    grid.append(card);
    createPreview(stage, tpl, () => Object.fromEntries(tpl.fields.map((f) => [f.key, f.defaultValue])))
      .then((p) => onLeave(() => p.destroy()))
      .catch((e) => { stage.append(h('div', { class: 'stage-error' }, e.message)); });
  }
}

async function viewInstances() {
  const [list, tpls] = await Promise.all([instances.list(), templates.list()]);
  const byId = Object.fromEntries(tpls.map((t) => [t.id, t]));
  const rows = list.map((inst) => {
    const tpl = byId[inst.templateId];
    return h('tr', {},
      h('td', {}, h('a', { href: `#/inst/${inst.id}` }, inst.name || '(chưa đặt tên)')),
      h('td', { class: 'muted' }, tpl ? tpl.name : 'Template đã bị xóa'),
      h('td', { class: 'muted small' }, Object.values(inst.values).join(' · ').slice(0, 80)),
      h('td', { class: 'muted small' }, new Date(inst.updatedAt).toLocaleString('vi-VN')),
      h('td', { class: 'right' },
        tpl && h('a', { class: 'btn ghost', href: `#/inst/${inst.id}` }, 'Mở'),
        h('button', { class: 'btn ghost danger', onClick: async () => {
          if (!confirm('Xóa bản này?')) return;
          await instances.remove(inst.id); route();
        } }, 'Xóa')));
  });
  app.replaceChildren(h('section', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Bản đã tạo'),
      h('p', { class: 'muted' }, 'Các lower third đã điền nội dung và lưu lại.'))),
    list.length
      ? h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Tên bản'), h('th', {}, 'Template'), h('th', {}, 'Nội dung'), h('th', {}, 'Cập nhật'), h('th', {}))),
        h('tbody', {}, rows))
      : h('div', { class: 'empty' }, h('p', {}, 'Chưa có bản nào.'), h('a', { class: 'btn primary', href: '#/' }, 'Đến thư viện'))));
}

/* ----- Template setup (upload / cài đặt) ----- */
async function viewTemplateSetup(id) {
  let tpl = id ? await templates.get(id) : null;
  if (id && !tpl) return notFound();

  const body = h('div', { class: 'setup' });
  app.replaceChildren(h('section', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {},
      h('h1', {}, tpl ? `Cài đặt: ${tpl.name}` : 'Upload template'),
      h('p', { class: 'muted' }, 'Dành cho team animation: upload file Lottie JSON xuất từ After Effects (Bodymovin).'))),
    body));

  const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true,
    onChange: (e) => e.target.files[0] && loadFile(e.target.files[0]) });
  const drop = h('label', { class: 'dropzone' },
    fileInput,
    h('div', { class: 'drop-icon' }, '⬆'),
    h('strong', {}, tpl ? 'Thay file Lottie JSON khác' : 'Kéo thả file Lottie JSON vào đây'),
    h('span', { class: 'muted small' }, 'hoặc bấm để chọn file · layer text đặt tên #name, #title… · thanh nền đặt tên #bg-name…'));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  const editor = h('div');
  body.append(drop, editor);

  async function loadFile(file) {
    try {
      const data = JSON.parse(await file.text());
      const info = analyzeLottie(data);
      const prev = tpl;
      tpl = { ...info, id: prev?.id, data, fileName: file.name };
      if (prev) {
        tpl.name = prev.name;
        tpl.fields = info.fields.map((f) => ({ ...f, ...(prev.fields.find((p) => p.key === f.key) || {}), font: f.font, size: f.size }));
        tpl.fonts = info.fonts.map((f) => ({ ...f, config: prev.fonts.find((p) => p.fName === f.fName)?.config || f.config }));
      }
      renderEditor();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  let preview;
  onLeave(() => preview?.destroy());

  function renderEditor() {
    preview?.destroy();
    if (!tpl) { editor.replaceChildren(); return; }
    const stage = stageBox(tpl, 'checker');
    const refresh = () => preview?.update();
    const reloadFonts = async () => {
      preview?.destroy();
      try {
        preview = await createPreview(stage, tpl, () => Object.fromEntries(tpl.fields.map((f) => [f.key, f.defaultValue])));
      } catch (e) { toast(e.message, 'error'); }
    };

    const fieldRows = tpl.fields.map((f) => h('div', { class: 'row-card' },
      h('div', { class: 'row-title' }, h('code', {}, '#' + f.key),
        tpl.autoWidth?.includes(f.key) && h('span', { class: 'tag' }, 'nền tự giãn theo chữ')),
      h('div', { class: 'cols' },
        field('Nhãn hiển thị', h('input', { value: f.label, onInput: (e) => { f.label = e.target.value; } })),
        field('Giới hạn ký tự (0 = không)', h('input', { type: 'number', min: 0, value: f.maxChars,
          onInput: (e) => { f.maxChars = +e.target.value || 0; } }))),
      field('Nội dung mặc định', h(f.multiline ? 'textarea' : 'input', { value: f.defaultValue, rows: 2,
        onInput: (e) => { f.defaultValue = e.target.value; refresh(); } })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.multiline,
        onChange: (e) => { f.multiline = e.target.checked; renderEditor(); } }), 'Cho phép xuống dòng')));

    const fontRows = tpl.fonts.map((f) => {
      const c = f.config;
      const famSel = h('select', { onChange: (e) => { c.family = e.target.value; reloadFonts(); } },
        GOOGLE_FONTS.map((g) => h('option', { value: g, selected: g === c.family }, g)));
      const wSel = h('select', { onChange: (e) => { c.weight = +e.target.value; reloadFonts(); } },
        [100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => h('option', { value: w, selected: w === c.weight }, w)));
      const fileIn = h('input', { type: 'file', accept: '.ttf,.otf,.woff,.woff2', onChange: async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        Object.assign(c, { source: 'file', dataUrl: await fileToDataUrl(file), fileName: file.name });
        renderEditor();
      } });
      return h('div', { class: 'row-card' },
        h('div', { class: 'row-title' }, h('code', {}, f.fName), h('span', { class: 'muted small' }, `trong AE: ${f.fFamily} ${f.fStyle}`)),
        h('div', { class: 'seg' },
          h('button', { class: c.source === 'google' ? 'on' : '', onClick: () => { c.source = 'google'; delete c.dataUrl; renderEditor(); } }, 'Google Fonts'),
          h('button', { class: c.source === 'file' ? 'on' : '', onClick: () => fileIn.click() }, 'Upload file font')),
        c.source === 'google'
          ? h('div', { class: 'cols' }, field('Font', famSel), field('Độ đậm', wSel),
            field('Nghiêng', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: c.italic,
              onChange: (e) => { c.italic = e.target.checked; reloadFonts(); } }), 'Italic')))
          : h('div', { class: 'muted small' }, `Đang dùng file: ${c.fileName || 'font đã upload'}`),
        h('div', { hidden: true }, fileIn));
    });

    const glowRows = Object.entries(tpl.glows).map(([layer, g]) => h('div', { class: 'row-card' },
      h('div', { class: 'row-title' }, h('code', {}, layer),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: g.enabled,
          onChange: (e) => { g.enabled = e.target.checked; refresh(); } }), 'Bật'),
        h('button', { class: 'btn ghost danger small', onClick: () => { delete tpl.glows[layer]; renderEditor(); } }, 'Gỡ')),
      h('div', { class: 'cols' },
        field('Màu', h('input', { type: 'color', value: g.color, onInput: (e) => { g.color = e.target.value; refresh(); } })),
        field(`Bán kính`, h('input', { type: 'range', min: 1, max: 80, value: g.radius, onInput: (e) => { g.radius = +e.target.value; refresh(); } })),
        field(`Cường độ`, h('input', { type: 'range', min: 0.1, max: 4, step: 0.1, value: g.intensity, onInput: (e) => { g.intensity = +e.target.value; refresh(); } })))));

    const addGlowSel = h('select', {},
      h('option', { value: '' }, '+ Thêm Glow cho layer…'),
      tpl.layerNames.filter((n) => !tpl.glows[n]).map((n) => h('option', { value: n }, n)));
    addGlowSel.addEventListener('change', () => {
      if (!addGlowSel.value) return;
      tpl.glows[addGlowSel.value] = { enabled: true, radius: 20, intensity: 1.2, color: '#7fc4ff' };
      renderEditor();
    });

    editor.replaceChildren(h('div', { class: 'setup-grid' },
      h('div', { class: 'setup-preview' },
        stage,
        h('div', { class: 'muted small' }, `${tpl.fileName || ''} · ${tpl.width}×${tpl.height} · ${tpl.fps} fps · ${tpl.duration.toFixed(2)}s`),
        tpl.warnings.length ? h('div', { class: 'warn' }, h('strong', {}, 'Lưu ý'), h('ul', {}, tpl.warnings.map((w) => h('li', {}, w)))) : null),
      h('div', { class: 'setup-form' },
        field('Tên template', h('input', { value: tpl.name, onInput: (e) => { tpl.name = e.target.value; } })),
        h('h3', {}, `Trường được sửa (${tpl.fields.length})`), fieldRows,
        h('h3', {}, 'Font'), tpl.fonts.length ? fontRows : h('p', { class: 'muted small' }, 'File không khai báo font.'),
        h('h3', {}, 'Glow (dựng lại bằng SVG filter)'),
        h('p', { class: 'muted small' }, 'Glow của AE được đọc tự động nếu có trong file. Drop Shadow & Gaussian Blur chạy sẵn, không cần cài.'),
        glowRows, addGlowSel,
        h('div', { class: 'sticky-actions' },
          h('a', { class: 'btn ghost', href: '#/' }, 'Hủy'),
          h('button', { class: 'btn primary', onClick: async () => {
            const saved = await templates.save(tpl);
            toast('Đã lưu template', 'success');
            location.hash = `#/new/${saved.id}`;
          } }, 'Lưu template')))));
    reloadFonts();
  }

  if (tpl) renderEditor();
}

function field(label, input) {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

/* ----- Editor: tạo bản từ template ----- */
async function viewEditor({ templateId, instanceId }) {
  let inst = instanceId ? await instances.get(instanceId) : null;
  const tpl = await templates.get(inst ? inst.templateId : templateId);
  if (!tpl) return notFound();
  inst ||= {
    templateId: tpl.id, name: '',
    values: Object.fromEntries(tpl.fields.map((f) => [f.key, f.defaultValue])),
  };
  tpl.fields.forEach((f) => { if (!(f.key in inst.values)) inst.values[f.key] = f.defaultValue; });

  let bg = 'checker';
  const stage = stageBox(tpl, bg);
  const timeLabel = h('span', { class: 'mono small' }, '0:00.00');
  const scrub = h('input', { type: 'range', min: 0, max: Math.round(tpl.data.op - tpl.data.ip) - 1, value: 0, class: 'scrub' });
  const playBtn = h('button', { class: 'btn icon', title: 'Phát / dừng' }, '❚❚');
  let preview;

  const bgButtons = [['checker', 'Ô caro'], ['dark', 'Tối'], ['light', 'Sáng'], ['green', 'Phông xanh'], ['photo', 'Ảnh mẫu']]
    .map(([k, label]) => h('button', { class: k === bg ? 'on' : '', onClick: (e) => {
      stage.classList.remove(`bg-${bg}`); bg = k; stage.classList.add(`bg-${bg}`);
      e.target.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.target));
    } }, label));

  const inputs = tpl.fields.map((f) => {
    const counter = h('span', { class: 'counter' });
    const setCounter = () => {
      const n = [...(inst.values[f.key] || '')].length;
      counter.textContent = f.maxChars ? `${n}/${f.maxChars}` : `${n}`;
      counter.classList.toggle('over', !!f.maxChars && n > f.maxChars);
    };
    const input = h(f.multiline ? 'textarea' : 'input', {
      value: inst.values[f.key], rows: 2, maxLength: f.maxChars || undefined, placeholder: f.defaultValue,
      onInput: (e) => { inst.values[f.key] = e.target.value; setCounter(); preview?.update(); },
    });
    setCounter();
    return h('label', { class: 'field' }, h('span', {}, f.label, counter), input);
  });

  const nameInput = h('input', { value: inst.name, placeholder: 'VD: Phỏng vấn – Khách mời 1', onInput: (e) => { inst.name = e.target.value; } });

  // Export UI
  let format = 'mov';
  let scale = 1;
  const fmtSeg = h('div', { class: 'seg vertical' }, [
    ['mov', 'MOV ProRes 4444', 'Premiere / Resolve / AE'],
    ['webm', 'WebM alpha', 'Web, OBS, vMix — nhẹ'],
    ['png', 'PNG sequence (.zip)', 'Dùng được ở mọi phần mềm'],
  ].map(([k, title, sub]) => h('button', { class: k === format ? 'on' : '', onClick: (e) => {
    format = k;
    fmtSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
  } }, h('strong', {}, title), h('span', { class: 'muted small' }, sub))));
  const scaleSel = h('select', { onChange: (e) => { scale = +e.target.value; } },
    h('option', { value: 1 }, `100% (${tpl.width}×${tpl.height})`),
    h('option', { value: 0.6667 }, `66% (${Math.round(tpl.width * 0.6667)}×${Math.round(tpl.height * 0.6667)})`),
    h('option', { value: 0.5 }, `50% (${tpl.width / 2}×${tpl.height / 2})`));
  const bar = h('div', { class: 'progress' }, h('div'));
  const status = h('div', { class: 'muted small status' });
  const exportBtn = h('button', { class: 'btn primary block' }, '⬇ Tải về (nền trong suốt)');
  let abort;

  const setProgress = (p, text) => {
    bar.firstChild.style.width = `${Math.round(p * 100)}%`;
    if (text) status.textContent = text;
  };

  exportBtn.addEventListener('click', async () => {
    if (abort) { abort.abort(); return; }
    const over = tpl.fields.find((f) => f.maxChars && [...(inst.values[f.key] || '')].length > f.maxChars);
    if (over) return toast(`"${over.label}" vượt quá ${over.maxChars} ký tự`, 'error');
    abort = new AbortController();
    exportBtn.textContent = 'Hủy';
    bar.classList.add('on');
    const base = slug(inst.name || Object.values(inst.values)[0] || tpl.name);
    const t0 = performance.now();
    try {
      const data = buildAnimationData(tpl, inst.values, preview.fontMap);
      const rendered = await renderFrames({
        data, glows: tpl.glows, fontCss: fontCss(preview.fontMap), scale, signal: abort.signal,
        onProgress: (p) => setProgress(format === 'png' ? p * 0.9 : p * 0.4, `Đang vẽ khung hình… ${Math.round(p * 100)}%`),
      });
      let blob;
      let ext;
      if (format === 'png') {
        setProgress(0.95, 'Đang nén file zip…');
        blob = await toPngZip(rendered, base);
        ext = 'zip';
      } else {
        blob = await encodeVideo(rendered, format, {
          onStage: (s) => { status.textContent = s; },
          onProgress: (p) => setProgress(0.4 + p * 0.6, `Đang mã hóa video… ${Math.round(p * 100)}%`),
        });
        ext = format;
      }
      setProgress(1, `Xong trong ${((performance.now() - t0) / 1000).toFixed(1)}s · ${(blob.size / 1048576).toFixed(1)} MB`);
      downloadBlob(blob, `${base}.${ext}`);
    } catch (e) {
      if (e.name === 'AbortError') setProgress(0, 'Đã hủy.');
      else { console.error(e); setProgress(0, ''); toast('Xuất file lỗi: ' + e.message, 'error'); }
    } finally {
      abort = null;
      exportBtn.textContent = '⬇ Tải về (nền trong suốt)';
      setTimeout(() => bar.classList.remove('on'), 1500);
    }
  });

  app.replaceChildren(h('section', { class: 'page editor' },
    h('div', { class: 'page-head' }, h('div', {},
      h('a', { class: 'muted small back', href: '#/' }, '← Thư viện'),
      h('h1', {}, inst.id ? (inst.name || 'Bản chưa đặt tên') : `Tạo bản mới`),
      h('p', { class: 'muted' }, `Template: ${tpl.name}`))),
    h('div', { class: 'editor-grid' },
      h('div', { class: 'editor-stage' },
        stage,
        h('div', { class: 'transport' }, playBtn, scrub, timeLabel),
        h('div', { class: 'seg' }, bgButtons)),
      h('aside', { class: 'panel' },
        h('h3', {}, 'Nội dung'),
        inputs,
        h('h3', {}, 'Lưu bản'),
        field('Tên bản', nameInput),
        h('button', { class: 'btn block', onClick: async () => {
          const isNew = !inst.id;
          inst = await instances.save(inst);
          toast('Đã lưu bản', 'success');
          if (isNew) history.replaceState(null, '', `#/inst/${inst.id}`);
        } }, 'Lưu bản'),
        h('h3', {}, 'Xuất file'),
        fmtSeg,
        field('Độ phân giải', scaleSel),
        exportBtn, bar, status))));

  try {
    preview = await createPreview(stage, tpl, () => inst.values, {
      onFrame: (a) => {
        scrub.value = Math.round(a.currentFrame);
        timeLabel.textContent = fmtTime(a.currentFrame / tpl.fps);
        playBtn.textContent = a.isPaused ? '▶' : '❚❚';
      },
    });
    onLeave(() => { abort?.abort(); preview.destroy(); });
  } catch (e) {
    stage.append(h('div', { class: 'stage-error' }, 'Không tải được font: ' + e.message));
  }
  playBtn.addEventListener('click', () => {
    const a = preview?.anim;
    if (!a) return;
    if (a.isPaused) a.play(); else a.pause();
    playBtn.textContent = a.isPaused ? '▶' : '❚❚';
  });
  scrub.addEventListener('input', () => {
    const a = preview?.anim;
    if (!a) return;
    a.goToAndStop(+scrub.value, true);
    timeLabel.textContent = fmtTime(+scrub.value / tpl.fps);
    playBtn.textContent = '▶';
  });
}

function notFound() {
  app.replaceChildren(h('section', { class: 'page empty' }, h('p', {}, 'Không tìm thấy.'), h('a', { class: 'btn', href: '#/' }, 'Về thư viện')));
}

/* ---------- sample + router ---------- */
async function seedSample() {
  const data = await (await fetch('/samples/lt-corporate-blue.json')).json();
  const info = analyzeLottie(data);
  info.name = 'Corporate Blue (mẫu)';
  info.fields.forEach((f) => {
    if (f.key === 'name') { f.label = 'Họ tên'; f.maxChars = 32; }
    if (f.key === 'title') { f.label = 'Chức danh'; f.maxChars = 48; }
  });
  await templates.save({ ...info, data, fileName: 'lt-corporate-blue.json' });
}

async function route() {
  cleanup.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  cleanup = [];
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#/${parts[0]}`));
  window.scrollTo(0, 0);
  switch (parts[0]) {
    case '': return viewLibrary();
    case 'instances': return viewInstances();
    case 'upload': return viewTemplateSetup();
    case 'tpl': return viewTemplateSetup(parts[1]);
    case 'new': return viewEditor({ templateId: parts[1] });
    case 'inst': return viewEditor({ instanceId: parts[1] });
    default: return notFound();
  }
}

window.addEventListener('hashchange', route);
(async () => {
  if (!localStorage.getItem('lt-seeded')) {
    localStorage.setItem('lt-seeded', '1');
    if (!(await templates.list()).length) await seedSample().catch(console.error);
  }
  route();
})();
