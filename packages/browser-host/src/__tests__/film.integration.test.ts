/**
 * A film on real Chromium (CWK-5): a page is used in a wide window and in one of a phone, and what comes out is played again: the waiting time is gone,
 * both windows stand beside each other, and a jump shows what happened there. Skipped with the reason without a Chromium for this Playwright.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { BrowserFilm } from '@nexgile/server-core/handlers'
import { keepBunChildPipes } from '../chromium'
import type { FilmPage } from '../film/page'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'

keepBunChildPipes()
const browsers: Browser[] = []
const starts = async (chromiumSandbox: boolean) => chromium.launch({ headless: true, chromiumSandbox }).then((browser) => browser.close().then(() => true), () => false)
// off Linux a launch under Bun can wait out playwright-core's 3-minute timeout
const sandbox = process.platform === 'linux' && await starts(true)
const available = sandbox || (process.platform === 'linux' && await starts(false))
if (!available) console.log('[browser-host] film tests skipped: no Chromium for playwright-core here')

const COLORS = { white: [255, 255, 255], red: [220, 0, 0], green: [0, 150, 0], blue: [0, 0, 220] } as const
type Color = keyof typeof COLORS
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

describe.skipIf(!available)('a film of what a chat\'s browsers show', () => {
  let server: ReturnType<typeof Bun.serve>
  let manager: HeadlessBrowserPaneManager
  let player: Browser
  let configDir: string
  const films = new Map<string, Uint8Array>()

  const start = (more: { openFilmPage?: () => Promise<FilmPage> } = {}) => new HeadlessBrowserPaneManager({
    configDir: mkdtempSync(join(configDir, 'host-')),
    network: loopbackOnlyNetwork(),
    sweep: false,
    sitePolicy: { settings: () => ({ allowList: [], blockList: [] }), settingsStamp: () => '', projectRules: () => ({ allow: [], block: [] }), projectStamp: () => '' },
    launch: async (options) => {
      const browser = await chromium.launch({ ...options, chromiumSandbox: sandbox && options.chromiumSandbox })
      browsers.push(browser)
      return browser
    },
    ...more,
  })

  beforeAll(async () => {
    configDir = mkdtempSync(join(tmpdir(), 'browser-host-film-'))
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        const { pathname } = new URL(request.url)
        const film = films.get(pathname)
        if (film) return new Response(film, { headers: { 'content-type': 'video/webm' } })
        const button = (color: string) => `<button onclick="document.body.style.background = getComputedStyle(this).color" style="color: rgb(${COLORS[color as Color].join()})">${color}</button>`
        return new Response(`<!doctype html><title>Colours</title><meta name="viewport" content="width=device-width"><body style="background: #fff">${['red', 'green', 'blue'].map(button).join('')}<input aria-label="Password" type="password">`, { headers: { 'content-type': 'text/html' } })
      },
    })
    manager = start()
    player = await chromium.launch({ headless: true, chromiumSandbox: sandbox })
  })

  afterAll(async () => {
    await manager?.shutdown()
    await player?.close()
    for (const browser of browsers) await browser.close().catch(() => {})
    server?.stop(true)
    if (configDir) rmSync(configDir, { recursive: true, force: true })
  })

  const address = () => `http://127.0.0.1:${server.port}/`
  const press = async (id: string, color: Color) => {
    const { ref } = (await manager.getAccessibilitySnapshot(id)).nodes.find((node) => node.name === color)!
    const from = Date.now()
    await manager.browserStepAsync(manager.getInstance(id)!.ownerSessionId!, undefined, { op: 'start', command: ['click', ref] })
    await manager.clickElement(id, ref)
    await pause(300)
    return { from, until: Date.now() }
  }

  /** Plays a film: its length and size, and the colour at a place (0 to 1 of its width and height) of a second. */
  async function play(folder: string, film: BrowserFilm): Promise<{ seconds: number; size: number[]; color(second: number, x: number, y: number): Promise<string>; page: Page }> {
    const path = `/${films.size}.webm`
    films.set(path, readFileSync(join(folder, film.video!.file)))
    const page = await player.newPage()
    await page.goto(address())
    // a server without ranges could not be jumped in
    const facts = await page.evaluate(`(async () => {
      const video = document.createElement('video')
      video.src = URL.createObjectURL(await (await fetch('${path}')).blob())
      video.muted = true
      document.body.replaceChildren(video)
      await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error(video.error?.message)) })
      return { seconds: video.duration, size: [video.videoWidth, video.videoHeight] }
    })()`) as { seconds: number; size: number[] }
    const color = async (second: number, x: number, y: number) => {
      const [r, g, b] = await page.evaluate(`(async () => {
        const video = document.querySelector('video')
        const there = new Promise((resolve) => { video.onseeked = resolve })
        video.currentTime = ${second}
        await there
        await new Promise((resolve) => { setTimeout(resolve, 40) })
        const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight)
        const ctx = canvas.getContext('2d')
        ctx.drawImage(video, 0, 0)
        return [...ctx.getImageData(Math.floor(${x} * canvas.width), Math.floor(${y} * canvas.height), 1, 1).data]
      })()`) as [number, number, number]
      const near = Object.entries(COLORS).find(([, [red, green, blue]]) => Math.abs(red - r) + Math.abs(green - g) + Math.abs(blue - b) < 60)
      return near?.[0] ?? `${r},${g},${b}`
    }
    return { ...facts, color, page }
  }

  test('the waiting time is gone, both windows stand beside each other, and each jump shows what was done', async () => {
    const id = await manager.createForSessionAsync('two-sizes')
    await manager.navigate(id, address())
    await manager.startFilm('two-sizes')
    await pause(4_500)
    const red = await press(id, 'red')
    await pause(4_500)
    const green = await press(id, 'green')
    await manager.windowResize(id, 390, 844)
    await pause(500)
    const blue = await press(id, 'blue')
    const folder = mkdtempSync(join(configDir, 'out-'))
    const film = (await manager.finishFilm('two-sizes', { folder, name: '1-1', marks: [red, green, blue] }))!
    expect(film).toMatchObject({ width: 1280, height: 720, video: { file: '1-1.webm' } })
    // eleven seconds and more were filmed; two waits of four seconds are cut to one each
    expect(film.video!.seconds).toBeGreaterThan(3)
    expect(film.video!.seconds).toBeLessThan(8)
    expect(film.video!.bytes).toBeLessThan(2_000_000)
    expect(readdirSync(folder).sort()).toEqual(['1-1-1.jpg', '1-1-2.jpg', '1-1-3.jpg', '1-1.webm'])
    expect(film.marks.map(({ picture }) => picture)).toEqual(['1-1-1.jpg', '1-1-2.jpg', '1-1-3.jpg'])
    expect(film.steps.map(({ command, label }) => [command, label])).toEqual([['click', 'Click “red”'], ['click', 'Click “green”'], ['click', 'Click “blue”']])

    const video = await play(folder, film)
    expect(video.size).toEqual([1280, 720])
    expect(video.seconds).toBeCloseTo(film.video!.seconds, 1)
    const [atRed, atGreen, atBlue] = film.marks.map(({ second }) => second!)
    // it is seen at most a second after the place that the jump leads to
    const within = async (second: number, x: number) => [await video.color(second + 0.3, x, 0.5), await video.color(second + 0.7, x, 0.5), await video.color(second + 1, x, 0.5)]
    expect(await within(atRed!, 0.4)).toContain('red')
    expect(await within(atGreen!, 0.3)).toContain('green')
    const last = video.seconds - 0.05
    expect(await video.color(last, 0.88, 0.5)).toBe('blue')
    // the wide window stays beside it as it was
    expect(await video.color(last, 0.3, 0.5)).toBe('green')
    // and back again: every place can be jumped to in any order
    expect(await video.color(0, 0.4, 0.5)).toBe('white')
    expect(atRed!).toBeLessThan(atGreen!)
    expect(atBlue!).toBeGreaterThanOrEqual(atGreen!)
    await video.page.close()
    expect(existsSync(join(configDir, 'browser'))).toBe(false)
  }, 60_000)

  test('one size fills the film; what a person does in the browser is not in it', async () => {
    const id = await manager.createForSessionAsync('person')
    await manager.navigate(id, address())
    await manager.startFilm('person')
    await press(id, 'red')
    manager.takeoverPanelAction(id, 'take-over', { clientId: 'c', sub: 'usr_1', name: 'Mia' } as never)
    await (manager as unknown as { instances: Map<string, { live: { page: Page } }> }).instances.get(id)!.live.page.evaluate('document.body.style.background = "rgb(0,0,220)"')
    await pause(600)
    await (manager as unknown as { instances: Map<string, { live: { page: Page } }> }).instances.get(id)!.live.page.evaluate('document.body.style.background = "rgb(0,150,0)"')
    await pause(300)
    manager.takeoverPanelAction(id, 'done', { clientId: 'c', sub: 'usr_1', name: 'Mia' } as never)
    await pause(600)
    const folder = mkdtempSync(join(configDir, 'out-'))
    const film = (await manager.finishFilm('person', { folder, name: 'f', marks: [] }))!
    expect(film.marks).toEqual([])
    const video = await play(folder, film)
    expect(video.size[0]).toBeGreaterThan(900)
    const colors = new Set<string>()
    for (let at = 0; at < video.seconds; at += 0.1) colors.add(await video.color(at, 0.5, 0.6))
    expect([...colors].filter((color) => color !== 'white').sort()).toEqual(['green', 'red'])
    await video.page.close()
  }, 60_000)

  test('a second browser of the chat joins, and stays in the film after it closed', async () => {
    const first = await manager.createForSessionAsync('two-users')
    await manager.navigate(first, address())
    await manager.startFilm('two-users')
    const second = await manager.createForSessionAsync('two-users', { browserSession: 'gus' })
    await manager.navigate(second, address())
    await manager.evaluate(second, 'document.body.style.background = "rgb(0,0,220)"; 1')
    await pause(500)
    const until = Date.now()
    manager.destroyInstance(second)
    const folder = mkdtempSync(join(configDir, 'out-'))
    const film = (await manager.finishFilm('two-users', { folder, name: 'f', marks: [{ from: until - 400, until }] }))!
    const video = await play(folder, film)
    expect(video.size).toEqual([1280, 720])
    expect(await video.color(video.seconds - 0.05, 0.5, 0.5)).toBe('blue')
    await video.page.close()
  }, 60_000)

  test('nothing filmed is no film, and a chat that is deleted leaves nothing behind', async () => {
    expect(await manager.finishFilm('nobody', { folder: configDir, name: 'x', marks: [] })).toBeNull()
    await manager.startFilm('no-browser')
    expect(await manager.finishFilm('no-browser', { folder: configDir, name: 'x', marks: [] })).toBeNull()
    const id = await manager.createForSessionAsync('deleted')
    await manager.navigate(id, address())
    await manager.startFilm('deleted')
    manager.destroyForSession('deleted')
    expect(await manager.finishFilm('deleted', { folder: configDir, name: 'x', marks: [] })).toBeNull()
    expect(readdirSync(configDir).filter((name) => name.startsWith('x'))).toEqual([])
  }, 30_000)

  test('a film that cannot be made leaves its pictures', async () => {
    for (const openFilmPage of [
      async () => { throw new Error('no page') },
      async (): Promise<FilmPage> => ({ begin: async () => 'V_VP9', draw: async () => ({ encoded: [], shown: [], error: 'the encoder broke' }), end: async () => ({ encoded: [] }), close: async () => {} }),
    ]) {
      const broken = start({ openFilmPage })
      const id = await broken.createForSessionAsync('chat')
      await broken.navigate(id, address())
      await broken.startFilm('chat')
      await pause(300)
      const folder = mkdtempSync(join(configDir, 'out-'))
      const until = Date.now()
      const film = (await broken.finishFilm('chat', { folder, name: 'f', marks: [{ from: until - 200, until }, { from: until - 100, until }] }))!
      expect(film.video).toBeUndefined()
      expect(film.marks).toEqual([{ picture: 'f-1.jpg' }, { picture: 'f-1.jpg' }])
      expect([...readFileSync(join(folder, 'f-1.jpg')).subarray(0, 2)]).toEqual([0xff, 0xd8])
      await broken.shutdown()
    }
  }, 60_000)
})
