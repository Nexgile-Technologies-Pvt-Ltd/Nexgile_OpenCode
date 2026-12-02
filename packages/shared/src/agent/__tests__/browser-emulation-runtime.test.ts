/**
 * BRW-10: the agent's device, media and network commands (`navigate --device`, `device`,
 * `emulate-media`, `network-state`) reach the browser as emulation actions, each a step.
 */
import { describe, expect, it } from 'bun:test'
import type { BrowserPaneFns } from '../browser-tools'
import { executeBrowserToolCommand, getBrowserToolHelp, parseEmulationCommand, takeDeviceFlag } from '../browser-tool-runtime'
import type { BrowserEmulationAction } from '@nexgile/protocol/browser-devices'
import { captionForBrowserCommand } from '@nexgile/protocol/browser-steps'

function browser(options: { emulation?: boolean } = {}) {
  const calls: string[] = []
  const fail = async (): Promise<never> => { throw new Error('not used') }
  const fns: BrowserPaneFns = {
    ...(options.emulation === false ? {} : {
      emulation: async (action: BrowserEmulationAction) => {
        calls.push(`emulation ${JSON.stringify(action)}`)
        return { text: action.op === 'device' ? `This session is a ${action.device}.` : `ok ${action.op}` }
      },
    }),
    navigate: async (url: string) => { calls.push(`navigate ${url}`); return { url, title: 'Page' } },
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
    getNetworkLogs: async () => [],
    evaluate: async () => ({ url: 'http://127.0.0.1/', title: 'Page', viewportWidth: 412, viewportHeight: 839, documentWidth: 412, documentHeight: 839, scrollX: 0, scrollY: 0, maxScrollX: 0, maxScrollY: 0, activeElementTag: 'body' }),
    openPanel: fail, snapshot: fail, click: fail, clickAt: fail, drag: fail, fill: fail,
    type: fail, select: fail, setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail,
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    focusWindow: fail, releaseControl: fail, closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
  }
  return { fns, calls }
}

describe('emulation commands (BRW-10)', () => {
  it('navigate --device makes the session the device before the page loads', async () => {
    const { fns, calls } = browser()
    const result = await executeBrowserToolCommand({ command: 'navigate http://127.0.0.1:3000/app --device phone', fns, sessionId: 's1' })
    expect(calls).toEqual(['emulation {"op":"device","device":"phone"}', 'navigate http://127.0.0.1:3000/app'])
    expect(JSON.stringify(result)).toContain('This session is a phone.')
    expect(takeDeviceFlag(['--device', 'tablet', 'http://x'])).toEqual({ device: 'tablet', rest: ['http://x'] })
    expect(takeDeviceFlag(['http://x'])).toEqual({ rest: ['http://x'] })
    expect(() => takeDeviceFlag(['http://x', '--device', 'watch'])).toThrow('desktop, phone, tablet')
  })

  it('parses device, emulate-media and network-state', () => {
    expect(parseEmulationCommand(['device', 'Tablet'])).toEqual({ op: 'device', device: 'tablet', reload: true })
    expect(() => parseEmulationCommand(['device'])).toThrow('device takes desktop, phone, tablet')
    expect(parseEmulationCommand(['emulate-media', '--color-scheme', 'dark', '--media', 'print', '--reduced-motion', 'default'])).toEqual({
      op: 'media', changes: { colorScheme: 'dark', media: 'print', reducedMotion: null },
    })
    expect(parseEmulationCommand(['emulate-media', 'reset'])).toEqual({ op: 'media', changes: 'reset' })
    expect(() => parseEmulationCommand(['emulate-media', '--color-scheme', 'blue'])).toThrow('light, dark, default')
    expect(() => parseEmulationCommand(['emulate-media', '--font', 'big'])).toThrow('does not know "--font"')
    expect(() => parseEmulationCommand(['emulate-media'])).toThrow('needs a feature')
    expect(parseEmulationCommand(['network-state', 'offline'])).toEqual({ op: 'network', state: 'offline' })
    expect(() => parseEmulationCommand(['network-state', 'slow'])).toThrow('online or offline')
  })

  it('sends the commands to the browser, and says so where it cannot emulate', async () => {
    const { fns, calls } = browser()
    await executeBrowserToolCommand({ command: 'emulate-media --color-scheme dark; network-state offline', fns, sessionId: 's1' })
    expect(calls).toEqual(['emulation {"op":"media","changes":{"colorScheme":"dark"}}', 'emulation {"op":"network","state":"offline"}'])
    const old = browser({ emulation: false })
    await expect(executeBrowserToolCommand({ command: 'device phone', fns: old.fns, sessionId: 's1' })).rejects.toThrow('cannot emulate')
  })

  it('captions the steps and documents the commands', () => {
    expect(captionForBrowserCommand(['navigate', 'http://127.0.0.1:3000/app', '--device', 'phone'])).toBe('Open 127.0.0.1:3000/app on a phone')
    expect(captionForBrowserCommand(['device', 'tablet'])).toBe('Switch to a tablet')
    expect(captionForBrowserCommand(['emulate-media', '--color-scheme', 'dark'])).toBe('Emulate dark mode')
    expect(captionForBrowserCommand(['emulate-media', 'reset'])).toBe('Stop emulating media')
    expect(captionForBrowserCommand(['network-state', 'offline'])).toBe('Go offline')
    expect(captionForBrowserCommand(['network-state', 'online'])).toBe('Go back online')
    for (const cmd of ['--device', 'device <phone|tablet|desktop>', 'emulate-media', 'network-state']) expect(getBrowserToolHelp()).toContain(cmd)
  })
})
