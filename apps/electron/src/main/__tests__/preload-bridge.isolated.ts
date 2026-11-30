/** Main-process side of the sandboxed preload (issue #9). */
import { describe, expect, it, mock, beforeEach } from 'bun:test'

type Handler = (event: any, ...args: any[]) => any
const handlers = new Map<string, Handler>()
mock.module('electron', () => ({
  ipcMain: { handle: (channel: string, fn: Handler) => { handlers.set(channel, fn) } },
  shell: {},
}))

const { registerPreloadBridge, openExternalChecked, PRELOAD_BRIDGE_CHANNELS: C } = await import('../preload-bridge')

function sender(id: number) {
  const listeners: Record<string, () => void> = {}
  return { id, once: (name: string, fn: () => void) => { listeners[name] = fn }, destroy: () => listeners.destroyed?.() }
}

describe('preload bridge', () => {
  const opened: string[] = []
  const trusted = new Set([1, 2])
  /** URLs the end-to-end tests' browser took (DSK-06); `e2eBrowserOn` turns its seam on */
  const testBrowser: string[] = []
  let e2eBrowserOn = false

  beforeEach(() => {
    handlers.clear()
    opened.length = 0
    testBrowser.length = 0
    e2eBrowserOn = false
    registerPreloadBridge({
      isTrustedSender: (event) => trusted.has(event.sender.id),
      openInE2eBrowser: async (url: string) => {
        if (!e2eBrowserOn) return false
        testBrowser.push(url)
        return true
      },
      shell: {
        openExternal: async (url: string) => { opened.push(url) },
        openPath: async (path: string) => (path === '/missing' ? 'not found' : ''),
        showItemInFolder: (path: string) => { opened.push(`folder:${path}`) },
      },
    })
  })

  it('opens safe URLs and refuses dangerous ones', async () => {
    const win = { sender: sender(1) }
    await handlers.get(C.OPEN_EXTERNAL)!(win, 'https://example.com/a')
    expect(opened).toEqual(['https://example.com/a'])
    await expect(handlers.get(C.OPEN_EXTERNAL)!(win, 'javascript:alert(1)')).rejects.toThrow()
    await expect(openExternalChecked('file:///etc/passwd', async () => {})).rejects.toThrow()
    expect(opened).toEqual(['https://example.com/a'])
  })

  it('hands a sign-in URL to the tests\' browser when its seam is on, after the URL-safety check (DSK-06)', async () => {
    const win = { sender: sender(1) }
    e2eBrowserOn = true
    const url = 'https://example.com/authorize?a=1&b="x"|calc'
    await handlers.get(C.OPEN_EXTERNAL)!(win, url)
    expect(testBrowser).toEqual([url])
    expect(opened).toEqual([])
    await expect(handlers.get(C.OPEN_EXTERNAL)!(win, 'javascript:alert(1)')).rejects.toThrow()
    expect(testBrowser).toEqual([url])
  })

  it('rejects callers that are not app windows', () => {
    expect(() => handlers.get(C.OPEN_EXTERNAL)!({ sender: sender(99) }, 'https://example.com')).toThrow('Not allowed')
    expect(() => handlers.get(C.CALLBACK_START)!({ sender: sender(99) })).toThrow('Not allowed')
  })

  it('opens paths and shows items in folders', async () => {
    const win = { sender: sender(1) }
    expect(await handlers.get(C.OPEN_PATH)!(win, '/tmp/file.txt')).toBe('')
    expect(await handlers.get(C.OPEN_PATH)!(win, '/missing')).toBe('not found')
    handlers.get(C.SHOW_ITEM_IN_FOLDER)!(win, '/tmp/file.txt')
    expect(opened).toEqual(['folder:/tmp/file.txt'])
  })

  it('runs the OAuth callback server in main and hands the redirect to the window that started it', async () => {
    const win = { sender: sender(1) }
    const { id, url } = await handlers.get(C.CALLBACK_START)!(win, {})
    expect(url).toMatch(/^http:\/\/localhost:\d+$/)

    // Another window cannot read this sign-in's redirect
    await expect(handlers.get(C.CALLBACK_WAIT)!({ sender: sender(2) }, id)).rejects.toThrow('Unknown callback server')

    const waiting = handlers.get(C.CALLBACK_WAIT)!(win, id)
    const response = await fetch(`${url}/callback?code=abc&state=xyz`)
    expect(response.status).toBe(200)
    expect(await waiting).toEqual({ query: { code: 'abc', state: 'xyz' } })

    handlers.get(C.CALLBACK_CLOSE)!(win, id)
    await expect(handlers.get(C.CALLBACK_WAIT)!(win, id)).rejects.toThrow('Unknown callback server')
  })

  it('closes the callback server when its window goes away', async () => {
    const s = sender(1)
    const { id, url } = await handlers.get(C.CALLBACK_START)!({ sender: s }, {})
    s.destroy()
    await expect(handlers.get(C.CALLBACK_WAIT)!({ sender: s }, id)).rejects.toThrow('Unknown callback server')
    await expect(fetch(`${url}/callback?code=1`)).rejects.toThrow()
  })
})
