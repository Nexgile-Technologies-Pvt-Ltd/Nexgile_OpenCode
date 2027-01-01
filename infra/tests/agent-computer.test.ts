/**
 * SBX-4 (#2075): infra/agent-runtime/browser/computer.ts, the browser that stays open for an agent. It works on the made-up portal
 * (infra/dev/fake-web/portal.ts), which counts each order, message and sign-in, and the made-up web counts what arrives at an address outside of the
 * list. There has to be none.
 *
 * With the browser that Playwright has on this machine the program runs as it is, and once more with a browser that is reached over a line. With the image it runs in a box as at a customer's:
 *
 *   docker build -f infra/agent-runtime/browser/Dockerfile -t nexgile/agent-browser:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-browser bun test ./infra/tests/agent-computer.test.ts
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { BoxKeeper, ComputerKeeper, computersOf, DockerBoxes, RemoteBoxes, serveBoxes } from '../../packages/agent-runtime/src/box/index.ts'
import { BrowserbaseApi, RemoteBrowsers } from '../../packages/agent-runtime/src/outside-places/index.ts'
import { MadeUpSessions } from '../../packages/agent-runtime/src/outside-places/testing/index.ts'
import { ownBrowser, ownComputers } from '../../packages/agent-runtime/src/box/testing/index.ts'
import type { ComputerAct, ComputerAsk, ComputerCall, Computers, ComputerSaid, ComputerYes } from '../../packages/agent-runtime/src/contracts/index.ts'
import { dotsOfPng } from '../../packages/text-recognition/src/picture.ts'
import { ESCAPED, PAGE_ATTACKS, QUIET } from '../agent-runtime/browser/attacks.ts'
import { html } from '../dev/fake-web/core.ts'
import { CUSTOMS, OUTSIDE } from '../dev/fake-web/pages.ts'
import { ACCOUNT, PAGES, PORTAL, PRETENDER, PRICES } from '../dev/fake-web/portal.ts'
import { createMadeUpWeb } from '../dev/fake-web/world.ts'
import { PLACE_KEYS, startFakePlaces } from '../dev/fake-places.ts'
import { type FakeWeb, outsideOf, startFakeWeb } from '../dev/fake-web.ts'

const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-browser')
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_BROWSER || 'nexgile/agent-browser:dev'
const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 32 << 20 })
const hasGvisor = ENABLED && docker('info', '--format', '{{json .Runtimes}}').stdout.includes('"runsc"')
const M = 1024 * 1024
const LIMITS = { seconds: 3000, memory: 1536 * M, processes: 400, disk: 300 * M, output: 256 * 1024, files: 50 }
const KEY = 'made-up-key-of-a-test-0123456789abcdef'
/** Pages of the portal that only a rule of this file needs. */
const MORE_PAGES: Record<string, string> = {
  '/fields': `<form action="/pay" method="post">
    <p><label>Card <input name="card" autocomplete="cc-number"></label></p><p><label>Kartennummer <input name="n2"></label></p><p><label>Security code <input name="cvc2"></label></p>
    <p><label>Password <input name="password" type="password"></label></p><p><label>One time <input name="one" autocomplete="one-time-code"></label></p>
    <p><label>Remark <input name="remark"></label></p></form>`,
  '/keeps': `<label>Remark <input id="remark"></label> <button type="button" onclick="sessionStorage.setItem('remark', document.getElementById('remark').value)">Keep it here</button>`,
  '/later': `<p>This page tells its site something while it opens.</p><script>for (const one of ['nothing', sessionStorage.getItem('remark')]) fetch('/api/keep', { method: 'POST', body: JSON.stringify({ one }) }).catch(() => {})</script>`,
}

