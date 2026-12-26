/** The facts of a package as a graph (#1774): what holds, what belongs together, the way between two things, and what cannot both be true. */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage, DocumentFacts, Fact, Link, PackageDocument, Thing } from '../../schema/index.ts'
import { factsAbout, graphOf, maybeSame, passageOf, thingsCalled, waysBetween } from '../index.ts'

type Said = [from: string, link: string, to: string, more?: Partial<Fact>]
const KINDS: Record<string, [from: string, to: string, many: Link['many']]> = { supplies: ['supplier', 'part', 'both'], 'built-in': ['part', 'machine', 'both'], 'stands-in': ['machine', 'site', 'from'], owns: ['company', 'site', 'none'] }
const kindOf = (id: string) => ({ s: 'supplier', p: 'part', m: 'machine', x: 'site', c: 'company' })[id[0]!]!
const linkOf = ([id, [from, to, many]]: [string, [string, string, Link['many']]]): Link => ({ id, title: id, from: { object: from, fields: ['id'] }, to: { object: to, fields: ['id'] }, many }) as Link

/** Each document says some facts, and its text has their words. */
function made(documents: Record<string, Said[]>, names: Record<string, Partial<Thing>> = {}, bodies: Record<string, string> = {}): Pick<AgentPackage, 'facts' | 'documents' | 'links' | 'objects'> {
  const files: Record<string, DocumentFacts> = {}, texts: Record<string, PackageDocument> = {}
  for (const [id, said] of Object.entries(documents)) {
    const facts = said.map(([from, link, to, more], at): Fact => ({ id: `f${at + 1}`, from, link, to, words: `${from} ${link} ${to}.`, state: 'approved', ...more }))
    files[id] = { id, things: Object.fromEntries(facts.flatMap(({ from, to }) => [from, to]).map((thing) => [thing, { kind: kindOf(thing), name: thing.toUpperCase(), ...names[thing] }])), facts }
    texts[id] = { id, title: id, body: bodies[id] ?? `# ${id}\n\n${facts.map(({ words }) => words).join('\n\n')}\n` }
  }
  return { facts: files, documents: texts, links: Object.fromEntries(Object.entries(KINDS).map((one) => [one[0], linkOf(one)])), objects: {} }
}
const CHAIN = made({ contract: [['s1', 'supplies', 'p1']], manual: [['p1', 'built-in', 'm1'], ['p2', 'built-in', 'm1']], sites: [['m1', 'stands-in', 'x1']] })
const said = (facts: ReturnType<typeof factsAbout>) => facts.facts.map(({ fact, step }) => `${step} ${fact.from} ${fact.link} ${fact.to} (${fact.document})`)
const one = (from: ReturnType<typeof graphOf>, name: string) => thingsCalled(from, name).things

describe('what holds', () => {
  test('only what a person has approved and what still stands in the document, with its place', () => {
    const graph = graphOf(made({ a: [['s1', 'supplies', 'p1'], ['s1', 'supplies', 'p2', { state: 'draft' }], ['s1', 'supplies', 'p3', { words: 'It was so last year.' }]] }, {}, { a: '# a\n\ns1 supplies p1. s1 supplies p2.' }))
    expect(graph.facts.map(({ id, document, place }) => [id, document, place])).toEqual([['f1', 'a', 'a']])
    expect(graph.left.map(({ fact, why }) => [fact.id, why])).toEqual([['f2', 'draft'], ['f3', 'gone']])
    expect([...graph.things.keys()]).toEqual(['s1', 'p1'])
  })
  test('without its document nothing holds', () => {
    const { documents: _, ...rest } = made({ a: [['s1', 'supplies', 'p1']] })
    expect(graphOf({ ...rest, documents: {} })).toMatchObject({ facts: [], left: [{ why: 'no_document' }] })
  })
  test('spaces, capitals, line ends and signs of Markdown make no other words, and a table and the edge of two parts are found', () => {
    const body = `# Contract\n\n## Parts\n\nThe **supplier**  S1\nsupplies the _part_ P1.\n\n| Who | What |\n| --- | --- |\n| S1 | P2 |\n\n${'More words. '.repeat(3_000)}\n`
    const graph = graphOf(made({ a: [['s1', 'supplies', 'p1', { words: 'the supplier s1 supplies the part p1.' }], ['s1', 'supplies', 'p2', { words: '| S1 | P2 |' }]] }, {}, { a: body }))
    expect(graph.facts.map(({ place }) => place)).toEqual(['Contract > Parts', 'Contract > Parts'])
  })
})

