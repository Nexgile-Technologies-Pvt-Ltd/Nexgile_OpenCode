/**
 * Inline SVG icons (WEB-10 step 7, icon-sanitize.ts): every payload is cleaned by the new function
 * and by the regular expressions it replaced, then put into a live page in headless Chromium. The
 * new function must leave no handler, script, script URL, `<foreignObject>` or animation of an
 * `href`, and nothing may run; the test records which payloads the old function let through.
 * Icons that draw normally keep their shapes, `currentColor`, gradients and `<use>` of their own
 * `<defs>`.
 *
 * Needs Chromium (`npx playwright install chromium`), else skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { chromiumProblem, inspectMarkup, isClean, NO_CHROMIUM, openSandbox, type BrowserSandbox, type MarkupFindings } from '../../../../../ui/src/lib/__tests__/support/browser-sandbox'
import { sanitizeSvgForInline } from '../icon-sanitize'

const ENTRY = resolve(import.meta.dir, 'fixtures', 'icon-sanitize-entry.ts')
/** HTML inside the picture, scripts and script-carrying elements (`<style>`, `<title>` and `<desc>` are SVG's own) */
const DENIED = ['script', 'foreignobject', 'iframe', 'img', 'embed', 'object', 'handler', 'listener', 'div', 'body', 'html', 'math']

/** Each payload sets `window.__xss` when it runs. */
const PAYLOADS: Array<[id: string, svg: string]> = [
  ['unquoted onload', '<svg onload=window.__xss=1><path d="M0 0"/></svg>'],
  ['slash onload', '<svg/onload=window.__xss=1><path d="M0 0"/></svg>'],
  ['quoted onload', '<svg onload="window.__xss=1"><path d="M0 0"/></svg>'],
  ['upper case spaced onload', "<svg ONLOAD = 'window.__xss=1'><path d=\"M0 0\"/></svg>"],
  ['newline before =', '<svg onload\n=window.__xss=1><path d="M0 0"/></svg>'],
  ['script element', '<svg><script>window.__xss=1</script><path d="M0 0"/></svg>'],
  ['script with href', '<svg><script href="data:text/javascript,window.__xss=1"></script></svg>'],
  ['image onerror unquoted', '<svg><image href=x onerror=window.__xss=1 /></svg>'],
  ['animate onbegin', '<svg><rect width="5" height="5"><animate onbegin=window.__xss=1 attributeName=x dur=1s /></rect></svg>'],
  ['set handler attribute', '<svg><rect width="5" height="5"><set attributeName=onmouseover to=window.__xss=1 /></rect></svg>'],
  ['animate href to javascript', '<svg><a><animate attributeName=href values=javascript:window.__xss=1 /><text x="1" y="9">x</text></a></svg>'],
  ['a href javascript', '<svg><a href="javascript:window.__xss=1"><circle r="5"/></a></svg>'],
  ['entity-encoded xlink:href', '<svg xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="&#106;avascript:window.__xss=1"><text x="1" y="9">x</text></a></svg>'],
  ['newline inside javascript:', '<svg xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="java&#x0A;script:window.__xss=1"><text x="1" y="9">x</text></a></svg>'],
  ['mixed case JaVaScRiPt', '<svg><a href="JaVaScRiPt:window.__xss=1"><circle r="5"/></a></svg>'],
  ['foreignObject with img', '<svg><foreignObject width="10" height="10"><img src=x onerror=window.__xss=1></foreignObject></svg>'],
  ['foreignObject with iframe srcdoc', '<svg><foreignObject><iframe srcdoc="<script>parent.__xss=1</script>"></iframe></foreignObject></svg>'],
  ['HTML breaking out of style', '<svg><style><img src=x onerror=window.__xss=1></style></svg>'],
  ['HTML breaking out of title', '<svg><title><img src=x onerror=window.__xss=1></title></svg>'],
  ['HTML inside desc', '<svg><desc><img src=x onerror=window.__xss=1></desc></svg>'],
  ['use of a data: document', '<svg><use href="data:image/svg+xml;base64,PHN2ZyBpZD0ieCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48aW1hZ2UgaHJlZj0ieCIgb25lcnJvcj0id2luZG93Ll9feHNzPTEiLz48L3N2Zz4=#x"/></svg>'],
  ['discard onbegin', '<svg><discard onbegin=window.__xss=1 /></svg>'],
  ['XML events handler', '<svg xmlns:ev="http://www.w3.org/2001/xml-events"><handler ev:event="load">window.__xss=1</handler></svg>'],
]

/** What the old regular expressions let through (recorded once, so a change shows up here). */
const LEGACY_LET_THROUGH = [
  'unquoted onload',
  'slash onload',
  'upper case spaced onload',
  'newline before =',
  'image onerror unquoted',
  'animate onbegin',
  'set handler attribute',
  'animate href to javascript',
  'entity-encoded xlink:href',
  'newline inside javascript:',
  'foreignObject with img',
  'foreignObject with iframe srcdoc',
  'HTML breaking out of style',
  'HTML breaking out of title',
  'HTML inside desc',
  'use of a data: document',
  'discard onbegin',
  'XML events handler',
]

const launchProblem = await chromiumProblem()
if (launchProblem) console.warn(`[icon-sanitize.test] skipped: ${NO_CHROMIUM} (${launchProblem})`)

type Sanitizer = 'sanitizeSvgForInline' | 'legacySanitizeSvgForInline'

