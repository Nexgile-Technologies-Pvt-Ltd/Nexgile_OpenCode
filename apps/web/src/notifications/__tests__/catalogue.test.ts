/**
 * WEB-15 step 2: the web app reads PLT-12's public catalogue only. Every type has its title and description keys in
 * en.json, every key the pages build at run time exists, the email-only type has no in-app switch, and the subject
 * shown under a title is a short text of the payload.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_TOKEN_SCOPES, NOTIFICATION_TYPES_PUBLIC, RECOVERY_PAUSES } from '@nexgile/platform-client'
import { descriptionKeyOf, detailOf, isEmailOnly, NEVER_IN_A_PERSONAL_SPACE, NOTIFICATION_CATEGORIES, notificationTypeInfo, subjectOf, titleKeyOf, typesListedFor } from '../catalogue'

const en = JSON.parse(readFileSync(join(import.meta.dir, '../../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>

describe('the catalogue and its words', () => {
  test('every type has web.notifications.types.<type>.title and .description', () => {
    expect(NOTIFICATION_TYPES_PUBLIC.length).toBeGreaterThan(0)
    for (const info of NOTIFICATION_TYPES_PUBLIC) {
      expect(info.titleKey).toBe(`web.notifications.types.${info.type}.title`)
      expect(en[titleKeyOf(info.type)]).toBeString()
      expect(en[descriptionKeyOf(info.type)]).toBeString()
    }
    expect(en[titleKeyOf('brand.new_type')]).toBe(en['web.notifications.unknownType']!)
  })

  test('every category the catalogue uses is shown, in order, with its caption', () => {
    for (const info of NOTIFICATION_TYPES_PUBLIC) expect(NOTIFICATION_CATEGORIES).toContain(info.category)
    for (const category of NOTIFICATION_CATEGORIES) expect(en[`web.notifications.categories.${category}`]).toBeString()
  })

  test('the keys built at run time exist: unsubscribe questions and token scope areas', () => {
    for (const scope of ['type', 'digest', 'all']) for (const suffix of ['', 'NoOrg']) expect(en[`web.notifications.unsubscribe.question.${scope}${suffix}`]).toBeString()
    for (const info of API_TOKEN_SCOPES) {
      expect(en[`web.apiTokens.areas.${info.area}`]).toBeString()
      expect(en[info.descriptionKey]).toBeString()
    }
  })

  test('invitation.received, guest.invitation_received (SGN-2), guest.questions (SCP-6) and org.deletion_scheduled (OPS-07) are the email-only types; mandatory types are read from the catalogue', () => {
    expect(NOTIFICATION_TYPES_PUBLIC.filter(isEmailOnly).map(info => info.type)).toEqual(['invitation.received', 'guest.invitation_received', 'guest.questions', 'org.deletion_scheduled'])
    expect(notificationTypeInfo('api_token.expiring')?.mandatory).toBe(true)
    expect(notificationTypeInfo('nope')).toBeUndefined()
  })

  test('ADR 0014: a personal space is not listed the types it is never sent, and what it is listed reads right there', () => {
    for (const type of NEVER_IN_A_PERSONAL_SPACE) expect({ type, known: notificationTypeInfo(type) !== undefined }).toEqual({ type, known: true })
    expect(typesListedFor(NOTIFICATION_TYPES_PUBLIC, { personal: false })).toHaveLength(NOTIFICATION_TYPES_PUBLIC.length)
    expect(typesListedFor(NOTIFICATION_TYPES_PUBLIC, undefined)).toHaveLength(NOTIFICATION_TYPES_PUBLIC.length)
    const listed = typesListedFor(NOTIFICATION_TYPES_PUBLIC, { personal: true })
    expect(listed).toHaveLength(NOTIFICATION_TYPES_PUBLIC.length - NEVER_IN_A_PERSONAL_SPACE.size)

    // An invitation is into an organisation by its nature, and it is all that is left of its category, whose
    // caption for a personal space says so.
    expect(listed.filter(info => info.category === 'organization').map(info => info.type)).toEqual(['invitation.received'])
    expect(en['web.notifications.categories.organization_personalSpace']).toBe('Invitations')

    // Every other listed type has a wording that does not speak of an organisation, as the page asks for it.
    const said = (key: string) => en[`${key}_personalSpace`] ?? en[key] ?? ''
    for (const info of listed) {
      if (info.type === 'invitation.received') continue
      for (const key of [info.titleKey, descriptionKeyOf(info.type)]) expect({ key, organisation: /organi[sz]ation/i.test(said(key)) }).toEqual({ key, organisation: false })
    }

    // And a type that is left out is one whose own words are an organisation's: none was given a personal wording.
    for (const type of NEVER_IN_A_PERSONAL_SPACE) {
      for (const key of [titleKeyOf(type), descriptionKeyOf(type)]) expect({ key, personal: `${key}_personalSpace` in en }).toEqual({ key, personal: false })
    }
  })
})

describe('subjectOf', () => {
  test('the first short string field, trimmed and cut at 200 characters', () => {
    expect(subjectOf({ title: '  Fix the build  ' })).toBe('Fix the build')
    expect(subjectOf({ workspaceName: 'Web' })).toBe('Web')
    expect(subjectOf({ title: '', name: 'CI' })).toBe('CI')
    expect(subjectOf({ title: 'x'.repeat(500) })!.length).toBe(200)
    expect(subjectOf({ count: 3 })).toBeNull()
    expect(subjectOf(null)).toBeNull()
    // Markup is kept as text; React and the Notification API never read it as HTML
    expect(subjectOf({ title: '<img src=x onerror=alert(1)>' })).toBe('<img src=x onerror=alert(1)>')
  })
})

describe('detailOf (SGN-8)', () => {
  const words = { somebody: 'somebody', locale: 'en' }
  const said = (type: string, payload: unknown) => detailOf({ type, payload }, words)

  test('why a request came: the person is its deputy', () => {
    expect(said('specs.review.requested', { title: 'Payments', standsInFor: ' Kim ' })).toEqual({ key: 'web.notifications.inbox.standsInFor', values: { name: 'Kim' } })
    expect(said('specs.open_point.due', { standsInFor: null })!.values).toEqual({ name: 'somebody' })
    for (const payload of [null, 'x', {}, { title: 'Payments' }]) expect(said('specs.review.requested', payload)).toBeNull()
  })

  test('what became of a deputy, with the other person and the days as they are written', () => {
    const payload = { kind: 'set', you: 'deputy', personName: 'Kim', deputyName: 'Dana', actorName: 'Olivia', from: '2027-01-05', until: '2027-01-25' }
    expect(said('specs.deputy.changed', payload)).toEqual({ key: 'web.notifications.email.specs.deputy.deputy.set.subject', values: { name: 'Kim', from: 'Jan 5, 2027', until: 'Jan 25, 2027' } })
    for (const you of ['deputy', 'person'] as const) {
      for (const kind of ['set', 'changed', 'ended']) {
        const detail = said('specs.deputy.changed', { ...payload, you, kind })!
        expect(detail.values.name).toBe(you === 'deputy' ? 'Kim' : 'Dana')
        expect(Object.hasOwn(en, detail.key)).toBe(true)
      }
    }
    // a newer server's words, or days that are none
    expect(said('specs.deputy.changed', { ...payload, kind: 'moved' })).toBeNull()
    expect(said('specs.deputy.changed', { ...payload, from: 'soon' })!.values.from).toBe('')
  })
})

describe('detailOf (RPO-7.3)', () => {
  const said = (type: string, payload: unknown) => detailOf({ type: `specs.recovery_run.${type}`, payload }, { somebody: 'somebody', locale: 'en' })

  test('what a long recovery run has, or waits for', () => {
    expect(said('areas_ready', { areas: 1, documents: 3, questions: 2, name: 'src/billing' })).toEqual({ key: 'web.notifications.inbox.recoveryReady', values: { count: 3, questions: 2 } })
    expect(said('budget_low', { spentUsd: 41.004, budgetUsd: 50 })).toEqual({ key: 'web.notifications.inbox.recoveryBudget', values: { spent: '$41.00', budget: '$50.00' } })
    expect(said('ended', { state: 'done', done: 4, failed: 0, documents: 2 })).toEqual({ key: 'web.notifications.inbox.recoveryEnded', values: { count: 2 } })
    expect(said('ended', { state: 'done', done: 4, failed: 0, documents: 0 })).toBeNull()
    for (const reason of RECOVERY_PAUSES) expect(Object.hasOwn(en, said('paused', { reason })!.key)).toBe(true)
  })

  test('a newer server, or a payload without what it needs, shows only the title', () => {
    for (const [type, payload] of [['paused', { reason: 'constructor' }], ['paused', {}], ['budget_low', { spentUsd: '4' }], ['areas_ready', {}], ['moved', { documents: 2 }]] as const) expect(said(type, payload)).toBeNull()
  })
})
