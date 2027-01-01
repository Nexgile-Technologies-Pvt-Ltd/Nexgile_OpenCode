/**
 * RUN-15 step 3 and 5, on real Chromium: the runner's drawn exports (`createBrowserVisualExporter`)
 * through server-core's own export pipeline (`buildArtifactExportFiles`), each of the 17 drawn
 * formats with the right file signature; the print of a person's document (`printHtmlToPdf`) with its
 * pages, its page size and nothing loaded; and what goes wrong: a canvas too large, Mermaid's
 * refusal, an SVG the browser cannot read, a document whose script never stops, the queue, a crash.
 *
 * The kit is the one built from source; the app is built by the app compiler. Without a Chromium
 * for this Playwright the file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import type { ArtifactType } from '@nexgile/core/types'
import { buildAppArtifact, setAppBuildKit, stopAppBuildWorker } from '../../../server-core/src/artifacts/app-build'
import { buildArtifactExportFiles, type ArtifactExportFile } from '../../../server-core/src/artifacts/export'
import type { ArtifactExportFormat } from '../../../shared/src/artifacts/export-formats'
import { inlineArtifactKit } from '../../../shared/src/artifacts/kit'
import { builtKitReader } from '../../../shared/src/artifacts/__tests__/kit-source'
import {
  canvasSize,
  createBrowserExportHost,
  createBrowserVisualExporter,
  EXPORT_MAX_CANVAS_SIDE,
  notPrintedText,
  pageErrorText,
  printHtmlToPdf,
} from '../export-host'
import { SILENT_LOG } from '../log'
import { SealedPageLost, SealedPages, type SealedLoad } from '../sealed'
import { killChromium, probeChromium, recordingLauncher, sayProbe } from './sealed-helpers'

const kit = builtKitReader()
const FIXTURES = join(import.meta.dir, '..', '..', '..', '..', 'apps', 'electron', 'e2e', 'fixtures', 'artifacts')
const fixture = (file: string) => readFileSync(join(FIXTURES, file), 'utf8')

/** The text a PDF shows, as a reader extracts it (pdf.js). */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false }).promise
  const pages: string[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent()
    pages.push(content.items.map(item => ('str' in item ? item.str : '')).join(' '))
  }
  await doc.destroy()
  return pages.join('\n')
}

const pdfPages = (bytes: Uint8Array) => (Buffer.from(bytes).toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
const mediaBoxes = (bytes: Uint8Array) => [...Buffer.from(bytes).toString('latin1').matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(m => [Number(m[3]) - Number(m[1]), Number(m[4]) - Number(m[2])])

function signature(file: ArtifactExportFile): string {
  const bytes = Buffer.from(file.bytes)
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && bytes.includes(Buffer.from('[Content_Types].xml'))) return 'pptx'
  const text = bytes.toString('utf8')
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg\b/.test(text) && /<\/svg>\s*$/.test(text)) return 'svg'
  return 'unknown'
}

describe('the export host\'s parts (RUN-15)', () => {
  test('a canvas keeps its size, or is scaled to fit 16,384 px on its long side', () => {
    expect(canvasSize(800, 600, 2)).toEqual({ width: 1600, height: 1200 })
    const wide = canvasSize(10_000, 500, 2)
    expect(Math.max(wide.width, wide.height)).toBe(EXPORT_MAX_CANVAS_SIDE)
    expect(wide.width / wide.height).toBeCloseTo(20, 6)
  })

  test('a page script\'s error is its own words: no Playwright prefix, no error name, no stack', () => {
    expect(pageErrorText(new Error('page.evaluate: Error: Parse error on line 2:\n...A -->\n---^\nExpecting \'SEMI\'\n    at render (x.js:1:1)'))).toBe('Parse error on line 2:\n...A -->\n---^\nExpecting \'SEMI\'')
    expect(pageErrorText(new Error('page.evaluate: TypeError: x is not a function'))).toBe('x is not a function')
    expect(pageErrorText(new Error('evaluate: Error: The picture could not be drawn: no.'))).toBe('The picture could not be drawn: no.')
    expect(pageErrorText(new Error('Drawing a PNG took longer than 30 s'))).toBe('Drawing a PNG took longer than 30 s')
    expect(notPrintedText(20_000)).toBe('The page did not finish drawing in 20 s, so it could not be printed. A script on it may never stop.')
  })
})

