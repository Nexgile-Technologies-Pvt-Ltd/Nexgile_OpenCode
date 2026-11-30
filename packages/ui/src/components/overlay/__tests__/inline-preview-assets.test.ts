/**
 * An HTML preview's own files put inside the page (WEB-09 step 6, inline-preview-assets.ts).
 *
 * The spelling rules (what is refused, how paths resolve, srcset, module imports) run anywhere.
 * The rewrite itself needs a real `DOMParser`, and "does the page look and behave as it should?"
 * is only answered by drawing it, so that part runs in headless Chromium, drawn the way the
 * overlay draws it (scripts on, an opaque origin, the no-network policy). Needs Chromium
 * (`npx playwright install chromium`), else that part is skipped with the reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import type { Frame } from '@playwright/test'
import { chromiumProblem, NO_CHROMIUM, openSandbox, type BrowserSandbox } from '../../../lib/__tests__/support/browser-sandbox'
import type { FakeFile, InlineRun } from '../../../lib/__tests__/fixtures/inline-preview-assets-entry'
import {
  joinPreviewPath,
  parseSrcset,
  PREVIEW_ASSETS_TOTAL_BYTES,
  previewAssetBudget,
  previewDirOf,
  previewMimeType,
  relativeModuleImports,
  resolvePreviewRef,
  type PreviewAssetLimits,
} from '../inline-preview-assets'
import { MAX_FRAME_HTML_LENGTH } from '@nexgile/shared/artifacts/frame-protocol'
import { htmlPreviewCsp, HTML_PREVIEW_SCRIPTED_CSP, prepareHtmlPreview } from '../html-preview-frame'

const ENTRY = resolve(import.meta.dir, '../../../lib/__tests__/fixtures/inline-preview-assets-entry.ts')

describe('resolvePreviewRef: references by spelling', () => {
  test('files of the page folder resolve to their path in it', () => {
    expect(resolvePreviewRef('style.css')).toEqual({ kind: 'file', path: 'style.css' })
    expect(resolvePreviewRef('./img/logo.png')).toEqual({ kind: 'file', path: 'img/logo.png' })
    expect(resolvePreviewRef('img/../logo.png')).toEqual({ kind: 'file', path: 'logo.png' })
    expect(resolvePreviewRef('img//a.png')).toEqual({ kind: 'file', path: 'img/a.png' })
    expect(resolvePreviewRef('  logo.png \n')).toEqual({ kind: 'file', path: 'logo.png' })
    expect(resolvePreviewRef('lo\tgo.p\nng')).toEqual({ kind: 'file', path: 'logo.png' })
    expect(resolvePreviewRef('logo.png?v=2#top')).toEqual({ kind: 'file', path: 'logo.png' })
    expect(resolvePreviewRef('my%20logo.png')).toEqual({ kind: 'file', path: 'my logo.png' })
    expect(resolvePreviewRef('caf%C3%A9.png')).toEqual({ kind: 'file', path: 'café.png' })
    expect(resolvePreviewRef('100%.png')).toEqual({ kind: 'file', path: '100%.png' })
    // Twice encoded is a name with a percent sign in it, not a step up (as a browser reads it)
    expect(resolvePreviewRef('%252e%252e/x.js')).toEqual({ kind: 'file', path: '%2e%2e/x.js' })
  })

  test('Windows separators are separators', () => {
    expect(resolvePreviewRef('img\\logo.png')).toEqual({ kind: 'file', path: 'img/logo.png' })
    expect(resolvePreviewRef('.\\css\\site.css')).toEqual({ kind: 'file', path: 'css/site.css' })
  })

  test('relative to a stylesheet in a sub-folder', () => {
    expect(resolvePreviewRef('../img/a.png', 'css')).toEqual({ kind: 'file', path: 'img/a.png' })
    expect(resolvePreviewRef('fonts/a.woff2', 'css')).toEqual({ kind: 'file', path: 'css/fonts/a.woff2' })
    expect(resolvePreviewRef('../../x.png', 'css')).toEqual({ kind: 'skip', reason: 'outside_folder' })
  })

  test('anything above the page folder is refused, however it is spelled', () => {
    for (const ref of ['../secret.js', '..', 'a/../../secret.js', '%2e%2e/secret.js', '%2E%2E%2Fsecret.js', '.%2e/secret.js', '..\\secret.js', 'img\\..\\..\\secret.js', '..%5csecret.js', '%2e%2e%5csecret.js']) {
      expect(resolvePreviewRef(ref), ref).toEqual({ kind: 'skip', reason: 'outside_folder' })
    }
  })

  test('absolute paths and URLs are refused', () => {
    for (const ref of ['/etc/passwd', '\\\\server\\share\\x.png', 'C:\\Users\\x.png', 'c:/x.png', '%2fetc%2fpasswd', '%5c%5cserver%5cx', 'C%3A%5Cx.png', 'file:///etc/passwd', 'https://cdn.example/x.js', 'http://localhost:5180/x', '//cdn.example/x.js', 'nexgile-preview://0123456789abcdef/x.png', 'thumbnail://thumb/x']) {
      expect(resolvePreviewRef(ref), ref).toEqual({ kind: 'skip', reason: 'outside_folder' })
    }
  })

  test('hidden files and folders are refused', () => {
    for (const ref of ['.env', './.env', 'config/.env', '%2eenv', '.git/config', 'a/.hidden/b.png', 'x/../.env', '.\\.env']) {
      expect(resolvePreviewRef(ref), ref).toEqual({ kind: 'skip', reason: 'hidden' })
    }
    // A step back past a hidden folder ends outside it
    expect(resolvePreviewRef('.git/../x.png')).toEqual({ kind: 'file', path: 'x.png' })
  })

  test('the folder itself and names with a NUL are missing', () => {
    expect(resolvePreviewRef('.')).toEqual({ kind: 'skip', reason: 'missing' })
    expect(resolvePreviewRef('a/..')).toEqual({ kind: 'skip', reason: 'missing' })
    expect(resolvePreviewRef('a%00b.png')).toEqual({ kind: 'skip', reason: 'missing' })
  })

  test('references that read nothing stay as they are', () => {
    for (const ref of ['', '   ', '#top', 'data:image/png;base64,AAAA', 'blob:https://x/1', 'about:blank', 'kit:chart.js', 'KIT:fonts/x.css', 'mailto:a@b.c', 'javascript:void 0']) {
      expect(resolvePreviewRef(ref), ref).toEqual({ kind: 'keep' })
    }
  })
})

describe('paths, types, srcset, module imports, budget', () => {
  test('joinPreviewPath keeps the folder\'s own separator', () => {
    expect(joinPreviewPath('/w/site', 'img/a.png')).toBe('/w/site/img/a.png')
    expect(joinPreviewPath('/w/site/', 'a.png')).toBe('/w/site/a.png')
    expect(joinPreviewPath('/', 'a.png')).toBe('/a.png')
    expect(joinPreviewPath('C:\\w\\site', 'img/a.png')).toBe('C:\\w\\site\\img\\a.png')
    expect(previewDirOf('css/site.css')).toBe('css')
    expect(previewDirOf('site.css')).toBe('')
  })

  test('previewMimeType from the extension', () => {
    expect(previewMimeType('a.PNG')).toBe('image/png')
    expect(previewMimeType('a.svg')).toBe('image/svg+xml')
    expect(previewMimeType('f.woff2')).toBe('font/woff2')
    expect(previewMimeType('v.webm')).toBe('video/webm')
    expect(previewMimeType('s.mp3')).toBe('audio/mpeg')
    expect(previewMimeType('noext')).toBe('application/octet-stream')
    expect(previewMimeType('x.exe')).toBe('application/octet-stream')
  })

  test('parseSrcset splits candidates as the HTML spec does', () => {
    expect(parseSrcset('a.png 1x, b.png 2x')).toEqual([{ url: 'a.png', descriptor: '1x' }, { url: 'b.png', descriptor: '2x' }])
    expect(parseSrcset('a.png 100w,b.png 200w')).toEqual([{ url: 'a.png', descriptor: '100w' }, { url: 'b.png', descriptor: '200w' }])
    expect(parseSrcset('a.png, b.png 2x')).toEqual([{ url: 'a.png', descriptor: '' }, { url: 'b.png', descriptor: '2x' }])
    expect(parseSrcset('data:image/png;base64,AA,BB 1x, c.png 2x')).toEqual([{ url: 'data:image/png;base64,AA,BB', descriptor: '1x' }, { url: 'c.png', descriptor: '2x' }])
    expect(parseSrcset('  ,, ')).toEqual([])
  })

  test('relativeModuleImports finds static, re-exported and dynamic imports of files', () => {
    const code = [
      "import a from './a.js'",
      'import { b, c as d } from "../lib/b.js"',
      "import * as e from './e.mjs';",
      "import './side-effect.js'",
      'import {\n  f,\n  g,\n} from "./multi.js"',
      "export * from './re.js'",
      "export { h } from './h.js'",
      "const m = await import('./lazy.js')",
      "import lit from 'lit'",
      "import x from 'https://cdn.example/x.js'",
      "import a2 from './a.js'",
    ].join('\n')
    expect(relativeModuleImports(code)).toEqual(['./a.js', '../lib/b.js', './e.mjs', './side-effect.js', './multi.js', './re.js', './h.js', './lazy.js'])
  })

  test('the budget keeps the page within one frame document and never above 20 MB', () => {
    expect(previewAssetBudget(0)).toBeLessThanOrEqual(PREVIEW_ASSETS_TOTAL_BYTES)
    // Written as base64, the budget plus the page still fits a frame document
    for (const page of [0, 1000, 5 * 1024 * 1024]) {
      expect(Math.ceil((previewAssetBudget(page) * 4) / 3) + page).toBeLessThan(MAX_FRAME_HTML_LENGTH)
    }
    expect(previewAssetBudget(MAX_FRAME_HTML_LENGTH)).toBe(0)
  })

  test('the policy lets inlined media play only when asked, and the desktop policy is unchanged', () => {
    expect(htmlPreviewCsp(false)).toBe(HTML_PREVIEW_SCRIPTED_CSP)
    expect(htmlPreviewCsp(false, true)).toBe(`${HTML_PREVIEW_SCRIPTED_CSP}; media-src data:`)
    expect(prepareHtmlPreview('<p>x</p>', true, { inlinedAssets: true })).toContain('media-src data:')
    expect(prepareHtmlPreview('<p>x</p>', true)).not.toContain('media-src')
    // A folder grant (the desktop) keeps its own policy
    expect(prepareHtmlPreview('<p>x</p>', true, { assetBase: 'nexgile-preview://0123456789abcdef/', inlinedAssets: true })).not.toContain('media-src data:')
  })
})

// ---------------------------------------------------------------------------------------------
// In a browser
// ---------------------------------------------------------------------------------------------

const FOLDER = '/workspace/chat/site'
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const in_ = (files: Record<string, FakeFile>) => Object.fromEntries(Object.entries(files).map(([path, file]) => [`${FOLDER}/${path}`, file]))

const launchProblem = await chromiumProblem()
if (launchProblem) console.warn(`[inline-preview-assets.test] skipped: ${NO_CHROMIUM} (${launchProblem})`)

describe.skipIf(launchProblem !== null)('inlinePreviewAssets in a browser', () => {
  let sandbox: BrowserSandbox
  beforeAll(async () => {
    sandbox = await openSandbox(ENTRY)
  }, 60_000)
  afterAll(async () => {
    await sandbox?.close()
  }, 20_000)

  const run = (html: string, files: Record<string, FakeFile>, limits?: PreviewAssetLimits, latencyMs = 0, folder = FOLDER) =>
    sandbox.page.evaluate(
      ({ html, folder, files, limits, latencyMs }) =>
        (window as unknown as { __inline: { run: (...args: unknown[]) => Promise<InlineRun> } }).__inline.run(html, folder, files, limits, latencyMs),
      { html, folder, files, limits, latencyMs },
    )

  /** Draws the result as the overlay does and hands back its frame. */
  const draw = async (html: string): Promise<Frame> => {
    await sandbox.page.evaluate(markup => (window as unknown as { __inline: { render: (html: string) => Promise<void> } }).__inline.render(markup), html)
    const frame = sandbox.page.frames().find(candidate => candidate !== sandbox.page.mainFrame())
    if (!frame) throw new Error('no frame')
    return frame
  }

  test('the page of the acceptance criterion: styled, with its logo and its script\'s effect; ../secret.js and .env are listed and never read', async () => {
    const html = `<!doctype html><html><head><title>Site</title>
      <link rel="stylesheet" href="style.css">
      <script src="app.js" defer></script>
      <script src="../secret.js"></script>
      <link rel="stylesheet" href=".env">
      </head><body><h1 id="title">Hello</h1><img id="logo" src="logo.png" alt="Logo"><p id="out"></p></body></html>`
    const files = in_({
      'style.css': { text: 'h1 { color: rgb(10, 120, 200); background: url(logo.png) no-repeat; }' },
      'app.js': { text: "document.getElementById('out').textContent = 'script ran'; document.body.dataset.ran = 'yes'" },
      'logo.png': { base64: PNG_1PX },
    })
    // The files outside the folder and hidden ones exist, so only the spelling keeps them out
    files['/workspace/chat/secret.js'] = { text: 'window.secret = 1' }
    files[`${FOLDER}/.env`] = { text: 'KEY=x' }
    const result = await run(html, files)
    expect(result.skipped).toEqual([
      { ref: '../secret.js', reason: 'outside_folder' },
      { ref: '.env', reason: 'hidden' },
    ])
    for (const asked of [...result.sized, ...result.read]) expect(asked.startsWith(`${FOLDER}/`) && !asked.includes('/.')).toBe(true)
    expect(result.read.sort()).toEqual([`${FOLDER}/app.js`, `${FOLDER}/logo.png`, `${FOLDER}/style.css`])
    // logo.png is read once, though the page and its stylesheet both use it
    expect(result.inlined).toBe(4)
    expect(result.html).toStartWith('<!DOCTYPE html>')
    expect(result.html).not.toContain('secret')
    expect(result.html).not.toContain('.env')

    const frame = await draw(result.html)
    await frame.waitForFunction(() => document.body.dataset.ran === 'yes')
    expect(await frame.evaluate(() => getComputedStyle(document.getElementById('title')!).color)).toBe('rgb(10, 120, 200)')
    expect(await frame.evaluate(() => getComputedStyle(document.getElementById('title')!).backgroundImage)).toStartWith('url("data:image/png;base64,')
    expect(await frame.evaluate(() => (document.getElementById('logo') as HTMLImageElement).naturalWidth)).toBe(1)
    expect(await frame.evaluate(() => document.getElementById('out')!.textContent)).toBe('script ran')
    expect(await frame.evaluate(() => (window as unknown as { __violations?: string[] }).__violations ?? [])).toEqual([])
    expect(sandbox.errors).toEqual([])
  }, 30_000)

  test('every element that names a file, srcset, CSS url() in style elements and attributes', async () => {
    const html = `<html><head><style>body { background-image: url("img/bg.png"); } .a { cursor: url('img/c.png'), auto; }</style></head><body>
      <picture><source srcset="img/a.webp 1x, img/a@2x.webp 2x" type="image/webp"><img id="pic" src="img/a.png" srcset="img/a.png 1x, data:image/png;base64,${PNG_1PX} 2x"></picture>
      <video id="video" src="media/v.webm" poster="img/poster.png"><track src="media/subs.vtt"></video>
      <audio id="audio"><source src="media/a.mp3" type="audio/mpeg"></audio>
      <svg><image id="svgimg" href="img/s.svg" width="1" height="1"></image></svg>
      <div id="styled" style="background: url(img/d.png)">x</div>
      <input id="imgbutton" type="image" src="img/b.png"><input id="text" type="text" src="img/none.png">
      </body></html>`
    const names = ['img/bg.png', 'img/c.png', 'img/a.webp', 'img/a@2x.webp', 'img/a.png', 'media/v.webm', 'img/poster.png', 'media/subs.vtt', 'media/a.mp3', 'img/s.svg', 'img/d.png', 'img/b.png']
    const files = in_(Object.fromEntries(names.map(name => [name, name.endsWith('.png') ? { base64: PNG_1PX } : { text: `<${name}>` }])))
    const result = await run(html, files)
    expect(result.skipped).toEqual([])
    expect(result.read.length).toBe(names.length)
    const doc = await sandbox.page.evaluate(markup => {
      const parsed = new DOMParser().parseFromString(markup, 'text/html')
      const attr = (selector: string, name: string) => parsed.querySelector(selector)?.getAttribute(name) ?? null
      return {
        style: parsed.querySelector('style')!.textContent,
        source: attr('source[type="image/webp"]', 'srcset'),
        imgSrc: attr('#pic', 'src'),
        imgSrcset: attr('#pic', 'srcset'),
        video: attr('#video', 'src'),
        poster: attr('#video', 'poster'),
        track: attr('track', 'src'),
        audio: attr('#audio source', 'src'),
        svg: attr('#svgimg', 'href'),
        styled: attr('#styled', 'style'),
        button: attr('#imgbutton', 'src'),
        text: attr('#text', 'src'),
      }
    }, result.html)
    expect(doc.style).toContain('url("data:image/png;base64,')
    expect(doc.style).not.toContain('img/')
    expect(doc.source).toMatch(/^data:image\/webp;base64,\S+ 1x, data:image\/webp;base64,\S+ 2x$/)
    expect(doc.imgSrc).toStartWith('data:image/png;base64,')
    expect(doc.imgSrcset).toMatch(/^data:image\/png;base64,\S+ 1x, data:image\/png;base64,\S+ 2x$/)
    expect(doc.video).toStartWith('data:video/webm;base64,')
    expect(doc.poster).toStartWith('data:image/png;base64,')
    expect(doc.track).toStartWith('data:text/vtt;base64,')
    expect(doc.audio).toStartWith('data:audio/mpeg;base64,')
    expect(doc.svg).toStartWith('data:image/svg+xml;base64,')
    expect(doc.styled).toStartWith('background: url("data:image/png;base64,')
    expect(doc.button).toStartWith('data:image/png;base64,')
    // Only an image button names a file
    expect(doc.text).toBe('img/none.png')
  }, 30_000)

  test('stylesheets: @import with conditions, a cycle, url() relative to the sheet, comments and strings left alone', async () => {
    const html = '<html><head><link rel="stylesheet" href="css/site.css" media="screen"><style>@import "css/extra.css" print; p { color: red }</style></head><body><p>x</p></body></html>'
    const files = in_({
      'css/site.css': {
        text: [
          '@charset "utf-8";',
          '@import url("base.css");',
          '@import \'theme.css\' layer(theme) supports(display: grid) (min-width: 600px);',
          '@import url(kit:fonts/fraunces.css);',
          '/* url(../../secret.png) in a comment */',
          '.q::before { content: "url(not-a-file.png)" }',
          '@font-face { font-family: X; src: url(fonts/x.woff2) format("woff2"); }',
          'h1 { background: url(../img/h.png) }',
        ].join('\n'),
      },
      'css/base.css': { text: '@import "site.css"; body { margin: 0 }' },
      'css/theme.css': { text: 'h2 { color: blue }' },
      'css/fonts/x.woff2': { text: 'font' },
      'img/h.png': { base64: PNG_1PX },
      'css/extra.css': { text: 'p { font-weight: bold }' },
    })
    const result = await run(html, files)
    expect(result.skipped).toEqual([])
    const styles = await sandbox.page.evaluate(markup => {
      const parsed = new DOMParser().parseFromString(markup, 'text/html')
      return Array.from(parsed.querySelectorAll('style')).map(style => ({ media: style.getAttribute('media'), text: style.textContent ?? '' }))
    }, result.html)
    expect(styles).toHaveLength(2)
    const [site, own] = styles
    expect(site!.media).toBe('screen')
    // kit: stays an import, first; the imported sheets come next, then the sheet's own rules
    expect(site!.text.indexOf('@import url(kit:fonts/fraunces.css);')).toBe(0)
    expect(site!.text).toContain('body { margin: 0 }')
    expect(site!.text).toContain('@layer theme {\n@supports (display: grid) {\n@media (min-width: 600px) {\nh2 { color: blue }')
    expect(site!.text).not.toContain('@charset')
    expect(site!.text).toContain('/* url(../../secret.png) in a comment */')
    expect(site!.text).toContain('content: "url(not-a-file.png)"')
    expect(site!.text).toContain('src: url("data:font/woff2;base64,')
    expect(site!.text).toContain('background: url("data:image/png;base64,')
    // base.css imports site.css back: the cycle stops, and site.css's rules are there once
    expect(site!.text.split('h1 { background').length).toBe(2)
    expect(own!.text).toContain('@media print {\np { font-weight: bold }\n}')
    expect(own!.text).toContain('p { color: red }')
    expect(result.read).not.toContain(`${FOLDER}/not-a-file.png`)
  }, 30_000)

  test('limits: a file over fileBytes and files past totalBytes are listed too_large and never read; the same page skips the same files', async () => {
    const html = '<img src="a.png"><img src="b.png"><img src="big.png"><img src="c.png"><img src="d.png">'
    const files = in_({
      'a.png': { text: 'a'.repeat(4000) },
      'b.png': { text: 'b'.repeat(4000) },
      'big.png': { text: 'x'.repeat(9000) },
      'c.png': { text: 'c'.repeat(1000) },
      'd.png': { text: 'd'.repeat(4000) },
    })
    const limits = { totalBytes: 10_000, fileBytes: 8_000 }
    const first = await run(html, files, limits, 3)
    expect(first.skipped).toEqual([{ ref: 'big.png', reason: 'too_large' }, { ref: 'd.png', reason: 'too_large' }])
    expect(first.read.sort()).toEqual([`${FOLDER}/a.png`, `${FOLDER}/b.png`, `${FOLDER}/c.png`])
    for (let again = 0; again < 3; again++) {
      const next = await run(html, files, limits, Math.random() * 5)
      expect(next.skipped).toEqual(first.skipped)
      expect(next.read.sort()).toEqual(first.read)
    }
  }, 30_000)

  test('a read refused by the host\'s limit, a file that grew, and a missing file', async () => {
    const html = '<img src="host-limit.png"><img src="grew.png"><img src="gone.png"><script src="nope.js"></script><p id="after">after</p>'
    const files = in_({
      'host-limit.png': { base64: PNG_1PX, tooLargeOnRead: true },
      'grew.png': { text: 'g'.repeat(5000), size: 10 },
    })
    const result = await run(html, files, { totalBytes: 100_000, fileBytes: 1000 })
    expect(result.skipped).toEqual([
      { ref: 'host-limit.png', reason: 'too_large' },
      { ref: 'grew.png', reason: 'too_large' },
      { ref: 'gone.png', reason: 'missing' },
      { ref: 'nope.js', reason: 'missing' },
    ])
    // Left-out references are taken out, so the frame asks for nothing
    expect(result.html).not.toContain('src="')
    expect(result.html).toContain('<p id="after">after</p>')
  }, 30_000)

  test('module scripts: the file is inlined as a module, its relative imports are listed and not read', async () => {
    const html = '<script type="module" src="main.js"></script><script type="module">import "../outside.js"; import x from "./inline-dep.js"</script><div id="m"></div>'
    const files = in_({
      'main.js': { text: "import { helper } from './util.js'\nexport * from './more.js'\ndocument.getElementById('m').textContent = 'module ran'" },
      'util.js': { text: 'export const helper = 1' },
    })
    const result = await run(html, files)
    expect(result.skipped).toEqual([
      { ref: './util.js', reason: 'module_import' },
      { ref: './more.js', reason: 'module_import' },
      { ref: '../outside.js', reason: 'module_import' },
      { ref: './inline-dep.js', reason: 'module_import' },
    ])
    expect(result.read).toEqual([`${FOLDER}/main.js`])
    expect(result.html).toContain('<script type="module">import { helper }')
  }, 30_000)

  test('script text cannot end its element early; deferred scripts run after the page is parsed', async () => {
    const html = `<html><head><script src="early.js" defer></script><script src="tricky.js"></script></head><body><div id="target">before</div><div id="tail">tail</div></body></html>`
    const files = in_({
      'early.js': { text: "document.getElementById('target').textContent = 'deferred ran'" },
      'tricky.js': { text: "window.tricky = '</script><p id=\"injected\">no</p>' + \"<!-- <script>\" + '</SCRIPT >'" },
    })
    const result = await run(html, files)
    const frame = await draw(result.html)
    await frame.waitForFunction(() => document.getElementById('target')?.textContent === 'deferred ran')
    expect(await frame.evaluate(() => document.getElementById('injected'))).toBeNull()
    expect(await frame.evaluate(() => (window as unknown as { tricky: string }).tricky)).toBe('</script><p id="injected">no</p><!-- <script></SCRIPT >')
    expect(await frame.evaluate(() => document.getElementById('tail')?.textContent)).toBe('tail')
  }, 30_000)

  test('a page with nothing of its folder comes back exactly as given', async () => {
    const html = `<!doctype html><p>Hi <img src="data:image/png;base64,${PNG_1PX}"> <a href="other.html">link</a> <img src="kit:logo.png"></p>`
    const result = await run(html, {})
    expect(result).toMatchObject({ html, inlined: 0, skipped: [] })
    expect(result.sized).toEqual([])
  })

  test('the page\'s own <base>: relative moves the start, outside reads nothing', async () => {
    const files = in_({ 'sub/a.png': { base64: PNG_1PX } })
    const relative = await run('<head><base href="sub/" target="_blank"></head><img src="a.png">', files)
    expect(relative.skipped).toEqual([])
    expect(relative.read).toEqual([`${FOLDER}/sub/a.png`])
    expect(relative.html).toContain('<base target="_blank">')
    const outside = await run('<head><base href="https://example.com/"></head><img src="a.png">', files)
    expect(outside.skipped).toEqual([{ ref: 'https://example.com/', reason: 'outside_folder' }])
    expect(outside.sized).toEqual([])
  })

  test('Windows separators in the page and a Windows folder', async () => {
    const result = await run('<img src="img\\a.png"><img src="..\\x.png">', { 'C:\\w\\site\\img\\a.png': { base64: PNG_1PX } }, undefined, 0, 'C:\\w\\site')
    expect(result.read).toEqual(['C:\\w\\site\\img\\a.png'])
    expect(result.skipped).toEqual([{ ref: '..\\x.png', reason: 'outside_folder' }])
  })

  test('50 small files are put in within 1 s with 5 ms per request', async () => {
    const names = Array.from({ length: 50 }, (_, index) => `img/${index}.png`)
    const html = names.map(name => `<img src="${name}">`).join('')
    const result = await run(html, in_(Object.fromEntries(names.map(name => [name, { base64: PNG_1PX }]))), undefined, 5)
    expect(result.inlined).toBe(50)
    expect(result.ms).toBeLessThan(1000)
  }, 30_000)
})
