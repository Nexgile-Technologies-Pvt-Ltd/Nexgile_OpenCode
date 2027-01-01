/** SHW-4: what the panel "Share this chat" says and does. The panel itself, with a workspace behind it, is in apps/web/e2e/shared-chats.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import i18next from 'i18next'
import { NOTHING_HIDDEN, SHARED_CHAT_LIMITS, type SharedChatHides, type SharedChatLookItem } from '@nexgile/platform-client'
import { PERSONAL_DATA_KINDS } from '@nexgile/shared/personal-data'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { dayField, endDays, firstPerson, fromHere, isAskable, isLeavingOut, kindWords, readingWords, rowsOf, untilOf, withAll, withItem } from '../panel-model'

const i18n = i18next.createInstance()
await i18n.init({ lng: 'en', keySeparator: false, resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
const t = i18n.t

const item = (id: string, more: Partial<SharedChatLookItem> = {}): SharedChatLookItem => ({ id, kind: 'message', label: id, files: [], secrets: 0, found: null, isShown: true, ...more })
const personal = { why: 'personal_data' as const, kinds: ['email'], isLocked: false }
const ITEMS = [item('a'), item('b'), item('c', { found: personal, isShown: false }), item('d'), item('e', { found: { ...personal, kinds: [], isLocked: true }, isShown: false }), item('f')]
const hides = (more: Partial<SharedChatHides>): SharedChatHides => ({ ...NOTHING_HIDDEN, ...more })
/** `lookedWith`: what was left out when the workspace said what is in the chat. */
const whys = (by: SharedChatHides, lookedWith = NOTHING_HIDDEN, items = ITEMS) => rowsOf(items, by, lookedWith).map(({ whyNot }) => whyNot)

describe('what leaves the workspace', () => {
  test('why somebody does not get a message or a step', () => {
    expect(whys(NOTHING_HIDDEN)).toEqual([null, null, 'found', null, 'locked', null])
    expect(whys(hides({ until: 'b', steps: ['d'], shown: ['c'] }))).toEqual(['before', 'before', null, 'chosen', 'locked', null])
    // a rule stays in the way of whoever looked at it
    expect(whys(hides({ shown: ['c', 'e'] }))).toEqual([null, null, null, null, 'locked', null])
    // an id that is not in the chat any more leaves out nothing
    expect(whys(hides({ until: 'gone', steps: ['gone'] }))).toEqual([null, null, 'found', null, 'locked', null])
  })

  test('what the workspace left out with the step around it stays out until the next look', () => {
    const items = [item('task', { kind: 'step', isShown: false }), item('inside', { kind: 'step', isShown: false }), item('after')]
    const chosen = hides({ steps: ['task'] })
    expect(whys(chosen, chosen, items)).toEqual(['chosen', 'inside', null])
    // the switch of the step itself answers at once
    expect(whys(NOTHING_HIDDEN, chosen, items)).toEqual([null, 'inside', null])
    // one that was left out by itself comes back with its own switch
    const both = hides({ steps: ['task', 'inside'] })
    expect(whys(chosen, both, items)).toEqual(['chosen', null, null])
  })

  test('one less, and back again', () => {
    const less = withItem(ITEMS, NOTHING_HIDDEN, 'b', false)!
    expect(less).toEqual(hides({ steps: ['b'] }))
    expect(withItem(ITEMS, less, 'b', false)).toEqual(less)
    expect(withItem(ITEMS, less, 'b', true)).toEqual(NOTHING_HIDDEN)
    expect(withItem(ITEMS, NOTHING_HIDDEN, 'gone', false)).toBeNull()
  })

  test('what may hold personal data is let through one by one, and what a rule keeps back never', () => {
    const through = withItem(ITEMS, NOTHING_HIDDEN, 'c', true)!
    expect(through).toEqual(hides({ shown: ['c'] }))
    expect(withItem(ITEMS, through, 'c', false)).toEqual(hides({ steps: ['c'] }))
    expect([withItem(ITEMS, NOTHING_HIDDEN, 'e', true), withItem(ITEMS, NOTHING_HIDDEN, 'e', false)]).toEqual([null, null])
  })

  test('one out of what was left out: nothing else comes with it', () => {
    const from = hides({ until: 'd' })
    const one = withItem(ITEMS, from, 'b', true)!
    expect(one).toEqual(hides({ until: 'a', steps: ['c', 'd'] }))
    expect(whys(one)).toEqual(['before', null, 'chosen', 'chosen', 'locked', null])
    const first = withItem(ITEMS, from, 'a', true)!
    expect(first).toEqual(hides({ until: null, steps: ['b', 'c', 'd'] }))
    // it is before the place already
    expect(withItem(ITEMS, from, 'b', false)).toEqual(from)
    // with personal data in it: looked at, by the same press
    expect(withItem(ITEMS, from, 'c', true)).toEqual(hides({ until: 'b', steps: ['d'], shown: ['c'] }))
  })

  test('everything, only what comes from now on, and from one place on: what was left out by name stays out', () => {
    const chosen = hides({ steps: ['b'], files: true })
    const off = withAll(ITEMS, chosen, false)
    expect(off).toEqual({ ...chosen, until: 'f' })
    expect(whys(off).filter((why) => why === null)).toEqual([])
    expect(withAll(ITEMS, off, true)).toEqual(chosen)
    expect(withAll([], NOTHING_HIDDEN, false)).toEqual(NOTHING_HIDDEN)
    expect(fromHere(ITEMS, chosen, 'd')).toEqual({ ...chosen, until: 'c' })
    expect(fromHere(ITEMS, chosen, 'b')).toEqual({ ...chosen, until: 'a', steps: [] })
    expect(fromHere(ITEMS, off, 'a')).toEqual(chosen)
  })

  test('at most so many one by one: the choice is refused instead of sharing more than somebody meant', () => {
    const many = Array.from({ length: SHARED_CHAT_LIMITS.chosen + 5 }, (_, i) => item(`m${i}`))
    const from = hides({ until: many.at(-1)!.id })
    expect(withItem(many, from, 'm0', true)).toBeNull()
    expect(withItem(many, from, 'm4', true)!.steps.length).toBe(SHARED_CHAT_LIMITS.chosen)
    expect(withItem(many, hides({ steps: many.slice(0, SHARED_CHAT_LIMITS.chosen).map(({ id }) => id) }), many.at(-1)!.id, false)).toBeNull()
  })

  test('whoever can write asks the agent about it: said when something is left out, and somebody can write', () => {
    const look = { title: '', items: ITEMS.slice(0, 2), files: ['a.ts'], pictures: 0, films: 0, creations: 0, secrets: 0 }
    const rows = (by: SharedChatHides) => rowsOf(look.items, by, by)
    expect(isLeavingOut(rows(NOTHING_HIDDEN), NOTHING_HIDDEN, look)).toBe(false)
    expect(isLeavingOut(rows(hides({ steps: ['a'] })), hides({ steps: ['a'] }), look)).toBe(true)
    expect(isLeavingOut(rows(hides({ files: true })), hides({ files: true }), look)).toBe(true)
    expect(isLeavingOut(rows(hides({ files: true })), hides({ files: true }), { ...look, files: [] })).toBe(false)
    expect([isAskable(null, null), isAskable(null, 'read'), isAskable(null, 'write')]).toEqual([false, false, true])
  })
})