describe('what is struck out', () => {
  const holds = (body: string, words: string) => graphOf(made({ a: [['s1', 'supplies', 'p1', { words }]] }, {}, { a: body })).facts.length === 1
  test('does not hold, and what stands beside it does', () => {
    for (const body of ['# A\n\nS1 supplies ~~P1~~ P2.', '# A\n\n~~S1 supplies P1.~~ (removed)', '# A\n\nS1 supplies [deleted: P1][inserted: P2].', '# A\n\n~~S1~~ (removed) S2 supplies P1.']) expect([body, holds(body, 'S1 supplies P1')]).toEqual([body, false])
    expect(holds('# A\n\nS1 supplies ~~P0~~ P1.', 'S1 supplies P1.')).toBe(true)
    expect(holds('# A\n\n~~S9 is gone.~~ S1 supplies P1.', 'S1 supplies P1.')).toBe(true)
    expect(holds('# A\n\n[inserted: S1 supplies P1.]', 'S1 supplies P1.')).toBe(false)
  })
})

describe('what stands around the words', () => {
  const around = (body: string, words = 'S1 supplies P1') => passageOf(made({ a: [['s1', 'supplies', 'p1']] }, {}, { a: body }), 'a', words)
  test('is the paragraph, so that a "not" beside them is seen', () => {
    expect(around('# A\n\nOne thing.\n\nIt is not true that S1 supplies P1. It was so.\n\nAnother thing.')).toBe('It is not true that S1 supplies P1. It was so.')
  })
  test('is the row with the head of a long table, and the sentence is not lost in a long paragraph', () => {
    const rows = Array.from({ length: 60 }, (_, at) => `| S${at + 1} supplies | P${at + 1} |`)
    expect(around(`# A\n\n| Who | What |\n| --- | --- |\n${rows.join('\n')}`, '| S7 supplies | P7 |')).toBe('| Who | What |\n| S7 supplies | P7 |')
    expect(around(`# A\n\n${'Many words stand here. '.repeat(60)}No longer. S1 supplies P1. It ended. ${'More words. '.repeat(60)}`)).toBe('No longer. S1 supplies P1. It ended.')
    expect(around(`# A\n\n${'x '.repeat(600)}S1 supplies P1.`)).toBeNull()
  })
  test('is nothing when they do not stand there', () => {
    expect([around('# A\n\nNothing.'), around('# A\n\nNothing.', ''), passageOf({ documents: {} }, 'a', 'x')]).toEqual([null, null, null])
  })
})

describe('a thing', () => {
  const graph = graphOf(made({ a: [['s1', 'supplies', 'p1']], b: [['s2', 'supplies', 'p1'], ['s1', 'supplies', 'p2']] }, { s1: { name: 'Alder GmbH', also: ['Alder'] }, s2: { name: 'Alder  gmbh.', about: 'The one in Hamburg' }, p1: { name: 'Valve V-7' } }))
  test('two with one name stay two, whatever the spaces and capitals', () => expect(one(graph, 'ALDER GMBH').map(({ id }) => id)).toEqual(['s1', 's2']))
  test('its number and its other names lead to it', () => {
    expect(one(graph, 's1').map(({ id }) => id)).toEqual(['s1'])
    expect(one(graph, 'alder').map(({ id }) => id)).toEqual(['s1'])
  })
  test('a part of a name is said to be no exact name', () => {
    const { things, isExact } = thingsCalled(graph, 'the valve'.replace('the ', ''))
    expect([things.map(({ id }) => id), isExact]).toEqual([['p1'], false])
    for (const nothing of ['', '  ', '???', 'valve v-8', '__proto__', 'constructor']) expect(one(graph, nothing)).toEqual([])
  })
  test('could be the same as another one until a person says what tells them apart', () => {
    expect(maybeSame(graph).map((pair) => pair.map(({ id }) => id))).toEqual([['s1', 's2']])
    const told = graphOf(made({ a: [['s1', 'supplies', 'p1'], ['s2', 'supplies', 'p1']] }, { s1: { name: 'Alder', about: 'Bremen' }, s2: { name: 'Alder', about: 'Hamburg' } }))
    expect(maybeSame(told)).toEqual([])
  })
})

