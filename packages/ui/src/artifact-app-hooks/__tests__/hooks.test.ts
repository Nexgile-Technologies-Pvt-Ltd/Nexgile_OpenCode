/**
 * ART-70 (#312): the hooks of `@nexgile/artifact` as the kit ships them (kit:app/nexgile-artifact.mjs,
 * built from source for this run), in an app bundled against the kit's modules only and run in Chromium
 * under a policy with no network and no eval. Skipped where no Chromium is installed.
 *
 * - With no `window.nexgile` (an export, a card, the render check) every hook gives its read-only state:
 *   no rows, not loading, writes answer false or null with `read_only` / `unavailable`, nothing throws.
 * - With a bridge (`window.nexgile` as the viewer's script gives it), rows come from `db.watch` and follow
 *   every change; writes, offers and file reads go through it; a refusal is the hook's `error` and the
 *   app's `useCapabilityError()`, and a call that works again clears it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as path from 'node:path'
import { appPage, bundleApp, launchChromium, type Browser } from '../../artifact-app-ui/__tests__/support.ts'
import { releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser.ts'

type Page = import('playwright').Page
// The callbacks below run in the page; the test has no DOM of its own.
declare const window: any

/** A stand-in for the viewer's `window.nexgile`: rows in memory, each call logged, `__refuse` refuses. */
const FAKE_BRIDGE = `<script>(function () {
  var rows = { todos: (window.__initial || []).slice() };
  var watchers = [];
  var next = 0;
  window.__calls = [];
  window.__refuse = null;
  function copy(collection) { return JSON.parse(JSON.stringify(rows[collection] || [])); }
  function changed(collection) { setTimeout(function () { watchers.forEach(function (w) { if (w.collection === collection) w.onRows(copy(collection)); }); }, 0); }
  function gate(name) {
    window.__calls.push(name);
    if (!window.__refuse) return null;
    var error = new Error('Refused: ' + window.__refuse);
    error.code = window.__refuse;
    return Promise.reject(error);
  }
  function row(id, data) { return { id: id, data: data, updatedAt: '2026-11-24T10:00:00.000Z', by: 'user' }; }
  function at(collection, id) { return (rows[collection] || []).findIndex(function (r) { return r.id === id; }); }
  window.__seed = function (collection, list) { rows[collection] = list; changed(collection); };
  window.nexgile = {
    db: {
      watch: function (collection, onRows) {
        if (window.__watchRefuse) { var e = new Error('Not declared'); e.code = window.__watchRefuse; return Promise.reject(e); }
        var watcher = { collection: collection, onRows: onRows };
        return Promise.resolve().then(function () {
          watchers.push(watcher);
          onRows(copy(collection));
          return function () { watchers.splice(watchers.indexOf(watcher), 1); };
        });
      },
      add: function (c, data) { var g = gate('add'); if (g) return g; var id = 'r' + (++next); (rows[c] = rows[c] || []).push(row(id, data)); changed(c); return Promise.resolve({ id: id }); },
      set: function (c, id, data) { var g = gate('set'); if (g) return g; var i = at(c, id); if (i < 0) (rows[c] = rows[c] || []).push(row(id, data)); else rows[c][i] = row(id, data); changed(c); return Promise.resolve(null); },
      update: function (c, id, fields) {
        var g = gate('update'); if (g) return g;
        var i = at(c, id);
        if (i < 0) { var e = new Error('No row ' + id); e.code = 'not_found'; return Promise.reject(e); }
        rows[c][i] = row(id, Object.assign({}, rows[c][i].data, fields)); changed(c); return Promise.resolve(null);
      },
      delete: function (c, id) { var g = gate('delete'); if (g) return g; var i = at(c, id); if (i >= 0) rows[c].splice(i, 1); changed(c); return Promise.resolve(null); }
    },
    downloads: { offer: function (file) { var g = gate('offer'); if (g) return g; window.__offered = file; return Promise.resolve({ saved: true }); } },
    ai: {
      complete: function (request) {
        var g = gate('complete'); if (g) return g;
        window.__asked = (window.__asked || []).concat([request]);
        return new Promise(function (resolve) { window.__answer = function () { resolve({ text: 'Tea and milk.' }); }; });
      }
    },
    files: {
      list: function (options) { var g = gate('list'); if (g) return g; window.__listed = options; return Promise.resolve({ path: '', entries: [{ path: 'notes.txt', name: 'notes.txt', kind: 'file', size: 5 }], truncated: false }); },
      read: function (p) {
        var g = gate('read'); if (g) return g;
        if (p !== 'notes.txt') { var e = new Error('Not found'); e.code = 'not_found'; return Promise.reject(e); }
        return Promise.resolve({ path: p, size: 5, offset: 0, truncated: false, bytes: new TextEncoder().encode('hello') });
      }
    }
  };
})();</script>`

