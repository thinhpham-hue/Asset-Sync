// Cửa sổ panel trong DaVinci Resolve Studio (Workspace › Workflow Integrations › LT Library).
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');

let win = null;

app.on('ready', () => {
  win = new BrowserWindow({
    width: 420, height: 860, useContentSize: true, title: 'LT Library', backgroundColor: '#1e1e1e', alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // Panel chỉ mở file có sẵn trên máy (không tải trang web nào) và cần Node để đọc thư viện, chạy After Effects.
      nodeIntegration: true, contextIsolation: false, sandbox: false,
      // Render ngầm và dò clip đang chọn vẫn phải chạy khi editor bấm sang Resolve.
      backgroundThrottling: false,
    },
  });
  win.setMenu(null);
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => app.quit());
  win.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());

// Panel gọi hộp thoại chọn file kiểu đồng bộ, giống CEP.
ipcMain.on('lt-open', (e, o) => {
  e.returnValue = dialog.showOpenDialogSync(win, {
    title: o.title, defaultPath: o.initial || undefined,
    properties: [o.folder ? 'openDirectory' : 'openFile'],
    filters: o.types?.length ? [{ name: o.label || 'File', extensions: o.types }] : undefined,
  }) || [];
});
