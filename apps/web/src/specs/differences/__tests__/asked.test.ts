/** DFT-5: who is asked about a difference and why, as the page says it to whom. */
import { describe, expect, test } from 'bun:test'
import type { Difference } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { formatDate, formatDateTime } from '../../../format'
import { askedTooWords, firstWords, givenWords, isGiven, nextWords } from '../asked'
import { ADAM, askedToo, code, design, difference, EDDIE, OLIVIA, requirement, responsible, VICTOR } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const me = OLIVIA.userId
const AT = '2026-12-03T10:00:00.000Z'
const DAY = formatDate(AT)
const page = requirement().document!

describe('who is asked first, and why', () => {
  const first = (o: Partial<NonNullable<Difference['responsible']>>, reader: string | null = null, d: Partial<Difference> = {}) => firstWords(difference({ responsible: responsible(o), ...d }), reader, t)

  test('each reason, to the person and to the others', () => {
    const both = (o: Partial<NonNullable<Difference['responsible']>>) => [first(o, me), first(o)]
    expect(both({ why: 'agreed', document: page, at: AT })).toEqual([`You are asked first, because you agreed to the requirement on ${DAY}.`, `Olivia Owner is asked first, because they agreed to the requirement on ${DAY}.`])
    expect(both({ why: 'wrote', document: page, at: AT })).toEqual([`You are asked first, because you wrote the requirement on ${DAY}.`, `Olivia Owner is asked first, because they wrote the requirement on ${DAY}.`])
    expect(both({ why: 'wrote', document: page })).toEqual(['You are asked first, because you wrote the requirement.', 'Olivia Owner is asked first, because they wrote the requirement.'])
    expect(both({ why: 'looks_after', document: page, at: AT })).toEqual(['You are asked first, because you look after “Saved basket”.', 'Olivia Owner is asked first, because they look after “Saved basket”.'])
    expect(both({ why: 'drift_settings' })).toEqual(['You are asked first, because the drift checks of this project run in your name.', 'Olivia Owner is asked first, because the drift checks of this project run in their name.'])
  })

  test('of two requirements it says which one', () => {
    const other = requirement({ position: 2, says: '30 days', value: '30 days', anchor: '1.1', document: { ...page, id: design().document!.id, specTitle: 'Guest basket' } })
    expect(first({ why: 'agreed', document: other.document, at: AT }, me, { places: [requirement(), other] })).toBe(`You are asked first, because you agreed to the requirement Guest basket, 1.1 on ${DAY}.`)
  })

  test('the reason is left out when the reader may not see the page, or it is no side any more', () => {
    expect(first({ why: 'agreed', document: null, at: AT }, me)).toBe('You look after it.')
    expect(first({ why: 'agreed', document: page, at: AT }, null, { places: [design(), code()] })).toBe('Olivia Owner looks after it.')
    // of the release before this one
    expect(first({ why: null }, me)).toBe('You look after it.')
    expect(first({ why: 'person', at: null })).toBe('Olivia Owner looks after it.')
  })

  test('nobody is asked first before the merge, nor when somebody else was asked', () => {
    expect(first({ why: 'agreed', document: page, at: AT }, me, { beforeMerge: true, waits: false })).toBe('You look after it.')
    expect(first({ why: 'agreed', document: page, at: AT }, null, { state: 'asked', asked: { person: EDDIE, by: OLIVIA, at: AT, words: null } })).toBe('Olivia Owner looks after it.')
  })

  test('nobody, somebody whose account is gone, and the Admins in their place', () => {
    expect(firstWords(difference({ responsible: null }), me, t)).toBe('Nobody looks after it yet.')
    expect(first({ userId: null, name: null })).toBe('The person who looked after it is no longer here.')
    const d = difference({ responsible: null, askedToo: [askedToo(ADAM, 'admin'), askedToo(OLIVIA, 'admin')] })
    expect(firstWords(d, me, t)).toBeNull()
    expect(askedTooWords(d, me, t)).toEqual(['Nobody looks after it, so the Owners and Admins of the project are asked: you and Adam Admin.'])
    // in a personal space these are its only member
    expect(askedTooWords(d, me, (key, values) => t(key, { ...values, context: 'personalSpace' }))).toEqual(['Nobody looks after it, so you are asked.'])
  })
})

