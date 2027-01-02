/** EVR-5: what the platform writes to people in their language: emails and messages on phones. */
import { describe, expect, it } from 'bun:test'
import type { AppLanguageCode } from '@nexgile/platform-client'
import GERMAN from '@nexgile/shared/i18n/locales/de.json'
import ENGLISH from '@nexgile/shared/i18n/locales/en.json'
import { signInCodeMessage } from '../../modules/identity/email-code-message.ts'
import type { NotificationType } from '../../notifications/catalogue.ts'
import { renderDigest, renderEmail } from '../../notifications/email/templates/index.ts'
import { inLanguage, type RenderContext } from '../../notifications/email/templates/layout.ts'
import { SAMPLE_ORG, SAMPLE_PAYLOADS, SAMPLE_PUBLIC_URL } from '../../notifications/email/templates/samples.ts'
import { renderAccountDeleted } from '../../privacy/account-email.ts'
import { languageToWrite } from '../index.ts'
import { makeTranslator, translatorFor } from '../texts.ts'

const context = (language: AppLanguageCode, over: Partial<RenderContext> = {}): RenderContext => ({
  ...inLanguage(language), publicUrl: SAMPLE_PUBLIC_URL, orgName: SAMPLE_ORG.name, orgSlug: SAMPLE_ORG.slug, personal: false, detail: 'full',
  replyTo: null, preferencesPath: '/account/notifications', unsubscribeUrl: '/unsubscribe#t=1', unsubscribeAllUrl: '/unsubscribe#t=2', ...over,
})
const TYPES = Object.keys(SAMPLE_PAYLOADS) as NotificationType[]

/** The English texts, and whether they have a German one: a text that is new today stays English until the next translation (docs/translations.md). */
const TEXTS = Object.entries(ENGLISH as Record<string, string>).flatMap(([key, text]) => {
  if (!key.startsWith('web.notifications.') || text.length <= 12) return []
  const words = text.split(/\{\{.*?\}\}/)
  const german = (GERMAN as Record<string, string>)[key]
  return [{ looks: new RegExp(`^${words.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`), length: words.join('').length, isTranslated: german !== undefined && german !== text }]
})
/**
 * Of the texts that a line may be, the one with the most words of its own: "{{name}} … in {{orgName}}" fits many lines that are another text. Behind
 * the words of a button stands its address, which is no part of its text.
 */
const isTranslated = (line: string): boolean => TEXTS.filter(({ looks }) => looks.test(line.replace(/: https?:\/\/\S+$/, ''))).sort((a, b) => b.length - a.length)[0]?.isTranslated ?? false

