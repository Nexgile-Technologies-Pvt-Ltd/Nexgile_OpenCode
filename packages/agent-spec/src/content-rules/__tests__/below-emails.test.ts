import { describe, expect, test } from 'bun:test'
import {
  addRules, BELOW_EMAILS_LIMITS, belowEmailsOf, belowIn, changesOfRules, isExceptBelow, isSameBelowText, joinBelowEmails, looserBelowEmails, OrganizationRulesSchema, standsThere, tidyBelow, whyNotBelow, writtenBelow,
} from '../index.ts'
import { PackageContentRulesSchema } from '../../schema/index.ts'

const GERMAN = 'Example GmbH\nSitz der Gesellschaft: Musterstadt\nRegistergericht: Amtsgericht Musterstadt, HRB 12345\nGeschäftsführung: Erika Beispiel'
const ENGLISH = 'Example GmbH\nRegistered office: Musterstadt, Germany\nCommercial register: Amtsgericht Musterstadt, HRB 12345\nManaging director: Erika Beispiel'
const read = (belowEmails: unknown) => OrganizationRulesSchema.safeParse({ content: { belowEmails } })
const wrongOf = (belowEmails: unknown): string[] => read(belowEmails).error?.issues.map(({ path, message }) => `${path.slice(2).join('.')} ${message}`) ?? []

describe('the rule', () => {
  test('one text for everybody, or one for each language with one for all others', () => {
    for (const right of [{ text: GERMAN }, { text: { any: ENGLISH } }, { text: { de: GERMAN, any: ENGLISH }, except: ['acme.com', 'Team@Partner.example'] }, { text: `\n\n${GERMAN}\r\n\r\n` }]) expect([right, read(right).success]).toEqual([right, true])
    expect(belowEmailsOf({ text: GERMAN })).toEqual({ text: { any: GERMAN }, except: [] })
    expect(belowEmailsOf({ text: { de: `${GERMAN}  \r\n`, any: ENGLISH }, except: [' ACME.com'] })).toEqual({ text: { de: GERMAN, any: ENGLISH }, except: ['acme.com'] })
    expect(writtenBelow(belowEmailsOf({ text: GERMAN, except: ['acme.com'] }))).toEqual({ text: { any: GERMAN }, except: ['acme.com'] })
    expect(writtenBelow(belowEmailsOf({ text: GERMAN }))).toEqual({ text: { any: GERMAN } })
  })

  test('what is none is refused, and the words say why', () => {
    expect(wrongOf({})[0]).toStartWith('text ')
    expect(wrongOf({ text: { de: GERMAN } })).toEqual(['text needs "any": what stands below an email in every other language'])
    expect(wrongOf({ text: { any: 'Example' } })).toEqual(['text.any has fewer than 10 letters and digits: it says which company writes'])
    expect(wrongOf({ text: '-------------------------' })).toEqual(['text.any has fewer than 10 letters and digits: it says which company writes'])
    expect(wrongOf({ text: 'a'.repeat(2_001) })).toEqual(['text.any has more than 2,000 characters'])
    expect(wrongOf({ text: 'a line\n'.repeat(31) })).toEqual(['text.any has more than 30 lines'])
    expect(wrongOf({ text: `${GERMAN}\u202E` })).toEqual(['text.any has a sign that nobody sees'])
    expect(wrongOf({ text: { any: GERMAN, german: GERMAN } }).length).toBeGreaterThan(0)
    expect(wrongOf({ text: GERMAN, except: ['+49 30 1234567'] })).toEqual(['except.0 is no domain such as "acme.com" and no email address'])
    expect(wrongOf({ text: GERMAN, except: ['acme.com', 'ACME.com'] })).toEqual(['except has the same one twice'])
    expect(read({ text: GERMAN, below: 'text' }).success).toBe(false)
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, at) => [`a${String.fromCharCode(97 + at)}`, GERMAN]))
    expect(wrongOf({ text: { ...many, any: GERMAN } })).toEqual(['text has more than 20 languages'])
  })

  test('a package has none: who writes is no matter of whoever builds an agent', () => {
    expect(PackageContentRulesSchema.safeParse({ belowEmails: { text: GERMAN } }).error?.issues).toContainEqual(expect.objectContaining({ code: 'unrecognized_keys', keys: ['belowEmails'] }))
  })

  test('the page asks the same question as the schema', () => {
    expect([GERMAN, 'Example', '', 'a'.repeat(2_001), 'a line\n'.repeat(31), `${GERMAN}\u200B`, `${GERMAN}\n\n\n\nTel. 030`].map(whyNotBelow)).toEqual([null, 'short', 'short', 'long', 'lines', 'signs', null])
    expect(tidyBelow('\n\nExample GmbH  \r\n\r\n\r\n\r\nMusterstadt\n\n')).toBe('Example GmbH\n\nMusterstadt')
    expect(['acme.com', 'eva@acme.com', '+49 30 1234567', 'acme', ''].map(isExceptBelow)).toEqual([true, true, false, false, false])
    expect(BELOW_EMAILS_LIMITS.except).toBe(100)
  })
})

