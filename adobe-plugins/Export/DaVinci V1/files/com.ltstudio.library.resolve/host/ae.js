// Render template bằng After Effects chạy ngầm. Dùng được trong panel Resolve (window) lẫn Node (để thử).
(function () {
  const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
  const STALL = 5 * 60e3;   // một file không xong trong 5 phút → coi như treo

  /** AfterFX.com của bản After Effects mới nhất trên máy. */
  function findAE() {
    const root = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Adobe');
    let list = [];
    try { list = fs.readdirSync(root); } catch (e) { /* chưa cài Adobe */ }
    const hits = list.filter((n) => /^Adobe After Effects/i.test(n) && !/beta/i.test(n))
      .map((n) => ({ year: +(/(\d{4})/.exec(n) || [0, 0])[1], file: path.join(root, n, 'Support Files', 'AfterFX.com') }))
      .filter((x) => fs.existsSync(x.file)).sort((a, b) => b.year - a.year);
    if (!hits.length) throw new Error('Không tìm thấy After Effects trên máy này. Panel cần After Effects để render lower third.');
    return hits[0].file;
  }

  /**
   * Giải nén project After Effects trong MOGRT ra cacheDir/<mã template>.
   * Trả về { aep, capsule, name }. Giữ lại để sửa chữ clip cũ bằng đúng bản template đã dùng.
   */
  function unpack(LT, mogrt, cacheDir) {
    const def = JSON.parse(LT.readZipEntry(mogrt, 'definition.json').toString('utf8').replace(/^\uFEFF/, ''));
    const dir = path.join(cacheDir, def.capsuleID);
    if (!fs.existsSync(path.join(dir, 'ok'))) {
      fs.mkdirSync(dir, { recursive: true });
      let n = 0;
      for (const f of LT.aegraphicFiles(mogrt)) {
        const isAep = /\.aep$/i.test(f.name) && !f.name.includes('/');
        const to = path.resolve(dir, isAep ? 'project.aep' : f.name);
        if (!to.startsWith(path.resolve(dir) + path.sep) || f.name.endsWith('/')) continue;
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, f.data());
        if (isAep) n++;
      }
      if (!n) throw new Error('Template này không phải làm từ After Effects.');
      fs.writeFileSync(path.join(dir, 'ok'), '');
    }
    return { aep: path.join(dir, 'project.aep'), capsule: def.capsuleID, name: def.capsuleName };
  }

  /**
   * Render. jobs: [{ aep, out, fields: [{ label, layer, def, text }] }]. onProgress(số file xong, tổng).
   * Trả về [{ out, missing }] theo đúng thứ tự jobs.
   */
  function render(jobs, fps, onProgress = () => {}) {
    const ae = findAE();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-render-'));
    const log = path.join(tmp, 'log.txt'), script = path.join(tmp, 'render.jsx');
    const slash = (p) => p.replace(/\\/g, '/');
    const sources = new Map();
    jobs.forEach((j, id) => {
      if (!sources.has(j.aep)) sources.set(j.aep, []);
      // Render ra tên tạm, xong mới đổi tên: không bao giờ để lại file MOV dở dang.
      sources.get(j.aep).push({ id, out: slash(path.join(tmp, id + '.mov')), fields: j.fields });
    });
    const job = { log: slash(log), fps: fps || 0, sources: [...sources].map(([aep, list]) => ({ aep: slash(aep), jobs: list })) };
    const lit = JSON.stringify(job).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const dir = typeof window !== 'undefined' && window.LTR?.dir ? path.join(window.LTR.dir, 'host') : __dirname;
    fs.writeFileSync(script, '\ufeffvar LT_JOB = ' + lit + ';\n' + fs.readFileSync(path.join(dir, 'render.jsx'), 'utf8'));

    return new Promise((resolve, reject) => {
      const lines = () => { try { return fs.readFileSync(log, 'utf8').replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean); } catch (e) { return []; } };
      // -m: mở phiên riêng, không đụng After Effects editor đang dùng.
      const child = cp.spawn(ae, ['-m', '-noui', '-r', script], { windowsHide: true, stdio: 'ignore' });
      let seen = 0, last = Date.now(), over = false;
      const finish = (code) => {
        if (over) return;
        over = true; clearInterval(timer);
        const L = lines(), err = L.find((l) => l.startsWith('ERR ')), done = new Map();
        L.filter((l) => l.startsWith('DONE ')).forEach((l) => { const [, id, miss] = l.split(' '); done.set(+id, decodeURIComponent(miss || '').split('\n').filter(Boolean)); });
        let fail = null;
        if (code instanceof Error) fail = code;
        else if (L.includes('BUSY')) fail = new Error('After Effects đang mở project. Lưu và đóng After Effects rồi thử lại.');
        else if (err) fail = new Error('After Effects: ' + decodeURIComponent(err.slice(4)));
        else if (!L.length) fail = new Error('After Effects không chạy được lệnh render. Mở After Effects, vào Edit › Preferences › Scripting & Expressions, bật "Allow Scripts to Write Files and Access Network", rồi đóng lại và thử lại.');
        else if (done.size < jobs.length) fail = new Error('After Effects dừng giữa chừng. Thử lại lần nữa.');
        const result = [];
        try {
          if (!fail) {
            jobs.forEach((j, id) => {
              const from = path.join(tmp, id + '.mov');
              fs.mkdirSync(path.dirname(j.out), { recursive: true });
              try { fs.renameSync(from, j.out); } catch (e) { fs.copyFileSync(from, j.out); }   // khác ổ đĩa thì chép
              result.push({ out: j.out, missing: done.get(id) });
            });
          }
        } catch (e) { fail = e; }
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* AE còn giữ file */ }
        if (fail) reject(fail); else resolve(result);
      };
      const timer = setInterval(() => {
        const n = lines().filter((l) => l.startsWith('DONE ')).length;
        if (n !== seen) { seen = n; last = Date.now(); onProgress(n, jobs.length); }
        if (Date.now() - last > STALL) { child.kill(); finish(new Error('After Effects render quá lâu nên đã dừng.')); }
      }, 500);
      child.on('error', (e) => finish(e));
      child.on('exit', (c) => finish(c));
    });
  }

  const api = { findAE, unpack, render };
  if (typeof window !== 'undefined' && window.LTR) window.LTR.ae = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