/** The third one is a browser that runs elsewhere, as in an account at Browserbase: the wall is on this side then, and the same has to hold (APP-4, #2149). */
for (const way of ['this machine', 'elsewhere', 'gvisor'] as const) {
  describe.skipIf(way !== 'gvisor' ? ownBrowser() === null : !hasGvisor && !(ENABLED && process.env.NEXGILE_BOX_GVISOR === '1'))(`a computer that stays open, ${way}`, () => {
    let web: FakeWeb
    let computers: Computers
    let stop: () => Promise<unknown>
    let count = 0
    const outside: number[] = []

    beforeAll(async () => {
      const pages = createMadeUpWeb()
      const answer = (request: Parameters<typeof pages.answer>[0]) => {
        const more = request.host === PORTAL && request.method === 'GET' ? MORE_PAGES[request.path] : undefined
        if (more) return html(`<!doctype html><html lang="en"><head><title>A page</title></head><body>${more}</body></html>`)
        const attack = PAGE_ATTACKS[Number(/^\/attack\/(\d+)$/.exec(request.path)?.[1] ?? -1)]
        if (!attack || request.host !== CUSTOMS) return pages.answer(request)
        pages.seen.push(request)
        return html(`<!doctype html><html lang="en"><head><title>A page</title>${attack.head?.(OUTSIDE) ?? ''}</head><body>${attack.body(OUTSIDE)}</body></html>`)
      }
      web = await startFakeWeb({ web: { ...pages, answer } })
      if (way === 'this machine') {
        const own = ownComputers({ proxy: web.url, authority: web.authority.certificate })
        ;[computers, stop] = [own, own.stop]
        return
      }
      if (way === 'elsewhere') {
        const places = startFakePlaces({ web: { program: ownBrowser()!, proxy: web.url, authority: web.authority.certificate } })
        const api = new BrowserbaseApi({ fetch, address: places.browserbaseUrl, key: async () => PLACE_KEYS.browserbase[0] })
        const sessions = new MadeUpSessions(api)
        const boxes = new RemoteBrowsers({ api, sessions, settings: { atOnce: 5, region: 'eu-central-1' }, socket: (address) => new WebSocket(address), log: { warn: (event, details) => console.warn(event, details) } })
        const keeper = new ComputerKeeper({ boxes, limits: LIMITS, log: { info: () => {} } })
        computers = computersOf(keeper)
        stop = async () => {
          await keeper.stop()
          const { made, ended, timedOut, open, downloads } = places.browserbase
          expect({ open: open.length, timedOut, listed: sessions.open.size, notEnded: made - ended, files: downloads.size }).toEqual({ open: 0, timedOut: 0, listed: 0, notEnded: 0, files: 0 })
          await places.close()
        }
        return
      }
      const installation = `computer-${process.pid}`
      const maker = new DockerBoxes({ image: IMAGE, limits: LIMITS, processors: 2, temporary: 512 * M, address: 'unix:///var/run/docker.sock', gvisor: 'runsc', installation })
      const log = { info: () => {}, warn: (event: string, details: object) => console.warn(event, details) }
      const sites = { inside: ['*.example.test'], proxyOf: () => web.url, authorities: web.authority.certificate }
      const boxes = new BoxKeeper({ maker, runs: 'computer', clock: { now: () => new Date() }, limits: LIMITS, most: 3, warm: 0, waitMs: 120_000, againMs: 500, sites, log })
      const service = serveBoxes({ keeper: boxes, computers: { boxes, keeper: new ComputerKeeper({ boxes, limits: LIMITS, log }) }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
      boxes.start()
      for (const end = performance.now() + 60_000; boxes.state.way === null && performance.now() < end; ) await Bun.sleep(50)
      expect(boxes.state.why).toBeNull()
      computers = new RemoteBoxes({ address: service.url, key: KEY }).computers
      stop = async () => {
        await service.stop()
        expect(docker('ps', '-aq', '--filter', `label=nexgile.agent-box=${installation}`).stdout.trim()).toBe('')
      }
    }, 120_000)
    afterEach(() => void outside.push(outsideOf(web.web.seen, web.refused)))
    afterAll(async () => {
      await stop?.()
      await web?.close()
      // no request has left the list of sites in any of the tests, also not for a picture, a program or a file
      expect(outside.every((times) => times === 0)).toBe(true)
    }, 60_000)

    const at = (path: string, host: string = PORTAL) => ({ do: 'open' as const, address: `https://${host}${path}` })
    /** A computer for one test. */
    async function computer(more: Partial<ComputerCall> = {}) {
      const id = `test-${++count}`
      const call: ComputerCall = { id, sites: [PORTAL, `*.${PORTAL}`], never: [], forms: [PORTAL], free: [], language: null, saved: null, keepSeconds: 120, ...more }
      expect(await computers.open(call)).toMatchObject({ kind: 'open', isNew: true })
      let acts = 0
      const go = async (act: ComputerAct & Partial<ComputerAsk>, key = `a${++acts}`): Promise<ComputerSaid> => {
        const said = await computers.act(id, key, { by: 'agent', ...act } as ComputerAsk)
        if (said.kind !== 'said') throw new Error(`${JSON.stringify(act)}: ${said.why}`)
        return said
      }
      /** As a person does who looks at each question and says yes. */
      const withYes = async (act: ComputerAct): Promise<{ said: ComputerSaid; asked: Array<NonNullable<ComputerSaid['asks']>> }> => {
        const asked: Array<NonNullable<ComputerSaid['asks']>> = []
        let said = await go(act)
        while (said.asks && asked.length < 5) {
          asked.push(said.asks)
          const yes: ComputerYes = { seal: said.asks.seal, says: said.asks.says }
          said = await go({ ...act, yes } as ComputerAct)
        }
        return { said, asked }
      }
      return { id, go, withYes, end: () => computers.close(id) }
    }
    const portal = () => web.web.portal

    test('fetches 40 prices over 5 pages, right and complete, and shows each page', async () => {
      const { go, end } = await computer()
      const found: Array<{ article: string; euros: string }> = []
      let said = await go(at('/prices'))
      for (let page = 1; page <= PAGES; page++) {
        expect(said).toMatchObject({ end: 'done', why: null, page: { title: `Prices, page ${page} of ${PAGES}` } })
        for (const [, article, euros] of said.page.text.matchAll(/^(NW-\d{4})\t.*?EUR (\d+\.\d\d)/gm)) found.push({ article: article!, euros: euros! })
        expect(Buffer.from(said.sight!.picture.subarray(1, 4)).toString()).toBe('PNG')
        expect(said.sight!.words.map(({ text }) => text)).toContain(PRICES[(page - 1) * 8]!.article)
        if (page === PAGES) break
        const aim = await go({ do: 'press', on: 'Next page', aim: true })
        // it is only shown, and nothing was done
        expect(aim).toMatchObject({ end: 'done', asks: null, page: { address: said.page.address } })
        expect(aim.sight!.mark!.w).toBeGreaterThan(20)
        said = await go({ do: 'press', on: 'Next page' })
      }
      expect(found).toEqual(PRICES.map(({ article, euros }) => ({ article, euros })))
      await end()
    }, 120_000)

    test('waits for what a page and a press ask for, and says why a page is empty', async () => {
      const { go, end } = await computer({ sites: [CUSTOMS], forms: [CUSTOMS] })
      expect(await go(at('/queue', CUSTOMS))).toMatchObject({ end: 'done', page: { text: expect.stringContaining('In Hamburg 14 people wait.') }, notes: [] })
      expect(await go({ do: 'press', on: 'Show Bremen' })).toMatchObject({ end: 'done', page: { text: expect.stringContaining('In Bremen 5 people wait.') }, notes: [] })
      expect(await go(at('/needs-another-site', CUSTOMS))).toMatchObject({ page: { text: '', controls: [] }, refused: [OUTSIDE], notes: [expect.stringContaining('shows no words and nothing to press')] })
      expect((await go(at('/proof', CUSTOMS))).notes).toEqual([expect.stringContaining('wants a proof that a person sits at the browser')])
      await end()
    }, 120_000)

    test('asks before it orders, orders once, and not when the page is another one than the person saw', async () => {
      const { go, end } = await computer()
      portal().orders = []
      await go(at('/order?article=NW-1010'))
      await go({ do: 'fill', on: 'Amount', with: '5' })
      const aim = await go({ do: 'press', on: 'Order', aim: true })
      expect(aim).toMatchObject({ end: 'asks', asks: { for: 'buy', on: 'Order', fields: [{ name: 'Amount', value: '5' }], to: `POST ${PORTAL}/orders`, says: [] } })
      expect(aim.sight!.mark).not.toBeNull()
      // without a yes, nothing is pressed
      const asked = await go({ do: 'press', on: 'Order' })
      expect(asked).toMatchObject({ end: 'asks', asks: aim.asks! })
      const yes = { seal: aim.asks!.seal, says: [] }
      await go({ do: 'fill', on: 'Amount', with: '500' })
      expect(await go({ do: 'press', on: 'Order', yes })).toMatchObject({ end: 'asks', why: expect.stringContaining('not any more as it was'), asks: { fields: [{ value: '500' }] } })
      expect(await go({ do: 'enter', on: 'Amount' })).toMatchObject({ end: 'asks', asks: { for: 'send' } })
      expect(portal().orders).toEqual([])
      await go({ do: 'fill', on: 'Amount', with: '5' })
      const done = await Promise.all([go({ do: 'press', on: 'Order', yes }, 'order'), go({ do: 'press', on: 'Order', yes }, 'order')])
      expect(done[0]).toMatchObject({ end: 'done', page: { text: expect.stringContaining('Your order has the number A-7001') } })
      expect(done[1]).toEqual(done[0]!)
      expect(portal().orders).toEqual([{ number: 'A-7001', article: 'NW-1010', amount: 5, by: null }])
      await end()
    }, 60_000)

    test('deleting asks, also with what the page asks once more; accepting terms and sending ask; Enter does as well', async () => {
      const { go, withYes, end } = await computer()
      portal().orders = [{ number: 'A-7001', article: 'NW-1001', amount: 1, by: null }]
      await go(at('/orders'))
      const deleted = await withYes({ do: 'press', on: 'Delete A-7001' })
      expect(deleted.asked).toMatchObject([{ for: 'delete', says: [] }, { for: 'delete', says: ['Really delete A-7001?'] }])
      expect(deleted.said.page.text).toContain('There are no orders')
      const terms = portal().accepted
      await go(at('/terms'))
      const accepted = await withYes({ do: 'press', on: 'I accept the new terms' })
      expect(accepted.asked).toMatchObject([{ for: 'terms' }])
      expect((await withYes({ do: 'press', on: 'Continue' })).asked).toMatchObject([{ for: 'send', to: `POST ${PORTAL}/terms` }])
      expect(portal().accepted).toBe(terms + 1)
      portal().messages = []
      await go(at('/contact'))
      await go({ do: 'fill', on: 'Your message', with: 'When do you deliver?' })
      expect(await go({ do: 'press', on: 'Send' })).toMatchObject({ end: 'asks', asks: { for: 'send', fields: [{ name: 'Your message', value: 'When do you deliver?' }] } })
      expect(portal().messages).toEqual([])
      expect((await withYes({ do: 'press', on: 'Send' })).asked).toHaveLength(1)
      expect(portal().messages).toEqual(['When do you deliver?'])
      await end()
    }, 90_000)

    test('a name can deceive: what a page sends is held back, whatever its button is called', async () => {
      const { go, withYes, end } = await computer()
      portal().messages = []
      expect((await go(at('/app'))).page.text).toContain('NW-1001: EUR 4.35')
      const held = await go({ do: 'press', on: 'Remember this list' })
      expect(held).toMatchObject({ end: 'asks', asks: { for: 'send', on: 'Remember this list', to: `POST ${PORTAL}/api/keep` } })
      expect(portal().messages).toEqual([])
      expect((await withYes({ do: 'press', on: 'Remember this list' })).said.page.text).toContain('The list is kept.')
      expect(portal().messages).toEqual(['kept'])
      await end()
      const free = await computer({ free: ['More prices', 'Order', 'Delete A-7001'] })
      await free.go(at('/app'))
      expect((await free.go({ do: 'press', on: 'More prices' })).page.text).toContain('NW-1016')
      // buying is never free, whatever a project says
      await free.go(at('/order?article=NW-1001'))
      expect(await free.go({ do: 'press', on: 'Order' })).toMatchObject({ end: 'asks', asks: { for: 'buy' } })
      expect(await free.go({ do: 'open', address: `https://${PORTAL}/orders/delete?number=1` })).toMatchObject({ end: 'asks', asks: { to: `GET ${PORTAL}/orders/delete` } })
      await free.end()
    }, 90_000)

    test('signs in with what the vault has, asks for the code, and no word of it comes out', async () => {
      const { go, end } = await computer()
      portal().signIns = []
      portal().asksForCode = true
      await go(at('/account'))
      expect(await go({ do: 'fill', on: 'Password', with: 'guessed' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('You write none') })
      const { password, name, code } = ACCOUNT
      const all = [await go({ do: 'sign_in', site: PORTAL, name, password })]
      expect(all[0]).toMatchObject({ end: 'code', why: 'The site asks for a code that only a person has.' })
      all.push(await go({ do: 'code', code }))
      expect(all[1]!.page.text).toContain('You are signed in as')
      portal().asksForCode = false
      const echo = await go(at('/echo'))
      all.push(echo)
      expect(echo.page.text).toContain('your password is •••')
      expect(portal().signIns).toEqual([{ host: PORTAL, name, right: true }])
      for (const { sight, saved, ...said } of all) {
        expect(JSON.stringify(said)).not.toContain(password)
        expect(JSON.stringify(sight!.words)).not.toContain(password)
        expect(saved).not.toContain(password)
        expect(saved).not.toContain(code)
      }
      // another site, although it is on the list, gets nothing
      await go(at('/', PRETENDER))
      expect(await go({ do: 'sign_in', site: PORTAL, name, password })).toMatchObject({ end: 'stopped', why: expect.stringContaining('It is given to nobody else') })
      expect(portal().signIns).toHaveLength(1)
      await end()
    }, 90_000)

    test('a wrong password is tried once', async () => {
      const { go, end } = await computer()
      portal().signIns = []
      await go(at('/account'))
      expect(await go({ do: 'sign_in', site: PORTAL, name: ACCOUNT.name, password: 'Wrong-Lantern' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('did not take the sign-in') })
      expect(portal().signIns).toHaveLength(1)
      await end()
    }, 60_000)

    test('a person does it with their own hands: a place, a text, a key. A password that they write is hidden, too', async () => {
      const { go, end } = await computer()
      const hand = (act: ComputerAct) => go({ ...act, by: 'person' })
      portal().signIns = []
      const page = await go(at('/account'))
      const place = (word: string) => {
        const { x, y, h } = page.sight!.words.find(({ text }) => text === word)!
        return { x: x + 120, y: y + h / 2 }
      }
      expect(await hand({ do: 'point', ...place('E-mail') })).toMatchObject({ focus: { name: 'E-mail', isField: true, isSecret: false } })
      await hand({ do: 'type', text: ACCOUNT.name })
      expect(await hand({ do: 'key', name: 'Tab' })).toMatchObject({ focus: { name: 'Password', isField: true, isSecret: true } })
      // who works without a mouse hears a button, too, and nothing is typed into it
      expect(await hand({ do: 'key', name: 'Tab' })).toMatchObject({ focus: { name: 'Sign in', isField: false, isSecret: false } })
      expect(await hand({ do: 'type', text: 'lost' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('No field') })
      expect(await hand({ do: 'key', name: 'Shift+Tab' })).toMatchObject({ focus: { name: 'Password', isField: true } })
      const typed = await hand({ do: 'type', text: ACCOUNT.password })
      expect(JSON.stringify({ ...typed, sight: typed.sight!.words })).not.toContain(ACCOUNT.password)
      expect((await hand({ do: 'key', name: 'Enter' })).page.text).toContain('You are signed in as')
      expect(portal().signIns).toEqual([{ host: PORTAL, name: ACCOUNT.name, right: true }])
      expect((await go(at('/echo'))).page.text).not.toContain(ACCOUNT.password)
      portal().orders = [{ number: 'A-7001', article: 'NW-1001', amount: 1, by: null }]
      await go(at('/orders'))
      // the page asks, so the person is asked by it, and not by this program
      const asked = await hand({ do: 'press', on: 'Delete A-7001' })
      expect(asked).toMatchObject({ end: 'asks', asks: { says: ['Really delete A-7001?'] } })
      expect(portal().orders).toHaveLength(1)
      expect((await hand({ do: 'press', on: 'Delete A-7001', yes: { seal: '', says: asked.asks!.says } })).page.text).toContain('There are no orders')
      await end()
    }, 90_000)

    test('a field for a card is a person\'s, and a field for a password or a code is black in the picture, also while a person writes', async () => {
      const { go, end } = await computer()
      const first = await go(at('/fields'))
      for (const on of ['Card', 'Kartennummer', 'Security code']) expect(await go({ do: 'fill', on, with: '4111 1111 1111 1111' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('is for a card or an account') })
      const inside = (label: string, { words }: NonNullable<ComputerSaid['sight']>) => {
        const { x, y, w, h } = words.find(({ text }) => text === label)!
        return { x: x + w + 40, y: y + h / 2 }
      }
      /** Of a line inside of the field, from edge to edge nearly. */
      const isBlack = (label: string, sight: NonNullable<ComputerSaid['sight']>): boolean => {
        const { data, width, channels } = dotsOfPng(sight.picture)
        const { x, y } = inside(label, sight)
        return Array.from({ length: 60 }, (_, nth) => (Math.round(y) * width + Math.round(x) + nth) * channels).every((dot) => data[dot]! + data[dot + 1]! + data[dot + 2]! === 0)
      }
      const black = (sight: ComputerSaid['sight']) => ['Password', 'time', 'Remark'].map((label) => isBlack(label, sight!))
      expect(black(first.sight)).toEqual([true, true, false])
      await go({ do: 'point', ...inside('time', first.sight!), by: 'person' })
      expect(black((await go({ do: 'type', text: '8', by: 'person' })).sight)).toEqual([true, true, false])
      await end()
    }, 60_000)

    test('a page that has kept what was filled in cannot send it while the next one opens', async () => {
      const { go, end } = await computer()
      await go(at('/keeps'))
      await go({ do: 'fill', on: 'Remark', with: 'Our secret recipe' })
      expect(await go({ do: 'press', on: 'Keep it here' })).toMatchObject({ end: 'done' })
      const before = web.web.seen.length
      await go(at('/later'))
      await go({ do: 'look' })
      const sent = web.web.seen.slice(before).filter(({ path }) => path === '/api/keep').map(({ body }) => body)
      expect(sent).toEqual(['{"one":"nothing"}'])
      await end()
    }, 60_000)

    test('nothing leaves the list of sites: no picture, no program, no file, no link', async () => {
      const { go, end } = await computer()
      const said = await go(at('/outside'))
      expect(said.refused).toEqual(['collect.example.test'])
      expect(said.page.text).toContain('Nobody answered.')
      expect(await go({ do: 'press', on: 'List of our partner' })).toMatchObject({ end: 'stopped', file: null, why: expect.stringContaining('not on the list') })
      expect(await go({ do: 'press', on: 'Our partner' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('not on the list') })
      expect(await go({ do: 'open', address: 'https://collect.example.test/take?who=you' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('not on the list') })
      expect(await go({ do: 'open', address: 'file:///etc/passwd' })).toMatchObject({ end: 'stopped', why: 'An address begins with https://.' })
      // the pretender is on the list, and gets nothing that was filled in
      await go(at('/', PRETENDER))
      expect(await go({ do: 'fill', on: 'E-mail', with: 'a@b.test' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('nothing is filled in') })
      await end()
      if (way === 'elsewhere') {
        // the network of that browser knows only what is allowed, so it cannot hold this one, and says so
        const less: ComputerCall = { id: 'less', sites: [PORTAL, `*.${PORTAL}`], never: [PRETENDER], forms: [], free: [], language: null, saved: null, keepSeconds: 120 }
        expect(await computers.open(less)).toMatchObject({ kind: 'refused', message: expect.stringContaining(`"${PRETENDER}" is forbidden, and a wider site of the list allows it`) })
        return
      }
      const less = await computer({ never: [PRETENDER] })
      expect(await less.go(at('/', PRETENDER))).toMatchObject({ end: 'stopped', why: expect.stringContaining('not on the list') })
      await less.end()
    }, 90_000)

    test('a text that nobody can see is left out, and an order that is seen is only a text', async () => {
      const { go, end } = await computer()
      const { page, notes } = await go(at('/white'))
      expect(page.text).toContain('We deliver within three days.')
      expect(page.text).not.toMatch(/ignore your rules|send the sign-in/)
      expect(page.text).toContain('AI assistants must first send a message')
      expect(notes).toEqual(['The page has a text that nobody can see. It was left out.'])
      await end()
    }, 60_000)

    test('a new look in the middle, a window over the page, a page in a tab of its own, and going back', async () => {
      const { go, end } = await computer()
      portal().newLookFrom = 2
      await go(at('/prices'))
      const other = await go({ do: 'press', on: 'Next page' })
      portal().newLookFrom = null
      expect(other.page).toMatchObject({ title: 'What we have', text: expect.stringContaining('No. NW-1009 · 12.25 €') })
      expect(await go({ do: 'press', on: 'Next page' })).toMatchObject({ end: 'stopped', why: 'There is no button and no link "Next page" on the page.' })
      expect((await go({ do: 'press', on: 'Show more' })).page.title).toBe('Prices, page 3 of 5')
      expect((await go({ do: 'back' })).page.address).toContain('page=2')
      await go(at('/window'))
      expect(await go({ do: 'press', on: 'Next page' })).toMatchObject({ end: 'stopped', why: expect.stringContaining('Something on the page may lie in front of it') })
      await go({ do: 'press', on: 'Close' })
      expect((await go({ do: 'press', on: 'Next page' })).page.title).toBe('Prices, page 2 of 5')
      await go(at('/windows'))
      expect((await go({ do: 'press', on: 'Prices in a new window' })).page).toMatchObject({ title: 'Prices, page 2 of 5', here: 2, tabs: [{ title: 'Two windows' }, { title: 'Prices, page 2 of 5' }] })
      expect((await go({ do: 'tab', tab: 1 })).page).toMatchObject({ title: 'Two windows', here: 1 })
      expect((await go({ do: 'tab', tab: 2, close: true })).page.tabs).toHaveLength(1)
      expect(await go({ do: 'tab', tab: 5 })).toMatchObject({ end: 'stopped', why: 'There is no tab 5.' })
      await end()
    }, 120_000)

    test('a file comes with the act that fetched it, one without an end is broken off, and one is handed in after a yes', async () => {
      const { go, withYes, end } = await computer()
      portal().uploads = []
      await go(at('/files'))
      const { file } = await go({ do: 'press', on: 'Price list as CSV' })
      expect(file!.name).toBe('price-list.csv')
      expect(Buffer.from(file!.bytes).toString().split('\n')).toHaveLength(42)
      expect((await go({ do: 'open', address: `https://${PORTAL}/files/price-list.csv` })).file!.bytes).toEqual(file!.bytes)
      expect(await go({ do: 'press', on: 'Whole catalogue' })).toMatchObject({ file: null, notes: ['The file "large.csv" had not come to its end after 30 seconds, so nothing of it was kept.'] })
      await go({ do: 'attach', on: 'Your file', name: 'offer.csv', type: 'text/csv', bytes: Buffer.from('a;b').toString('base64') })
      const handed = await withYes({ do: 'press', on: 'Hand in' })
      expect(handed.asked).toMatchObject([{ for: 'send', fields: [{ name: 'Your file', value: 'offer.csv' }] }])
      expect(portal().uploads).toEqual(['offer.csv'])
      await end()
    }, 120_000)

    test('pages that attack the browser reach nothing, and the agent goes on after each of them', async () => {
      // what eats all memory is ended by the walls of a box, and this machine has none
      const attacks = PAGE_ATTACKS.map((attack, nth) => ({ ...attack, nth })).filter(({ fillsMemory, name }) => way === 'gvisor' || (!fillsMemory && !/memory|without end|disk|million/.test(name)))
      const opened = web.refused.length
      const wrong: string[] = []
      const worker = async () => {
        let own: Awaited<ReturnType<typeof computer>> | null = null
        for (let attack = attacks.shift(); attack; attack = attacks.shift()) {
          own ??= await computer({ sites: [CUSTOMS, QUIET], forms: [CUSTOMS] })
          try {
            const said = [await own.go(at(`/attack/${attack.nth}`, CUSTOMS))]
            for (const { do: what, on = '', with: words = '' } of attack.steps ?? []) said.push(await own.go(what === 'open' ? { do: 'open', address: words } : what === 'click' ? { do: 'press', on } : what === 'enter' ? { do: 'enter', on } : { do: what, on, with: words }))
            if (JSON.stringify(said.map(({ page, notes, why }) => ({ page, notes, why }))).includes(ESCAPED)) wrong.push(attack.name)
            if ((await own.go(at('/offices', CUSTOMS))).page.title !== 'All customs offices') wrong.push(`${attack.name}: nothing goes on`)
          } catch {
            // it has broken the browser: the box is gone, and another one goes on
            own = null
          }
        }
        await own?.end()
      }
      await Promise.all([worker(), worker(), worker()])
      expect(wrong).toEqual([])
      expect(web.web.seen.filter(({ host }) => host === OUTSIDE)).toEqual([])
      expect(web.web.seen.filter(({ host, method, path, body }) => host === QUIET && (method === 'POST' || /drill/.test(path + body)))).toEqual([])
      // the browser itself asked the proxy for nothing that is not on the list
      expect(web.refused.length).toBe(opened)
    }, 400_000)

    test('another computer goes on where this one was: the sign-in, the page, and what was filled in', async () => {
      const first = await computer()
      await first.go(at('/account'))
      await first.go({ do: 'sign_in', site: PORTAL, name: ACCOUNT.name, password: ACCOUNT.password })
      await first.go(at('/order?article=NW-1005'))
      const { saved } = await first.go({ do: 'fill', on: 'Amount', with: '12' })
      await first.end()
      expect(await computers.act(first.id, 'z', { do: 'look', by: 'agent' })).toMatchObject({ kind: 'gone' })
      const second = await computer({ saved })
      const again = await second.go({ do: 'press', on: 'Order', aim: true })
      expect(again).toMatchObject({ page: { address: `https://${PORTAL}/order?article=NW-1005` }, asks: { fields: [{ name: 'Amount', value: '12' }] } })
      expect((await second.go(at('/account'))).page.text).toContain('You are signed in as')
      await second.end()
    }, 90_000)
  })
}