describe('the organisation and an area', () => {
  const [all, own] = [belowEmailsOf({ text: { de: GERMAN, any: ENGLISH }, except: ['acme.com', 'eva@weber.example'] }), belowEmailsOf({ text: 'Example Services Ltd, registered in England, no. 01234567', except: ['acme.com', 'else.example'] })]
  test('the words of the area stand there, and only whom both leave out gets none', () => {
    expect(joinBelowEmails(all, own)).toEqual({ text: own.text, except: ['acme.com'] })
    expect([joinBelowEmails(all, null), joinBelowEmails(null, own), joinBelowEmails(null, null)]).toEqual([all, own, null])
  })

  test('other words are no less, no words and more people without them are', () => {
    expect([looserBelowEmails(null, all), looserBelowEmails(all, null), looserBelowEmails(all, all), looserBelowEmails(all, { ...own, except: [] }), looserBelowEmails(all, own)]).toEqual([[], ['all'], [], [], ['except']])
    expect([isSameBelowText(all, { ...all, except: [] }), isSameBelowText(all, own), isSameBelowText(all, belowEmailsOf({ text: ENGLISH }))]).toEqual([true, false, false])
  })

  test('a ready set does not write over it, and a change is told for each language', () => {
    expect(addRules({ content: { belowEmails: { text: GERMAN } } }, { content: { belowEmails: { text: ENGLISH } } }).content).toEqual({ belowEmails: { text: GERMAN } })
    expect([addRules({}, { content: { belowEmails: { text: ENGLISH } } }).content, addRules({ content: { belowEmails: { text: GERMAN } } }, {}).content]).toEqual([{ belowEmails: { text: ENGLISH } }, { belowEmails: { text: GERMAN } }])
    expect(changesOfRules({}, { content: { belowEmails: { text: GERMAN } } })).toEqual([{ part: 'below_emails', what: 'any', before: null, after: GERMAN }])
    expect(changesOfRules({ content: { belowEmails: { text: { any: ENGLISH, fr: GERMAN } } } }, { content: { belowEmails: { text: { any: `${ENGLISH}\n`, de: GERMAN }, except: ['acme.com'] } } })).toEqual([
      { part: 'below_emails', what: 'fr', before: GERMAN, after: null }, { part: 'below_emails', what: 'de', before: null, after: GERMAN }, { part: 'below_emails_except', before: null, after: null, added: 1, removed: 0 },
    ])
  })
})

describe('a letter', () => {
  const rule = belowEmailsOf({ text: { de: GERMAN, any: ENGLISH } })
  test('gets the words in its language, and else those for all others', () => {
    expect(['de', 'en', 'pl', null, 'constructor'].map((language) => belowIn(rule, language))).toEqual([GERMAN, ENGLISH, ENGLISH, ENGLISH, ENGLISH])
  })

  test('that has them already gets them once, also with other lines and signs', () => {
    expect(standsThere(GERMAN, `Guten Tag,\n\nIhre Lampe kommt morgen.\n\n${GERMAN}`)).toBe(true)
    expect(standsThere(GERMAN, `Ihre Lampe kommt morgen.\n\n${GERMAN.replaceAll('\n', ' · ')}`)).toBe(true)
    expect(standsThere(GERMAN, 'Ihre Lampe kommt morgen.\n\nExample GmbH, Musterstadt')).toBe(false)
  })
})
