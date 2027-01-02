/** The switch that opens each changed page a second time (opened-anew.ts). */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { callOnLine, changeOf, isTurnsEnd, onlyIn, type OpenedAnew, timeless, withOpenedAnew } from '../opened-anew.ts'

const LOG = `${process.env.TMPDIR ?? '/tmp'}/opened-anew-${process.pid}-${Date.now()}.jsonl`

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const browser = await launch()
if (typeof browser === 'string') console.warn(`[opened-anew.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  await Bun.file(LOG).delete().catch(() => {})
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe('the page opened anew', () => {
  test('is off as long as nobody asks for it', () => {
    const untouched = { newContext: async () => ({}) } as unknown as Browser
    const { newContext } = untouched
    for (const nothing of [undefined, '']) expect(withOpenedAnew(untouched, () => '', nothing).newContext).toBe(newContext)
  })

  test('a change is what the server takes, and not what only asks or tells of the person\'s own view', () => {
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
    expect(changeOf('POST', `/api/v1/orgs/${id}/members`)).toBe('POST /api/v1/orgs/*/members')
    for (const [method, path] of [['GET', '/api/v1/orgs'], ['HEAD', '/api/v1/orgs'], ['POST', '/assets/a.js'], ['PUT', '/api/v1/me/read-marks'], ['PUT', '/api/v1/me/current-org']] as const) {
      expect(changeOf(method, path), `${method} ${path}`).toBeNull()
    }
  })

  test('on the line of a workspace a change is a call that a Viewer may not make', () => {
    const sent = (channel: string, type = 'request') => callOnLine(JSON.stringify({ id: 'a', type, channel, args: [] }))
    expect(sent('sessions:create')).toEqual({ id: 'a', change: 'sessions:create' })
    for (const reads of ['sessions:get', 'constructor']) expect(sent(reads), reads).toEqual({ id: 'a', change: null })
    for (const nothing of [sent('sessions:create', 'response'), callOnLine('{"type":"request"'), callOnLine('[]'), callOnLine('')]) expect(nothing).toBeNull()
  })

  test('the end of a turn of a chat is one too', () => {
    const told = (event: object) => JSON.stringify({ id: 'a', type: 'event', channel: 'session:event', args: [event] })
    expect([{ type: 'complete', sessionId: 'x' }, { type: 'interrupted', sessionId: 'x' }, { type: 'text_complete', sessionId: 'x' }, { type: 'text_delta', sessionId: 'x', delta: '{"type":"complete","sessionId":' }].map(told).map(isTurnsEnd)).toEqual([true, true, false, false])
  })

  test('what time alone changes is no difference, and a line counts as often as it stands there', () => {
    expect(timeless(['Saved 3 seconds ago', 'Saved just now', '  ', '5 min', 'At 10:45  today'])).toEqual(['Saved ~', 'Saved ~', 'At ~ today'])
    expect(onlyIn(['a', 'b', 'a'], ['a'])).toEqual(['b', 'a'])
  })

  test.skipIf(typeof browser === 'string')('each change that was taken is a line, with what stands on only one of the two pages', async () => {
    let [name, isOn] = ['Shop', false]
    const context = await withOpenedAnew(browser as Browser, () => 'the test', LOG).newContext()
    const page = await context.newPage()
    await context.route('http://made-up.test/**', async (route) => {
      const { pathname, search } = new URL(route.request().url())
      if (pathname === '/api/no') return route.fulfill({ status: 409, body: '{}' })
      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/name') name = 'Webshop'
        if (pathname === '/api/switch') isOn = true
        return route.fulfill({ body: '{}' })
      }
      return route.fulfill({
        contentType: 'text/html',
        body: `<main><h1>${name}</h1><p>Saved <b>1 minute ago</b></p><input type="checkbox" aria-label="Open" ${isOn ? 'checked' : ''}><p role="status">${search}</p>
          <button onclick="fetch('/api/' + this.dataset.path, { method: 'POST' })">Go</button></main>`,
      })
    })
    await page.goto('http://made-up.test/settings')
    const press = async (path: string): Promise<void> => {
      // the press waits until the page was compared, and only then the button goes to another path
      await page.getByRole('button').hover()
      await page.evaluate((to) => { document.querySelector('button')!.dataset.path = to }, path)
      await Promise.all([page.waitForEvent('requestfinished', (request) => request.url().endsWith(path)), page.getByRole('button').click()])
    }
    for (const path of ['no', 'nothing', 'name', 'switch']) await press(path)
    // what the test does next waits until the page was compared
    await page.reload()
    const lines = (await Bun.file(LOG).text()).trim().split('\n').map((line) => JSON.parse(line) as OpenedAnew)
    const of = (path: string) => ({ test: 'the test', after: `POST /api/${path}`, page: '/settings' })
    expect(lines).toEqual([
      { what: 'same', ...of('nothing') },
      { what: 'differs', ...of('name'), here: ['Shop'], anew: ['Webshop'] },
      { what: 'differs', ...of('switch'), here: ['Shop', 'Open<off> Go'], anew: ['Webshop', 'Open<on> Go'] },
    ])
    await context.close()
  }, 60_000)
})
