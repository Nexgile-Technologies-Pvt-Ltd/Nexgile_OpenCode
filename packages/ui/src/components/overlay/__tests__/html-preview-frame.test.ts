import { afterEach, describe, expect, it } from 'bun:test'
import { setArtifactFrameKitOrigin } from '@nexgile/shared/artifacts/frame-policy'
import {
  HTML_PREVIEW_ASSET_SCHEME,
  htmlPreviewAssetBase,
  htmlPreviewCsp,
  HTML_PREVIEW_SCRIPTED_CSP,
  HTML_PREVIEW_SIZE_MESSAGE,
  htmlPreviewSandbox,
  prepareHtmlPreview,
  readHtmlPreviewSize,
} from '../html-preview-frame'

// UI Designer's invoices screen fills its table and filter pills with its script; the overlay ran
// no scripts, so the Preview button showed an empty table
const page = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'"><title>x</title></head><body><tbody id="rows"></tbody><script>rows.innerHTML = '<tr><td>INV-1</td></tr>'</script></body></html>`

describe('framing an HTML preview', () => {
  it('runs no scripts by default, and reads the page in the app origin to size it', () => {
    expect(htmlPreviewSandbox(false).split(' ')).toEqual(['allow-same-origin', 'allow-top-navigation-by-user-activation'])
    const html = prepareHtmlPreview(page)
    expect(html).toContain('<head><base target="_top"><meta charset="utf-8">')
    expect(html).not.toContain(HTML_PREVIEW_SIZE_MESSAGE)
  })

  it("runs a page's scripts only in its own origin, never with the app's", () => {
    const sandbox = htmlPreviewSandbox(true).split(' ')
    expect(sandbox).toContain('allow-scripts')
    expect(sandbox).not.toContain('allow-same-origin')
    // Forms and dialogs stay off
    expect(sandbox).not.toContain('allow-forms')
    expect(sandbox).not.toContain('allow-modals')
  })

  it('puts the no-network policy and the size report ahead of everything of the page', () => {
    const html = prepareHtmlPreview(page, true)
    const head = html.indexOf('<head>') + '<head>'.length
    expect(html.indexOf(`<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_SCRIPTED_CSP}">`)).toBe(head)
    expect(html.indexOf(HTML_PREVIEW_SIZE_MESSAGE)).toBeLessThan(html.indexOf('<meta charset="utf-8">'))
    expect(HTML_PREVIEW_SCRIPTED_CSP).toContain("default-src 'none'")
    // The page itself is unchanged after the added head
    expect(html.endsWith(page.slice(page.indexOf('<meta charset')))).toBe(true)
  })

  it('leaves the page scrolling itself when the frame does not grow to fit it', () => {
    // The size report sets overflow hidden on the page: a fixed-size frame then showed only the first screen
    const html = prepareHtmlPreview(page, true, { reportSize: false })
    expect(html).not.toContain(HTML_PREVIEW_SIZE_MESSAGE)
    expect(html).not.toContain("overflow = 'hidden'")
    expect(html.indexOf(`<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_SCRIPTED_CSP}">`)).toBe(html.indexOf('<head>') + '<head>'.length)
  })

  it('keeps a base the page has, and makes a head for a fragment', () => {
    expect(prepareHtmlPreview('<head><base href="x/"></head><p>a</p>')).toBe('<head><base href="x/"></head><p>a</p>')
    expect(prepareHtmlPreview('<p>a</p>', true)).toStartWith('<head><meta http-equiv="Content-Security-Policy"')
    expect(prepareHtmlPreview('<html><body>a</body></html>')).toBe('<html><head><base target="_top"></head><body>a</body></html>')
  })

  it('takes only a well-formed size report', () => {
    expect(readHtmlPreviewSize({ type: HTML_PREVIEW_SIZE_MESSAGE, width: 1200, height: 900 })).toEqual({ width: 1200, height: 900 })
    expect(readHtmlPreviewSize({ type: HTML_PREVIEW_SIZE_MESSAGE, width: 1e9, height: 1e9 })).toEqual({ width: 10000, height: 20000 })
    for (const bad of [null, 'x', { type: 'other', width: 1, height: 1 }, { type: HTML_PREVIEW_SIZE_MESSAGE, width: '1', height: 1 }, { type: HTML_PREVIEW_SIZE_MESSAGE, width: 1, height: 0 }, { type: HTML_PREVIEW_SIZE_MESSAGE, width: NaN, height: 5 }]) {
      expect(readHtmlPreviewSize(bad)).toBeNull()
    }
  })
})

