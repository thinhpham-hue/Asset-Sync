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

  /* ---------- Font ---------- */
  /** Tên PostScript của (các) font trong một file .ttf/.otf/.ttc; chỉ đọc bảng name. */
  async function fontNames(file) {
    const B = require('buffer').Buffer, out = [];
    let fh;
    try {
      fh = await fs.promises.open(file, 'r');
      const read = async (pos, len) => { const b = B.alloc(len); const r = await fh.read(b, 0, len, pos); return b.subarray(0, r.bytesRead); };
      const head = await read(0, 12);
      const starts = [0];
      if (head.toString('latin1', 0, 4) === 'ttcf') {
        const n = Math.min(head.readUInt32BE(8), 64), t = await read(12, n * 4);
        starts.length = 0;
        for (let i = 0; i < n; i++) starts.push(t.readUInt32BE(i * 4));
      }
      for (const s of starts) {
        const n = (await read(s + 4, 2)).readUInt16BE(0), dir = await read(s + 12, n * 16);
        for (let i = 0; i < n; i++) {
          if (dir.toString('latin1', i * 16, i * 16 + 4) !== 'name') continue;
          const nm = await read(dir.readUInt32BE(i * 16 + 8), dir.readUInt32BE(i * 16 + 12));
          const count = nm.readUInt16BE(2), base = nm.readUInt16BE(4);
          for (let k = 0; k < count; k++) {
            const r = 6 + k * 12;
            if (nm.readUInt16BE(r + 6) !== 6) continue;
            const raw = B.from(nm.subarray(base + nm.readUInt16BE(r + 10), base + nm.readUInt16BE(r + 10) + nm.readUInt16BE(r + 8)));
            out.push(nm.readUInt16BE(r) === 1 ? raw.toString('latin1') : raw.swap16().toString('utf16le'));
          }
        }
      }
    } catch (e) { /* không phải font hoặc không đọc được */ }
    if (fh) await fh.close().catch(() => {});
    return out;
  }

  /** Font đang có trên máy: { names: Set tên PostScript, files: Set tên file }. Nhớ lại tới khi refresh = true. */
  let fontScan = null;
  function installedFonts(refresh) {
    if (!fontScan || refresh) {
      fontScan = (async () => {
        const env = process.env, names = new Set(), files = new Set();
        const dirs = [path.join(env.WINDIR || 'C:/Windows', 'Fonts'), path.join(env.LOCALAPPDATA || '', 'Microsoft/Windows/Fonts')];
        // Adobe Fonts đã kích hoạt nằm ở đây, tên file không có đuôi.
        for (const s of ['r', 't', 'u', 'w']) dirs.push(path.join(env.APPDATA || '', 'Adobe/CoreSync/plugins/livetype', s));
        for (const d of dirs) {
          const list = (await fs.promises.readdir(d).catch(() => [])).filter((f) => /\.(ttf|otf|ttc)$/i.test(f) || !/\.[a-z]{2,4}$/i.test(f));
          for (let i = 0; i < list.length; i += 32) {
            await Promise.all(list.slice(i, i + 32).map(async (f) => {
              files.add(f.toLowerCase());
              (await fontNames(path.join(d, f))).forEach((n) => names.add(n.toLowerCase()));
            }));
          }
        }
        return { names, files };
      })();
    }
    return fontScan;
  }

  /** Font template cần mà máy này chưa có: [{ ps, file, adobe }]; file rỗng = template không kèm font đó. */
  async function missingFonts(t, refresh) {
    const have = await installedFonts(refresh);
    const pack = t.fontFiles || [];
    return [...new Set(t.fonts || [])].map((ps) => pack.find((f) => f.ps === ps) || { ps, file: '' })
      // Font biến thiên (variable) không ghi đủ tên từng kiểu → so thêm theo tên file.
      .filter((f) => !have.names.has(f.ps.toLowerCase()) && !(f.file && have.files.has(f.file.toLowerCase())));
  }

  /** Cài các file font cho người dùng Windows hiện tại (không cần quyền admin). */
  function installFonts(files) {
    const src = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lt-font-'));
    files.forEach((f) => fs.copyFileSync(f, path.join(src, path.basename(f))));
    const script = path.join(src, 'install.ps1');
    fs.writeFileSync(script, '\ufeff' + FONT_PS1);
    return new Promise((ok, fail) => {
      require('child_process').execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, src],
        { windowsHide: true, timeout: 60000 }, (e, so, se) => {
          fs.readdirSync(src).forEach((f) => { try { fs.unlinkSync(path.join(src, f)); } catch (x) { /* bỏ qua */ } });
          try { fs.rmdirSync(src); } catch (x) { /* bỏ qua */ }
          fontScan = null;
          if (e) fail(new Error('Không cài được font: ' + String(se || e.message).trim().split('\n')[0])); else ok();
        });
    });
  }
  const FONT_PS1 = `param([string]$Src, [string]$Dst = (Join-Path $env:LOCALAPPDATA 'Microsoft\\Windows\\Fonts'), [string]$Key = 'HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts')
$ErrorActionPreference = 'Stop'
Add-Type -Namespace LT -Name Gdi -MemberDefinition '[DllImport("gdi32.dll", CharSet = CharSet.Unicode)] public static extern int AddFontResourceW(string f); [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);'
New-Item -ItemType Directory -Force $Dst | Out-Null
if (-not (Test-Path $Key)) { New-Item -Path $Key -Force | Out-Null }
Get-ChildItem -LiteralPath $Src -File | Where-Object { $_.Extension -match '^\\.(ttf|otf|ttc)$' } | ForEach-Object {
  $to = Join-Path $Dst $_.Name
  if (-not (Test-Path -LiteralPath $to)) { Copy-Item -LiteralPath $_.FullName $to }
  $kind = if ($_.Extension -eq '.otf') { 'OpenType' } else { 'TrueType' }
  New-ItemProperty -Path $Key -Name "$($_.BaseName) ($kind)" -Value $to -PropertyType String -Force | Out-Null
  [void][LT.Gdi]::AddFontResourceW($to)
}
$r = [IntPtr]::Zero
[void][LT.Gdi]::SendMessageTimeout([IntPtr]0xffff, 0x1D, [IntPtr]::Zero, [IntPtr]::Zero, 2, 1000, [ref]$r)
`;

  function pickImage(title) {
    const r = window.cep.fs.showOpenDialogEx(false, false, title, '', ['png', 'jpg', 'jpeg', 'webp', 'bmp'], 'Ảnh');
    const f = r.err === 0 && r.data.length ? r.data[0] : null;
    return f && f.startsWith('file:') ? decodeURI(f).replace(/^file:\/\/\/(?=[A-Za-z]:)/, '') : f;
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

  /* ---------- Đọc/ghi zip và thay ảnh trong MOGRT ---------- */
  /** Mọi file trong zip, giữ nguyên dữ liệu đã nén. */
  function zipEntries(buf) {
    let e = buf.length - 22;
    while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
    if (e < 0) throw new Error('File không phải zip.');
    const out = [];
    let p = buf.readUInt32LE(e + 16);
    for (let n = buf.readUInt16LE(e + 10); n > 0; n--) {
      if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('File zip bị hỏng.');
      const nl = buf.readUInt16LE(p + 28), local = buf.readUInt32LE(p + 42), size = buf.readUInt32LE(p + 20);
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const nameBuf = buf.subarray(p + 46, p + 46 + nl);
      out.push({ nameBuf, name: nameBuf.toString('utf8'), flags: buf.readUInt16LE(p + 8), method: buf.readUInt16LE(p + 10),
        time: buf.readUInt32LE(p + 12), crc: buf.readUInt32LE(p + 16), usize: buf.readUInt32LE(p + 24), raw: buf.subarray(start, start + size) });
      p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return out;
  }

  const zipData = (en) => (en.method === 0 ? en.raw : require('zlib').inflateRawSync(en.raw));

  let crcTable = null;
  function crc32(buf) {
    if (!crcTable) crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  const withData = (en, data) => ({ ...en, method: 8, crc: crc32(data), usize: data.length, raw: require('zlib').deflateRawSync(data) });

  function writeZip(entries) {
    const B = require('buffer').Buffer;
    const parts = [], central = [];
    let pos = 0;
    for (const en of entries) {
      const flags = en.flags & ~8;   // kích thước ghi thẳng ở header, không dùng data descriptor
      const lh = B.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(en.method, 8);
      lh.writeUInt32LE(en.time, 10); lh.writeUInt32LE(en.crc, 14); lh.writeUInt32LE(en.raw.length, 18); lh.writeUInt32LE(en.usize, 22);
      lh.writeUInt16LE(en.nameBuf.length, 26);
      const ch = B.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
      lh.copy(ch, 8, 6, 28);
      ch.writeUInt32LE(pos, 42);
      parts.push(lh, en.nameBuf, en.raw);
      central.push(ch, en.nameBuf);
      pos += 30 + en.nameBuf.length + en.raw.length;
    }
    const cd = B.concat(central), end = B.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(pos, 16);
    return B.concat([...parts, cd, end]);
  }

  const inAegraphic = (mogrtBuf) => {
    const en = zipEntries(mogrtBuf).find((x) => x.name === 'project.aegraphic');
    if (!en) throw new Error('MOGRT này không phải làm từ After Effects.');
    return zipEntries(zipData(en));
  };

  /** Mọi file trong project After Effects của MOGRT: [{ name, data() }]. */
  const aegraphicFiles = (file) => inAegraphic(fs.readFileSync(file)).map((x) => ({ name: x.name, data: () => zipData(x) }));

  /** Đường dẫn (trong project.aegraphic) của file ảnh có tên fileName; '' nếu không có hoặc trùng tên. */
  function mogrtFootage(file, fileName) {
    const want = fileName.normalize('NFC').toLowerCase();
    const hits = inAegraphic(fs.readFileSync(file)).filter((x) => x.name.split('/').pop().normalize('NFC').toLowerCase() === want);
    return hits.length === 1 ? hits[0].name : '';
  }

  /** Dữ liệu ảnh mẫu nằm trong MOGRT. Đọc bất đồng bộ vì file có thể đang được Google Drive tải về. */
  async function mogrtPhoto(file, entry) {
    const en = inAegraphic(await fs.promises.readFile(file)).find((x) => x.name === entry);
    if (!en) throw new Error('Không tìm thấy ảnh mẫu trong template.');
    return zipData(en);
  }

  const swapEntries = (aegraphic, photos) => {
    const left = new Map(photos.map((p) => [p.entry, p.data]));
    const inner = zipEntries(aegraphic).map((x) => {
      if (!left.has(x.name)) return x;
      const d = left.get(x.name); left.delete(x.name);
      return withData(x, d);
    });
    if (left.size) throw new Error('Không tìm thấy ảnh gốc trong template. Nhờ team animation đăng lại từ AE.');
    return writeZip(inner);
  };

  /** Bản .aegraphic (file Premiere giữ cho clip đã chèn) với ảnh khác, ghi ra outFile. */
  function aegraphicWithPhotos(srcFile, photos, outFile) {
    fs.writeFileSync(outFile, swapEntries(fs.readFileSync(srcFile), photos));
    return outFile;
  }

  /**
   * Tạo MOGRT mới với ảnh khác. photos: [{ entry, data }].
   * name PHẢI khác nhau giữa các bản: trùng tên thì Premiere lấy lại ảnh cũ trong bộ nhớ đệm dù file đã đúng.
   */
  function mogrtWithPhotos(srcFile, photos, name, outFile) {
    const B = require('buffer').Buffer;
    const outer = zipEntries(fs.readFileSync(srcFile)).map((en) => {
      if (en.name === 'project.aegraphic') {
        return withData(en, swapEntries(zipData(en), photos));
      }
      if (en.name === 'definition.json') {
        const def = JSON.parse(zipData(en).toString('utf8').replace(/^\uFEFF/, ''));
        def.capsuleID = require('crypto').randomUUID();
        def.capsuleName = name;
        (def.capsuleNameLocalized?.strDB || []).forEach((s) => { s.str = name; });
        return withData(en, B.from(JSON.stringify(def), 'utf8'));
      }
      return en;
    });
    fs.writeFileSync(outFile, writeZip(outer));
    return outFile;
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

  window.LT = { fontNames, installedFonts, missingFonts, installFonts, FONT_PS1, mogrtPhoto, mogrtFootage, mogrtWithPhotos, aegraphicWithPhotos, aegraphicFiles, pickImage, findMovedLib, watchLibrary, mogrtCapsuleId, readZipEntry, confirm: confirmBox, listShows, filterTemplates, showLabel, fileUrl, reveal, NO_SHOW, fs, path, initHost, callHost, pickFolder, listTemplates, slug, store, h, toast };
})();
