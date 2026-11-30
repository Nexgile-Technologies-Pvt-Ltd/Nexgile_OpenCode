import type { BrowserWindow, BrowserWindowConstructorOptions, IpcMainEvent } from 'electron'
import { SESSION_POPUP_READY } from '@nexgile/app-ui/shared/session-popup'

export function sessionPopupOptions(parent: BrowserWindow): BrowserWindowConstructorOptions {
  return {
    ...parent.getContentBounds(),
    parent,
    show: false,
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    // Since Electron 43 frameless windows on Linux desktops with client-side decorations get rounded corners, which
    // would leave the overlay's corners undimmed over the square parent (DSK-17)
    ...(process.platform === 'linux' && { roundedCorners: false }),
    resizable: false,
    movable: false,
    skipTaskbar: true,
    fullscreenable: false,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
  }
}

export function attachSessionPopup(parent: BrowserWindow, popup: BrowserWindow, name: string) {
  const align = () => {
    if (popup.isDestroyed() || parent.isDestroyed()) return
    popup.setBounds(parent.getContentBounds())
    popup.webContents.setZoomFactor(parent.webContents.getZoomFactor())
  }
  popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  popup.webContents.on('will-navigate', e => e.preventDefault())
  parent.on('move', align)
  parent.on('resize', align)
  // The first native paint can be an empty about:blank. Present only after the
  // opener has also laid out this particular card in the transparent document.
  let painted = false
  let positioned = false
  const reveal = () => {
    if (painted && positioned && !popup.isDestroyed() && !popup.isVisible()) popup.show()
  }
  const onPositioned = (event: IpcMainEvent, readyName: unknown) => {
    if (readyName !== name || event.senderFrame !== parent.webContents.mainFrame) return
    positioned = true
    reveal()
  }
  parent.webContents.ipc.on(SESSION_POPUP_READY, onPositioned)
  popup.once('ready-to-show', () => {
    painted = true
    reveal()
  })
  popup.once('closed', () => {
    parent.off('move', align)
    parent.off('resize', align)
    if (!parent.isDestroyed()) parent.webContents.ipc.off(SESSION_POPUP_READY, onPositioned)
  })
  align()
}
