/**
 * Policy violation reports (WEB-10 step 10, src/security/csp-reporter.ts): one event per directive
 * and blocked origin per page load, at most 20, the address cut to its origin, nothing else sent.
 */
import { describe, expect, test } from 'bun:test'
import { blockedOriginOf, CspViolationError, directiveOf, installCspReporter, MAX_CSP_EVENTS_PER_PAGE, type ViolationLike } from '../csp-reporter'

type Sent = { error: unknown; context?: { tags?: Record<string, string>; extra?: Record<string, unknown> } }

function page() {
  const target = new EventTarget()
  const sent: Sent[] = []
  const crash = { captureException: (error: unknown, context?: Sent['context']) => void sent.push({ error, context }) }
  const stop = installCspReporter({ crash, target })
  const violate = (fields: ViolationLike & { sample?: string; sourceFile?: string; documentURI?: string; lineNumber?: number }) =>
    target.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), { disposition: 'enforce', ...fields }))
  return { sent, stop, violate }
}

describe('blockedOriginOf', () => {
  test('an address becomes its origin: no path, query, fragment or credentials', () => {
    expect(blockedOriginOf('https://cdn.example.com/lib.js?v=1#x')).toBe('https://cdn.example.com')
    expect(blockedOriginOf('https://user:secret@evil.example:8443/a/b?token=abc')).toBe('https://evil.example:8443')
    expect(blockedOriginOf('wss://socket.example/o/acme/ws')).toBe('wss://socket.example')
  })

  test('a keyword stays; an address without an origin is its scheme; nothing is "none"', () => {
    for (const keyword of ['inline', 'eval', 'wasm-eval', 'trusted-types-policy', 'Inline']) expect(blockedOriginOf(keyword)).toBe(keyword.toLowerCase())
    expect(blockedOriginOf('data')).toBe('data')
    expect(blockedOriginOf('data:text/html,<script>alert(document.cookie)</script>')).toBe('data')
    expect(blockedOriginOf('blob')).toBe('blob')
    expect(blockedOriginOf('blob:https://app.example/1-2-3')).toBe('https://app.example')
    expect(blockedOriginOf('about:blank')).toBe('about')
    expect(blockedOriginOf('')).toBe('none')
    expect(blockedOriginOf(undefined)).toBe('none')
    expect(blockedOriginOf('%%%')).toBe('unknown')
  })
})

test('directiveOf: the effective directive, else the violated one without its sources', () => {
  expect(directiveOf({ effectiveDirective: 'script-src-elem', violatedDirective: 'script-src' })).toBe('script-src-elem')
  expect(directiveOf({ violatedDirective: "style-src 'self' 'unsafe-inline'" })).toBe('style-src')
  expect(directiveOf({})).toBe('unknown')
})

describe('installCspReporter', () => {
  test('one csp_violation per directive and blocked origin, tagged, with nothing of the violation but those', () => {
    const { sent, violate } = page()
    violate({ effectiveDirective: 'script-src-elem', blockedURI: 'https://evil.example/x.js?session=abc', sample: 'secret code', sourceFile: 'https://app.example/o/acme/agents', lineNumber: 3, documentURI: 'https://app.example/o/acme/agents/w/123' })
    violate({ effectiveDirective: 'script-src-elem', blockedURI: 'https://evil.example/other.js' })
    violate({ effectiveDirective: 'img-src', blockedURI: 'https://evil.example/pixel.gif' })
    violate({ effectiveDirective: 'script-src-elem', blockedURI: 'inline' })
    expect(sent).toHaveLength(3)
    const [first] = sent
    expect(first!.error).toBeInstanceOf(CspViolationError)
    expect((first!.error as Error).name).toBe('csp_violation')
    expect(first!.context).toEqual({ tags: { area: 'security', directive: 'script-src-elem', blocked_origin: 'https://evil.example' } })
    const everything = JSON.stringify(sent.map(item => [String(item.error), (item.error as Error).message, item.context]))
    for (const leaked of ['secret code', 'acme', '/w/123', 'session=abc', 'x.js']) expect(everything).not.toContain(leaked)
    expect(sent.map(item => item.context!.tags!.directive + ' ' + item.context!.tags!.blocked_origin)).toEqual([
      'script-src-elem https://evil.example', 'img-src https://evil.example', 'script-src-elem inline',
    ])
  })

  test(`at most ${MAX_CSP_EVENTS_PER_PAGE} events per page load; a new page load starts again`, () => {
    const { sent, violate } = page()
    for (let index = 0; index < 50; index++) violate({ effectiveDirective: 'img-src', blockedURI: `https://host${index}.example/a.png` })
    expect(sent).toHaveLength(MAX_CSP_EVENTS_PER_PAGE)
    const next = page()
    next.violate({ effectiveDirective: 'img-src', blockedURI: 'https://host0.example/a.png' })
    expect(next.sent).toHaveLength(1)
  })

  test('a report-only violation is not sent; stopping removes the listener; a throwing reporter breaks nothing', () => {
    const { sent, violate, stop } = page()
    violate({ effectiveDirective: 'img-src', blockedURI: 'https://a.example/', disposition: 'report' })
    expect(sent).toHaveLength(0)
    stop()
    violate({ effectiveDirective: 'img-src', blockedURI: 'https://a.example/' })
    expect(sent).toHaveLength(0)

    const target = new EventTarget()
    installCspReporter({ crash: { captureException: () => { throw new Error('reporter down') } }, target })
    expect(() => target.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), { effectiveDirective: 'img-src', blockedURI: 'x' }))).not.toThrow()
  })

  test('without a document (a test or a worker) it does nothing', () => {
    expect(installCspReporter({ crash: { captureException: () => {} } })).toBeFunction()
  })
})