describe('given by somebody', () => {
  const given = (o: Partial<NonNullable<Difference['responsible']>>) => difference({ responsible: responsible({ ...EDDIE, why: 'person', at: AT, by: OLIVIA, ...o }) })
  const when = formatDateTime(AT)

  test('who gave it to whom, to each of them and to the others', () => {
    expect(givenWords(given({}), OLIVIA.userId, t)).toBe(`You asked Eddie Editor instead (${when}).`)
    expect(givenWords(given({}), EDDIE.userId, t)).toBe(`Olivia Owner asked you instead (${when}).`)
    expect(givenWords(given({}), VICTOR.userId, t)).toBe(`Olivia Owner asked Eddie Editor instead (${when}).`)
    expect(givenWords(given({ by: EDDIE }), EDDIE.userId, t)).toBe(`You took it (${when}).`)
    expect(givenWords(given({ by: EDDIE }), null, t)).toBe(`Eddie Editor took it (${when}).`)
    // whoever did it has no account any more
    expect(givenWords(given({ by: null }), EDDIE.userId, t)).toBe(`You were asked instead (${when}).`)
    expect(givenWords(given({ by: { userId: null, name: null } }), null, t)).toBe(`Eddie Editor was asked instead (${when}).`)
  })

  test('only while it waits for them, and then no second sentence says who it is', () => {
    expect(isGiven(given({}))).toBe(true)
    expect(firstWords(given({}), null, t)).toBeNull()
    expect(isGiven({ ...given({}), state: 'asked' })).toBe(false)
    expect(isGiven({ ...given({}), state: 'code_wrong' })).toBe(false)
    expect(isGiven(given({ name: null, userId: null }))).toBe(false)
    expect(isGiven(difference())).toBe(false)
  })
})

describe('asked too, because nobody answered', () => {
  const words = (o: Partial<Difference>, reader: string | null = null) => askedTooWords(difference(o), reader, t)
  const WHEN = formatDate('2026-12-23T16:40:00.000Z')

  test('the next one, and a deputy', () => {
    expect(words({ askedToo: [askedToo(ADAM, 'next')] })).toEqual([`Nobody answered, so Adam Admin is asked too since ${WHEN}.`])
    expect(words({ askedToo: [askedToo(ADAM, 'next')] }, ADAM.userId)).toEqual([`Nobody answered, so you are asked too since ${WHEN}.`])
    expect(words({ askedToo: [askedToo(ADAM, 'deputy')] })).toEqual([`Nobody answered, so Adam Admin is asked too since ${WHEN}, as the deputy of Olivia Owner.`])
    expect(words({ askedToo: [askedToo(ADAM, 'deputy')] }, OLIVIA.userId)).toEqual([`Nobody answered, so Adam Admin is asked too since ${WHEN}, as your deputy.`])
    expect(words({ askedToo: [askedToo(ADAM, 'deputy')] }, ADAM.userId)).toEqual([`Nobody answered, so you are asked too since ${WHEN}, as the deputy of Olivia Owner.`])
    // the deputy of whom somebody asked
    expect(words({ state: 'asked', asked: { person: VICTOR, by: OLIVIA, at: AT, words: null }, askedToo: [askedToo(ADAM, 'deputy')] })).toEqual([`Nobody answered, so Adam Admin is asked too since ${WHEN}, as the deputy of Victor Viewer.`])
  })

  test('then the Admins, the reader first and never more than a few names', () => {
    const many = Array.from({ length: 7 }, (_, i) => askedToo({ userId: `00000000-0000-4000-8000-0000000000${20 + i}`, name: `Admin ${i + 1}` }, 'admin'))
    expect(words({ askedToo: [askedToo(EDDIE, 'next'), askedToo(ADAM, 'admin')] })).toEqual([`Nobody answered, so Eddie Editor is asked too since ${WHEN}.`, `Nobody answered, so the Owners and Admins of the project are asked too since ${WHEN}: Adam Admin.`])
    expect(words({ askedToo: many })).toEqual([`Nobody answered, so the Owners and Admins of the project are asked too since ${WHEN}: Admin 1, Admin 2, Admin 3, and 4 more.`])
    expect(words({ askedToo: many.slice(0, 4) })[0]).toEndWith(': Admin 1, Admin 2, Admin 3, and Admin 4.')
    expect(words({ askedToo: many }, many[6]!.person.userId)[0]).toEndWith(': you, Admin 1, Admin 2, and 4 more.')
    expect(words({ askedToo: [askedToo({ userId: ADAM.userId, name: null }, 'admin')] })[0]).toEndWith(': Unnamed member.')
    expect(words({})).toEqual([])
  })
})

describe('who comes next', () => {
  const next = (person: typeof ADAM | null, afterDays: number, reader: string | null = null) => nextWords(difference({ next: { person, afterDays, at: AT } }), reader, t)

  test('as the target picture has it, and to the person themselves, for one day, and for the Admins', () => {
    expect(next(ADAM, 3)).toBe('After 3 working days without an answer, Adam Admin is asked too.')
    expect(next(ADAM, 1)).toBe('After 1 working day without an answer, Adam Admin is asked too.')
    expect(next(ADAM, 3, ADAM.userId)).toBe('After 3 working days without an answer, you are asked too.')
    expect(next(null, 7)).toBe('After 7 working days without an answer, the Owners and Admins of the project are asked too.')
    expect(nextWords(difference(), null, t)).toBeNull()
  })
})
