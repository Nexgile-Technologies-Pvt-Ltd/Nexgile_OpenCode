/** Email templates (PLT-12 step 7): escaping, header values, link origin, thread links, i18n keys. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { WORKSPACE_FAILURE_REASONS } from '@nexgile/platform-client'
import type { TranslateFn } from '@nexgile/shared/i18n/html'
import { NOTIFICATION_TYPES, type NotificationType } from '../../catalogue.ts'
import { mimeText } from '../providers/log.ts'
import { headerValue, html, link, safe, subjectLine, TemplateLinkError } from '../templates/html.ts'
import { EMAIL_TEMPLATES, renderDigest, renderEmail, threadPath } from '../templates/index.ts'
import { emailTranslator, type RenderContext } from '../templates/layout.ts'
import { SAMPLE_ORG, SAMPLE_PAYLOADS, SAMPLE_PUBLIC_URL } from '../templates/samples.ts'

const EN = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
const TYPES = Object.keys(NOTIFICATION_TYPES) as NotificationType[]
const WS = SAMPLE_PAYLOADS['thread.needs_you'].workspaceId

/** A context whose `t` records every key it is asked for. */
function ctxRecording(o: Partial<RenderContext> = {}): { ctx: RenderContext; keys: Set<string> } {
  const keys = new Set<string>()
  const base = emailTranslator()
  const t: TranslateFn = (key, options) => {
    keys.add(key)
    return base(key, options)
  }
  return {
    keys,
    ctx: { t, publicUrl: SAMPLE_PUBLIC_URL, orgName: SAMPLE_ORG.name, orgSlug: SAMPLE_ORG.slug, detail: 'full', preferencesPath: '/account/notifications', unsubscribeUrl: null, unsubscribeAllUrl: null, ...o },
  }
}

