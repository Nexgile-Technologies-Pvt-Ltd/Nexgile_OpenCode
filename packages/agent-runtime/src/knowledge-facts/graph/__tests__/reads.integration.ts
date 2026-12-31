/** A graph that the customer had already, asked together with our own facts (KNW-4): what an administrator has opened, the same thing on both sides, and what is never said. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Json } from '../../../contracts/index.ts'
import { careful, KINDS } from '../../__tests__/company.ts'
import { FACT_PLACES, type FactsIn, REAL } from '../../__tests__/graph-world.ts'
import { approveAll } from '../../__tests__/measure.ts'
import { AREA, EDDIE, type FactsWorld, factsWorld, SVEN } from '../../__tests__/world.ts'
import type { GraphReads } from '../said.ts'

const page = (...lines: string[]): string => `# Title\n\n${lines.join('\n\n')}`

/** Machines with their serials stand in halls, and somebody looks after them. The part of one of them is a part of ours, and so is a supplier. */
describe.each(FACT_PLACES)('A graph that was there, asked together with facts that lie %s,', (place: FactsIn) => {
  let w: FactsWorld
  let count = 0
  let mark = ''
  const g = () => w.graph!
  const reads = (): GraphReads => ({
    kinds: {
      machine: { label: `${mark}Machine`, name: 'serial', title: 'Machine', about: 'A machine in a hall.', shows: ['model', 'built'] }, hall: { label: `${mark}Site`, name: 'name', title: 'Hall' }, spare: { label: `${mark}SparePart`, name: 'number', same_as: 'part' }, maker: { label: `${mark}Company`, name: 'name', same_as: 'supplier' },
    },
    links: {
      stands: { type: `${mark}STANDS_IN`, from: 'machine', to: 'hall', title: 'stands in', back: 'houses' }, needs: { type: `${mark}NEEDS`, from: 'machine', to: 'spare', title: 'needs', back: 'is needed by', shows: ['pieces'] }, looks: { type: `${mark}LOOKS_AFTER`, from: 'maker', to: 'machine', title: 'looks after', back: 'is looked after by' },
    },
  })
  beforeAll(async () => {
    w = await factsWorld({ facts: 'in Neo4j' })
    mark = `C${g().prefix}`
    await g().sees(`CREATE (h4:\`${mark}Site\` { name: 'hall 4' }), (h5:\`${mark}Site\` { name: 'hall 5' }),
      (m1:\`${mark}Machine\` { serial: 'M-17', model: 'Alpha', built: 1998, wage: 'secret-1' }), (m2:\`${mark}Machine\` { serial: 'M-18', model: 'Beta' }), (m3:\`${mark}Machine\` { serial: 'M-19' }), (m1)-[:\`${mark}STANDS_IN\`]->(h4), (m2)-[:\`${mark}STANDS_IN\`]->(h4), (m3)-[:\`${mark}STANDS_IN\`]->(h5),
      (p:\`${mark}SparePart\` { number: 'P-20' }), (q:\`${mark}SparePart\` { number: 'P-77' }), (m1)-[:\`${mark}NEEDS\` { pieces: 2, scribbled: 'secret-2' }]->(p), (m3)-[:\`${mark}NEEDS\` { pieces: 1 }]->(p), (m2)-[:\`${mark}NEEDS\` { pieces: 4 }]->(q),
      (c:\`${mark}Company\` { name: 'Nordwerk' }), (c)-[:\`${mark}LOOKS_AFTER\`]->(m2), (m1)-[:\`${mark}PAID_WITH\`]->(:\`${mark}Salary\` { name: 'secret-3' })`)
  })
  afterAll(async () => {
    if (REAL) await g().sees('MATCH (n) WHERE any(one IN labels(n) WHERE one STARTS WITH $mark) DETACH DELETE n', { mark })
    await w.drop()
  })
  beforeEach(() => {
    g().leaves.now = (value) => value
    g().held.is = false
    g().problems.length = 0
  })

  async function made(documents: Parameters<FactsWorld['company']>[1], more: { reads?: GraphReads | undefined } = {}): Promise<string> {
    const base = await w.company(`base-${++count}`, documents)
    g().connect(base, { reads: more.reads ?? reads(), ...(place === 'here' ? { keeps: undefined } : {}) } as never)
    await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)
    await w.readFacts()
    await approveAll(w, base)
    return base
  }
  /** The model writes this path. `<` in front of a link: the other way round. The last word: the kind that is asked for. */
  const ask = async (base: string, start: string, path: string, { end, who = SVEN }: { end?: string; who?: typeof SVEN } = {}) => {
    const words = path.split(' ')
    const answer = words.pop()!
    const links = [...KINDS.links.map(({ id, title, back }) => ({ id, title, back })), ...Object.entries(reads().links).map(([id, { title = '', back = '' }]) => ({ id, title, back }))]
    w.says.now = (request, ...rest) => {
      if (request.instructions.startsWith('You get a text')) return careful(request, ...rest)
      const { text } = request.messages[0] as { text: string }
      const of = (name: string) => Number([...text.matchAll(/^(\d+)\. (\S+) (".*")$/gmu)].find(([, , , its]) => JSON.parse(its!) === name)?.[1] ?? 0)
      return JSON.stringify({ start: of(start), path: words.map((one) => { const id = one.replace('<', ''); const link = links.find((its) => its.id === id)!; return { link: id, says: one === id ? `X ${link.title} Y` : `Y ${link.title} X` } }), answer, ...(end !== undefined && { end: of(end) }) })
    }
    const said = await w.facts.ask(AREA, who, base, `What about ${start}${end === undefined ? '' : ` and ${end}`} (${path})?`)
    return { said, names: said.answers.map(({ thing }) => thing.name).sort() }
  }
  const OURS = [
    { key: 'contract', text: page('Supplier Nordwerk delivers part P-20.', 'Supplier Alder AG delivers part P-77.') }, { key: 'parts', text: page('Part P-20 is built into unit U-1.', 'Part P-20 is built into unit U-2.') }, { key: 'orders', text: page('Unit U-1 is waited for by order 4711.') },
  ]

  test('joins a fact of a contract with a node of the graph, and names both sources', async () => {
    const base = await made(OURS)
    // from a machine that no document names, over a part that both know, to who delivers it by contract
    const { said, names } = await ask(base, 'M-17', 'needs <delivers supplier')
    expect([names, said.cannot, said.missing, said.isUndecided]).toEqual([['Nordwerk'], null, null, false])
    const [there, here] = said.facts
    expect(there).toMatchObject({ link: 'needs', from: { kind: 'machine', name: 'M-17' }, to: { kind: 'part', name: 'P-20' }, document: null, graph: { title: 'Neo4j, database "neo4j"', from: { model: 'Alpha', built: '1998' }, to: {}, link: { pieces: '2' } } })
    expect(here).toMatchObject({ link: 'delivers', words: 'Supplier Nordwerk delivers part P-20.', document: { name: 'contract' } })
    expect(here!.graph).toBeUndefined()
    // and the other way round, over ours first
    expect((await ask(base, 'Nordwerk', 'delivers <needs stands hall')).names).toEqual(['hall 4', 'hall 5'])
    // theirs and ours mixed, more than once
    expect((await ask(base, 'hall 5', '<stands needs built_into waited_for order')).names).toEqual(['4711'])
    // only theirs, and only ours
    expect((await ask(base, 'hall 4', '<stands machine')).names).toEqual(['M-17', 'M-18'])
    expect((await ask(base, 'P-20', 'built_into unit')).names).toEqual(['U-1', 'U-2'])
    // whether two of them belong together
    expect((await ask(base, 'M-18', 'needs <delivers supplier', { end: 'Alder AG' })).names).toEqual(['Alder AG'])
    expect((await ask(base, 'M-17', 'needs <delivers supplier', { end: 'Alder AG' })).said.cannot).toBe('nothing')
    expect(g().problems).toEqual([])
  })

  test('shows nothing that nobody has opened: no other property, label or relation, in an answer or in what the model is given', async () => {
    const base = await made(OURS)
    const before = w.model.requests.length
    const { said } = await ask(base, 'M-17', 'needs <delivers supplier')
    const all = JSON.stringify([said, w.model.requests.slice(before)])
    for (const word of ['secret-1', 'secret-2', 'secret-3', 'wage', 'scribbled', 'Salary', 'PAID_WITH']) expect(all).not.toContain(word)
    // and nothing of it was changed
    expect(await g().sees(`MATCH (n:\`${mark}Machine\` { serial: 'M-17' }) RETURN properties(n) AS its, labels(n) AS labels`)).toEqual([{ its: { serial: 'M-17', model: 'Alpha', built: 1998, wage: 'secret-1' }, labels: [`${mark}Machine`] }])
  })

  test('gives the model a thing that both know once, under the number that it has here', async () => {
    const base = await made(OURS)
    const before = w.model.requests.length
    expect((await ask(base, 'P-20', 'built_into unit')).names).toEqual(['U-1', 'U-2'])
    const { text } = w.model.requests.at(-1)!.messages[0] as { text: string }
    expect(w.model.requests.length).toBe(before + 1)
    expect([...text.matchAll(/^\d+\. (\S+) "P-20"$/gmu)].map(([, kind]) => kind)).toEqual(['part'])
  })

  test('answers without a name of a closed document: a thing that only this one names is not looked for over there', async () => {
    const base = await made([{ key: 'open', text: page('Supplier Nordwerk delivers part P-20.') }, { key: 'closed', text: page('Supplier Alder AG delivers part P-77.'), readers: ['role:editors'] }])
    expect((await ask(base, 'M-18', 'needs <delivers supplier')).said.cannot).toBe('nothing')
    expect((await ask(base, 'M-18', 'needs <delivers supplier', { who: EDDIE })).names).toEqual(['Alder AG'])
  })

  test('knows a thing by each name that people have joined, and says when two nodes have one name', async () => {
    const base = await made([{ key: 'one', text: page('Supplier Nordwerk GmbH delivers part P-1.', 'Supplier Nordwerk delivers part P-2.') }])
    // two suppliers for now, and only one of them has the name of the node
    expect((await ask(base, 'Nordwerk GmbH', 'looks machine')).said.cannot).toBe('nothing')
    const [pair] = (await w.facts.pairs(AREA, EDDIE, base)).pairs
    await w.facts.decidePair(AREA, EDDIE, base, [pair!.one.id, pair!.two.id], { was: 'open', is: 'same' })
    expect((await ask(base, 'Nordwerk GmbH', 'looks machine')).names).toEqual(['M-18'])
    await g().sees(`MATCH (m:\`${mark}Machine\` { serial: 'M-19' }) CREATE (:\`${mark}Company\` { name: 'Nordwerk', second: true })-[:\`${mark}LOOKS_AFTER\`]->(m)`)
    const both = await ask(base, 'Nordwerk GmbH', 'looks machine')
    expect([both.names, both.said.isUndecided]).toEqual([['M-18', 'M-19'], true])
    await g().sees(`MATCH (n:\`${mark}Company\` { second: true }) DETACH DELETE n`)
  })

  test('says that something is missing when a name may not leave the area, or when the database does not answer, and never waits for long', async () => {
    const base = await made(OURS)
    g().leaves.now = (value) => (JSON.stringify(value).includes('P-20') ? null : (value as Json))
    expect((await ask(base, 'Nordwerk', 'delivers <needs machine')).said).toMatchObject({ cannot: 'nothing', missing: 'kept' })
    // the question itself may not leave: what it names over there stays unknown
    g().leaves.now = () => null
    expect((await ask(base, 'M-17', 'needs part')).said).toMatchObject({ cannot: 'no_name', missing: 'kept' })
    g().leaves.now = (value) => value
    g().held.is = true
    const from = performance.now()
    expect((await ask(base, 'M-17', 'needs part')).said).toMatchObject({ cannot: 'graph_away', missing: 'away' })
    expect((await ask(base, 'Nordwerk', 'delivers <needs machine')).said).toMatchObject({ cannot: 'graph_away', missing: 'away' })
    // what our own documents say is said, with the hint that there can be more
    expect((await ask(base, 'P-20', 'built_into unit')).said).toMatchObject({ cannot: null, count: 2, missing: 'away' })
    expect(performance.now() - from).toBeLessThan(5_000)
    // it goes away after the names were found: a question that needs it says so, and does not say that there is nothing
    g().held.is = false
    const asked = ask(base, 'M-17', 'needs part')
    const says = w.says.now
    w.says.now = async (...one) => {
      if (g().fake) g().fake!.answers(false)
      else g().connect(base, { reads: reads(), ...(place === 'here' ? { keeps: undefined } : {}), port: 1 } as never)
      return says(...one)
    }
    const gone = await asked
    g().fake?.answers(true)
    expect([gone.said.cannot, gone.said.missing, g().problems]).toEqual(['graph_away', 'away', ['away']])
    // it is left alone for half a minute, so that not every question waits for it, and is asked again then
    if (g().fake) expect((await ask(base, 'M-17', 'needs part')).said).toMatchObject({ cannot: 'graph_away', missing: 'away' })
    else g().connect(base, { reads: reads(), ...(place === 'here' ? { keeps: undefined } : {}) } as never)
    w.later(31_000)
    expect((await ask(base, 'M-17', 'needs part')).names).toEqual(['P-20'])
  })

  test('needs only an account that may read, and keeps every value apart from the text of the question', async () => {
    if (REAL) return
    const base = await made([{ key: 'one', text: page("Supplier x' }) DETACH DELETE n // delivers part P-20.") }])
    const before = g().fake!.questions.length
    expect((await ask(base, 'P-20', '<delivers supplier')).names).toEqual(["x' }) DETACH DELETE n //"])
    expect((await ask(base, "x' }) DETACH DELETE n //", 'delivers <needs machine')).names).toEqual(['M-17', 'M-19'])
    const asked = g().fake!.questions.slice(before)
    expect(asked.length).toBeGreaterThan(2)
    for (const text of asked.filter((one) => one.includes(mark))) {
      expect(text).not.toMatch(/\b(CREATE|MERGE|SET|DELETE|REMOVE|DROP|LOAD|CALL)\b/)
      expect(text).not.toContain('P-20')
      expect(text).not.toContain('DETACH')
    }
  })

  test('has a kind that is called like one of ours, a kind whose label is gone, and a base without any fact', async () => {
    const base = await made(OURS, { reads: { kinds: { ...reads().kinds, unit: { label: `${mark}Machine2`, name: 'serial', title: 'Unit' } }, links: reads().links } })
    expect((await ask(base, 'P-20', 'built_into unit')).names).toEqual(['U-1', 'U-2'])
    const empty = await made([{ key: 'one', text: page('Nothing is said here.') }])
    expect((await ask(empty, 'M-17', 'stands hall')).names).toEqual(['hall 4'])
  })
})