let browser: Browser | null = null
let plain = ''
let bridged = ''
const problems: string[] = []

beforeAll(async () => {
  browser = await launchChromium()
  if (!browser) return
  const script = await bundleApp(path.join(import.meta.dir, 'probe.tsx'), { mount: true })
  plain = await appPage(script, 'studio', 'Hooks')
  const seeded = `<script>window.__initial = [{ id: 't1', data: { title: 'Tea' }, updatedAt: '2026-11-24T09:00:00.000Z', by: 'agent' }];</script>`
  bridged = plain.replace('</title>', `</title>${seeded}${FAKE_BRIDGE}`)
}, 60_000)
afterAll(async () => {
  await releaseTestBrowser(browser)
})

interface ProbeState {
  rows: string[]
  loading: boolean
  readOnly: boolean
  rowsError: string | null
  one: string | null
  oneReadOnly: boolean
  oneError: string | null
  downloadBusy: boolean
  downloadError: string | null
  filesAvailable: boolean
  filesError: string | null
  aiBusy: boolean
  aiAvailable: boolean
  aiError: string | null
  refusal: string | null
  refusalCapability: string | null
}

async function open(html: string, before?: (page: Page) => Promise<void>): Promise<Page> {
  problems.length = 0
  const page = await browser!.newPage()
  page.setDefaultTimeout(3000)
  page.on('pageerror', error => problems.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') problems.push(message.text())
  })
  await page.addInitScript(() => {
    globalThis.addEventListener('unhandledrejection', (event: any) => console.error(`unhandled rejection: ${event.reason}`))
  })
  if (before) await before(page)
  await page.setContent(html)
  await page.locator('#state').waitFor()
  return page
}

const state = async (page: Page): Promise<ProbeState> => JSON.parse((await page.locator('#state').textContent()) ?? '{}')
const log = (page: Page) => page.locator('#log li').allTextContents()

/** Clicks `button` and waits for its line in the log. */
async function press(page: Page, button: string): Promise<string> {
  const before = (await log(page)).length
  await page.click(`#${button}`)
  await page.waitForFunction(count => document.querySelectorAll('#log li').length > count, before)
  return (await log(page)).at(-1)!
}
declare const document: any