describe.skipIf(launchProblem !== null)('inline SVG icons in a browser', () => {
  let sandbox: BrowserSandbox
  beforeAll(async () => {
    sandbox = await openSandbox(ENTRY)
  }, 60_000)
  afterAll(async () => {
    await sandbox?.close()
  }, 20_000)

  const clean = (fn: Sanitizer, svg: string) =>
    sandbox.page.evaluate(({ fn, svg }) => (window as unknown as { __icons: Record<string, (svg: string) => string> }).__icons[fn]!(svg), { fn, svg })
  const findingsOf = async (fn: Sanitizer, svg: string): Promise<{ out: string; findings: MarkupFindings }> => {
    const out = await clean(fn, svg)
    return { out, findings: await inspectMarkup(sandbox.page, out, { denied: DENIED }) }
  }

  test(`the payloads are live: put in unchanged, ${PAYLOADS.length} of them are caught by the inspection`, async () => {
    // Guards the test itself: if the inspection stopped seeing a payload, the next tests would pass for nothing
    const missed: string[] = []
    for (const [id, svg] of PAYLOADS) {
      if (isClean(await inspectMarkup(sandbox.page, svg, { denied: DENIED }))) missed.push(id)
    }
    expect(missed).toEqual([])
    expect(PAYLOADS.length).toBeGreaterThanOrEqual(12)
  }, 60_000)

  test('the new function leaves nothing that runs or could run, for every payload', async () => {
    sandbox.errors.length = 0
    const problems: Array<{ id: string; out: string; findings: MarkupFindings }> = []
    for (const [id, svg] of PAYLOADS) {
      const { out, findings } = await findingsOf('sanitizeSvgForInline', svg)
      if (!isClean(findings)) problems.push({ id, out, findings })
    }
    expect(problems).toEqual([])
    expect(sandbox.errors).toEqual([])
  }, 60_000)

  test('the old regular expressions let these through (recorded)', async () => {
    const through: string[] = []
    for (const [id, svg] of PAYLOADS) {
      if (!isClean((await findingsOf('legacySanitizeSvgForInline', svg)).findings)) through.push(id)
    }
    expect(through).toEqual(LEGACY_LET_THROUGH)
    // At least the unquoted handlers, as the issue says
    expect(through).toContain('unquoted onload')
    expect(through).toContain('slash onload')
  }, 60_000)

  test('a colorable icon keeps its shapes and currentColor; only the root loses its size', async () => {
    const icon = '<?xml version="1.0" encoding="UTF-8"?>\n<!-- exported -->\n<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12h16"/><rect x="2" y="2" width="6" height="4" rx="1"/><circle cx="18" cy="6" r="2" fill="currentColor"/></svg>'
    const out = await clean('sanitizeSvgForInline', icon)
    const shape = await sandbox.page.evaluate(html => {
      const box = document.createElement('div')
      box.innerHTML = html
      const svg = box.firstElementChild!
      const rect = svg.querySelector('rect')!
      return {
        children: box.children.length,
        root: svg.localName,
        rootWidth: svg.getAttribute('width'),
        rootHeight: svg.getAttribute('height'),
        viewBox: svg.getAttribute('viewBox'),
        stroke: svg.getAttribute('stroke'),
        rect: [rect.getAttribute('width'), rect.getAttribute('height'), rect.getAttribute('rx')],
        circleFill: svg.querySelector('circle')!.getAttribute('fill'),
        path: svg.querySelector('path')!.getAttribute('d'),
      }
    }, out)
    expect(shape).toEqual({ children: 1, root: 'svg', rootWidth: null, rootHeight: null, viewBox: '0 0 24 24', stroke: 'currentColor', rect: ['6', '4', '1'], circleFill: 'currentColor', path: 'M4 12h16' })
  })

  test('gradients, clip paths and <use> of the icon\'s own <defs> stay; <use> of another file loses its href', async () => {
    const icon = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="currentColor"/></linearGradient><clipPath id="c"><rect width="10" height="10"/></clipPath><path id="p" d="M0 0h5v5z"/></defs><g clip-path="url(#c)"><use href="#p" fill="url(#g)"/><use xlink:href="#p" x="5"/><use href="https://cdn.example/sprite.svg#p"/><use xlink:href=" //cdn.example/sprite.svg#p"/></g></svg>'
    const out = await clean('sanitizeSvgForInline', icon)
    const uses = await sandbox.page.evaluate(html => {
      const box = document.createElement('div')
      box.innerHTML = html
      return {
        gradient: box.querySelectorAll('linearGradient stop').length,
        clip: box.querySelector('g')!.getAttribute('clip-path'),
        uses: Array.from(box.querySelectorAll('use')).map(use => use.getAttribute('href') ?? use.getAttribute('xlink:href')),
      }
    }, out)
    expect(uses).toEqual({ gradient: 1, clip: 'url(#c)', uses: ['#p', '#p', null, null] })
  })

  test('input with no <svg> gives nothing to draw inline (the icon falls back to its data URL)', async () => {
    for (const input of ['', 'plain text', '<div>not an icon</div>', '<img src=x onerror=window.__xss=1>', '<!-- only a comment -->']) {
      expect(await clean('sanitizeSvgForInline', input), input).toBe('')
    }
  })
})

describe('without a DOM', () => {
  test('returns an empty string, never the input (bun test has no window)', () => {
    expect(typeof document).toBe('undefined')
    expect(sanitizeSvgForInline('<svg onload=alert(1)></svg>')).toBe('')
  })
})
