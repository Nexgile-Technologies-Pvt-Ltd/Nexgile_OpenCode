/** Days, numbers and sentences of the list of the members (SEE-5), with the real texts. */
import { beforeAll, describe, expect, test } from 'bun:test'
import i18n, { type TFunction } from 'i18next'
import { PEOPLE_COLUMNS, PEOPLE_DOES, PEOPLE_KEPT_WHY, PeopleQuery, type PersonLine } from '@nexgile/platform-client'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { changedWords, COLUMN_NAMES, dayWords, invitedWords, keptWords, leavesWords, looksAfterWords, nameOf, numberWords, rulesOf, ruleWords, tokenWords } from '../words'

let t: TFunction
beforeAll(async () => {
  const own = i18n.createInstance()
  await own.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
  t = own.t
})
const INVITATION = { id: 'i', email: 'lee@acme.test', role: 'editor', invitedBy: 'a', createdAt: '2026-12-02T10:00:00Z', expiresAt: '2026-12-09T10:00:00Z', expired: false } as unknown as NonNullable<PersonLine['invitation']>
const line = (over: Partial<PersonLine>): PersonLine => ({ id: 'x', member: null, invitation: null, invitedBy: null, signedIn: null, activeOn: null, numbers: {}, ...over })

test('a day is said as people say it', () => {
  expect(['2026-12-31', '2026-12-30', '2026-12-02'].map((day) => dayWords(day, '2026-12-31'))).toEqual(['today', 'yesterday', expect.stringMatching(/^(?:2 Dec|Dec 2)$/)])
  expect(dayWords('2025-12-31', '2026-12-31')).toContain('2025')
  expect(dayWords('2026-12-02', '2026-12-31')).not.toContain('2026')
  expect(dayWords('2025-12-31', '2026-01-01')).toBe('yesterday')
})
test('tokens are short from a hundred thousand on, and nothing is a dash', () => {
  expect([99_999, 100_000, 2_100_000].map(tokenWords)).toEqual(['99,999', '100K', '2.1M'])
  expect(numberWords(t, 'tries', {})).toBeNull()
  expect(numberWords(t, 'tries', { tries: 0 })).toBe('0')
  expect(numberWords(t, 'cost', { costUsd: '18.4' })).toBe('$18.40')
  expect(numberWords(t, 'looks_after', { looksAfter: { agents: 0, sources: 0, documents: 0 } })).toBe('–')
  expect(looksAfterWords(t, { agents: 1, sources: 2, documents: 0 })).toBe('1 agent, 2 sources')
})
test('who asked somebody in, and when', () => {
  expect(invitedWords(t, line({ invitation: INVITATION, invitedBy: { userId: 'a', name: 'Adam Admin' } }), '2026-12-31')).toMatch(/^invited by Adam Admin, .*2/)
  expect(invitedWords(t, line({ invitation: INVITATION }), '2026-12-31')).toMatch(/^invited, /)
  expect(invitedWords(t, line({ invitation: INVITATION, invitedBy: { userId: 'a', name: null } }), '2026-12-31')).toContain('Somebody who left')
  expect(nameOf(t, line({ invitation: INVITATION }))).toBe('lee@acme.test')
})

describe('every column', () => {
  test('stands under one heading of the choice, with a name and a sentence', () => {
    expect(COLUMN_NAMES.groups.flatMap(({ columns }) => columns).toSorted()).toEqual([...PEOPLE_COLUMNS].toSorted())
    for (const texts of Object.values(COLUMN_NAMES.words)) for (const key of texts) expect(en).toHaveProperty([key])
  })
  test('offers only filters that the route takes, each with words of its own', () => {
    const say = { daysSince: '2026-12-31', inviters: new Map(), roleLabel: (role: string) => role }
    for (const column of PEOPLE_COLUMNS) {
      const words = rulesOf(column).map((rule) => {
        expect(PeopleQuery.safeParse({ where: `${column}:${rule}` }).success).toBe(true)
        return ruleWords(t, { column, rule }, say)
      })
      expect(new Set(words).size).toBe(words.length)
      expect(words.filter((one) => one.includes('web.settings') || one.includes('{{'))).toEqual([])
    }
    expect(ruleWords(t, { column: 'active', rule: 'over90d' }, say)).toBe('More than 90 days ago, or never')
    expect(ruleWords(t, { column: 'cost', rule: '10+' }, say)).toBe('$10 or more')
  })
})

test('every reason and every change has its sentence', () => {
  for (const why of PEOPLE_KEPT_WHY) expect(keptWords(t, why)).not.toContain('web.settings')
  for (const does of PEOPLE_DOES) {
    for (const part of ['title', 'about', 'do_one', 'do_other', 'done_one', 'done_other']) expect(en).toHaveProperty([`web.settings.people.change.${does}.${part}`])
    expect(en).toHaveProperty([`web.settings.people.does.${does}`])
  }
  const people = [{ id: 'a', name: 'Ada', done: true, why: null }, { id: 'b', name: 'Bo', done: false, why: 'last_owner' as const }]
  expect(changedWords(t, 'take_out', { people, leaves: null })).toEqual(['1 person was taken out.', 'Bo stays as they are: they are the last owner'])
  expect(leavesWords(t, { agents: 0, sources: 0, documents: 0, tasks: 0 })).toBe('Taking them out: they look after nothing here.')
  expect(leavesWords(t, { agents: 4, sources: 1, documents: 0, tasks: 0 })).toBe('Taking them out: nobody looks after 4 agents and 1 source any more.')
})
