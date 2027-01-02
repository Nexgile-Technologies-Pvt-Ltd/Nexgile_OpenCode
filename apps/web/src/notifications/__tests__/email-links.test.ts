/**
 * The link of an email and that of its row in the inbox lead to the same page, for every type: platform-api writes the
 * one, the web app the other, and nobody sees it when one of them stays behind a page that moved.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { NOTIFICATION_TYPES_PUBLIC } from '@nexgile/platform-client'
import { guestNotificationLink } from '../../guest/notification-link'
import { matchSpecsRoute } from '../../specs/paths'
import { isEmailOnly } from '../catalogue'
import { linkFor, pageExists } from '../links'
import '../runtime'
import { item } from './fixtures'

const EMAILS = join(import.meta.dir, '../../../../platform-api/src/notifications')
interface Context { t: (key: string) => string; publicUrl: string; orgName: string; orgSlug: string; personal: boolean; detail: 'full'; guest: boolean; preferencesPath: null; replyTo: null; unsubscribeUrl: null; unsubscribeAllUrl: null }
const { SAMPLE_PAYLOADS } = (await import(join(EMAILS, 'email/templates/samples.ts'))) as { SAMPLE_PAYLOADS: Record<string, Record<string, unknown>> }
const { templateFor } = (await import(join(EMAILS, 'email/templates/index.ts'))) as { templateFor(type: string): (data: unknown, ctx: Context) => { action: { href: string } | null } }
const { notificationTypeSpec } = (await import(join(EMAILS, 'catalogue.ts'))) as { notificationTypeSpec(type: string): { guests?: unknown } }

const ORG = { slug: 'acme' }
const inEmail = (type: string, guest = false, payload = SAMPLE_PAYLOADS[type]) =>
  templateFor(type)(payload, { t: (key) => key, publicUrl: 'https://app.nexgile.example', orgName: 'Acme', orgSlug: ORG.slug, personal: false, detail: 'full', guest, preferencesPath: null, replyTo: null, unsubscribeUrl: null, unsubscribeAllUrl: null }).action?.href ?? null
const row = (type: string) => item(1, { type, payload: SAMPLE_PAYLOADS[type]! })

/** Sent to guests alone, whose pages are others than those of members. */
const GUESTS_ONLY = ['guest.document_added', 'guest.project_added']
/** "Open the organisation": its first page, which is the one that the inbox names. */
const FIRST_PAGE = ['org.suspended', 'privacy.breach_notice']
const types = NOTIFICATION_TYPES_PUBLIC.filter((info) => !isEmailOnly(info)).map(({ type }) => type)

describe('where an email leads', () => {
  test.each(types.filter((type) => !GUESTS_ONLY.includes(type) && !FIRST_PAGE.includes(type)))('%s: to the page of its row in the inbox', (type) => {
    expect(inEmail(type)).toBe(linkFor(row(type), ORG)!)
  })

  test.each(['specs.work_item.assigned', 'specs.work_item.unassigned', 'specs.work_item.blocked', 'specs.work_item.taken_back', 'specs.test_case.assigned'])('%s of several at once: to the same list', (type) => {
    const payload = { ...SAMPLE_PAYLOADS[type]!, more: 13 }
    const href = linkFor(item(1, { type, payload }), ORG)!
    expect(inEmail(type, false, payload)).toBe(href)
    expect(matchSpecsRoute(href.split('?')[0]!.slice('/o/acme/specs/'.length)).page).not.toBe('notFound')
  })

  test.each(types.filter((type) => notificationTypeSpec(type).guests !== undefined || GUESTS_ONLY.includes(type)))('%s: the same for a guest', (type) => {
    expect(inEmail(type, true)).toBe(guestNotificationLink(row(type), ORG))
  })

  test('to a page that there is', () => {
    const away = types.flatMap((type) => {
      const href = inEmail(type)
      if (!href) return [`${type}: no link`]
      const [path] = href.split(/[?#]/, 1) as [string]
      return pageExists(path) && (!path.startsWith('/o/acme/specs/') || matchSpecsRoute(path.slice('/o/acme/specs/'.length)).page !== 'notFound') ? [] : [`${type}: ${href}`]
    })
    expect(away).toEqual([])
  })
})
