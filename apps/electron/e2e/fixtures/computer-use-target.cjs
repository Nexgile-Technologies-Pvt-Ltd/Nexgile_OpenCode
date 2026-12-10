/**
 * A tiny desktop app for the computer use end-to-end test: one window ("CuTarget") with a
 * text field. Every change to the field is written to the file named by CU_TARGET_OUT, so
 * the test can check what the agent typed. Run it with the Electron binary.
 */
const { app, BrowserWindow, Menu, ipcMain } = require('electron')
const { writeFileSync } = require('node:fs')

// The window's app identity is "CuTarget", as a real app's is its own name. On Linux that is
// WM_CLASS, which since Electron 45 follows the desktop name, not app.setName (without it the
// window is "electron", like every other Electron app).
app.setName('CuTarget')
if (process.platform === 'linux') app.setDesktopName('CuTarget')
Menu.setApplicationMenu(null)

const out = process.env.CU_TARGET_OUT
const html = `<!doctype html><html><head><title>CuTarget</title>
<style>html,body{margin:0;background:#fff;font:16px sans-serif}input{position:absolute;left:20px;top:20px;width:400px;height:40px;font-size:18px;box-sizing:border-box}</style>
</head><body><input id="field" aria-label="field">
<script>
  const { ipcRenderer } = require('electron')
  document.getElementById('field').addEventListener('input', e => ipcRenderer.send('value', e.target.value))
</script></body></html>`

ipcMain.on('value', (_event, value) => {
  if (out) writeFileSync(out, String(value))
})

app.whenReady().then(() => {
  const win = new BrowserWindow({
    x: 760,
    y: 80,
    width: 460,
    height: 200,
    title: 'CuTarget',
    useContentSize: true,
    // No title bar: the scripted agent clicks at (120, 40) of the window, which must be the text
    // field on every platform (Windows and macOS would otherwise put their title bar there).
    frame: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  })
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  win.webContents.once('did-finish-load', () => {
    if (out) writeFileSync(out, '')
    console.log('CU_TARGET_READY')
  })
})