/** Every href and src of an HTML part. */
const urlsOf = (h: string) => [...h.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'))

describe('every type', () => {
  test('has a template; renders with sample data; every key it uses is in en.json (i18next plural forms included)', () => {
    expect(Object.keys(EMAIL_TEMPLATES).sort()).toEqual([...TYPES].sort())
    const { ctx, keys } = ctxRecording({ unsubscribeUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=abc`, unsubscribeAllUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=all` })
    for (const type of TYPES) {
      const e = renderEmail(type, SAMPLE_PAYLOADS[type], ctx)
      expect([type, e.subject.length > 0 && e.subject.length <= 120]).toEqual([type, true])
      expect(e.text).not.toMatch(/web\.notifications\./) // no key shown as text
      expect(e.html).not.toMatch(/web\.notifications\./)
    }
    for (const type of TYPES.filter((x) => x.startsWith('thread.'))) renderEmail(type, { ...SAMPLE_PAYLOADS['thread.needs_you'], title: null }, ctx)
    renderEmail('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], inviterName: null }, ctx)
    renderEmail('member.joined', { ...SAMPLE_PAYLOADS['member.joined'], memberName: null }, ctx)
    renderEmail('workspace.failed', { ...SAMPLE_PAYLOADS['workspace.failed'], reason: 'something_new' }, ctx)
    for (const reason of WORKSPACE_FAILURE_REASONS) renderEmail('workspace.failed', { ...SAMPLE_PAYLOADS['workspace.failed'], reason }, ctx)
    renderEmail('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], role: 'admin' }, ctx)
    for (const threshold of ['80', '100', 'grace'] as const) {
      for (const limitKey of ['runner.seconds.monthly', 'ai.cost_estimate_microusd.monthly'] as const) {
        renderEmail('quota.warning', { ...SAMPLE_PAYLOADS['quota.warning'], threshold, limitKey, stopsAt: threshold === 'grace' ? '2026-11-30T12:10:00.000Z' : null }, ctx)
      }
    }
    renderEmail('api_token.expiring', { ...SAMPLE_PAYLOADS['api_token.expiring'], kind: 'service' }, ctx)
    renderEmail('billing.payment_failed', { ...SAMPLE_PAYLOADS['billing.payment_failed'], reminder: true }, ctx)
    for (const decision of ['accepted', 'rejected'] as const) {
      for (const count of [1, 3]) renderEmail('specs.suggestion.decided', { ...SAMPLE_PAYLOADS['specs.suggestion.decided'], decision, count, deciderName: null }, ctx)
    }
    for (const source of ['agent', 'automation', 'mcp', 'api'] as const) {
      for (const reason of ['proposed', 'paused'] as const) renderEmail('specs.suggestion.proposed', { ...SAMPLE_PAYLOADS['specs.suggestion.proposed'], source, reason }, ctx)
    }
    // SPC-05: a comment notice without the actor's name, and one on a steering document (no spec: no thread link)
    for (const type of ['specs.comment.mentioned', 'specs.comment.replied', 'specs.comment.resolved'] as const) {
      renderEmail(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
      renderEmail(type, { ...SAMPLE_PAYLOADS[type], specSlug: null }, ctx)
    }
    // SPC-07: a phase notice without the actor's name (an account that was deleted)
    for (const type of ['specs.review.requested', 'specs.phase.approved', 'specs.phase.reopened'] as const) renderEmail(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
    // SPC-10: a work item notice without the actor's name, and Blocked without its reason (minimal email detail)
    for (const type of ['specs.work_item.assigned', 'specs.work_item.unassigned', 'specs.work_item.blocked'] as const) renderEmail(type, { ...SAMPLE_PAYLOADS[type], actorName: null }, ctx)
    renderEmail('specs.work_item.blocked', SAMPLE_PAYLOADS['specs.work_item.blocked'], { ...ctx, detail: 'minimal' })
    // SAG-04: both requests, with and without the requester's name and the automation's name (minimal email detail),
    // and each pause reason
    for (const reason of ['new_person', 'wider_restrictions'] as const) {
      for (const detail of ['full', 'minimal'] as const) renderEmail('automations.run_as_requested', { ...SAMPLE_PAYLOADS['automations.run_as_requested'], reason, requestedByName: null }, { ...ctx, detail })
    }
    for (const reason of ['run_as_no_access', 'run_as_left', 'failing'] as const) {
      for (const detail of ['full', 'minimal'] as const) renderEmail('automations.paused', { ...SAMPLE_PAYLOADS['automations.paused'], reason }, { ...ctx, detail })
    }
    renderDigest([{ type: 'thread.finished', data: SAMPLE_PAYLOADS['thread.finished'] }], ctx)
    renderDigest(Array.from({ length: 25 }, () => ({ type: 'thread.finished' as const, data: SAMPLE_PAYLOADS['thread.finished'] })), ctx)
    for (const key of keys) {
      const present = key in EN || `${key}_one` in EN || `${key}_other` in EN
      expect([key, present]).toEqual([key, true])
    }
    // and no email string in en.json is left unused
    const unused = Object.keys(EN)
      .filter((k) => k.startsWith('web.notifications.email.'))
      .map((k) => k.replace(/_(one|other)$/, ''))
      .filter((k) => !keys.has(k))
    expect(unused).toEqual([])
  })

  test('no remote image, no tracking pixel; every link stays on PLATFORM_PUBLIC_URL; the text part has the main link', () => {
    const { ctx } = ctxRecording()
    for (const type of TYPES) {
      const e = renderEmail(type, SAMPLE_PAYLOADS[type], ctx)
      expect(e.html).not.toMatch(/<img|<script|<iframe|<link |url\(/i)
      for (const u of urlsOf(e.html)) expect([type, new URL(u).origin]).toEqual([type, SAMPLE_PUBLIC_URL])
      const main = urlsOf(e.html)[0]!
      expect(e.text).toContain(main)
    }
  })
})

describe('escaping and header values', () => {
  const evil = '<img src=x onerror=alert(1)>'

  test('a thread title that is an img tag with onerror is escaped in the HTML part and kept as text in the text part', () => {
    const { ctx } = ctxRecording()
    const e = renderEmail('thread.needs_you', { ...SAMPLE_PAYLOADS['thread.needs_you'], title: evil }, ctx)
    expect(e.html).not.toContain('<img')
    expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(e.text).toContain(evil)
    // quotes and ampersands in an organisation name too
    const o = renderEmail('member.joined', SAMPLE_PAYLOADS['member.joined'], { ...ctx, orgName: `Tom & "Jerry's" <b>` })
    expect(o.html).toContain('Tom &amp; &quot;Jerry&#39;s&quot; &lt;b&gt;')
    expect(o.html).not.toContain('<b>')
  })

  test('a title with CR LF adds no header: the subject is one line, and the written message has no injected header', () => {
    const { ctx } = ctxRecording()
    const e = renderEmail('thread.failed', { ...SAMPLE_PAYLOADS['thread.failed'], title: 'Build\r\nBcc: victim@example.test' }, ctx)
    expect(e.subject).not.toMatch(/[\r\n]/)
    expect(e.subject).toBe('A thread failed: Build Bcc: victim@example.test')
    const raw = mimeText({ to: 'a@example.test', from: 'n@nexgile.example', subject: e.subject, text: e.text, html: e.html, headers: {}, idempotencyKey: 'x' }, 'x@y', new Date(0))
    expect(raw.split('\r\n\r\n')[0]!.split('\r\n').filter((l) => /^bcc:/i.test(l))).toEqual([])
    expect(headerValue('a b\u0000c\td')).toBe('a b c d')
  })

  test('a subject is at most 120 characters', () => {
    const { ctx } = ctxRecording()
    const e = renderEmail('thread.needs_you', { ...SAMPLE_PAYLOADS['thread.needs_you'], title: 'x'.repeat(200) }, ctx)
    expect(e.subject.length).toBe(120)
    expect(e.subject.endsWith('…')).toBe(true)
    expect(subjectLine('short')).toBe('short')
  })

  test('html`` escapes values, keeps SafeHtml and joins arrays', () => {
    expect(html`<p>${'<a>'}${safe('<b>x</b>')}${['<c>', safe('<d>')]}${null}${3}</p>`.value).toBe('<p>&lt;a&gt;<b>x</b>&lt;c&gt;<d>3</p>')
  })
})

describe('links', () => {
  test('a link to another origin, another scheme or with credentials throws TemplateLinkError', () => {
    for (const bad of ['https://evil.example/x', 'javascript:alert(1)', '//evil.example/x', 'https://user:pw@app.nexgile.example/x', 'http://app.nexgile.example/x']) {
      expect(() => link(SAMPLE_PUBLIC_URL, bad)).toThrow(TemplateLinkError)
    }
    expect(link(SAMPLE_PUBLIC_URL, '/inbox')).toBe(`${SAMPLE_PUBLIC_URL}/inbox`)
    const { ctx } = ctxRecording()
    expect(() => renderEmail('invitation.received', { ...SAMPLE_PAYLOADS['invitation.received'], acceptUrl: 'https://evil.example/invite#token=abc' }, ctx)).toThrow(TemplateLinkError)
  })

  test('the thread.* link opens the project route, or the workspace page when projectSlug is null', () => {
    const { ctx } = ctxRecording()
    expect(threadPath(ctx, WS, 'web-app')).toBe(`/o/acme/agents/w/${WS}?route=projects%2Fproject%2Fweb-app`)
    expect(threadPath(ctx, WS, null)).toBe(`/o/acme/agents/w/${WS}`)
    const withProject = renderEmail('thread.needs_you', SAMPLE_PAYLOADS['thread.needs_you'], ctx)
    expect(urlsOf(withProject.html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/agents/w/${WS}?route=projects%2Fproject%2Fweb-app`)
    const without = renderEmail('thread.coordinator_posted', SAMPLE_PAYLOADS['thread.coordinator_posted'], ctx)
    expect(urlsOf(without.html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/agents/w/${WS}`)
    expect(urlsOf(renderEmail('member.joined', SAMPLE_PAYLOADS['member.joined'], ctx).html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/settings/members`)
    expect(urlsOf(renderEmail('workspace.failed', SAMPLE_PAYLOADS['workspace.failed'], ctx).html)[0]).toBe(`${SAMPLE_PUBLIC_URL}/o/acme/agents/w/${WS}`)
  })

  test('the footer links to the notification settings, and to the unsubscribe page when one is given; an invitation has neither', () => {
    const { ctx } = ctxRecording({ unsubscribeUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=tok`, unsubscribeAllUrl: `${SAMPLE_PUBLIC_URL}/unsubscribe#t=all` })
    const e = renderEmail('thread.finished', SAMPLE_PAYLOADS['thread.finished'], ctx)
    expect(urlsOf(e.html)).toContain(`${SAMPLE_PUBLIC_URL}/account/notifications`)
    expect(urlsOf(e.html)).toContain(`${SAMPLE_PUBLIC_URL}/unsubscribe#t=tok`)
    expect(urlsOf(e.html)).toContain(`${SAMPLE_PUBLIC_URL}/unsubscribe#t=all`)
    expect(e.text).toContain(`Unsubscribe from all emails: ${SAMPLE_PUBLIC_URL}/unsubscribe#t=all`)
    const inv = renderEmail('invitation.received', SAMPLE_PAYLOADS['invitation.received'], { ...ctx, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null })
    expect(urlsOf(inv.html)).toEqual([SAMPLE_PAYLOADS['invitation.received'].acceptUrl])
  })
})

describe('organisation detail', () => {
  test('minimal leaves thread titles out of the subject and the body', () => {
    const { ctx } = ctxRecording({ detail: 'minimal' })
    const e = renderEmail('thread.needs_you', SAMPLE_PAYLOADS['thread.needs_you'], ctx)
    expect(e.subject).toBe('A thread in Acme Robotics needs you')
    expect(e.html).not.toContain('Fix the flaky sign-in test')
    expect(e.text).not.toContain('Fix the flaky sign-in test')
  })

  test("SPC-10: Blocked says the setter's reason with full detail and leaves it out with minimal; the link opens the item", () => {
    const full = renderEmail('specs.work_item.blocked', SAMPLE_PAYLOADS['specs.work_item.blocked'], ctxRecording().ctx)
    expect(full.subject).toBe('NEX-3 is blocked')
    expect(full.text).toContain('Waiting for the payments sandbox account.')
    expect(full.text).toContain(`${SAMPLE_PUBLIC_URL}/o/acme/specs/NEX/items/NEX-3`)
    const minimal = renderEmail('specs.work_item.blocked', SAMPLE_PAYLOADS['specs.work_item.blocked'], ctxRecording({ detail: 'minimal' }).ctx)
    expect(minimal.html).not.toContain('payments sandbox')
    expect(minimal.text).not.toContain('payments sandbox')
    expect(renderEmail('specs.work_item.assigned', SAMPLE_PAYLOADS['specs.work_item.assigned'], ctxRecording().ctx).subject).toBe('Dana Owner assigned NEX-3 to you')
  })
})

describe('payloads', () => {
  test('a payload that does not match its type is refused before rendering', () => {
    const { ctx } = ctxRecording()
    expect(() => renderEmail('thread.needs_you', { ...SAMPLE_PAYLOADS['thread.needs_you'], content: 'secret' }, ctx)).toThrow()
  })
})