describe('an email in another language', () => {
  it('is in German from the subject to the last line, for every kind of notification', () => {
    const english: string[] = []
    for (const type of TYPES) {
      const [de, en] = (['de', 'en'] as const).map((language) => renderEmail(type, SAMPLE_PAYLOADS[type], context(language))) as [ReturnType<typeof renderEmail>, ReturnType<typeof renderEmail>]
      expect(de.html, type).toContain('<html lang="de">')
      expect(en.html, type).toContain('<html lang="en">')
      expect(`${de.subject}${de.text}${de.html}`, type).not.toContain('{{')
      // the same links, in the same order
      const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href)
      expect(links(de.html), type).toEqual(links(en.html))
      const values = JSON.stringify(SAMPLE_PAYLOADS[type])
      for (const line of en.text.split('\n')) if (line.length > 12 && !/^(?:- |-- |\s*https?:)/.test(line) && de.text.split('\n').includes(line) && !values.includes(line) && isTranslated(line)) english.push(`${type}: ${line}`)
    }
    expect(english).toEqual([])
  })

  it('writes its dates and amounts as the language does, and the next English one as before', () => {
    const german = renderAccountDeleted({ requestedAt: new Date('2027-03-02T10:00:00Z'), hardDeleteAfter: new Date('2027-03-09T10:00:00Z') }, { publicUrl: SAMPLE_PUBLIC_URL, replyTo: null }, 'de')
    expect(german.text).toContain('2. März 2027 (UTC)')
    expect(renderAccountDeleted({ requestedAt: new Date('2027-03-02T10:00:00Z'), hardDeleteAfter: new Date('2027-03-09T10:00:00Z') }, { publicUrl: SAMPLE_PUBLIC_URL, replyTo: null }).text).toContain('2 March 2027 (UTC)')
    const guest = { ...SAMPLE_PAYLOADS['guest.invitation_received'], endsOn: '2027-03-12' }
    expect(renderEmail('guest.invitation_received', guest, context('ja')).text).toContain('2027年3月12日')
    expect(renderEmail('guest.invitation_received', guest, context('en')).text).toContain('12 March 2027')
  })

  it('gathers several in one, in the language of whoever reads it', () => {
    const digest = renderDigest(TYPES.slice(0, 3).map((type) => ({ type, data: SAMPLE_PAYLOADS[type] })), context('de'))
    expect(digest.subject).toBe('3 Aktualisierungen in Acme Robotics')
    expect(renderDigest([{ type: TYPES[0]!, data: SAMPLE_PAYLOADS[TYPES[0]!] }], context('de', { personal: true })).subject).toBe('1 Aktualisierung in deinem persönlichen Bereich')
  })

  it('with a code to sign in is in the language of the page, English without one', () => {
    const mail = (language?: AppLanguageCode) => signInCodeMessage({ to: 'ada@acme.test', code: '12345678', language, from: 'Nexgile <a@acme.test>', replyTo: null, publicUrl: SAMPLE_PUBLIC_URL, idempotencyKey: '1' })
    expect(mail('de').subject).toContain('1234 5678')
    expect(mail('de').subject).not.toBe(mail().subject)
    expect(mail().subject).toBe(mail('en').subject)
  })
})

describe('in which language somebody is written to', () => {
  const on = () => true
  const person = (language: string | null, browser_language: string | null = null) => ({ language, browser_language })
  it('is their own, then that of the organisation, then the browser\'s', () => {
    expect(languageToWrite(on, { orgId: 'a', userId: 'p' }, person('ja', 'fr'), 'de')).toBe('ja')
    expect(languageToWrite(on, { orgId: 'a', userId: 'p' }, person(null, 'fr'), 'de')).toBe('de')
    expect(languageToWrite(on, { orgId: 'a', userId: 'p' }, person(null, 'fr'))).toBe('fr')
    expect(languageToWrite(on, { orgId: 'a', userId: 'p' }, person(null))).toBe('en')
    // an address without an account
    expect(languageToWrite(on, { orgId: 'a' }, null, 'de')).toBe('de')
  })
  it('is English while the switch is off for them, and for a language that the app no longer has', () => {
    expect(languageToWrite(undefined, { orgId: 'a' }, person('ja'), 'de')).toBe('en')
    expect(languageToWrite(({ orgId }) => orgId === 'b', { orgId: 'a', userId: 'p' }, person('ja'), 'de')).toBe('en')
    expect(languageToWrite(on, { orgId: 'a' }, person('tlh', 'xx'))).toBe('en')
  })
})

describe('the texts of a language', () => {
  it('that do not fit their English ones are never written', () => {
    const t = makeTranslator('de', () => ({
      'web.notifications.email.layout.reason': 'Ohne den Namen',
      'web.notifications.email.digest.subject_other': '{{count}} Meldungen in {{orgName}}',
      'web.push.try.title': '<b>Probe</b>',
    }))
    expect(t('web.notifications.email.layout.reason', { orgName: 'Acme' })).toBe('You get this email because of your notification settings in Acme.')
    expect(t('web.notifications.email.digest.subject', { count: 3, orgName: 'Acme' })).toBe('3 Meldungen in Acme')
    // the wording of a personal space is missing in German, so it is English and not the one of an organisation
    expect(t('web.notifications.email.digest.subject', { count: 3, orgName: 'Acme', context: 'personalSpace' })).toBe('3 updates in your personal space')
    expect(t('web.push.try.title')).toBe(translatorFor('en')('web.push.try.title'))
  })
  it('are read once', () => { expect(translatorFor('de')).toBe(translatorFor('de')) })
})
