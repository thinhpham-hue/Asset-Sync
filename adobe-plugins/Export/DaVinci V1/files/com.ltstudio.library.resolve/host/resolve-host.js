// Các lệnh giao diện LT Library gọi (cùng tên với host/library.jsx của Premiere), thực hiện bằng API của DaVinci Resolve.
// Lower third trong Resolve là file MOV nền trong suốt; nội dung đã điền nằm ở file .json cạnh nó.
(function () {
  const fs = require('fs'), path = require('path'), os = require('os');
  const LTR = window.LTR, LT = window.LT, ae = LTR.ae;
  const BIN = 'LT Library';

  /* ---------- thư mục render + thanh trạng thái ---------- */
  const renderRoot = () => LT.store.get('renderDir', '') || path.join(os.homedir(), 'Videos', 'LT Library Renders');
  const cacheDir = () => path.join(renderRoot(), '_templates');
  const safe = (s) => String(s).normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').slice(0, 60) || 'LT';
  function status(text) {
    const bar = document.getElementById('ltr-bar'), el = document.getElementById('ltr-text');
    if (!bar) return;
    bar.classList.toggle('busy', !!text);
    el.textContent = text || 'File render: ' + renderRoot();
    el.title = el.textContent;
  }
  const btn = document.getElementById('ltr-dir');
  if (btn) btn.onclick = () => { const d = LT.pickFolder('Chọn thư mục lưu file lower third đã render'); if (d) { LT.store.set('renderDir', path.normalize(d)); status(''); } };
  status('');

  /* ---------- Resolve ---------- */
  async function context() {
    const R = await LTR.resolve();
    const project = await (await R.GetProjectManager()).GetCurrentProject();
    const tl = project && await project.GetCurrentTimeline();
    if (!tl) return { R, project, tl: null };
    const fps = parseFloat(await tl.GetSetting('timelineFrameRate')) || 25;
    return { R, project, tl, fps, start: await tl.GetStartFrame() };
  }
  async function need() {
    const c = await context();
    if (!c.tl) throw new Error('Chưa mở timeline nào trong Resolve.');
    return c;
  }
  /** Timecode → số frame (kể cả drop frame, dấu ";"). */
  function tcFrames(tc, fps) {
    const p = String(tc).split(/[:;.]/).map(Number), n = Math.round(fps);
    if (p.length < 4 || p.some(Number.isNaN)) return null;
    const mins = p[0] * 60 + p[1];
    let f = (mins * 60 + p[2]) * n + p[3];
    if (/;/.test(tc)) f -= Math.round(n / 15) * (mins - Math.floor(mins / 10));
    return f;
  }
  async function playhead(c) {
    const f = tcFrames(await c.tl.GetCurrentTimecode(), c.fps);
    return f === null ? c.start : Math.max(f, c.start);
  }
  async function markers(c) {
    const m = await c.tl.GetMarkers() || {};
    return Object.keys(m).map(Number).sort((a, b) => a - b).map((f) => ({ time: f / c.fps, name: m[f].name || '', comments: m[f].note || '' }));
  }
  async function trackItems(c, i) { return await c.tl.GetItemListInTrack('video', i) || []; }

  /** Track trống trong [a, b) (frame), từ track `from`; không có thì thêm track. */
  async function freeTrack(c, from, a, b, wanted) {
    if (wanted !== 'auto' && wanted !== undefined && wanted !== null) return +wanted + 1;
    let n = await c.tl.GetTrackCount('video');
    for (let i = from; i <= n; i++) {
      if (await c.tl.GetIsTrackLocked('video', i)) continue;
      let ok = true;
      for (const it of await trackItems(c, i)) if (await it.GetStart() < b && await it.GetEnd() > a) { ok = false; break; }
      if (ok) return i;
    }
    do { if (!(await c.tl.AddTrack('video'))) throw new Error('Resolve không thêm được track video.'); n++; } while (n < from);
    return n;
  }

  /** Nhập file vào bin "LT Library", giữ nguyên bin editor đang mở. */
  async function importMov(c, file, name) {
    const mp = await c.project.GetMediaPool(), root = await mp.GetRootFolder(), before = await mp.GetCurrentFolder();
    let bin = null;
    for (const f of await root.GetSubFolderList() || []) if (await f.GetName() === BIN) bin = f;
    if (!bin) bin = await mp.AddSubFolder(root, BIN);
    if (bin) await mp.SetCurrentFolder(bin);
    let clip;
    try { clip = (await mp.ImportMedia([file]) || [])[0]; } finally { if (before) await mp.SetCurrentFolder(before); }
    if (!clip) throw new Error('Resolve không nhập được file ' + file);
    await clip.SetClipProperty('Alpha mode', 'Premultiplied');
    if (name) await clip.SetClipProperty('Clip Name', name);
    return clip;
  }
  /** Đặt clip lên timeline. frames = độ dài (bỏ trống: cả file). */
  async function place(c, clip, track, at, name, frames) {
    const mp = await c.project.GetMediaPool();
    const info = { mediaPoolItem: clip, trackIndex: track, recordFrame: at, mediaType: 1 };
    if (frames) { info.startFrame = 0; info.endFrame = frames; }
    const item = (await mp.AppendToTimeline([info]) || [])[0];
    if (!item) throw new Error('Resolve không đặt được clip lên timeline.');
    if (name) await item.SetName(name);
    return item;
  }

  /* ---------- nội dung đã điền của một clip ---------- */
  const sideFile = (mov) => mov.replace(/\.mov$/i, '') + '.json';
  function readSide(mov) {
    try { const s = JSON.parse(fs.readFileSync(sideFile(mov), 'utf8')); return s && s.lt ? s : null; } catch (e) { return null; }
  }
  /** Các clip lower third đang chọn: [{ item, clip, file, side }]. */
  async function selected(c) {
    const list = c.tl.GetSelectedClips ? await c.tl.GetSelectedClips() || [] : [await c.tl.GetCurrentVideoItem()].filter(Boolean);
    const out = [], ids = new Set();
    for (const item of Object.values(list)) {
      const clip = item && item.GetMediaPoolItem && await item.GetMediaPoolItem();
      const file = clip && await clip.GetClipProperty('File Path');
      const side = file && /\.mov$/i.test(file) && readSide(file);
      if (!side) continue;
      const id = await item.GetUniqueId();
      if (!ids.has(id)) { ids.add(id); out.push({ item, clip, file, side, id }); }
    }
    return out;
  }

  /* ---------- render ---------- */
  /** Layer AE và chữ mặc định của từng trường, theo tên control mà panel gửi. */
  function fieldInfo(mogrtPath, capsuleName) {
    const same = (a, b) => a && b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    const list = LT.listTemplates(LT.store.get('libDir', ''));
    const ph = /^(.*) v\d+ p-[0-9a-f]{8}$/.exec(capsuleName || '');
    const t = list.find((x) => same(x.mogrtPath, mogrtPath)) || (ph && list.find((x) => x.photos?.length && safe(x.name) === safe(ph[1])));
    return Object.fromEntries((t?.fields || []).map((f) => [f.control || f.label, { layer: f.layerName || '', def: f.defaultValue || '' }]));
  }
  /**
   * works: [{ mogrtPath } hoặc { side } (dùng lại đúng bản template của clip), values, clipName }].
   * Trả về [{ file, side, missing }].
   */
  async function renderAll(c, works) {
    const folder = path.join(renderRoot(), safe(await c.project.GetName()));
    const jobs = [], sides = [];
    for (const w of works) {
      let src;
      if (w.side) {
        src = { aep: path.join(cacheDir(), w.side.capsule, 'project.aep'), capsule: w.side.capsule, name: w.side.mogrtName, info: w.side.info };
        if (!fs.existsSync(src.aep)) throw new Error('Không còn bản template cũ của clip này trên máy. Chọn template trong thư viện rồi bấm đổi clip sang template đó.');
      } else {
        if (!fs.existsSync(w.mogrtPath)) throw new Error('Không đọc được file template: ' + w.mogrtPath);
        src = ae.unpack(LT, w.mogrtPath, cacheDir());
        src.info = fieldInfo(w.mogrtPath, src.name);
      }
      const labels = Object.keys(w.values);
      const who = safe((w.clipName || w.values[labels[0]] || 'LT').replace(/^LT · /, '').split(/[\r\n]/)[0].replace(/[*^]/g, ''));
      const out = path.join(folder, `${who} ${require('crypto').randomBytes(3).toString('hex')}.mov`);
      jobs.push({ aep: src.aep, out, fields: labels.map((l) => ({ label: l, layer: src.info[l]?.layer || '', def: src.info[l]?.def || '', text: w.values[l] })) });
      sides.push({ lt: 1, capsule: src.capsule, mogrtName: src.name, info: src.info, values: w.values });
    }
    const T0 = Date.now(), total = jobs.length;
    let done = 0;
    const show = () => status(`After Effects đang render ${total > 1 ? `${Math.min(done + 1, total)}/${total}` : ''}… ${Math.round((Date.now() - T0) / 1000)} giây`);
    show();
    const tick = setInterval(show, 1000);
    try {
      const res = await ae.render(jobs, c.fps, (n) => { done = n; show(); });
      return res.map((r, i) => {
        fs.writeFileSync(sideFile(r.out), JSON.stringify(sides[i], null, 1));
        return { file: r.out, side: sides[i], missing: r.missing };
      });
    } finally { clearInterval(tick); status(''); }
  }
  /** Resolve có thể đã chuyển sang project/timeline khác trong lúc render: không đặt nhầm chỗ. */
  async function sameTimeline(c) {
    const now = await context();
    if (!now.tl || await now.tl.GetUniqueId() !== await c.tl.GetUniqueId()) {
      throw new Error('Timeline đã đổi trong lúc render nên chưa đặt clip. File đã render nằm trong ' + path.join(renderRoot(), safe(await c.project.GetName())));
    }
    return now;
  }
  const lengthOf = async (clip, c) => {
    const n = parseInt(await clip.GetClipProperty('Frames'), 10), f = parseFloat(await clip.GetClipProperty('FPS')) || c.fps;
    return Math.max(1, Math.round((n || 1) * c.fps / f));
  };

  async function insertMany(c, p, rows, names, frames) {
    const done = await renderAll(c, rows.map((values, i) => ({ mogrtPath: p.mogrtPath, values, clipName: names[i] })));
    await sameTimeline(c);
    const results = [];
    for (let i = 0; i < done.length; i++) {
      const clip = await importMov(c, done[i].file, names[i]), len = await lengthOf(clip, c);
      const track = await freeTrack(c, 2, frames[i], frames[i] + len, p.track);
      await place(c, clip, track, frames[i], names[i]);
      results.push({ track, start: (frames[i] - c.start) / c.fps, missing: done[i].missing });
    }
    return results;
  }

  /** Tên clip do panel đặt thì đổi theo người mới; tên editor tự đặt thì giữ. */
  function nameFor(old, values) {
    const who = String(Object.values(values)[0] || '').split(/[\r\n]/)[0].replace(/[*^]/g, '');
    return /^LT · /.test(old) && who ? 'LT · ' + who : old;
  }

  /** Đổi file của đúng clip này. Clip chép ra nhiều chỗ dùng chung một media → nhập media riêng cho clip đang chọn. */
  async function swapFile(c, s, file, values) {
    const name = nameFor(await s.item.GetName(), values);
    const uses = parseInt(await s.clip.GetClipProperty('Usage'), 10) || 1;
    if (uses > 1) {
      const clip = await importMov(c, file, name);
      // "Take": thay media của riêng clip này trên timeline, giữ vị trí, độ dài.
      if (!(await s.item.GetTakesCount())) await s.item.AddTake(s.clip);
      if (!(await s.item.AddTake(clip)) || !(await s.item.SelectTakeByIndex(await s.item.GetTakesCount())) || !(await s.item.FinalizeTake())) {
        throw new Error('Clip này dùng chung file với clip khác và Resolve không tách riêng được. Chèn clip mới thay thế.');
      }
    } else {
      if (!(await s.clip.ReplaceClip(file))) throw new Error('Resolve không thay được file của clip.');
      await s.clip.SetClipProperty('Alpha mode', 'Premultiplied');
      await s.clip.SetClipProperty('Clip Name', name);
    }
    await s.item.SetName(name);
  }

  LTR.host = {
    async lt_seqInfo() {
      const c = await context();
      if (!c.tl) return { open: false };
      return { open: true, name: await c.tl.GetName(), playhead: (await playhead(c) - c.start) / c.fps, videoTracks: await c.tl.GetTrackCount('video'), markers: await markers(c) };
    },

    async lt_insert(p) {
      const c = await need();
      const at = p.time !== undefined && p.time !== null ? c.start + Math.round(p.time * c.fps) : await playhead(c);
      return (await insertMany(c, p, [p.values], [p.clipName || 'LT'], [at]))[0];
    },

    async lt_batch(p) {
      const c = await need();
      let at;
      if (p.mode === 'markers') {
        at = (await markers(c)).map((m) => c.start + Math.round(m.time * c.fps));
        if (!at.length) throw new Error('Timeline không có marker nào.');
      } else {
        const t = await playhead(c);
        at = p.rows.map((_, i) => t + Math.round(i * ((p.duration || 5) + (p.gap || 0)) * c.fps));
      }
      const n = Math.min(at.length, p.rows.length);
      const results = await insertMany(c, p, p.rows.slice(0, n), (p.clipNames || p.rows.map(() => 'LT')).slice(0, n), at.slice(0, n));
      return { inserted: results.length, skipped: p.rows.length - n, results };
    },

    async lt_readSelected() {
      const c = await need(), list = await selected(c);
      if (!list.length) throw new Error('Hãy chọn một clip lower third trên timeline.');
      const s = list[0];
      return {
        clipName: await s.item.GetName(), mogrtName: s.side.mogrtName, capsule: s.side.capsule, count: list.length,
        start: (await s.item.GetStart() - c.start) / c.fps, params: Object.entries(s.side.values).map(([label, text]) => ({ label, text })),
      };
    },

    async lt_applySelected(p) {
      const c = await need(), s = (await selected(c))[0];
      if (!s) throw new Error('Hãy chọn một clip lower third trên timeline.');
      const values = { ...s.side.values }, missing = [];
      Object.keys(p.values).forEach((k) => { if (k in values) values[k] = p.values[k]; else missing.push(k); });
      if (Object.keys(values).every((k) => values[k] === s.side.values[k])) return { missing };
      const [r] = await renderAll(c, [{ side: s.side, values, clipName: values[Object.keys(values)[0]] }]);
      await sameTimeline(c);
      await swapFile(c, s, r.file, r.side.values);
      return { missing: [...missing, ...r.missing] };
    },

    // Trong Resolve đổi ảnh cũng là render lại → luôn đi theo lt_upgradeSelected.
    async lt_photoTarget() { return { shared: true, file: '', project: '' }; },

    async lt_upgradeSelected(p) {
      const c = await need(), olds = await selected(c);
      if (!olds.length) throw new Error('Hãy chọn ít nhất một clip lower third trên timeline.');
      const labels = Object.keys(fieldInfo(p.mogrtPath, ''));
      const notes = [], works = [];
      for (const s of olds) {
        const old = s.side.values, oldKeys = Object.keys(old);
        const keys = p.values ? Object.keys(p.values) : labels.length ? labels : oldKeys;
        const values = {};
        keys.forEach((k, i) => {
          const v = olds.length === 1 && p.values ? p.values[k] : k in old ? old[k] : old[oldKeys[i]];
          if (v === undefined) notes.push(`trường "${k}" không có ở clip cũ`); else values[k] = v;
        });
        works.push({ mogrtPath: p.mogrtPath, values, clipName: nameFor(await s.item.GetName(), values) });
      }
      const done = await renderAll(c, works), created = [];
      await sameTimeline(c);
      for (let i = 0; i < olds.length; i++) {
        const s = olds[i], name = works[i].clipName, from = (await s.item.GetTrackTypeAndIndex())[1];
        if (p.inPlace && olds.length === 1) {
          await swapFile(c, s, done[i].file, done[i].side.values);
          created.push({ name, track: from, from, inPlace: true, kept: '' });
        } else {
          const clip = await importMov(c, done[i].file, name), len = await lengthOf(clip, c);
          const at = await s.item.GetStart(), dur = await s.item.GetDuration(), full = await lengthOf(s.clip, c);
          // Clip cũ đã cắt ngắn → clip mới cũng dài như vậy; chưa cắt → dài theo template mới.
          const want = dur < full - 1 ? Math.min(dur, len) : len;
          const track = await freeTrack(c, from + 1, at, at + want);
          await place(c, clip, track, at, name, want < len ? want : 0);
          created.push({ name, track, from, inPlace: false, kept: '' });
        }
        if (done[i].missing.length) notes.push(`${name}: không tìm thấy trường ${done[i].missing.join(', ')}`);
      }
      return { created, notes };
    },

    // Resolve không báo khi đổi vùng chọn → giao diện tự hỏi lt_selSig mỗi giây.
    async lt_watchSelection() { return 'poll'; },
    async lt_selSig() {
      const c = await context();
      if (!c.tl) return '';
      const list = c.tl.GetSelectedClips ? Object.values(await c.tl.GetSelectedClips() || []) : [await c.tl.GetCurrentVideoItem()].filter(Boolean);
      const ids = [];
      for (const it of list) ids.push(await it.GetUniqueId());
      return await c.tl.GetUniqueId() + ':' + ids.join(',');
    },
  };
})();
