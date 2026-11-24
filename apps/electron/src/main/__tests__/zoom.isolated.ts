import { beforeEach, describe, expect, it, mock } from 'bun:test'
import { EventEmitter } from 'node:events'

// Isolated: replaces the electron and @nexgile/shared/config modules for this file only.
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
let stored: number | undefined
let focused: ReturnType<typeof fakeWindow> | null = null

function fakeWindow() {
  let zoom = 1
  const contents = Object.assign(new EventEmitter(), {
    getZoomFactor: () => zoom,
    setZoomFactor: mock((factor: number) => { zoom = factor }),
    isDestroyed: () => false,
  })
  return { webContents: contents }
}

mock.module('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  BrowserWindow: { getFocusedWindow: () => focused },
}))
mock.module('@nexgile/shared/config', () => ({
  getPersistedDefaultZoomLevel: () => stored,
  setPersistedDefaultZoomLevel: (level: number) => { stored = level },
}))

const { registerDefaultZoomIpc, resetZoomOfFocusedWindow, registerWindowZoom, changeZoom } = await import('../zoom')

describe('default zoom', () => {
  const windows = [fakeWindow(), fakeWindow()]

  beforeEach(() => {
    handlers.clear()
    stored = undefined
    focused = null
    for (const w of windows) w.webContents.setZoomFactor.mockClear()
    registerDefaultZoomIpc(() => windows as never)
  })

  it('reads 100% when nothing is stored, and snaps a stored odd value', async () => {
    expect(await handlers.get('zoom:getDefault')!({})).toBe(100)
    stored = 118
    expect(await handlers.get('zoom:getDefault')!({})).toBe(125)
  })

  it('stores the snapped level and zooms every app window', async () => {
    expect(await handlers.get('zoom:setDefault')!({}, 112)).toBe(110)
    expect(stored).toBe(110)
    for (const w of windows) expect(w.webContents.setZoomFactor).toHaveBeenCalledWith(1.1)
  })

  it('Reset Zoom returns the focused window to the default, not 100%', () => {
    stored = 125
    focused = windows[0]!
    resetZoomOfFocusedWindow()
    expect(windows[0]!.webContents.setZoomFactor).toHaveBeenCalledWith(1.25)
    expect(windows[1]!.webContents.setZoomFactor).not.toHaveBeenCalled()
  })
})

describe('window zoom input', () => {
  beforeEach(() => { stored = undefined })

  function setup(platform: NodeJS.Platform = 'win32') {
    const contents = fakeWindow().webContents
    registerWindowZoom(contents as never, platform)
    const key = (key: string, extra = {}) => {
      const event = { preventDefault: mock(() => {}) }
      contents.emit('before-input-event', event, {
        type: 'keyDown', key, control: platform !== 'darwin', meta: platform === 'darwin',
        alt: false, shift: false, isComposing: false, ...extra,
      })
      return event.preventDefault
    }
    return { contents, key }
  }

  it('supports plus, unshifted equals, minus and numpad keys without double handling', () => {
    const { contents, key } = setup()
    expect(key('=')).toHaveBeenCalledTimes(1)
    key('+', { shift: true })
    key('Add', { code: 'NumpadAdd' })
    expect(contents.getZoomFactor()).toBe(1.3)
    key('-')
    key('Subtract', { code: 'NumpadSubtract' })
    expect(contents.getZoomFactor()).toBe(1.1)
    key('0')
    expect(contents.getZoomFactor()).toBe(1)
  })

  it('leaves ordinary typing, AltGr, composition and key-up untouched', () => {
    const { contents, key } = setup()
    for (const extra of [{ control: false }, { alt: true }, { meta: true }, { isComposing: true }, { type: 'keyUp' }]) {
      expect(key('=', extra)).not.toHaveBeenCalled()
    }
    expect(key('a')).not.toHaveBeenCalled()
    expect(contents.setZoomFactor).not.toHaveBeenCalled()
  })

  it('supports Command on macOS and resets to the saved default', () => {
    const { contents, key } = setup('darwin')
    stored = 125
    key('=')
    expect(contents.getZoomFactor()).toBe(1.1)
    key('0')
    expect(contents.getZoomFactor()).toBe(1.25)
    expect(key('=', { meta: false, control: true })).not.toHaveBeenCalled()
  })

  it('handles mouse-wheel zoom and clamps repeated zoom to 50–300%', () => {
    const { contents } = setup()
    contents.emit('zoom-changed', {}, 'in')
    expect(contents.getZoomFactor()).toBe(1.1)
    contents.emit('zoom-changed', {}, 'out')
    expect(contents.getZoomFactor()).toBe(1)
    for (let i = 0; i < 40; i++) changeZoom(contents as never, 'in')
    expect(contents.getZoomFactor()).toBe(3)
    for (let i = 0; i < 40; i++) changeZoom(contents as never, 'out')
    expect(contents.getZoomFactor()).toBe(0.5)
  })
})
