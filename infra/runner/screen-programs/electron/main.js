// The till of the screen's container test, in Electron: a text, a button, and what was sold in the file of the last argument.
const { app, BrowserWindow, ipcMain } = require('electron')
const { writeFileSync } = require('node:fs')

const page = `<title>Till Electron</title>
<style>body { font: 15px sans-serif; margin: 16px; background: #fff } input, button { font: inherit; width: 100%; box-sizing: border-box; padding: 6px } p { height: 150px }</style>
<input autofocus><p>Nothing sold</p><button>New sale</button>
<script>
  const { ipcRenderer } = require('electron')
  let green = false
  document.querySelector('button').onclick = () => {
    const what = document.querySelector('input').value
    document.querySelector('p').textContent = 'Sold: ' + what
    document.body.style.background = (green = !green) ? '#bfe8c8' : '#fff'
    ipcRenderer.send('sold', what)
  }
</script>`

app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 520, height: 300, title: 'Till Electron', autoHideMenuBar: true, webPreferences: { nodeIntegration: true, contextIsolation: false } })
  ipcMain.on('sold', (_event, what) => writeFileSync(process.argv.at(-1), what))
  window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
})
