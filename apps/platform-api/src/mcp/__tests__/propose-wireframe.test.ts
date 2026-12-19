/**
 * UX-1: the pure parts of `propose_wireframe` (`../tools/propose-wireframe.ts`): a version's file name and the checks of
 * the page before anything is stored. The tool on PostgreSQL is tested in test/mcp-wireframes.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { WIREFRAME_LIMITS } from '@nexgile/platform-client'
import { McpToolFailure } from '../errors.ts'
import { checkWireframeHtml, wireframeFileName } from '../tools/propose-wireframe.ts'

const failure = (fn: () => unknown): { code: string; reaches?: unknown } => {
  try {
    fn()
  } catch (err) {
    if (err instanceof McpToolFailure) return { code: err.code, ...(err.details?.reaches ? { reaches: err.details.reaches } : {}) }
    throw err
  }
  return { code: 'none' }
}

describe('a version\'s file name', () => {
  test('the label\'s letters and digits joined by dashes, in lower case; -v<n> from version 2', () => {
    expect(wireframeFileName('Sign-in page', 1)).toBe('sign-in-page.html')
    expect(wireframeFileName('Sign-in page', 2)).toBe('sign-in-page-v2.html')
    expect(wireframeFileName('  Checkout: step 2 / pay!  ', 20)).toBe('checkout-step-2-pay-v20.html')
  })

  test('other scripts keep their letters and marks (no decomposed kana); emoji and punctuation go; nothing left is "wireframe"', () => {
    expect(wireframeFileName('ログイン画面', 1)).toBe('ログイン画面.html')
    expect(wireframeFileName('Café crème 🔐', 1)).toBe('café-crème.html')
    expect(wireframeFileName('हिन्दी पृष्ठ', 1)).toBe('हिन्दी-पृष्ठ.html')
    expect(wireframeFileName('🔐✅ !!', 3)).toBe('wireframe-v3.html')
  })

  test('at most 150 characters before the suffix, never half a character or a trailing dash', () => {
    const long = wireframeFileName('𠀀'.repeat(200), 20)
    expect(Array.from(long.replace(/-v20\.html$/, ''))).toHaveLength(150)
    expect(long.endsWith('𠀀-v20.html')).toBe(true)
    expect(wireframeFileName(`${'a'.repeat(149)} b`, 1)).toBe(`${'a'.repeat(149)}.html`)
    expect(Array.from(wireframeFileName('x'.repeat(WIREFRAME_LIMITS.labelChars), 20)).length).toBeLessThanOrEqual(200)
  })
})

describe('the page', () => {
  const page = (extra = '') => `<!doctype html><html><body><main><button>Sign in</button></main>${extra}</body></html>`

  test('a self-contained page is taken as its bytes; up to 1 MB of UTF-8', () => {
    expect(new TextDecoder().decode(checkWireframeHtml(page()))).toBe(page())
    const filler = 'x'.repeat(WIREFRAME_LIMITS.htmlBytes - page('<p></p>').length)
    expect(checkWireframeHtml(page(`<p>${filler}</p>`)).length).toBe(WIREFRAME_LIMITS.htmlBytes)
    expect(failure(() => checkWireframeHtml(page(`<p>${filler}x</p>`)))).toEqual({ code: 'too_large' })
    // characters of three bytes count as three
    expect(failure(() => checkWireframeHtml(page(`<p>${'€'.repeat(350_000)}</p>`)))).toEqual({ code: 'too_large' })
  })

  test('anything it loads from or sends to the network is refused, naming it', () => {
    expect(failure(() => checkWireframeHtml(page('<script src="https://cdn.tailwindcss.com"></script>')))).toEqual({ code: 'invalid_input', reaches: ['cdn.tailwindcss.com'] })
    expect(failure(() => checkWireframeHtml(page('<link rel="stylesheet" href="//fonts.example.com/a.css">')))).toMatchObject({ code: 'invalid_input' })
    expect(failure(() => checkWireframeHtml(page("<script>navigator.sendBeacon('/x', 'y')</script>")))).toMatchObject({ code: 'invalid_input' })
    // a picture inline is fine
    expect(failure(() => checkWireframeHtml(page('<img alt="" src="data:image/png;base64,iVBORw0KGgo=">')))).toEqual({ code: 'none' })
  })

  test('a credential, text that is no page, and a NUL character are refused', () => {
    expect(failure(() => checkWireframeHtml(page(`<script>const k = 'AKIA${'Q'.repeat(16)}'</script>`)))).toEqual({ code: 'secret_found' })
    expect(failure(() => checkWireframeHtml('A sign-in screen with two fields.'))).toEqual({ code: 'invalid_input' })
    expect(failure(() => checkWireframeHtml(page('\u0000')))).toEqual({ code: 'invalid_input' })
  })
})
