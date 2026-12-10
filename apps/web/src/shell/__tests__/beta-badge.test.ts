/**
 * OPS-10 step 9: the "Beta" badge and "Send feedback". The badge shows only while `cloud.beta_allowlist` is on for the
 * signed-in person in `GET /api/v1/me/flags` (never before that answer, after a failed one, or signed out); the
 * feedback item only with the beta on and `NEXGILE_WEB_PUBLIC_FEEDBACK_URL` set to a safe address. The header itself
 * (the badge's text, the menu item, axe) is checked in a browser by apps/web/e2e/beta.e2e.ts. No React rendering here,
 * as in help-links.test.ts: `bun test` runs every file in one process.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { BETA_FLAG, betaShown } from '../beta'
import { FlagsStore } from '../flags'
import { getDocPageUrl } from '@nexgile/shared/docs/doc-links'
import { helpLinks, safeFeedbackUrl } from '../help-links'
import { createWebPlatformClient } from '../platform'
import { errorAnswer, fakeFetch, type Answer } from './fake-fetch'

const FEEDBACK = 'https://feedback.nexgile.example/beta'
const STATUS = 'https://status.nexgile.example/'

function store(answer: (index: number) => Answer) {
  const { fetch, requests } = fakeFetch((_request, index) => answer(index))
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const timers: Array<() => void> = []
  const s = new FlagsStore({ client, setInterval: fn => void timers.push(fn), clearInterval: () => {}, warn: () => {} })
  const tick = async () => {
    for (const fn of timers) fn()
    await new Promise(r => setTimeout(r, 0))
  }
  return { store: s, requests, tick }
}

const settle = () => new Promise(r => setTimeout(r, 0))

describe('the beta badge', () => {
  test('shows once flags.me says cloud.beta_allowlist is on, and goes when a later answer says off', async () => {
    let on = true
    const { store: s, requests, tick } = store(() => ({ status: 200, body: { flags: { [BETA_FLAG]: on, 'cloud.terminal': true } } }))
    expect(BETA_FLAG).toBe('cloud.beta_allowlist')
    expect(betaShown(true, s)).toBe(false)
    const stop = s.watch('me')
    await settle()
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual(['GET /api/v1/me/flags'])
    expect(betaShown(true, s)).toBe(true)
    on = false
    await tick()
    expect(betaShown(true, s)).toBe(false)
    stop()
  })

  test('never before an answer, after a failed read, or for an answer without the key, although isOn counts those as on', async () => {
    const failing = store(() => errorAnswer(500, 'internal'))
    failing.store.watch('me')
    await settle()
    expect(failing.store.isOn('me', BETA_FLAG)).toBe(true)
    expect(betaShown(true, failing.store)).toBe(false)
    const without = store(() => ({ status: 200, body: { flags: { 'cloud.terminal': true } } }))
    without.store.watch('me')
    await settle()
    expect(without.store.isOn('me', BETA_FLAG)).toBe(true)
    expect(betaShown(true, without.store)).toBe(false)
  })

  test('never signed out, even with the flag on', async () => {
    const { store: s } = store(() => ({ status: 200, body: { flags: { [BETA_FLAG]: true } } }))
    s.watch('me')
    await settle()
    expect(betaShown(false, s)).toBe(false)
    expect(betaShown(true, s)).toBe(true)
  })

  test('its label is plain text a screen reader reads: "Beta"', () => {
    expect(en['web.beta.badge']).toBe('Beta')
    const source = readFileSync(join(import.meta.dir, '..', 'BetaBadge.tsx'), 'utf8')
    expect(source).toContain("{t('web.beta.badge')}")
    expect(source).not.toContain('aria-hidden')
    expect(readFileSync(join(import.meta.dir, '..', 'ShellFrame.tsx'), 'utf8')).toContain('<BetaBadge />')
  })
})

describe('"Send feedback" in the Help menu', () => {
  test('with the beta on and the address set: after "Documentation" and the status page, before "Terms and privacy"', () => {
    expect(helpLinks({ NEXGILE_WEB_PUBLIC_STATUS_URL: STATUS, NEXGILE_WEB_PUBLIC_FEEDBACK_URL: FEEDBACK }, { beta: true })).toEqual([
      { id: 'documentation', labelKey: 'web.help.documentation', href: getDocPageUrl('cloud-help') },
      { id: 'status', labelKey: 'web.help.status', href: STATUS },
      { id: 'feedback', labelKey: 'web.beta.feedback', href: FEEDBACK },
      { id: 'legal', labelKey: 'web.legal.links.menu', href: '/legal/terms' },
    ])
    expect(en['web.beta.feedback']).toBe('Send feedback')
  })

  test('not while the beta is off or unknown, nor with the address unset, empty or blank', () => {
    // OPS-09's "Documentation" is always there, first
    const ids = (env: Parameters<typeof helpLinks>[0], beta?: boolean) => helpLinks(env, beta === undefined ? undefined : { beta }).map(l => l.id).filter(id => id !== 'documentation')
    expect(ids({ NEXGILE_WEB_PUBLIC_FEEDBACK_URL: FEEDBACK }, false)).toEqual(['legal'])
    expect(ids({ NEXGILE_WEB_PUBLIC_FEEDBACK_URL: FEEDBACK })).toEqual(['legal'])
    for (const value of [undefined, '', '   ']) expect(ids({ NEXGILE_WEB_PUBLIC_FEEDBACK_URL: value }, true)).toEqual(['legal'])
    expect(ids(undefined, true)).toEqual(['legal'])
  })

  test('the address: https, http to this machine, or mailto: with one plain address; nothing else', () => {
    expect(safeFeedbackUrl(' mailto:beta@nexgile.example ')).toBe('mailto:beta@nexgile.example')
    expect(safeFeedbackUrl('MAILTO:beta+cloud@nexgile.example')).toBe('mailto:beta+cloud@nexgile.example')
    expect(safeFeedbackUrl(FEEDBACK)).toBe(FEEDBACK)
    expect(safeFeedbackUrl('http://localhost:5180/feedback')).toBe('http://localhost:5180/feedback')
    for (const unsafe of ['javascript:alert(1)', 'data:text/html,hi', '/feedback', 'http://feedback.nexgile.example', 'mailto:', 'mailto:beta@nexgile.example?subject=x', 'mailto:a?cc=evil@x.example', 'mailto:a@x.example,b@y.example', 'mailto:beta@localhost', 'mailto:%62eta@x.example']) {
      expect([unsafe, safeFeedbackUrl(unsafe)]).toEqual([unsafe, null])
    }
  })
})
