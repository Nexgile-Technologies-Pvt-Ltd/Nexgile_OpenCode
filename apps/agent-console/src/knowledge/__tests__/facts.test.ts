/** The facts of a knowledge base as the page shows them (KBS-9): the words, the number of each source, where each thing stands in the picture, and the form for the kinds. */
import { describe, expect, test } from 'bun:test'
import { bodyOfKinds, exampleKinds, idFor, isSameKinds, KIND_LIMITS, newKind, newLink, writtenKinds, type WrittenKinds, wrongKinds } from '../fact-kinds.ts'
import { calledIn, drawnOf, type Fact, type Kinds, linkWords, sourcesOf } from '../facts.ts'

const about = ''
const MAP = {
  kinds: [{ id: 'part', title: 'Pump', about }, { id: 'unit', title: 'Unit', about }, { id: 'order', title: 'Order', about }],
  links: [
    { id: 'in', title: 'is built into', back: 'contains', from: 'part', to: 'unit', one: null, about }, { id: 'for', title: 'waits for', back: '', from: 'order', to: 'unit', one: null, about },
    { id: 'replaces', title: 'replaces', back: '', from: 'part', to: 'part', one: null, about },
  ],
} as Kinds
const KIND_OF: Record<string, string> = { P: 'part', U: 'unit', O: 'order' }
const thing = (name: string) => ({ id: name, kind: KIND_OF[name[0]!]!, name, written: name })
const fact = (id: string, from: string, link: string, to: string) => ({ id, from: thing(from), link, to: thing(to) }) as unknown as Fact

describe('the words', () => {
  test('name a thing by its kind, but not twice', () => {
    expect(calledIn(MAP, { kind: 'unit', name: 'U-7' })).toBe('Unit U-7')
    expect(calledIn(MAP, { kind: 'part', name: 'pump P-20' })).toBe('pump P-20')
    // a kind that somebody has taken away meanwhile
    expect(calledIn(MAP, { kind: 'site', name: 'Berlin' })).toBe('site Berlin')
  })
  test('of a link are read from both sides, with an arrow where nobody has written the other way round', () => {
    expect([linkWords(MAP, 'in'), linkWords(MAP, 'in', true), linkWords(MAP, 'for', true), linkWords(MAP, 'gone')]).toEqual(['is built into', 'contains', '← waits for', 'gone'])
  })
  test('show letters that cannot be seen', () => {
    expect(calledIn(MAP, { kind: 'unit', name: 'U\u202e7' })).not.toContain('\u202e')
  })
})

test('each source has one number, in the order of the answers, and a fact that is not there has none', () => {
  const facts = [fact('3', 'O1', 'for', 'U1'), fact('1', 'P1', 'in', 'U1'), fact('2', 'O2', 'for', 'U1')]
  const way = (...ids: string[]) => ({ ...thing('O1'), way: ids })
  const sources = sourcesOf({ facts, answers: [way('1', '3'), way('1', '2', '99')] } as unknown as Parameters<typeof sourcesOf>[0])
  expect([...sources].map(([id, { number }]) => [id, number])).toEqual([['1', 1], ['3', 2], ['2', 3]])
})

