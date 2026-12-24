// Giả lập phần CEP mà giao diện LT Library dùng, để chạy chung một bộ giao diện với bản Premiere.
const { ipcRenderer } = require('electron');
const path = require('path');

const PLUGIN_ID = 'com.ltstudio.library.resolve';
let WI = null, resolveObj = null;

window.LTR = {
  dir: __dirname,
  /** Đối tượng Resolve (nối lại nếu lần trước chưa được). */
  async resolve() {
    if (resolveObj) return resolveObj;
    if (!WI) WI = require('./WorkflowIntegration.node');
    if (!(await WI.Initialize(PLUGIN_ID))) throw new Error('Không nối được với DaVinci Resolve. Đóng panel rồi mở lại từ Workspace › Workflow Integrations.');
    resolveObj = await WI.GetResolve();
    if (!resolveObj) throw new Error('Không nối được với DaVinci Resolve.');
    return resolveObj;
  },
};
window.addEventListener('beforeunload', () => { try { WI?.CleanUp(); } catch (e) { /* đang đóng */ } });

window.__adobe_cep__ = {
  getSystemPath: () => encodeURI('file:///' + __dirname.replace(/\\/g, '/')),
  evalScript(script, cb) {
    const m = /^LT_call\((\w+), "([^"]*)"\)$/.exec(script);
    if (!m) return cb('ok');   // các lệnh nạp file .jsx của Premiere: ở đây không cần
    Promise.resolve()
      .then(() => {
        const fn = window.LTR.host[m[1]];
        if (!fn) throw new Error('Bản Resolve chưa hỗ trợ: ' + m[1]);
        return fn(m[2] ? JSON.parse(decodeURIComponent(m[2])) : undefined);
      })
      .then((data) => cb(JSON.stringify({ ok: true, data })), (e) => cb(JSON.stringify({ ok: false, error: String(e && e.message || e) })));
  },
};
window.cep = {
  fs: {
    showOpenDialogEx: (multi, folder, title, initial, types, label) =>
      ({ err: 0, data: ipcRenderer.sendSync('lt-open', { folder, title, initial, types, label }).map((f) => f.split(path.sep).join('/')) }),
  },
};