describe('a page with the files of its folder (ART-05)', () => {
  const grant = '0123456789abcdef0123456789abcdef'

  it('points relative files at the grant, and lets only that scheme load besides inline and the kit', () => {
    const base = htmlPreviewAssetBase(grant)!
    expect(base).toBe(`${HTML_PREVIEW_ASSET_SCHEME}://${grant}/`)
    const framed = prepareHtmlPreview('<html><head><link rel="stylesheet" href="style.css"></head><body></body></html>', true, { assetBase: base })
    expect(framed).toContain(`<base href="${base}" target="_top">`)
    expect(framed.indexOf('Content-Security-Policy')).toBeLessThan(framed.indexOf('style.css'))
    const csp = htmlPreviewCsp(true)
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain('img-src data: nexgile-preview:')
    expect(csp).not.toMatch(/connect-src|https?:/)
  })

  it('keeps the old policy without a grant, and refuses a grant that is not one', () => {
    expect(htmlPreviewCsp(false)).toBe(HTML_PREVIEW_SCRIPTED_CSP)
    expect(htmlPreviewAssetBase('../x')).toBeUndefined()
    expect(htmlPreviewAssetBase(undefined)).toBeUndefined()
    expect(prepareHtmlPreview('<p>x</p>', true, { assetBase: 'https://example.com/' })).not.toContain('example.com')
    // A script-free preview never gets a base address for files.
    expect(prepareHtmlPreview('<p>x</p>', false, { assetBase: htmlPreviewAssetBase(grant) })).toContain('<base target="_top">')
  })
})


describe('the kit at its own origin (WEB-13, the web app\'s frames origin)', () => {
  const FRAMES = 'http://127.0.0.1:5181'
  afterEach(() => setArtifactFrameKitOrigin(null))

  it('names <origin>/kit/ in the scripted policy where the desktop names kit:', () => {
    setArtifactFrameKitOrigin(FRAMES)
    const csp = htmlPreviewCsp(false)
    expect(csp).toBe(HTML_PREVIEW_SCRIPTED_CSP.replace(/kit:/g, `${FRAMES}/kit/`))
    expect(csp).not.toContain('kit:')
    expect(csp).toContain(`script-src 'unsafe-inline' ${FRAMES}/kit/;`)
    expect(csp).toContain(`font-src ${FRAMES}/kit/ data:;`)
    expect(htmlPreviewCsp(true)).toContain(`style-src 'unsafe-inline' ${FRAMES}/kit/ nexgile-preview:;`)
  })

  it('points the page\'s kit: URLs at the origin, scripted or not, and the policy goes in with it', () => {
    setArtifactFrameKitOrigin(FRAMES)
    const page = '<html><head><link rel="stylesheet" href="kit:kit.css"><script src="kit:chart.js"></script><style>@import "kit:styles/paper.css";</style></head><body><p>kit: is a word here</p></body></html>'
    for (const scripted of [true, false]) {
      const framed = prepareHtmlPreview(page, scripted)
      expect(framed).toContain(`href="${FRAMES}/kit/kit.css"`)
      expect(framed).toContain(`src="${FRAMES}/kit/chart.js"`)
      expect(framed).toContain(`@import "${FRAMES}/kit/styles/paper.css"`)
      // Only where a URL stands
      expect(framed).toContain('<p>kit: is a word here</p>')
    }
    expect(prepareHtmlPreview(page, true)).toContain(`content="${htmlPreviewCsp(false)}"`)
  })

  it('without an origin (the desktop), pages and policies stay as they were', () => {
    const page = '<html><head><script src="kit:chart.js"></script></head><body></body></html>'
    expect(prepareHtmlPreview(page, true)).toContain('src="kit:chart.js"')
    expect(htmlPreviewCsp(false)).toBe(HTML_PREVIEW_SCRIPTED_CSP)
  })
})