const probe = await probeChromium()
sayProbe('export-host.test.ts', probe)
const describeChromium = probe.available ? describe : describe.skip

describeChromium('drawn exports and prints on sealed pages (RUN-15)', () => {
  const { launch, launched } = recordingLauncher(probe)
  const blocked: SealedLoad[] = []
  const pool = new SealedPages({ log: SILENT_LOG, launch, onBlocked: load => blocked.push(load) })
  const visual = createBrowserVisualExporter(pool, { kit })
  let appPage = ''

  beforeAll(async () => {
    setAppBuildKit(kit)
    const built = await buildAppArtifact(fixture('app-todo.tsx'))
    if (!built.ok) throw new Error(built.errors.map(error => error.message).join('\n'))
    appPage = await inlineArtifactKit(built.html, kit)
  }, 60_000)
  afterAll(async () => {
    await pool.close('shutdown')
    setAppBuildKit(null)
    await stopAppBuildWorker()
  })

  const exportOf = (type: ArtifactType, file: string, format: ArtifactExportFormat) =>
    buildArtifactExportFiles({ type, name: `Fixture ${type}`, content: type === 'app' ? fixture(file) : fixture(file) }, format, {
      visual,
      kit,
      ...(type === 'html' ? { offlineHtml: () => inlineArtifactKit(fixture(file), kit) } : {}),
      ...(type === 'app' ? { offlineHtml: async () => appPage } : {}),
    })

  describe('each of the 17 drawn formats, through server-core\'s export pipeline', () => {
    const cases: Array<[ArtifactType, string, ArtifactExportFormat, string]> = [
      ['doc', 'doc.md', 'pdf', 'pdf'],
      ['html', 'page.html', 'pdf', 'pdf'],
      ['app', 'app-todo.tsx', 'pdf', 'pdf'],
      ['svg', 'logo.svg', 'png', 'png'],
      ['mermaid', 'flow.mmd', 'svg', 'svg'],
      ['mermaid', 'flow.mmd', 'png', 'png'],
      ['slides', 'deck.json', 'pptx', 'pptx'],
      ['slides', 'deck.json', 'pdf', 'pdf'],
      ['slides', 'deck.json', 'png', 'png'],
      ['design', 'design.json', 'png', 'png'],
      ['design', 'design.json', 'svg', 'svg'],
      ['design', 'design.json', 'pdf', 'pdf'],
      ['design', 'design.json', 'pptx', 'pptx'],
      ['data', 'data.json', 'png', 'png'],
      ['data', 'data.json', 'svg', 'svg'],
      ['whiteboard', 'whiteboard.json', 'png', 'png'],
      ['whiteboard', 'whiteboard.json', 'svg', 'svg'],
      ['whiteboard', 'whiteboard.json', 'pdf', 'pdf'],
    ]
    for (const [type, file, format, kind] of cases) {
      test(`${type} ${format}: non-empty files that are ${kind}`, async () => {
        const files = await exportOf(type, file, format)
        expect(files.length).toBeGreaterThan(0)
        for (const one of files) {
          expect(one.bytes.length).toBeGreaterThan(100)
          expect(signature(one)).toBe(kind)
        }
      }, 60_000)
    }
  })

  test('a deck\'s and a design\'s PDF hold their words, also those with "fi" and "fl", which a font draws as one sign', async () => {
    const words = 'The first office is confirmed, its flow finished'
    const text = { type: 'text', x: 80, y: 80, w: 1000, h: 200, text: words }
    const deck = { theme: 'executive', slides: [{ layout: 'title', title: words }, { elements: [text] }] }
    const design = { theme: 'executive', frames: [{ id: 'poster', width: 1200, height: 800, elements: [text] }] }
    for (const [type, content, times] of [['slides', deck, 2], ['design', design, 1]] as const) {
      const [pdf] = await buildArtifactExportFiles({ type, name: 'Words', content: JSON.stringify(content) }, 'pdf', { visual, kit })
      expect((await pdfText(pdf!.bytes)).replace(/\s+/g, ' ').split(words)).toHaveLength(times + 1)
    }
  }, 60_000)

  test('a doc\'s PDF holds its words; an SVG\'s PNG is drawn at twice the drawing\'s size', async () => {
    const [pdf] = await exportOf('doc', 'doc.md', 'pdf')
    const title = fixture('doc.md').split('\n').find(line => /^#\s/.test(line))!.replace(/^#\s+/, '').trim()
    expect((await pdfText(pdf!.bytes)).replace(/\s+/g, ' ')).toContain(title)
    const [png] = await exportOf('svg', 'logo.svg', 'png')
    const svg = fixture('logo.svg')
    const size = /viewBox="[\d.\s-]*?\s([\d.]+)\s+([\d.]+)"/.exec(svg) ?? /width="([\d.]+)"[^>]*height="([\d.]+)"/.exec(svg)
    expect(Buffer.from(png!.bytes).readUInt32BE(16)).toBe(Math.round(Number(size![1]) * 2))
    expect(Buffer.from(png!.bytes).readUInt32BE(20)).toBe(Math.round(Number(size![2]) * 2))
  }, 60_000)

  test('a deck for one page: WebP pictures that fit together, a slide of text sharp and a slide with a photo smaller, each with its words', async () => {
    // A photo has fine grain, which a PNG keeps at megabytes a slide
    const grain = Buffer.from(Uint8Array.from({ length: 640 * 360 * 3 }, (_, i) => 128 + ((i * 7919 + (i >> 5) * 31) % 90) - 45))
    const photo = `data:image/jpeg;base64,${(await sharp(grain, { raw: { width: 640, height: 360, channels: 3 } }).jpeg({ quality: 60 }).toBuffer()).toString('base64')}`
    const deck = { theme: 'studio', slides: [{ title: 'Only words here' }, ...Array.from({ length: 5 }, (_, i) => ({ layout: 'image', title: `Cake ${i + 1}`, image: photo, fit: 'cover', caption: 'Baked on Monday' }))] }
    const pictureBytes = 6 * 150_000
    const files = await buildArtifactExportFiles({ type: 'slides', name: 'Cakes', content: JSON.stringify(deck) }, 'png', { visual, kit, pictureBytes })
    expect(files.map(({ mime }) => mime)).toEqual(Array(6).fill('image/webp'))
    expect(files.reduce((sum, { bytes }) => sum + bytes.length, 0)).toBeLessThanOrEqual(pictureBytes)
    expect(files.map(({ words }) => words?.split('\n')[0])).toEqual(['Only words here', 'Cake 1', 'Cake 2', 'Cake 3', 'Cake 4', 'Cake 5'])
    expect(files[1]!.words).toContain('Baked on Monday')
    const widths = await Promise.all(files.map(async ({ bytes }) => (await sharp(bytes).metadata()).width))
    expect(widths[0]).toBe(2560)
    for (const width of widths.slice(1)) expect(width).toBeOneOf([1280, 1024, 768])
  }, 60_000)

  test('a deck that is too large as pictures: said after the picture that was too much, for the workspace and for a download', async () => {
    const content = JSON.stringify({ theme: 'studio', slides: Array.from({ length: 6 }, (_, i) => ({ title: `Slide ${i + 1}` })) })
    const one = (await buildArtifactExportFiles({ type: 'slides', name: 'Big', content }, 'png', { visual, kit }))[0]!.bytes.length
    const small = createBrowserVisualExporter(pool, { kit, maxBytes: Math.round(one * 2.5) })
    const totals: number[] = []
    await expect(buildArtifactExportFiles({ type: 'slides', name: 'Big', content }, 'png', { visual: small, kit, onBytes: (total) => totals.push(total) })).rejects.toThrow('too large together for this workspace')
    expect(totals).toHaveLength(3)
    await expect(buildArtifactExportFiles({ type: 'slides', name: 'Big', content }, 'png', { visual, kit, onBytes: () => { throw new Error('more than a download') } })).rejects.toThrow('more than a download')
  }, 60_000)

  describe('the print of a person\'s document (export:printHtmlToPdf)', () => {
    const page = (n: number) => `<section style="break-after: page"><h1>Page ${n}</h1><p>Words on page ${n}.</p></section>`

    test('a two-page document: a PDF of two A4 pages', async () => {
      const pdf = await printHtmlToPdf(pool, `<!doctype html><html><body>${page(1)}${page(2).replace('break-after: page', '')}</body></html>`, { kit })
      expect(Buffer.from(pdf.subarray(0, 5)).toString('latin1')).toBe('%PDF-')
      expect(pdfPages(pdf)).toBe(2)
      for (const [w, h] of mediaBoxes(pdf)) {
        expect(w).toBeCloseTo(595.92, 0)
        expect(h).toBeCloseTo(842.88, 0)
      }
    }, 60_000)

    test('cssPageSize with @page { size: 1280px 720px }: pages of 960 × 540 pt, one slide each', async () => {
      const deck = `<!doctype html><html><head><style>@page { size: 1280px 720px; margin: 0 } body { margin: 0 } .s { width: 1280px; height: 720px; break-after: page }</style></head><body><div class="s">One</div><div class="s" style="break-after: auto">Two</div></body></html>`
      const pdf = await printHtmlToPdf(pool, deck, { cssPageSize: true, kit })
      expect(pdfPages(pdf)).toBe(2)
      for (const [w, h] of mediaBoxes(pdf)) {
        expect(w).toBeCloseTo(960, 0)
        expect(h).toBeCloseTo(540, 0)
      }
    }, 60_000)

    test('a document that loads https://example.com/a.png prints without it: the page\'s policy refuses its loads before any request', async () => {
      blocked.length = 0
      const consoleErrors: string[] = []
      let hits = 0
      const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch() { hits++; return new Response('x') } })
      try {
        const html = `<!doctype html><html><body><h1>Picture</h1><img src="https://example.com/a.png"><img src="http://127.0.0.1:${server.port}/b.png"><script>fetch('http://127.0.0.1:${server.port}/c').catch(() => {})</script></body></html>`
        // printHtmlToPdf's own job, with the page's console errors kept
        const pdf = await pool.run('export', job => createBrowserExportHost({ open: options => job.open({ ...options, onConsoleError: text => consoleErrors.push(text) }) }, { kit }).printPdf(html, { cssPageSize: false }))
        expect(pdfPages(pdf)).toBe(1)
        expect(hits).toBe(0)
        // Refused by the sealed page's policy (img-src data: blob:, connect-src none)...
        const refusedByPolicy = (address: string) => consoleErrors.some(text => text.includes(address) && text.includes('Content Security Policy'))
        expect(refusedByPolicy('https://example.com/a.png')).toBe(true)
        expect(refusedByPolicy(`http://127.0.0.1:${server.port}/b.png`)).toBe(true)
        expect(refusedByPolicy(`http://127.0.0.1:${server.port}/c`)).toBe(true)
        // ...so not even a request reached the route, which refuses every one it sees (the second wall)
        expect(blocked).toEqual([])
      } finally {
        server.stop(true)
      }
    }, 60_000)

    test('file: frames, images and fetches print without the files\' text', async () => {
      const hostname = readFileSync('/etc/hostname', 'utf8').trim()
      blocked.length = 0
      const pdf = await printHtmlToPdf(pool, `<!doctype html><html><body><h1>Files</h1>
<iframe src="file:///etc/hostname"></iframe><img src="file:///data/config/config.json">
<pre id="out"></pre><script>fetch('file:///etc/passwd').then(r => r.text()).then(t => { document.getElementById('out').textContent = t }, () => {})</script></body></html>`, { kit })
      expect(pdfPages(pdf)).toBe(1)
      const text = await pdfText(pdf)
      expect(text).toContain('Files')
      expect(text).not.toContain(hostname)
      expect(text).not.toContain('root:x:0:0')
      expect(blocked.map(load => load.url)).toContain('file:///etc/hostname')
    }, 60_000)

    test('a document whose script never stops is not printed, in the desktop\'s words, within the limit; the next print works', async () => {
      const started = Date.now()
      const error = await printHtmlToPdf(pool, '<script>while (true) {}</script>', { kit, printTimeoutMs: 3_000 }).then(() => null, (e: Error) => e)
      expect(error?.message).toBe(notPrintedText(3_000))
      expect(Date.now() - started).toBeLessThan(10_000)
      const after = Date.now()
      const late = await printHtmlToPdf(pool, '<p>loaded</p><script>setTimeout(() => { while (true) {} }, 50)</script>', { kit }).then(() => null, (e: Error) => e)
      expect(late?.message).toBe(notPrintedText(5_000))
      expect(Date.now() - after).toBeLessThan(10_000)
      expect(pdfPages(await printHtmlToPdf(pool, '<p>next</p>', { kit }))).toBe(1)
    }, 60_000)

    test('3 MB of HTML prints from memory', async () => {
      const pdf = await printHtmlToPdf(pool, `<!doctype html><p>big</p><!--${'x'.repeat(3_000_000)}-->`, { kit })
      expect(pdfPages(pdf)).toBe(1)
    }, 60_000)
  })

  describe('what goes wrong', () => {
    test('an SVG wider than 16,384 px at scale 2: drawn on a canvas that fits', async () => {
      const files = await pool.run('export', job => createBrowserExportHost(job, { kit }).rasterize('<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="500"><rect width="10000" height="500" fill="#c2410c"/></svg>', 10_000, 500, 2))
      expect(Buffer.from(files).readUInt32BE(16)).toBe(EXPORT_MAX_CANVAS_SIDE)
      expect(Buffer.from(files).readUInt32BE(20)).toBe(819)
    }, 60_000)

    test('Mermaid source Mermaid refuses: the export fails with Mermaid\'s message', async () => {
      const error = await buildArtifactExportFiles({ type: 'mermaid', name: 'Broken', content: 'graph TD\n  A -->' }, 'svg', { visual, kit }).then(() => null, (e: Error) => e)
      expect(error).toBeInstanceOf(Error)
      expect(error!.message).toMatch(/Parse error|Expecting|error/i)
      expect(error!.message).not.toMatch(/page\.evaluate|^Error: |\n\s+at /)
    }, 60_000)

    test('an SVG the browser cannot read: "The picture could not be drawn: …"', async () => {
      const error = await pool.run('export', job => createBrowserExportHost(job, { kit }).rasterize('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"', 10, 10, 1)).then(() => null, (e: Error) => e)
      expect(error?.message).toMatch(/^The picture could not be drawn: its SVG is not a picture the browser can read/)
    }, 60_000)

    test('the 21st export while 20 are in the queue: "Too many exports are running. Try again in a minute."', async () => {
      const busyPool = new SealedPages({ log: SILENT_LOG, launch, limits: { pages: 1, queued: 20 } })
      let release!: () => void
      const held = new Promise<void>(resolve => { release = resolve })
      const running = Array.from({ length: 20 }, () => busyPool.run('export', () => held))
      try {
        const error = await printHtmlToPdf(busyPool, '<p>21st</p>', { kit }).then(() => null, (e: Error) => e)
        expect(error?.message).toBe('Too many exports are running. Try again in a minute.')
      } finally {
        release()
        await Promise.all(running)
        await busyPool.close('shutdown')
      }
    })

    test('three prints at once: never more than 2 print pages open, all three printed', async () => {
      let most = 0
      let sampling = true
      const sample = (async () => {
        while (sampling) {
          const browser = launched.at(-1)?.browser
          if (browser?.isConnected()) most = Math.max(most, browser.contexts().length)
          await new Promise(resolve => setTimeout(resolve, 5))
        }
      })()
      const pdfs = await Promise.all([1, 2, 3].map(n => printHtmlToPdf(pool, `<p>print ${n}</p>`, { kit })))
      sampling = false
      await sample
      expect(pdfs.map(pdfPages)).toEqual([1, 1, 1])
      expect(most).toBeGreaterThan(0)
      expect(most).toBeLessThanOrEqual(2)
    }, 60_000)

    test('kill -9 of Chromium during an export fails it with a clear error; the next export works', async () => {
      await printHtmlToPdf(pool, '<p>warm</p>', { kit })
      const started = Date.now()
      const error = await pool.run('export', async (job) => {
        const host = createBrowserExportHost(job, { kit })
        await host.rasterize('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', 10, 10, 1)
        // The print waits 400 ms for the document's scripts: the kill lands in that step
        const printing = host.printPdf('<p>killed while printing</p>', { cssPageSize: false })
        await new Promise(resolve => setTimeout(resolve, 250))
        expect(killChromium(launched.at(-1)!.marker)).toBe(true)
        return printing
      }).then(() => null, (e: Error) => e)
      expect(error).toBeInstanceOf(SealedPageLost)
      expect(error?.message).toMatch(/^The browser (stopped while .+\. It starts again for the next one\.|did not start: .+)$/)
      expect(Date.now() - started).toBeLessThan(5_000)
      expect((await exportOf('svg', 'logo.svg', 'png'))[0]!.bytes.length).toBeGreaterThan(100)
    }, 60_000)
  })
})
