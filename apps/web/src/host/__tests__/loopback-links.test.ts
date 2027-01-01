/**
 * WEB-08 step 7: loopback links open in the session's Browser panel, every other address as before (WEB-02).
 * `isLoopbackUrl` for each loopback form, and the web host's `openUrl` with the Browser panel's channels offered,
 * without them, and with no session to open the address in.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { setBrowserPanelOpener } from '@nexgile/app-ui/shared/browser-panel-opener'
import { i18n } from '@nexgile/shared/i18n'
import { isOpenableTerminalLink } from '@/components/terminal/terminal-links'
import { isLoopbackUrl } from '../loopback-links'
import { openUrlMethods } from '../methods/open-url'
import type { HostToast, WebHostMethodContext } from '../methods/types'

describe('isLoopbackUrl', () => {
  test.each([
    'http://localhost:3000',
    'http://localhost:3000/path?q=1#top',
    'https://localhost',
    'http://LOCALHOST:5173/',
    'http://localhost.:3000/',
    'http://app.localhost:8080/',
    'http://a.b.localhost/',
    'http://127.0.0.1:3000/',
    'http://127.0.0.2:3000/',
    'http://127.1:3000/',
    'http://[::1]:3000/',
    'http://[0:0:0:0:0:0:0:1]:3000/',
    'http://0.0.0.0:3000/',
    '  http://localhost:3000  ',
  ])('%s is a loopback address', (url) => {
    expect(isLoopbackUrl(url)).toBe(true)
  })

  test.each([
    'https://example.com/',
    'http://localhost.example.com/',
    'http://mylocalhost:3000/',
    'http://10.0.0.1:3000/',
    'http://192.168.1.10/',
    'http://128.0.0.1/',
    'http://[::2]/',
    'ftp://localhost/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'localhost:3000',
    'not a url',
    '',
  ])('%s is not', (url) => {
    expect(isLoopbackUrl(url)).toBe(false)
  })
})

describe('links in the terminal', () => {
  test.each(['http://localhost:3000', 'https://example.com/a?b=c', 'HTTP://127.0.0.1:8080/'])('%s opens', (uri) => {
    expect(isOpenableTerminalLink(uri)).toBe(true)
  })
  test.each(['javascript:alert(1)', 'JavaScript:alert(1)', 'file:///etc/passwd', 'data:text/html,<b>x</b>', 'vbscript:x', 'ftp://example.com/', 'http:///etc/passwd', 'mailto:a@example.com', ''])('%s does not', (uri) => {
    expect(isOpenableTerminalLink(uri)).toBe(false)
  })
})

describe('openUrl in the web host', () => {
  let removeOpener: (() => void) | null = null
  afterEach(() => {
    removeOpener?.()
    removeOpener = null
  })

  function host(channels: string[]) {
    const opened: string[] = []
    const toasts: HostToast[] = []
    const invoked: unknown[][] = []
    const context = {
      client: { invoke: (...args: unknown[]) => { invoked.push(args); return Promise.resolve() } },
      page: { href: () => 'http://localhost:5180/o/acme/agents/w/1', openExternal: (url: string) => { opened.push(url) }, toast: (toast: HostToast) => { toasts.push(toast) } },
      availability: { isChannelAvailable: (channel: string) => channels.includes(channel) },
    } as unknown as WebHostMethodContext
    return { openUrl: openUrlMethods(context).openUrl as (url: string) => Promise<void>, opened, toasts, invoked }
  }

  test('a loopback address goes to the Browser panel, nothing opens in the person\'s browser', async () => {
    const panel: string[] = []
    removeOpener = setBrowserPanelOpener(async (url) => { panel.push(url); return true })
    const { openUrl, opened, toasts } = host(['browser-pane:create'])
    await openUrl('http://localhost:3000/')
    await openUrl('http://[::1]:8080/x')
    expect(panel).toEqual(['http://localhost:3000/', 'http://[::1]:8080/x'])
    expect(opened).toEqual([])
    expect(toasts).toEqual([])
  })

  test('a page of this site opens in a new tab, also where the site itself is on localhost; other ports and paths are the workspace\'s', async () => {
    const panel: string[] = []
    removeOpener = setBrowserPanelOpener(async (url) => { panel.push(url); return true })
    const { openUrl, opened } = host(['browser-pane:create'])
    const own = ['http://localhost:5180/o/acme/specs/SHOP', 'http://localhost:5180/account/git-accounts']
    for (const url of own) await openUrl(url)
    expect([opened, panel]).toEqual([own, []])
    for (const url of ['http://localhost:5180/', 'http://localhost:3000/o/acme/specs/SHOP', 'http://127.0.0.1:5180/o/acme', 'http://localhost:3000/account/git-accounts']) await openUrl(url)
    expect([opened.length, panel.length]).toEqual([2, 4])
  })

  test('a public address still opens in a new tab, not in the panel', async () => {
    const panel: string[] = []
    removeOpener = setBrowserPanelOpener(async (url) => { panel.push(url); return true })
    const { openUrl, opened } = host(['browser-pane:create'])
    await openUrl('https://example.com/docs')
    expect(opened).toEqual(['https://example.com/docs'])
    expect(panel).toEqual([])
  })

  test('without the Browser panel\'s channels, a loopback address says it is inside the workspace and opens nothing', async () => {
    const panel: string[] = []
    removeOpener = setBrowserPanelOpener(async (url) => { panel.push(url); return true })
    const { openUrl, opened, toasts } = host([])
    await openUrl('http://localhost:3000/')
    expect(panel).toEqual([])
    expect(opened).toEqual([])
    expect(toasts).toEqual([{ message: i18n.t('cloud.browser.insideWorkspace'), description: 'http://localhost:3000/' }])
  })

  test('with no session to open it in, the same notice', async () => {
    removeOpener = setBrowserPanelOpener(async () => false)
    const { openUrl, opened, toasts } = host(['browser-pane:create'])
    await openUrl('http://127.0.0.1:5173/')
    expect(opened).toEqual([])
    expect(toasts.map(toast => toast.message)).toEqual([i18n.t('cloud.browser.insideWorkspace')])
  })

  test('dangerous links are still refused, loopback or not', async () => {
    const { openUrl, opened } = host(['browser-pane:create'])
    await expect(openUrl('javascript:alert(1)')).rejects.toThrow()
    await expect(openUrl('file:///etc/passwd')).rejects.toThrow()
    expect(opened).toEqual([])
  })
})
