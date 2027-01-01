/** How much an entry counts today, in which order an agent gets entries, what an entry is by its words, and who may have it (REM-3, #2167). */
import { describe, expect, test } from 'bun:test'
import { chosenEntries, type Meanings } from '../choose.ts'
import { kindByWords, kindsHiddenFrom, kindsOfArea, kindsWithout, mayHave } from '../kinds.ts'
import { ENTRY_KINDS, type KindRule, NO_KIND_RULE, USUAL_KINDS } from '../owners.ts'
import { FADING, HALF_DAYS, IMPORTANCE, inOrder, type Weighable, weightOf, WORTH } from '../weight.ts'

const NOW = new Date('2026-12-31T09:00:00Z')
const ago = (days: number): Date => new Date(NOW.getTime() - days * 86_400_000)
const entry = (over: Partial<Weighable> = {}): Weighable => ({ kind: null, importance: null, fades: null, at: ago(0), person: null, saidAt: null, usedAt: null, ...over })
const rule = (over: Partial<KindRule>): KindRule => ({ ...NO_KIND_RULE, ...over })
const { weight: USUAL } = USUAL_KINDS
const today = (over: Partial<Weighable>, rules: Parameters<typeof weightOf>[1] = { ofKind: {}, weight: USUAL }, now = NOW): number => Number(weightOf(entry(over), rules, now).today.toFixed(4))

describe('the weight of an entry', () => {
  test('is the same for all where nobody has said anything, however old they are', () => {
    for (const days of [0, 1, 400, 4_000]) expect(weightOf(entry({ at: ago(days) }), { ofKind: {}, weight: USUAL }, NOW)).toEqual({ importance: 'usual', fades: 'never', by: 'area', since: ago(days), isRead: false, worth: 0.8, age: 1, today: 0.8 })
  })

  test('is half after the time in which it fades, a quarter after twice this time, and never nothing', () => {
    for (const fades of FADING) {
      if (fades === 'never') continue
      expect([fades, today({ fades, importance: 'high' }), today({ fades, importance: 'high', at: ago(HALF_DAYS[fades]) }), today({ fades, importance: 'high', at: ago(2 * HALF_DAYS[fades]) })]).toEqual([fades, 1, 0.5, 0.25])
      expect(weightOf(entry({ fades, at: ago(100 * 365) }), { ofKind: {}, weight: USUAL }, NOW).today).toBeGreaterThanOrEqual(0)
    }
    expect(HALF_DAYS.month < HALF_DAYS.quarter && HALF_DAYS.quarter < HALF_DAYS.year).toBe(true)
  })

  test('says how important an entry is', () => {
    expect(IMPORTANCE.map((importance) => today({ importance }))).toEqual([0.5, 0.8, 1])
    expect(WORTH.low < WORTH.usual && WORTH.usual < WORTH.high).toBe(true)
  })

  test('is what a person says for this entry, then what the area says for its kind, then what it says for all, each part by itself', () => {
    const rules = { ofKind: { agreement: rule({ importance: 'high' }), date: rule({ fades: 'month' }), contact: rule({ words: ['phone'] }) }, weight: { importance: 'low', fades: 'year', readingKeeps: false } } as const
    const said = (over: Partial<Weighable>) => { const { importance, fades, by } = weightOf(entry(over), rules, NOW); return [importance, fades, by] }
    expect(said({})).toEqual(['low', 'year', 'area'])
    expect(said({ kind: 'agreement' })).toEqual(['high', 'year', 'kind'])
    expect(said({ kind: 'date' })).toEqual(['low', 'month', 'kind'])
    expect(said({ kind: 'date', importance: 'usual' })).toEqual(['usual', 'month', 'person'])
    // a word that only a newer version of the Runtime knows counts as nothing said
    expect(said({ kind: 'date', importance: 'vital' as 'high', fades: 'decade' as 'year' })).toEqual(['low', 'month', 'kind'])
    expect(said({ kind: 'agreement', fades: 'never' })).toEqual(['high', 'never', 'person'])
    // a rule that says nothing about the weight, a kind without a rule, and one that the area does not have any more
    for (const kind of ['contact', 'person', 'gone']) expect(said({ kind })).toEqual(['low', 'year', 'area'])
  })

  test('counts from the day on which it is so, as the program says, and from the day on which a person has put it right', () => {
    const fading = { ofKind: {}, weight: { ...USUAL, importance: 'high', fades: 'month' } } as const
    expect(today({ at: ago(0), saidAt: ago(30) }, fading)).toBe(0.5)
    expect(today({ at: ago(0), saidAt: ago(30), person: 'mia' }, fading)).toBe(1)
    // a program can be ahead by the clock of its machine
    expect(today({ at: ago(0), saidAt: ago(-1) }, fading)).toBe(1)
  })

  test('is fresh again after an agent has read it, when the area wants it so, and otherwise not', () => {
    const weight = { importance: 'high', fades: 'month', readingKeeps: true } as const
    const read = { at: ago(60), usedAt: ago(0) }
    expect(weightOf(entry(read), { ofKind: {}, weight }, NOW)).toMatchObject({ since: ago(0), isRead: true, today: 1 })
    expect(weightOf(entry(read), { ofKind: {}, weight: { ...weight, readingKeeps: false } }, NOW)).toMatchObject({ since: ago(60), isRead: false, today: 0.25 })
    // it was read, and then somebody wrote it anew
    expect(weightOf(entry({ at: ago(30), usedAt: ago(60) }), { ofKind: {}, weight }, NOW)).toMatchObject({ since: ago(30), isRead: false, today: 0.5 })
  })
})