describe('what belongs together', () => {
  const graph = graphOf(CHAIN)
  test('the nearest first, and no further than asked', () => {
    expect(said(factsAbout(graph, one(graph, 's1'), 1, 50))).toEqual(['1 s1 supplies p1 (contract)'])
    expect(said(factsAbout(graph, one(graph, 's1'), 4, 50))).toEqual(['1 s1 supplies p1 (contract)', '2 p1 built-in m1 (manual)', '3 p2 built-in m1 (manual)', '3 m1 stands-in x1 (sites)'])
  })
  test('the way over three documents', () => {
    const [from, to] = [one(graph, 's1'), one(graph, 'x1')]
    expect(said(waysBetween(graph, from, to, 4, 50))).toEqual(['1 s1 supplies p1 (contract)', '2 p1 built-in m1 (manual)', '3 m1 stands-in x1 (sites)'])
    expect(said(waysBetween(graph, to, from, 4, 50))).toHaveLength(3)
    expect(waysBetween(graph, from, to, 2, 50).facts).toEqual([])
    expect(waysBetween(graph, from, from, 4, 50).facts).toEqual([])
    expect(waysBetween(graph, from, to, 4, 2)).toMatchObject({ more: true, facts: { length: 2 } })
  })
  test('every shortest way, and a fact on two of them once', () => {
    const two = graphOf(made({ a: [['s1', 'supplies', 'p1'], ['s1', 'supplies', 'p2'], ['p1', 'built-in', 'm1'], ['p2', 'built-in', 'm1'], ['m1', 'stands-in', 'x1']] }))
    expect(said(waysBetween(two, one(two, 's1'), one(two, 'x1'), 4, 50))).toEqual(['1 s1 supplies p1 (a)', '2 p1 built-in m1 (a)', '1 s1 supplies p2 (a)', '2 p2 built-in m1 (a)', '3 m1 stands-in x1 (a)'])
  })
  test('a circle ends', () => {
    const circle = graphOf(made({ a: [['s1', 'supplies', 'p1'], ['p1', 'supplies', 's2'], ['s2', 'supplies', 'p2'], ['p2', 'supplies', 's1']] }))
    expect(factsAbout(circle, one(circle, 's1'), 4, 200)).toMatchObject({ facts: { length: 4 }, more: false })
  })
})

describe('what cannot both be true', () => {
  const contradictions = (documents: Record<string, Said[]>) => graphOf(made(documents)).contradictions.map((group) => group.map(({ document, id }) => `${document}/${id}`))
  test('a machine that stands in two sites, and never by itself the newer one', () => {
    const graph = graphOf(made({ old: [['m1', 'stands-in', 'x1']], new: [['m1', 'stands-in', 'x2'], ['m2', 'stands-in', 'x2']] }))
    expect(graph.contradictions.map((group) => group.map(({ to }) => to))).toEqual([['x1', 'x2']])
    expect(factsAbout(graph, one(graph, 'm1'), 1, 50).facts.map(({ fact }) => fact.contradicts)).toEqual([true, true])
    expect(factsAbout(graph, one(graph, 'm2'), 1, 50).facts.map(({ fact }) => fact.contradicts)).toEqual([false])
  })
  test('both sides of a link that joins one to one', () => expect(contradictions({ a: [['c1', 'owns', 'x1'], ['c2', 'owns', 'x1'], ['c2', 'owns', 'x2']] })).toEqual([['a/f1', 'a/f2'], ['a/f2', 'a/f3']]))
  test('two documents that say the same, several parts of a supplier, and a draft are none', () => {
    expect(contradictions({ a: [['m1', 'stands-in', 'x1']], b: [['m1', 'stands-in', 'x1'], ['m1', 'stands-in', 'x2', { state: 'draft' }]], c: [['s1', 'supplies', 'p1'], ['s1', 'supplies', 'p2']] })).toEqual([])
  })
})

test('10,000 facts in 500 documents, and a thing with 1,000 links, are answered in time', () => {
  const documents: Record<string, Said[]> = {}
  for (let d = 0; d < 500; d++) documents[`d${d}`] = Array.from({ length: 20 }, (_, i): Said => (d < 50 ? ['s0', 'supplies', `p${d * 20 + i}`] : [`p${(d * 20 + i) % 3_000}`, 'built-in', `m${(d * 7 + i) % 2_000}`]))
  const large = made(documents)
  const started = performance.now()
  const graph = graphOf(large)
  const built = performance.now() - started
  const again = performance.now()
  const about = factsAbout(graph, one(graph, 's0'), 4, 200)
  const way = waysBetween(graph, one(graph, 's0'), one(graph, 'm1100'), 4, 200)
  const asked = performance.now() - again
  console.log(`10,000 facts: ${Math.round(built)} ms, two questions: ${asked.toFixed(1)} ms`)
  expect([graph.facts.length > 9_900, about.facts.length, about.more, way.facts.length > 0]).toEqual([true, 200, true, true])
  expect(built).toBeLessThan(3_000)
  expect(asked).toBeLessThan(500)
  expect(graphOf(large)).toBe(graph)
})
