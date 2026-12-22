// Cầu nối panel (CEP) ↔ ExtendScript, và thao tác thư viện template trên ổ đĩa.
/* global window */
(function () {
  const fs = require('fs');
  const path = require('path');

  function rawEval(script) {
    return new Promise((resolve) => window.__adobe_cep__.evalScript(script, resolve));
  }

  // Nạp các file .jsx của extension vào host một lần (json.jsx trước, rồi file chính).
  let ready = null;
  function initHost(files) {
    // Giống CSInterface.getSystemPath: trả về "file:///C:/..." đã mã hóa URI.
    const ext = decodeURI(window.__adobe_cep__.getSystemPath('extension'))
      .replace(/^file:\/\/\/(?=[A-Za-z]:)/, '').replace(/^file:\/\//, '').replace(/\\/g, '/');
    ready = (async () => {
      for (const f of files) {
        const r = await rawEval(`try { $.evalFile(${JSON.stringify(ext + '/host/' + f)}); 'ok' } catch (e) { 'ERR ' + e.message }`);
        if (r !== 'ok') throw new Error(`Không nạp được ${f}: ${r}`);
      }
    })();
    return ready;
  }

  /** Gọi hàm ExtendScript `fnName(payload)` ở host, trả Promise với data. */
  async function callHost(fnName, payload) {
    if (ready) await ready;
    return new Promise((resolve, reject) => {
      const arg = payload === undefined ? '' : encodeURIComponent(JSON.stringify(payload));
      window.__adobe_cep__.evalScript(`LT_call(${fnName}, "${arg}")`, (res) => {
        let r;
        try { r = JSON.parse(res); } catch (e) { return reject(new Error('Host trả về lỗi: ' + res)); }
        if (r.ok) resolve(r.data); else reject(new Error(r.error));
      });
    });
  }

  function pickFolder(title) {
    const r = window.cep.fs.showOpenDialogEx(false, true, title || 'Chọn thư mục', '');
    return r && r.data && r.data.length ? r.data[0] : null;
  }

  /*
   * Cấu trúc thư viện (một thư mục dùng chung: ổ mạng, Google Drive, Dropbox, CC Files…):
   *   <thư viện>/<Show>/<id>/template.mogrt
   *   <thư viện>/<Show>/<id>/template.json   (tên, nhóm, trường sửa, giới hạn ký tự, font…)
   *   <thư viện>/<Show>/<id>/thumb.png
   * Template nằm thẳng trong thư mục gốc (bản cũ) được xếp vào "Chưa phân loại".
   */
  const NO_SHOW = '';

  function fileUrl(p) {
    return 'file:///' + p.replace(/\\/g, '/').split('/').map((seg, i) => (i === 0 && /:$/.test(seg) ? seg : encodeURIComponent(seg))).join('/');
  }

  function readTemplate(dir, show) {
    const metaPath = path.join(dir, 'template.json');
    if (!fs.existsSync(metaPath)) return null;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const thumb = path.join(dir, 'thumb.png');
      return {
        ...meta,
        show,
        dir,
        mogrtPath: path.join(dir, 'template.mogrt'),
        thumbUrl: fs.existsSync(thumb) ? fileUrl(thumb) + '?v=' + encodeURIComponent(meta.updatedAt || '') : null,
      };
    } catch (e) { return null; }
  }

  const subdirs = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'))
    .map((d) => d.name);

  function listTemplates(libDir) {
    if (!libDir || !fs.existsSync(libDir)) return [];
    const out = [];
    for (const name of subdirs(libDir)) {
      const dir = path.join(libDir, name);
      const direct = readTemplate(dir, NO_SHOW);
      if (direct) { out.push(direct); continue; }
      for (const sub of subdirs(dir)) {
        const t = readTemplate(path.join(dir, sub), name);
        if (t) out.push(t);
      }
    }
    return out.sort((a, b) => a.show.localeCompare(b.show) || a.name.localeCompare(b.name));
  }

  /**
   * Thư viện biến mất (Google Drive đăng nhập lại và đổi chữ ổ đĩa) → tìm cùng đường dẫn ở ổ khác.
   * Chỉ nhận khi đúng MỘT ổ có thư mục đó và bên trong thật sự có template. Chạy bất đồng bộ để ổ mạng treo không làm đứng panel.
   */
  async function findMovedLib(libDir) {
    const m = /^([A-Za-z]):[\\/]+(.*[^\\/])[\\/]*$/.exec(libDir || '');
    if (!m || !fs.promises) return '';
    const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((c) => c !== m[1].toUpperCase());
    const hits = (await Promise.all(letters.map(async (c) => {
      const p = c + libDir.slice(1);
      return (await exists(p)) ? p : '';
    }))).filter((p) => { try { return p && listTemplates(p).length > 0; } catch (e) { return false; } });
    return hits.length === 1 ? hits[0] : '';
  }

  const exists = (p) => fs.promises.access(p).then(() => true, () => false);

  /** Theo dõi thư viện: onChange('lost' | 'back' | 'moved'). Mỗi lần chỉ một lượt kiểm tra chạy. */
  function watchLibrary({ get, set, busy, onChange, every = 5000 }) {
    if (!fs.promises) return;
    let ok = null, okDir = '', running = false;
    const tick = async () => {
      const dir = get();
      if (running || !dir || busy() || document.hidden) return;
      running = true;
      try {
        const here = await exists(dir);
        if (!here) {
          const moved = await findMovedLib(dir);
          if (moved && get() === dir && !busy()) {
            set(moved); ok = true; okDir = moved;
            onChange('moved');
            return;
          }
        }
        if (get() !== dir) return;
        const changed = okDir === dir ? here !== ok : !here;
        ok = here; okDir = dir;
        if (changed) onChange(here ? 'back' : 'lost');
      } finally { running = false; }
    };
    tick();
    setInterval(tick, every);
  }

  /** Đọc một file trong file zip (MOGRT là zip) — chỉ dùng Node có sẵn, không cần thư viện. */
  function readZipEntry(file, entryName) {
    const buf = fs.readFileSync(file);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('File không phải zip: ' + file);
    let p = buf.readUInt32LE(eocd + 16);
    const count = buf.readUInt16LE(eocd + 10);
    for (let n = 0; n < count && buf.readUInt32LE(p) === 0x02014b50; n++) {
      const method = buf.readUInt16LE(p + 10);
      const compSize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const local = buf.readUInt32LE(p + 42);
      const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
      if (name === entryName) {
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const data = buf.subarray(start, start + compSize);
        return method === 0 ? data : require('zlib').inflateRawSync(data);
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  }

  /**
   * capsuleID của MOGRT: Premiere giải nén mỗi MOGRT vào "Motion Graphics Template Media/<capsuleID>/",
   * nên nhờ nó biết clip trên timeline đến từ template nào, phiên bản nào. Lưu đệm theo ngày sửa file.
   */
  function mogrtCapsuleId(file) {
    try {
      const st = fs.statSync(file);
      const sig = `${st.mtimeMs}|${st.size}`;
      const cached = store.get('cap.' + file, null);
      if (cached && cached.sig === sig) return cached.id;
      const raw = readZipEntry(file, 'definition.json');
      const id = raw ? JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')).capsuleID || '' : '';
      store.set('cap.' + file, { sig, id });
      return id;
    } catch (e) { return ''; }
  }

  /** Danh sách show = thư mục con của thư viện không phải là template. */
  function listShows(libDir) {
    if (!libDir || !fs.existsSync(libDir)) return [];
    return subdirs(libDir).filter((n) => !fs.existsSync(path.join(libDir, n, 'template.json'))).sort((a, b) => a.localeCompare(b));
  }

  /** Lọc template theo show + từ khóa (không phân biệt dấu tiếng Việt). */
  function fold(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  }
  function filterTemplates(list, { show, query }) {
    const q = fold(query).trim().split(/\s+/).filter(Boolean);
    return list.filter((t) => {
      if (show !== undefined && show !== null && show !== '*' && t.show !== show) return false;
      if (!q.length) return true;
      const hay = fold([t.name, t.show, t.category, t.description, ...(t.fields || []).map((f) => f.label)].join(' '));
      return q.every((w) => hay.includes(w));
    });
  }

  function showLabel(show) { return show || 'Chưa phân loại'; }

  function reveal(p) {
    require('child_process').exec(`explorer "${p.replace(/\//g, '\\')}"`);
  }

  function slug(s) {
    return (s || 'template').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
      .replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'template';
  }

  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem('lt.' + k)) ?? d; } catch { return d; } },
    set: (k, v) => localStorage.setItem('lt.' + k, JSON.stringify(v)),
  };

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.className = v;
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  function toast(msg, type) {
    const t = h('div', { class: 'toast ' + (type || '') }, msg);
    document.body.append(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3500);
  }

  /** Hộp thoại xác nhận trong panel (không dùng confirm() của trình duyệt). */
  function confirmBox(message, okLabel) {
    return new Promise((resolve) => {
      const close = (v) => { wrap.remove(); resolve(v); };
      const wrap = h('div', { class: 'modal' },
        h('div', { class: 'modal-box' },
          h('div', { style: 'margin-bottom:12px' }, message),
          h('div', { class: 'row', style: 'justify-content:flex-end' },
            h('button', { onClick: () => close(false) }, 'Hủy'),
            h('button', { class: 'primary', onClick: () => close(true) }, okLabel || 'OK'))));
      document.body.append(wrap);
    });
  }

  window.LT = { findMovedLib, watchLibrary, mogrtCapsuleId, readZipEntry, confirm: confirmBox, listShows, filterTemplates, showLabel, fileUrl, reveal, NO_SHOW, fs, path, initHost, callHost, pickFolder, listTemplates, slug, store, h, toast };
})();