describe('the order in which an agent gets entries', () => {
  interface Row { number: number; text: string; at: Date; fades?: Weighable['fades']; importance?: Weighable['importance'] }
  const weigh = ({ at, fades = null, importance = null }: Row) => weightOf(entry({ at, fades, importance }), { ofKind: {}, weight: USUAL }, NOW)
  const numbers = (rows: readonly Row[], words: string | null, most: number, meanings: Meanings | null, isWeighed = true): number[] => chosenEntries(rows, words, most, meanings, isWeighed ? weigh : null).map((one) => one.entry.number)
  const like = (likeness: Record<number, number>, least = 0.5): Meanings => ({ likeness: new Map(Object.entries(likeness).map(([number, one]) => [Number(number), one])), least })

  test('of two that say the same, the fresh one comes before the faded one, and its numbers say why', () => {
    const rows: Row[] = [
      { number: 1, text: 'Wants letters on paper.', at: ago(90), fades: 'month' },
      { number: 2, text: 'Wants letters on paper.', at: ago(120) },
      { number: 3, text: 'Wants letters on paper.', at: ago(150), importance: 'high' },
    ]
    const found = chosenEntries(rows, 'letters on paper', 20, like({ 1: 0.9, 2: 0.9, 3: 0.9 }), weigh)
    expect(found.map(({ entry: { number }, score }) => [number, score && Object.fromEntries(Object.entries(score).map(([name, value]) => [name, Number(value!.toFixed(3))]))])).toEqual([
      [3, { score: 1, fits: 1, worth: 1, age: 1 }], [2, { score: 0.8, fits: 1, worth: 0.8, age: 1 }], [1, { score: 0.1, fits: 1, worth: 0.8, age: 0.125 }],
    ])
    for (const { score } of found) expect(score!.score).toBeCloseTo(score!.fits! * score!.worth * score!.age, 10)
    // without weights the newest is the first, as before
    expect(numbers(rows, 'letters on paper', 20, like({ 1: 0.9, 2: 0.9, 3: 0.9 }), false)).toEqual([1, 2, 3])
    expect(numbers(rows, null, 20, null)).toEqual([3, 2, 1])
  })

  test('what fits much better stays before what counts more', () => {
    const rows: Row[] = [{ number: 1, text: 'Pays by invoice.', at: ago(1), importance: 'high' }, { number: 2, text: 'Wants letters on paper.', at: ago(2), importance: 'low' }]
    expect(numbers(rows, 'how do they want to be written to', 20, like({ 1: 0.2, 2: 0.7 }))).toEqual([2, 1])
  })

  test('with weights that are all the same nothing changes, however the entries were found', () => {
    const texts = ['Wants letters on paper.', 'Pays by invoice within 30 days.', 'Letters go to Kiel.', 'Calls only before noon.', 'Has the contract V-2041.', 'Moved to Bremen.', 'Speaks Danish.', 'Paper bags, never plastic.']
    let seed = 7
    const random = (): number => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647
    for (let round = 0; round < 300; round++) {
      const rows = Array.from({ length: 1 + Math.floor(random() * 40) }, (_, at): Row => ({ number: at + 1, text: texts[Math.floor(random() * texts.length)]!, at: ago(Math.floor(random() * 50)) }))
      const words = [null, 'letters on paper', 'contract V-2041', 'where do letters go', '???'][round % 5]!
      const meanings = random() < 0.4 ? null : like(Object.fromEntries(rows.flatMap(({ number }) => (random() < 0.8 ? [[number, random() * 1.2 - 0.1]] : []))), random())
      expect([round, numbers(rows, words, 20, meanings)]).toEqual([round, numbers(rows, words, 20, meanings, false)])
    }
  })

  test('as long as all entries have room and only words are compared, the words make no difference, and nobody says that they do', () => {
    const rows: Row[] = [{ number: 1, text: 'Pays by invoice.', at: ago(1) }, { number: 2, text: 'Wants letters.', at: ago(2) }]
    expect(chosenEntries(rows, 'letters', 20, null, weigh).map(({ entry: { number }, by, score }) => [number, by, score!.fits, score!.score])).toEqual([[1, null, null, 0.8], [2, 'words', null, 0.8]])
    expect(chosenEntries(rows, 'letters', 1, null, weigh).map(({ entry: { number }, by, score }) => [number, by, score!.fits, score!.score])).toEqual([[2, 'words', 1, 0.8]])
  })

  test('of those that do not fit at all, what counts the most comes first', () => {
    const rows = [0.8, 0.1, 1].map((worth, at) => ({ number: at, fits: 0, weight: { worth, age: 1, today: worth } }))
    expect(inOrder(rows).map(({ number, score }) => [number, score.score])).toEqual([[2, 0], [0, 0], [1, 0]])
  })
})

