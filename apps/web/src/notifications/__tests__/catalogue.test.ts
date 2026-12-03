/**
 * WEB-15 step 2: the web app reads PLT-12's public catalogue only. Every type has its title and description keys in
 * en.json, every key the pages build at run time exists, the email-only type has no in-app switch, and the subject
 * shown under a title is a short text of the payload.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_TOKEN_SCOPES, NOTIFICATION_TYPES_PUBLIC } from '@nexgile/platform-client'
import { descriptionKeyOf, isEmailOnly, NOTIFICATION_CATEGORIES, notificationTypeInfo, subjectOf, titleKeyOf } from '../catalogue'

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

  test('invitation.received and org.deletion_scheduled (OPS-07) are the email-only types; mandatory types are read from the catalogue', () => {
    expect(NOTIFICATION_TYPES_PUBLIC.filter(isEmailOnly).map(info => info.type)).toEqual(['invitation.received', 'org.deletion_scheduled'])
    expect(notificationTypeInfo('api_token.expiring')?.mandatory).toBe(true)
    expect(notificationTypeInfo('nope')).toBeUndefined()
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
