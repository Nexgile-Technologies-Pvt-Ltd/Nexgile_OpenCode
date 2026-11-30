/**
 * RUN-15 step 4 on real Chromium: posters on sealed pages (`captureHtmlToJpeg`), alone and through
 * server-core's thumbnailers as the runner installs them.
 *
 * - A poster is a JPEG of the poster size (800 × 500), drawn from the poster page's sandboxed
 *   `srcdoc` frame, which the sealed page's policy lets draw;
 * - dark is the page's own dark scheme, in the frame too;
 * - a page's data snapshot reaches the poster as on desktop;
 * - after a new version of an html artifact and of a slides artifact, `thumbnail.json` and the
 *   poster files exist within 15 s, light and dark where `thumbnailSchemesFor` asks for both (A5);
 * - nothing a poster asks for loads (a fetch, a picture from the metadata address, a WebSocket),
 *   and nothing reaches a server on this computer;
 * - a script that never ends fails the capture within its limit with an error naming the step,
 *   and the next capture works; posters never count against the 20 render checks and exports.
 *
 * Pixels are read back by decoding the JPEG in a plain page of the test's own browser. Without a
 * Chromium for this Playwright the file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'
import type { ArtifactProvenance } from '@nexgile/core/types'
import { createArtifact, updateArtifact } from '../../../shared/src/artifacts/store'
import { artifactThumbnailPaths, readArtifactThumbnailRecord } from '../../../shared/src/artifacts/thumbnails'
import { ArtifactThumbnailer } from '../../../server-core/src/artifacts/capture/artifact-thumbnailer'
import { buildThumbnailHostHtml, THUMB_OUTPUT_HEIGHT, THUMB_OUTPUT_WIDTH } from '../../../server-core/src/artifacts/capture/page-thumbnail-host'
import { ThumbnailQueue } from '../../../server-core/src/artifacts/capture/thumbnail-queue'
import { jpegSize } from '../live-view'
import { SILENT_LOG } from '../log'
import { SealedBusyError, SealedPages, type SealedLoad } from '../sealed'
import { captureHtmlToJpeg, createBrowserThumbnailCapture } from '../thumbnail-capture'
import { probeChromium, recordingLauncher, sayProbe } from './sealed-helpers'

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' }
const owner = { kind: 'session', sessionId: 's1' } as const

const probe = await probeChromium()
sayProbe('thumbnail-capture.test.ts', probe)
const describeChromium = probe.available ? describe : describe.skip

type Rgb = [number, number, number]

describeChromium('posters on sealed pages (RUN-15)', () => {
  const { launch } = recordingLauncher(probe)
  const blocked: SealedLoad[] = []
  const pool = new SealedPages({ log: SILENT_LOG, launch, onBlocked: load => blocked.push(load) })
  const capture = createBrowserThumbnailCapture(pool)
  let reader: Browser
  let server: Server
  let hits = 0
  let port = 0

  beforeAll(async () => {
    reader = await chromium.launch({ headless: true, chromiumSandbox: probe.sandbox })
    server = createServer((_req, res) => {
      hits++
      res.end('reached')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    await pool.close('shutdown')
    await reader?.close()
    server?.close()
  })

  /** The colours of the poster at `points` (in the 800 × 500 picture). */
  async function colours(jpeg: Uint8Array, points: Array<[number, number]>): Promise<Rgb[]> {
    const page = await reader.newPage()
    try {
      // A script string: this package has no DOM types
      return await page.evaluate(`(async () => {
        const img = new Image()
        img.src = ${JSON.stringify(`data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`)}
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        return ${JSON.stringify(points)}.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)))
      })()`) as Rgb[]
    } finally {
      await page.close()
    }
  }
  const near = (got: Rgb, want: Rgb, by = 24) => got.every((c, i) => Math.abs(c - want[i]!) <= by)

  const PAGE = `<!doctype html><html><head><style>
    html, body { margin: 0; height: 100%; }
    body { background: rgb(220, 30, 30); }
    @media (prefers-color-scheme: dark) { body { background: rgb(20, 40, 160); } }
  </style></head><body></body></html>`

  test('a poster is an 800 × 500 JPEG drawn from the poster page\'s sandboxed frame', async () => {
    const html = buildThumbnailHostHtml({ content: PAGE, slug: 'p', kind: 'interactive', snapshot: null })
    const jpeg = await captureHtmlToJpeg(pool, html, { type: 'html' })
    expect(jpeg).not.toBeNull()
    expect(jpegSize(Buffer.from(jpeg!).toString('base64'))).toEqual({ width: THUMB_OUTPUT_WIDTH, height: THUMB_OUTPUT_HEIGHT })
    const [centre, corner] = await colours(jpeg!, [[400, 250], [790, 490]])
    // The frame's own background, not the host's white: the srcdoc frame drew under the sealed policy
    expect(near(centre!, [220, 30, 30])).toBe(true)
    expect(near(corner!, [220, 30, 30])).toBe(true)
  }, 30_000)

  test('dark is the page\'s own dark scheme, inside its frame too', async () => {
    const html = buildThumbnailHostHtml({ content: PAGE, slug: 'p', kind: 'interactive', snapshot: null })
    const jpeg = await captureHtmlToJpeg(pool, html, { dark: true, type: 'html' })
    const [centre] = await colours(jpeg!, [[400, 250]])
    expect(near(centre!, [20, 40, 160])).toBe(true)
  }, 30_000)

  test('a page\'s data snapshot reaches its poster, as on desktop', async () => {
    const content = `<!doctype html><html><body style="margin:0"><div id="box" style="width:100vw;height:100vh;background:#fff"></div><script>
      window.addEventListener('message', function (e) {
        var m = e.data
        if (m && m.protocol === 'craft-pages/v1' && m.type === 'init') document.getElementById('box').style.background = m.payload.snapshot.colour
      })
      parent.postMessage({ protocol: 'craft-pages/v1', type: 'ready' }, '*')
    </script></body></html>`
    const html = buildThumbnailHostHtml({ content, slug: 'board', kind: 'live', snapshot: { colour: 'rgb(30, 160, 60)' } as never })
    const jpeg = await captureHtmlToJpeg(pool, html, { type: 'page' })
    const [centre] = await colours(jpeg!, [[400, 250]])
    expect(near(centre!, [30, 160, 60])).toBe(true)
  }, 30_000)

  test('nothing a poster asks for loads, and nothing reaches this computer', async () => {
    blocked.length = 0
    hits = 0
    const content = `<!doctype html><html><body>
      <img src="http://169.254.169.254/latest/meta-data/">
      <img src="http://127.0.0.1:${port}/picture.png">
      <script>
        fetch('https://example.com/').catch(function () {})
        fetch('http://127.0.0.1:${port}/data').catch(function () {})
        try { new WebSocket('wss://example.com/') } catch (e) {}
        try { new WebSocket('ws://127.0.0.1:${port}/') } catch (e) {}
        location = 'https://example.com/'
      </script></body></html>`
    const html = buildThumbnailHostHtml({ content, slug: 'p', kind: 'interactive', snapshot: null })
    const jpeg = await captureHtmlToJpeg(pool, html, { type: 'html', offline: true })
    expect(jpeg).not.toBeNull()
    expect(hits).toBe(0)
  }, 30_000)

  test('a script that never ends fails the capture within its limit, naming the step; the next one works', async () => {
    const looping = buildThumbnailHostHtml({ content: '<!doctype html><script>while (true) {}</script>', slug: 'p', kind: 'interactive', snapshot: null })
    const started = Date.now()
    const failure = await captureHtmlToJpeg(pool, looping, { type: 'html' }, { timeoutMs: 4_000 }).then(() => null, (error: Error) => error.message)
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(failure).toMatch(/^(Loading the poster|Drawing the poster|Capturing the poster) took longer than \d+ s$/)
    const jpeg = await captureHtmlToJpeg(pool, buildThumbnailHostHtml({ content: PAGE, slug: 'p', kind: 'interactive', snapshot: null }), { type: 'html' })
    expect(jpeg).not.toBeNull()
  }, 30_000)

  test('posters never count against the 20 render checks and exports', async () => {
    const small = new SealedPages({ log: SILENT_LOG, launch, limits: { pages: 1, queued: 1 } })
    let release!: () => void
    const holding = small.run('export', () => new Promise<void>(resolve => { release = resolve }))
    // The queue is full for checks and exports
    const refused = await small.run('render_check', async () => 'ran').then(() => null, error => error)
    expect(refused).toBeInstanceOf(SealedBusyError)
    // A poster waits for the page and then runs
    const poster = captureHtmlToJpeg(small, buildThumbnailHostHtml({ content: PAGE, slug: 'p', kind: 'interactive', snapshot: null }), {})
    expect(small.stats().queued.thumbnail).toBe(1)
    release()
    await holding
    expect(await poster).not.toBeNull()
    await small.close('shutdown')
  }, 30_000)

  describe('through the thumbnailers, as the runner installs them (A5)', () => {
    let root: string
    beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'sealed-posters-')) })
    afterAll(() => rmSync(root, { recursive: true, force: true }))

    test('a new version of an html artifact and of a slides artifact: thumbnail.json and the posters within 15 s', async () => {
      const queue = new ThumbnailQueue(undefined, { maxWaiting: 100 })
      const written: string[] = []
      const thumbnailer = new ArtifactThumbnailer({ queue, capture, onCaptured: (req, version) => written.push(`${req.id}@${version}`) })
      const html = (await createArtifact(root, { type: 'html', name: 'Poster page', description: 'A page.', icon: 'page', content: PAGE, provenance, owner })).config.id
      const slides = (await createArtifact(root, { type: 'slides', name: 'Release plan', description: 'A deck.', icon: 'slides', content: JSON.stringify({ slides: [{ layout: 'title', title: 'Release plan' }] }), provenance, owner })).config.id
      await updateArtifact(root, html, { base: 1, content: PAGE.replace('220, 30, 30', '200, 120, 20'), author: 'agent' })
      await updateArtifact(root, slides, { base: 1, content: JSON.stringify({ slides: [{ layout: 'title', title: 'Release plan, v2' }] }), author: 'agent' })

      const started = Date.now()
      thumbnailer.enqueue({ workspaceId: 'w', workspaceRootPath: root, id: html })
      thumbnailer.enqueue({ workspaceId: 'w', workspaceRootPath: root, id: slides })
      await thumbnailer.idle()
      const seconds = (Date.now() - started) / 1000
      console.log(`[thumbnail-capture.test.ts] html (light and dark) and slides posters written in ${seconds.toFixed(1)} s`)
      expect(seconds).toBeLessThan(15)
      expect(written.sort()).toEqual([`${html}@2`, `${slides}@2`].sort())

      expect(readArtifactThumbnailRecord(root, html)).toMatchObject({ version: 2, schemes: ['light', 'dark'], width: 800, height: 500 })
      expect(readArtifactThumbnailRecord(root, slides)).toMatchObject({ version: 2, schemes: ['light'] })
      const htmlPaths = artifactThumbnailPaths(root, html)
      const light = readFileSync(htmlPaths.light)
      const dark = readFileSync(htmlPaths.dark)
      expect(jpegSize(light.toString('base64'))).toEqual({ width: 800, height: 500 })
      const [lightCentre] = await colours(light, [[400, 250]])
      const [darkCentre] = await colours(dark, [[400, 250]])
      expect(near(lightCentre!, [200, 120, 20])).toBe(true)
      expect(near(darkCentre!, [20, 40, 160])).toBe(true)
      expect(jpegSize(readFileSync(artifactThumbnailPaths(root, slides).light).toString('base64'))).toEqual({ width: 800, height: 500 })
    }, 60_000)
  })
})
