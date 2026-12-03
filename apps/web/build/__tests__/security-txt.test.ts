/**
 * OPS-05 step 5 (#481): the web app's `/.well-known/security.txt` (../security-txt.ts). It carries SECURITY.md's address
 * (security@nexgile.com, the owner's choice) and the same Contact and Policy as code.nexgile.com's file (DSK-08), with
 * an Expires 360 days after the build; the expiry check refuses a file with less than 30 days left or more than a year;
 * the build emits it and the development server answers it.
 *
 * The last case checks a real `vite build`'s output (apps/web/dist) and runs only with NEXGILE_WEB_BUILD_TESTS=1, after
 * `bun run web:build` (Cloud CI's web job); without it, it is skipped with the reason printed.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { checkSecurityTxt, SECURITY_TXT_MIN_DAYS_LEFT } from '../../../../scripts/build/security-txt'
import { securityTxt as siteSecurityTxt } from '../../../../scripts/build-nexgile-site'
import { SECURITY_TXT_FILE, webSecurityTxt, webSecurityTxtPlugin } from '../security-txt'

const REPO = resolve(import.meta.dir, '../../../..')
const DAY_MS = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-03T10:00:00Z')

const fieldsOf = (text: string) => Object.fromEntries(text.trim().split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]))

describe("the web app's security.txt", () => {
  test("SECURITY.md's address, the code.nexgile.com policy, English, and Expires 360 days after the build", () => {
    const text = webSecurityTxt(NOW)
    expect(fieldsOf(text)).toEqual({
      Contact: 'mailto:security@nexgile.com',
      Expires: new Date(NOW.getTime() + 360 * DAY_MS).toISOString(),
      Policy: 'https://code.nexgile.com/security',
      'Preferred-Languages': 'en',
    })
    expect(checkSecurityTxt(text, NOW)).toEqual([])
  })

  test("the same Contact and Policy as code.nexgile.com's file (DSK-08); only the site's Canonical is extra there", () => {
    const site = fieldsOf(siteSecurityTxt({ contact: 'security@nexgile.com', now: NOW }))
    const web = fieldsOf(webSecurityTxt(NOW))
    expect(site.Canonical).toBe('https://code.nexgile.com/.well-known/security.txt')
    expect({ ...site, Canonical: undefined }).toEqual({ ...web, Canonical: undefined })
  })

  test('the expiry check fails with fewer than 30 days left or more than a year ahead, so a stale file fails the build', () => {
    const built = webSecurityTxt(NOW)
    // 331 days after the build: 29 days left
    const late = new Date(NOW.getTime() + 331 * DAY_MS)
    expect(checkSecurityTxt(built, late)).toEqual([expect.stringContaining(`expires in ${SECURITY_TXT_MIN_DAYS_LEFT - 1} days`)])
    expect(checkSecurityTxt(built, new Date(NOW.getTime() + 330 * DAY_MS))).toEqual([])
    const tooFar = built.replace(/^Expires: .*$/m, `Expires: ${new Date(NOW.getTime() + 366 * DAY_MS).toISOString()}`)
    expect(checkSecurityTxt(tooFar, NOW)).toEqual([expect.stringContaining('more than a year ahead')])
  })

  test('no address in SECURITY.md (the placeholder) fails the build, naming the section', () => {
    expect(() => webSecurityTxt(NOW, '# Security Policy\n\n### How to Report\n\nEmail **<security contact>**.\n\n### Scope\n\nx@example.test\n')).toThrow('SECURITY.md "How to Report" names no address')
    expect(webSecurityTxt(NOW, readFileSync(join(REPO, 'SECURITY.md'), 'utf8'))).toBe(webSecurityTxt(NOW))
  })
})

type Hooks = {
  generateBundle: (this: { emitFile: (file: { type: string; fileName: string; source: string }) => void }) => void
  configureServer: (server: { middlewares: { use: (path: string, fn: Middleware) => void } }) => void
}
type Middleware = (req: { method: string }, res: { setHeader: (k: string, v: string) => void; end: (body?: string) => void }, next: () => void) => void

describe('the plugin', () => {
  test('the build emits .well-known/security.txt', () => {
    const plugin = webSecurityTxtPlugin() as unknown as Plugin & Hooks
    const emitted: Array<{ type: string; fileName: string; source: string }> = []
    plugin.generateBundle.call({ emitFile: (file) => emitted.push(file) })
    expect(emitted.map((f) => [f.type, f.fileName])).toEqual([['asset', SECURITY_TXT_FILE]])
    expect(SECURITY_TXT_FILE).toBe('.well-known/security.txt')
    expect(checkSecurityTxt(emitted[0]!.source, new Date())).toEqual([])
  })

  test('the development server answers GET and HEAD as text, and leaves other methods to the next handler', () => {
    const plugin = webSecurityTxtPlugin() as unknown as Plugin & Hooks
    let path = ''
    let handler: Middleware | undefined
    plugin.configureServer({ middlewares: { use: (p, fn) => ((path = p), (handler = fn)) } })
    expect(path).toBe('/.well-known/security.txt')
    const call = (method: string) => {
      const headers: Record<string, string> = {}
      let body: string | undefined = 'unset'
      let passed = false
      handler!({ method }, { setHeader: (k, v) => (headers[k] = v), end: (b) => (body = b) }, () => (passed = true))
      return { headers, body, passed }
    }
    const get = call('GET')
    expect(get.headers['Content-Type']).toBe('text/plain; charset=utf-8')
    expect(get.body).toContain('Contact: mailto:security@nexgile.com')
    expect(call('HEAD').body).toBeUndefined()
    expect(call('POST')).toEqual({ headers: {}, body: 'unset', passed: true })
  })
})

describe('a real build (NEXGILE_WEB_BUILD_TESTS=1, after bun run web:build)', () => {
  const enabled = process.env.NEXGILE_WEB_BUILD_TESTS === '1'
  if (!enabled) console.log('skipped: the real build case needs NEXGILE_WEB_BUILD_TESTS=1 and apps/web/dist from `bun run web:build`')

  test.skipIf(!enabled)('dist/.well-known/security.txt passes the check and names security@nexgile.com', () => {
    const text = readFileSync(join(REPO, 'apps', 'web', 'dist', SECURITY_TXT_FILE), 'utf8')
    expect(checkSecurityTxt(text, new Date())).toEqual([])
    expect(fieldsOf(text).Contact).toBe('mailto:security@nexgile.com')
  })
})