describe('@nexgile/artifact with no window.nexgile (an export, a card, the render check)', () => {
  it('gives each hook its read-only state, and no write throws or rejects', async () => {
    if (!browser) return
    const page = await open(plain)
    try {
      expect(await page.evaluate(() => 'nexgile' in window)).toBe(false)
      expect(await state(page)).toEqual({
        rows: [],
        loading: false,
        readOnly: true,
        rowsError: null,
        one: null,
        oneReadOnly: true,
        oneError: null,
        downloadBusy: false,
        downloadError: null,
        filesAvailable: false,
        filesError: null,
        aiBusy: false,
        aiAvailable: false,
        aiError: null,
        refusal: null,
        refusalCapability: null,
      })
      expect(await press(page, 'add')).toBe('add null')
      expect(await state(page)).toMatchObject({ rowsError: 'read_only', readOnly: true, refusal: 'read_only', refusalCapability: 'db' })
      expect(await press(page, 'set')).toBe('set false')
      expect(await press(page, 'update')).toBe('update false')
      expect(await press(page, 'remove')).toBe('remove false')
      expect(await press(page, 'offer')).toBe('offer false')
      expect(await state(page)).toMatchObject({ downloadError: 'unavailable', refusal: 'unavailable', refusalCapability: 'downloads' })
      expect(await press(page, 'list')).toBe('list null')
      expect(await press(page, 'read')).toBe('read null')
      expect(await state(page)).toMatchObject({ filesError: 'unavailable', filesAvailable: false, refusalCapability: 'files', rows: [] })
      // ART-76: no model without a person in the viewer
      expect(await press(page, 'ask')).toBe('ask null')
      expect(await state(page)).toMatchObject({ aiError: 'unavailable', aiAvailable: false, refusalCapability: 'ai' })
      await page.click('#clear')
      expect((await state(page)).refusal).toBeNull()
      expect(problems).toEqual([])
    } finally {
      await page.close()
    }
  })

  it('treats a bridge without a namespace (the render check gives only db) as no viewer for it', async () => {
    if (!browser) return
    const onlyDb = plain.replace('</title>', `</title><script>window.nexgile = Object.freeze({ db: Object.freeze({ watch: function (c, draw) { setTimeout(function () { draw([]); }, 0); return Promise.resolve(function () {}); }, add: function () { return Promise.resolve({ id: 'check-1' }); } }) });</script>`)
    const page = await open(onlyDb)
    try {
      await page.waitForFunction(() => !JSON.parse(document.querySelector('#state').textContent).loading)
      expect(await state(page)).toMatchObject({ rows: [], readOnly: false, filesAvailable: false })
      expect(await press(page, 'offer')).toBe('offer false')
      expect((await state(page)).downloadError).toBe('unavailable')
      expect(problems).toEqual([])
    } finally {
      await page.close()
    }
  })
})