describe('what an entry is', () => {
  const rules = (ofKind: Record<string, KindRule>, kinds: string[] = [], usualKinds: string[] | null = null) => ({ ofKind, kinds, usualKinds })

  test('an area has the usual kinds and its own, only some of the usual ones, or its own ones alone', () => {
    expect(kindsOfArea(rules({}))).toEqual([...ENTRY_KINDS])
    expect(kindsOfArea(rules({}, ['warranty', 'risk']))).toEqual([...ENTRY_KINDS, 'warranty', 'risk'])
    expect(kindsOfArea(rules({}, ['warranty'], ['person', 'date']))).toEqual(['person', 'date', 'warranty'])
    expect(kindsOfArea(rules({}, ['warranty'], []))).toEqual(['warranty'])
  })

  test('a word of the rule says it, in any form, and of several kinds the one with the most words, then the first one', () => {
    const area = rules({ agreement: rule({ words: ['contract', 'terms of payment'] }), contact: rule({ words: ['phone', 'email', 'call'] }), Garantie: rule({ words: ['Garantie', 'Gewährleistung'] }) }, ['Garantie'])
    const kind = (text: string): string | null => kindByWords(text, area)
    expect(kind('Has two contracts with us.')).toBe('agreement')
    expect(kind('The terms of their payment: 30 days.')).toBe('agreement')
    expect(kind('Payment by card.')).toBeNull()
    expect(kind('Phones only before noon.')).toBe('contact')
    expect(kind('Verlängerte Garantien bis 2028.')).toBe('Garantie')
    // two kinds fit: the one with more of its words
    expect(kind('The contract says: call or send an email.')).toBe('contact')
    expect(kind('Call about the contract.')).toBe('agreement')
    expect(kind('')).toBeNull()
    expect(kind('🙂 !!!')).toBeNull()
    // a kind that the area does not have any more gives nothing, whatever its rule says
    expect(kindByWords('Has a contract.', rules({ agreement: rule({ words: ['contract'] }) }, ['x'], []))).toBeNull()
  })

  test('who may have an entry of a kind: everybody, unless the area names somebody', () => {
    const area = { ofKind: { warranty: rule({ agents: ['offers/writer', 'refunds'], programs: ['crm-sync'], roles: ['operator'] }), date: rule({ words: ['on'] }) } }
    const may = (who: Parameters<typeof mayHave>[2]): boolean => mayHave(area, 'warranty', who)
    expect(may({ package: 'offers', agent: 'writer' })).toBe(true)
    expect(may({ package: 'refunds', agent: 'any' })).toBe(true)
    expect(may({ package: 'offers', agent: 'reader' })).toBe(false)
    expect(may({ package: 'other', agent: 'writer' })).toBe(false)
    expect([may({ program: 'crm-sync' }), may({ program: 'crm' }), may({ program: '' })]).toEqual([true, false, false])
    expect([may({ roles: ['auditor', 'operator'] }), may({ roles: ['auditor'] }), may({ roles: [] })]).toEqual([true, false, false])
    for (const kind of [null, 'date', 'person', 'unknown']) for (const who of [{ package: 'x', agent: 'y' }, { program: '' }, { roles: [] }]) expect(mayHave(area, kind, who)).toBe(true)
    expect(kindsWithout(area, { roles: ['auditor'] })).toEqual(['warranty'])
    expect(kindsHiddenFrom(area, 'self')).toEqual([])
    expect(kindsHiddenFrom(null, { roles: [] })).toEqual([])
  })
})