describe('the picture', () => {
  const where = (drawn: ReturnType<typeof drawnOf>) => Object.fromEntries(drawn.things.map(({ id, level, at, of, isOnWay }) => [id, `${level} ${at + 1}/${of}${isOnWay ? ' way' : ''}`]))

  test('has what the thing leads to on one side, what leads to it on the other, and the way of the answer goes on', () => {
    const way = [fact('1', 'P1', 'in', 'U1'), fact('2', 'O1', 'for', 'U1')]
    const drawn = drawnOf(MAP, thing('P1'), [fact('1', 'P1', 'in', 'U1'), fact('3', 'P1', 'replaces', 'P2'), fact('4', 'P3', 'replaces', 'P1')], way, 10)
    expect(where(drawn)).toEqual({ P1: '0 1/1 way', U1: '1 1/2 way', P2: '1 2/2', P3: '-1 1/1', O1: '2 1/1 way' })
    expect([drawn.first, drawn.last, drawn.most, drawn.left]).toEqual([-1, 2, 2, 0])
    expect(drawn.links.map(({ from, to, words, isOnWay }) => [from, to, words.map(({ text, isOnward }) => `${text} ${isOnward}`).join(), isOnWay])).toEqual([
      ['P1', 'U1', 'is built into true', true], ['U1', 'O1', 'waits for false', true], ['P1', 'P2', 'replaces true', false], ['P1', 'P3', 'replaces false', false],
    ])
  })
  test('keeps the way when there is no room for everything, and says how many facts are not in it', () => {
    const around = Array.from({ length: 30 }, (_, i) => fact(String(i + 10), `P${i + 1}`, 'in', 'U1'))
    const drawn = drawnOf(MAP, thing('U1'), around, [fact('39', 'P30', 'in', 'U1'), fact('99', 'P30', 'replaces', 'P40')], 5)
    expect(drawn.things.filter(({ level }) => level === -1)).toHaveLength(5)
    expect(where(drawn)).toMatchObject({ U1: '0 1/1 way', P30: '1 1/1 way', P40: '2 1/1 way' })
    expect(drawn.left).toBe(24)
  })
  test('does not mark a way that is about another thing', () => {
    expect(where(drawnOf(MAP, thing('P9'), [fact('5', 'P9', 'in', 'U1')], [fact('1', 'P1', 'in', 'U2')], 5))).toEqual({ P9: '0 1/1 way', U1: '1 1/1' })
  })
  test('shows two things with several links as one line with all of their words, and a thing that leads to itself without one', () => {
    const drawn = drawnOf(MAP, thing('P1'), [fact('1', 'P1', 'replaces', 'P2'), fact('2', 'P2', 'replaces', 'P1'), fact('3', 'P1', 'in', 'U1'), fact('4', 'P1', 'in', 'U1'), fact('5', 'P1', 'replaces', 'P1')], [], 5)
    expect(drawn.links.map(({ from, to, words }) => [from, to, words.length])).toEqual([['P1', 'P2', 2], ['P1', 'U1', 1]])
    expect(where(drawn)).toEqual({ P1: '0 1/1', P2: '1 1/2', U1: '1 2/2' })
  })
  test('of a thing without a fact is the thing alone', () => {
    expect(where(drawnOf(MAP, thing('P1'), [], [], 5))).toEqual({ P1: '0 1/1' })
  })
})

describe('the form for the kinds', () => {
  const now = writtenKinds({ ...MAP, trusted: ['b', 'a'] } as Parameters<typeof writtenKinds>[0])

  test('sends what was there as it was, and nobody has changed anything', () => {
    expect(bodyOfKinds(now, 4)).toEqual({ ...MAP, trusted: ['a', 'b'], kindsVersion: 4 } as ReturnType<typeof bodyOfKinds>)
    expect(isSameKinds(now, writtenKinds({ ...MAP, trusted: ['a', 'b'] } as Parameters<typeof writtenKinds>[0]))).toBe(true)
    expect(isSameKinds(now, { ...now, kinds: now.kinds.map((kind) => (kind.id === 'part' ? { ...kind, title: 'Part' } : kind)) })).toBe(false)
  })
  test('gives a new row an id out of its name, and another one when there is one like it', () => {
    expect(['Bestellung für Übersee', '  Größe № 5 ', '7 days', '🚲', 'Übergröße'.repeat(20)].map((title) => idFor(title, new Set()))).toEqual(['bestellung-fuer-uebersee', 'groesse-5', 'days', 'one', 'uebergroesse'.repeat(5).slice(0, 55)])
    expect(idFor('Part', new Set(['part', 'part-2']))).toBe('part-3')
    const site = newKind('Site')
    const body = bodyOfKinds({ ...now, kinds: [...now.kinds, site, newKind('Part')], links: [...now.links, { ...newLink('part', ' stands at ', site.key), one: 'to' }] }, 4)
    // the kind "part" is called "Pump", and a new "Part" beside it is another one
    expect(body.kinds.map(({ id }) => id)).toEqual(['part', 'unit', 'order', 'site', 'part-2'])
    expect(body.links.at(-1)).toEqual({ id: 'stands-at', title: 'stands at', back: '', from: 'part', to: 'site', one: 'to', about: '' })
  })
  test('says at each field what is wrong, in the order of the form', () => {
    const [unnamed, twice, link] = [newKind(' '), newKind('PUMP'), newLink('part', '')]
    const wrong: WrittenKinds = { ...now, kinds: [...now.kinds.filter(({ id }) => id !== 'order'), unnamed, twice], links: [...now.links, link] }
    expect(Object.entries(wrongKinds(wrong))).toEqual([
      [`${unnamed.key}.title`, 'bases.facts.wrong.noName'], [`${twice.key}.title`, 'bases.facts.wrong.twice'],
      // its kind was taken away
      ['for.from', 'bases.facts.wrong.noKind'], [`${link.key}.title`, 'bases.facts.wrong.noWords'], [`${link.key}.to`, 'bases.facts.wrong.noKind'],
    ])
    expect(wrongKinds(now)).toEqual({})
  })
  test('begins with an example that can be saved as it is', () => {
    const example = { ...exampleKinds((key) => key), trusted: [] }
    expect(wrongKinds(example)).toEqual({})
    expect(example.kinds.length).toBeLessThan(KIND_LIMITS.kinds)
  })
})
