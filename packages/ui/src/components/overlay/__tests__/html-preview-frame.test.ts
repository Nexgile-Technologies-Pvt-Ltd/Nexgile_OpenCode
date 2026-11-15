import { describe, expect, it } from 'bun:test'
import {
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