describe('until when', () => {
  const NOW = new Date(2027, 0, 7, 15, 30)
  const local = (iso: string | null | undefined) => (iso ? new Date(iso).toString() : iso)
  test('the end of the day in the time of whoever shares', () => {
    expect(untilOf('none', '2027-01-09', NOW)).toBeNull()
    expect(local(untilOf('week', '', NOW))).toBe(new Date(2027, 0, 14, 23, 59, 59).toString())
    expect(local(untilOf('month', '', NOW))).toBe(new Date(2027, 1, 6, 23, 59, 59).toString())
    // today still counts: it ends tonight
    expect(local(untilOf('day', '2027-01-07', NOW))).toBe(new Date(2027, 0, 7, 23, 59, 59).toString())
  })
  test('a day that is over, one too far away, and what is no day', () => {
    const { min, max } = endDays(NOW)
    expect([min, max]).toEqual(['2027-01-07', dayField(new Date(2027, 0, 7 + 365))])
    for (const day of ['2027-01-06', '2029-01-01', '', 'soon', '20270109', '+12027-01-09']) expect(untilOf('day', day, NOW)).toBeUndefined()
    // the platform takes the last day that the field offers
    expect(Date.parse(untilOf('day', max, NOW)!) - NOW.getTime()).toBeLessThanOrEqual(SHARED_CHAT_LIMITS.days * 86_400_000)
  })
})

describe('words', () => {
  test('who reads along: one with the time, one since another day, several by name', () => {
    const NOW = new Date(2027, 0, 7, 15, 30)
    const reader = (name: string | null, at = new Date(2027, 0, 7, 10, 12)) => ({ userId: String(name), name, since: at.toISOString() })
    expect(readingWords([], 'en-GB', t, NOW)).toBeNull()
    expect(readingWords([reader('Victor Viewer')], 'en-GB', t, NOW)).toBe('Victor Viewer reads along since 10:12')
    expect(readingWords([reader('Victor Viewer', new Date(2027, 0, 6, 23, 5))], 'en-GB', t, NOW)).toBe('Victor Viewer reads along since 6 January, 23:05')
    expect(readingWords([reader(null)], 'en-GB', t, NOW)).toBe('Somebody without a name reads along since 10:12')
    expect(readingWords(['A', 'B'].map((n) => reader(n)), 'en-GB', t, NOW)).toBe('A and B read along')
    expect(readingWords(['A', 'B', 'C', 'D', 'E'].map((n) => reader(n)), 'en-GB', t, NOW)).toBe('A, B, C and 2 more read along')
  })
  test('every kind of personal data has a word, and one of tomorrow says nothing wrong', () => {
    for (const kind of PERSONAL_DATA_KINDS) expect(kindWords([kind], 'en', t)).toMatch(/^[A-Za-z ]+$/)
    expect(kindWords(['email', 'person_name', 'toString', 'dna'], 'en', t)).toBe('email addresses and names')
    expect(kindWords([], 'en', t)).toBe('')
  })
  test('whose page it is: the first person by name, and nobody for groups', () => {
    const [victor, group, nameless] = [{ to: { userId: 'u' }, name: 'Victor Viewer' }, { to: { groupId: 'g' }, name: 'Support' }, { to: { userId: 'x' }, name: null }]
    expect([firstPerson([group, nameless, victor]), firstPerson([group]), firstPerson([])]).toEqual(['Victor Viewer', null, null])
  })
})
