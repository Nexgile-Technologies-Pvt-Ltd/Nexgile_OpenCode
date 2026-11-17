import { app, BrowserWindow, screen } from 'electron'

const CURSOR_HTML = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;width:72px;height:72px;overflow:hidden;background:transparent;pointer-events:none}
.ring{position:absolute;left:7px;top:7px;width:36px;height:36px;
border-radius:50%;background:radial-gradient(circle,#a78bfa40 0%,#a78bfa18 55%,transparent 72%);
animation:pulse 1.2s ease-in-out infinite alternate}
svg{position:absolute;left:24px;top:24px;filter:drop-shadow(0 1px 2px #0005)}
@keyframes pulse{from{transform:scale(.85);opacity:.65}to{transform:scale(1.15);opacity:1}}
</style></head><body><div class="ring"></div>
<svg width="28" height="34" viewBox="0 0 28 34" xmlns="http://www.w3.org/2000/svg">
<path d="M1 1L2 24L8 18L13 29L18 26.5L13 16L22 15Z" fill="#8b5cf6" stroke="white" stroke-width="1.5" stroke-linejoin="round"/>
</svg></body></html>`

/** Visual feedback only: never receives focus or intercepts the native input below it. */
export class ComputerUseCursorOverlay {
  private window: BrowserWindow | null = null
  private ready: Promise<void> | null = null
  private timer?: ReturnType<typeof setTimeout>
  private tracking?: ReturnType<typeof setInterval>

  constructor() {
    const watchWindow = (window: BrowserWindow) => window.once('closed', () => {
      const cursor = this.window
      if (cursor && !cursor.isDestroyed() && BrowserWindow.getAllWindows().every(w => w === cursor)) {
        this.hide()
        this.window = null
        cursor.destroy()
      }
    })
    BrowserWindow.getAllWindows().forEach(watchWindow)
    const onWindowCreated = (_event: Electron.Event, window: BrowserWindow) => { watchWindow(window) }
    app.on('browser-window-created', onWindowCreated)
    app.once('before-quit', () => {
      app.removeListener('browser-window-created', onWindowCreated)
      this.hide()
      this.window?.destroy()
      this.window = null
    })
  }

  async show(x: number, y: number, followPointer = false): Promise<void> {
    if (!this.window || this.window.isDestroyed()) {
      const window = new BrowserWindow({
        title: 'Nexgile computer-use cursor', width: 72, height: 72,
        show: false, frame: false, transparent: true, focusable: false,
        skipTaskbar: true, resizable: false, hasShadow: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      this.window = window
      window.setIgnoreMouseEvents(true)
      window.setAlwaysOnTop(true, 'screen-saver')
      this.ready = window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(CURSOR_HTML)}`)
    }
    await this.ready
    this.hide()
    if (!this.window || this.window.isDestroyed()) return
    this.window.setPosition(Math.round(x) - 25, Math.round(y) - 25, false)
    this.window.showInactive()
    if (followPointer) {
      this.tracking = setInterval(() => {
        const point = screen.getCursorScreenPoint()
        this.window?.setPosition(point.x - 25, point.y - 25, false)
      }, 16)
    }
    this.timer = setTimeout(() => this.hide(), 2000)
    this.timer.unref()
  }

  hide(): void {
    clearTimeout(this.timer)
    clearInterval(this.tracking)
    this.timer = undefined
    this.tracking = undefined
    if (this.window && !this.window.isDestroyed()) this.window.hide()
  }
}