describe('@nexgile/artifact over window.nexgile', () => {
  it('draws the rows from db.watch and follows every change: its own writes, another view, the agent', async () => {
    if (!browser) return
    const page = await open(bridged)
    try {
      await page.waitForFunction(() => !JSON.parse(document.querySelector('#state').textContent).loading)
      expect(await state(page)).toMatchObject({ rows: ['t1:Tea:agent'], one: 'Tea', readOnly: false, oneReadOnly: false, filesAvailable: true })
      // Reading asked nothing: no write was made as the app loaded
      expect(await page.evaluate(() => window.__calls)).toEqual([])

      expect(await press(page, 'add')).toBe('add r1')
      await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).rows.length === 2)
      expect((await state(page)).rows).toEqual(['t1:Tea:agent', 'r1:Milk:user'])
      expect(await press(page, 'update')).toBe('update true')
      await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).one === 'Bread')
      expect(await press(page, 'remove')).toBe('remove true')
      await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).one === null)
      expect(await press(page, 'set')).toBe('set true')
      await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).one === 'Eggs')
      // A row the agent writes (write_rows) reaches the app through the same watch
      await page.evaluate(() => window.__seed('todos', [{ id: 'a1', data: { title: 'From the agent' }, updatedAt: '2026-11-24T11:00:00.000Z', by: 'agent' }]))
      await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).rows[0] === 'a1:From the agent:agent')
      expect(await page.evaluate(() => window.__calls)).toEqual(['add', 'update', 'delete', 'set'])
      expect(problems).toEqual([])
    } finally {
      await page.close()
    }
  })

  it('offers a file and reads the project files through the bridge', async () => {
    if (!browser) return
    const page = await open(bridged)
    try {
      expect(await press(page, 'offer')).toBe('offer true')
      expect(await page.evaluate(() => window.__offered)).toEqual({ name: 'todos.csv', mime: 'text/csv', bytes: 'title\nMilk' })
      expect(await press(page, 'list')).toBe('list notes.txt')
      expect(await page.evaluate(() => window.__listed)).toEqual({ recursive: true })
      expect(await press(page, 'read')).toBe('read hello')
      expect(await state(page)).toMatchObject({ downloadError: null, filesError: null, refusal: null })
      expect(problems).toEqual([])
    } finally {
      await page.close()
    }
  })

  it('asks the AI model through the bridge: busy while it waits, the text after, a refusal as its error (ART-76)', async () => {
    if (!browser) return
    const page = await open(bridged)
    try {
      expect((await state(page)).aiAvailable).toBe(true)
      await page.click('#ask')
      await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).aiBusy === true)
      expect(await page.evaluate(() => window.__asked)).toEqual([{ prompt: 'Summarise: tea, milk', system: 'One line.', maxTokens: 50 }])
      await page.evaluate(() => window.__answer())
      await page.waitForFunction(() => document.querySelectorAll('#log li').length === 1)
      expect(await log(page)).toEqual(['ask Tea and milk.'])
      expect(await state(page)).toMatchObject({ aiBusy: false, aiError: null })
      // A string is the prompt
      await page.click('#ask-text')
      await page.waitForFunction(() => (window.__asked || []).length === 2)
      expect(await page.evaluate(() => window.__asked[1])).toEqual({ prompt: 'Just this' })
      await page.evaluate(() => window.__answer())
      await page.waitForFunction(() => document.querySelectorAll('#log li').length === 2)
      // The day's limit: the call answers null and says why; the app keeps working
      await page.evaluate(() => {
        window.__refuse = 'rate_limited'
      })
      expect(await press(page, 'ask')).toBe('ask null')
      expect(await state(page)).toMatchObject({ aiError: 'rate_limited', aiAvailable: true, refusal: 'rate_limited', refusalCapability: 'ai' })
      await page.evaluate(() => {
        window.__refuse = 'not_granted'
      })
      expect(await press(page, 'ask')).toBe('ask null')
      expect(await state(page)).toMatchObject({ aiError: 'not_granted', aiAvailable: false })
      expect(problems).toEqual([])
    } finally {
      await page.close()
    }
  })

  it('makes a refusal the hook\'s error and the app\'s last refusal, and clears it once a call works', async () => {
    if (!browser) return
    const page = await open(bridged)
    try {
      await page.waitForFunction(() => !JSON.parse(document.querySelector('#state').textContent).loading)
      await page.evaluate(() => {
        window.__refuse = 'not_granted'
      })
      expect(await press(page, 'add')).toBe('add null')
      expect(await state(page)).toMatchObject({ rowsError: 'not_granted', readOnly: true, refusal: 'not_granted', refusalCapability: 'db', rows: ['t1:Tea:agent'] })
      // A closed Save dialog is the person's choice, not a refusal the app must explain
      await page.evaluate(() => {
        window.__refuse = 'cancelled'
      })
      expect(await press(page, 'offer')).toBe('offer false')
      expect(await state(page)).toMatchObject({ downloadError: null, refusal: 'not_granted' })
      // Allowed again (Reset in Permissions, then Allow): the next write works and the refusal is gone
      await page.evaluate(() => {
        window.__refuse = null
      })
      expect(await press(page, 'add')).toBe('add r1')
      expect(await state(page)).toMatchObject({ rowsError: null, readOnly: false, refusal: null })
      // A rate limit is said too (on the hook that called), and the rows stay as they were
      await page.evaluate(() => {
        window.__refuse = 'rate_limited'
      })
      expect(await press(page, 'update')).toBe('update false')
      expect(await state(page)).toMatchObject({ oneError: 'rate_limited', oneReadOnly: false, rowsError: null, refusal: 'rate_limited', one: 'Tea' })
      expect(problems).toEqual([])
    } finally {
      await page.close()
    }
  })

  it('shows a watch the viewer refused as the rows\' error, not as loading forever', async () => {
    if (!browser) return
    const page = await open(bridged.replace('window.__calls = [];', 'window.__calls = []; window.__watchRefuse = "not_declared";'))
    try {
      await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).rowsError === 'not_declared')
      expect(await state(page)).toMatchObject({ rows: [], loading: false, readOnly: false, refusal: 'not_declared' })
      expect(problems).toEqual([])
    } finally {
      await page.close()
    }
  })
})
