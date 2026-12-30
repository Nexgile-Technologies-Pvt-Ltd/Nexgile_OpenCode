/** The facts of knowledge bases in a Neo4j of the customer (KNW-4): what lies there, what is noticed when somebody changes it, and what stays theirs. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Json } from '../../../contracts/index.ts'
import { addGraphChanges, countDifferences, countGraphChanges, listFactGraphs, nextGraphChanges, renameThing } from '../../../store/index.ts'
import { careful, KINDS } from '../../__tests__/company.ts'
import { approveAll, joinAll } from '../../__tests__/measure.ts'
import { AREA, EDDIE, type FactsWorld, factsWorld, OLGA, ROBOT, SVEN } from '../../__tests__/world.ts'
import type { FactMap } from '../../map.ts'
import type { DifferencesView } from '../desk.ts'
import { FACT_GRAPH_TROUBLES } from '../writer.ts'

let w: FactsWorld
let count = 0
const g = () => w.graph!
const there = () => w.there!
beforeAll(async () => {
  w = await factsWorld({ facts: 'in Neo4j' })
})
afterAll(() => w.drop())
beforeEach(() => {
  g().held.is = false
  g().leaves.now = (value) => value
  g().problems.length = 0
})

const page = (...lines: string[]): string => `# Title\n\n${lines.join('\n\n')}`
const TWO = [
  { key: 'one', text: page('Part P-1 is built into unit U-1.', 'Supplier Nordwerk delivers part P-1.') }, { key: 'two', text: page('Unit U-1 is waited for by order 4711.', 'Order 4711 was placed by customer Kranbau Süd.') },
]
/** A base whose facts were read, approved, and lie over there. */
async function made(documents: Parameters<FactsWorld['company']>[1] = TWO, more: { map?: Partial<FactMap>; graph?: Parameters<NonNullable<FactsWorld['graph']>['connect']>[1]; id?: string } = {}): Promise<string> {
  const base = await w.company(more.id ?? `base-${++count}`, documents, more.map)
  if (more.graph) g().connect(base, more.graph)
  await readAndApprove(base)
  await g().settle()
  return base
}
async function readAndApprove(base: string): Promise<void> {
  await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)
  await w.readFacts()
  await approveAll(w, base)
}
const nodes = async (base: string): Promise<Array<{ name: string; labels: string[]; also: string[] }>> =>
  (await g().sees('MATCH (n) WHERE n.base = $base AND any(one IN labels(n) WHERE one CONTAINS $prefix) RETURN n.name AS name, labels(n) AS labels, n.also AS also ORDER BY name', { base, prefix: g().prefix })) as never
const relations = async (base: string): Promise<Array<{ from: string; type: string; to: string; words: string; document: string; version: number; confirmed: string; by: string }>> =>
  (await g().sees('MATCH (a)-[r]->(b) WHERE r.base = $base AND type(r) CONTAINS $prefix RETURN a.name AS from, type(r) AS type, b.name AS to, r.words AS words, r.document_name AS document, r.version AS version, r.confirmed AS confirmed, r.confirmed_by AS by ORDER BY words', { base, prefix: g().prefix })) as never
const graphOf = async (base: string) => (await w.t.store.inArea(AREA, (tx) => listFactGraphs(tx, base)))[0]!
const own = (name: string): string => g().prefix + name
/** The next time that each one is looked at. */
const lookedThrough = async (): Promise<void> => (w.later(15 * 60_000), g().settle())
const listed = async (base: string, who = EDDIE): Promise<DifferencesView> => there().differences(AREA, who, base)
const askedThere = async (base: string, question: string) => {
  const before = g().answered.count
  const said = await w.facts.ask(AREA, SVEN, base, question)
  return { names: said.answers.map(({ thing }) => thing.name).sort(), cannot: said.cannot, isThere: g().answered.count > before }
}
const ORDERS = 'Which orders wait because of part P-40?'
/** The path of this question, whatever stands in it. */
const pathFor = (start: string, path: Array<{ link: string; back?: boolean }>, answer: string) => {
  w.says.now = (request, ...rest) => (request.instructions.startsWith('You get a text') ? careful(request, ...rest) : (({ text }: { text: string }) => {
    const number = [...text.matchAll(/^(\d+)\. (\S+) (".*")$/gmu)].find(([, , , name]) => JSON.parse(name!) === start)?.[1] ?? '0'
    return JSON.stringify({ start: Number(number), path: path.map(({ link, back }) => { const its = KINDS.links.find(({ id }) => id === link); return { link, says: its ? (back ? its.back : its.title) : '', ...(back && { back }) } }), answer })
  })(request.messages[0] as { text: string }))
}

describe('What lies over there', () => {
  test('is a node for each thing with its kind, and a relation for each fact with its document, the words, and who has confirmed it', async () => {
    const base = await made()
    expect(await nodes(base)).toEqual([
      { name: '4711', labels: expect.arrayContaining([own('Thing'), own('Order')]) as never, also: [] }, { name: 'Kranbau Süd', labels: expect.arrayContaining([own('Thing'), own('Customer')]) as never, also: [] },
      { name: 'Nordwerk', labels: expect.arrayContaining([own('Thing'), own('Supplier')]) as never, also: [] }, { name: 'P-1', labels: expect.arrayContaining([own('Thing'), own('Part')]) as never, also: [] }, { name: 'U-1', labels: expect.arrayContaining([own('Thing'), own('Unit')]) as never, also: [] },
    ])
    expect((await nodes(base)).every(({ labels }) => labels.length === 2)).toBe(true)
    const from = { version: 1, confirmed: 'person', by: 'eddie' }
    expect(await relations(base)).toEqual([
      { from: '4711', type: own('WAS_PLACED_BY'), to: 'Kranbau Süd', words: 'Order 4711 was placed by customer Kranbau Süd.', document: 'two', ...from },
      { from: 'P-1', type: own('IS_BUILT_INTO'), to: 'U-1', words: 'Part P-1 is built into unit U-1.', document: 'one', ...from },
      { from: 'Nordwerk', type: own('DELIVERS'), to: 'P-1', words: 'Supplier Nordwerk delivers part P-1.', document: 'one', ...from },
      { from: 'U-1', type: own('IS_WAITED_FOR_BY'), to: '4711', words: 'Unit U-1 is waited for by order 4711.', document: 'two', ...from },
    ])
    const writer = g().writer()
    expect(await writer.now(AREA, base)).toMatchObject({ state: 'ready', facts: 4, things: 5, wanted: 4, waiting: 0, differences: 0, problem: null, comparedAt: expect.any(Date) as never })
  })

  test('follows a fact that is taken back, one that is refused, a name that is joined and taken apart, and a document that changes', async () => {
    const base = await made([{ key: 'one', text: page('Supplier Nordwerk delivers part P-1.', 'Supplier Nordwerk GmbH delivers part P-2.') }])
    const pairs = async () => (await relations(base)).map(({ from, to }) => `${from}: ${to}`).sort()
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['Nordwerk', 'Nordwerk GmbH', 'P-1', 'P-2'])
    await joinAll(w, base)
    await g().settle()
    expect(await nodes(base)).toEqual([{ name: 'Nordwerk', labels: expect.anything() as never, also: ['Nordwerk GmbH'] }, { name: 'P-1', labels: expect.anything() as never, also: [] }, { name: 'P-2', labels: expect.anything() as never, also: [] }])
    expect(await pairs()).toEqual(['Nordwerk: P-1', 'Nordwerk: P-2'])
    const [pair] = (await w.facts.pairs(AREA, EDDIE, base, { state: 'same' })).pairs
    await w.facts.decidePair(AREA, EDDIE, base, [pair!.one.id, pair!.two.id], { was: 'same', is: 'two' })
    await g().settle()
    expect(await pairs()).toEqual(['Nordwerk GmbH: P-2', 'Nordwerk: P-1'])

    const { document } = (await w.facts.waiting(AREA, EDDIE, base)).groups[0] ?? { document: null }
    expect(document).toBeNull()
    const [supplier] = (await w.facts.things(AREA, EDDIE, base, { find: 'Nordwerk GmbH' })).things
    const { facts } = await w.facts.around(AREA, EDDIE, base, supplier!.id)
    await w.facts.decide(AREA, EDDIE, base, [facts[0]!.id], { was: 'approved', is: 'draft' })
    await g().settle()
    // the last fact about both of them went, so they went, too
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['Nordwerk', 'P-1'])
    await w.facts.decide(AREA, EDDIE, base, [facts[0]!.id], { was: 'draft', is: 'approved' })
    await g().settle()
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['Nordwerk', 'Nordwerk GmbH', 'P-1', 'P-2'])

    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'one', text: page('Supplier Nordwerk GmbH delivers part P-2.') }] })
    await w.read()
    await w.readFacts()
    await g().settle()
    expect(await pairs()).toEqual(['Nordwerk GmbH: P-2'])
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['Nordwerk GmbH', 'P-2'])
  })

  test('of a document that is deleted is gone, and what another one says as well stays', async () => {
    const base = await made([{ key: 'one', text: page('Part P-1 is built into unit U-1.', 'Supplier Zwirbelmann delivers part P-1.') }, { key: 'two', text: page('Part P-1 is built into unit U-1.') }])
    expect(await relations(base)).toHaveLength(3)
    await w.bases.change(AREA, EDDIE, base, { remove: ['one'] })
    await w.read()
    await g().settle()
    expect((await relations(base)).map(({ document }) => document)).toEqual(['two'])
    expect(JSON.stringify(await g().sees('MATCH (n) RETURN properties(n) AS its'))).not.toContain('Zwirbelmann')
  })

  test('is brought there in the order in which it changed here: by the number of the change, not by how that number is written', async () => {
    const base = await made()
    const { id } = await graphOf(base)
    const read = await w.t.store.inArea(AREA, async (tx) => {
      await addGraphChanges(tx, id, Array.from({ length: 120 }, (_, at) => ({ what: 'thing', id: String(900_000 + at) })))
      return nextGraphChanges(tx, id, 110)
    })
    expect(read.map((change) => change.id)).toEqual(Array.from({ length: 110 }, (_, at) => String(900_000 + at)))
    await g().settle()
    expect(await w.t.store.inArea(AREA, (tx) => countGraphChanges(tx, id))).toBe(0)
  })
  test('of two bases in one database is apart, also when both know the same names, and taking one away leaves the other', async () => {
    const [one, other] = [await made(), await made()]
    const [a, b] = [await nodes(one), await nodes(other)]
    expect([a, b.map(({ name }) => name)]).toEqual([b, a.map(({ name }) => name)])
    const ids = await g().sees('MATCH (n) WHERE n.base IN $bases RETURN DISTINCT n.id AS id', { bases: [one, other] })
    expect(ids).toHaveLength(10)
    expect(await g().writer().takeAway(AREA, one, { by: 'ada', reason: '', replaces: null })).toBe(true)
    await g().settle()
    expect([await nodes(one), await relations(one), (await nodes(other)).length, (await relations(other)).length]).toEqual([[], [], 5, 4])
    expect(g().taken.at(-1)).toEqual({ base: one, connection: `facts-${one}` })
  })

  test('has a kind with an umlaut and a space, one that is called like the label of every node, two that are called alike, and signs that mean something to Cypher', async () => {
    const base = await made([{ key: 'one', text: page('Part P-1 is built into unit U-1.', 'Unit U-1 is waited for by order 4711.', 'Unit U-1 stands in site hall `North` {x: 1}.') }], {
      map: {
        kinds: KINDS.kinds.map((kind) => ({ ...kind, title: ({ part: 'Größeres Bauteil', unit: 'Thing', order: 'A `b` $c', site: 'A_`b` $c' } as Record<string, string>)[kind.id] ?? kind.title })),
        links: KINDS.links.map((link) => (link.id === 'built_into' ? { ...link, title: 'gehört zu `x`]-() DETACH DELETE n //' } : link)),
      },
    })
    const labels = (await nodes(base)).map(({ name, labels }) => [name, labels.filter((label) => label !== own('Thing'))])
    expect(labels).toEqual([['4711', [own('A_`b`_$c_order')]], ['P-1', [own('Größeres_Bauteil')]], ['U-1', [own('Thing_unit')]], ['hall `North` {x: 1}', [own('A_`b`_$c_site')]]])
    expect((await relations(base)).map(({ type }) => type)).toContain(own('GEHÖRT_ZU_`X`]-()_DETACH_DELETE_N_//'))
    pathFor('P-1', [{ link: 'built_into' }], 'unit')
    expect((await w.facts.ask(AREA, SVEN, base, 'Where is P-1?')).facts.map(({ words }) => words)).toEqual(['Part P-1 is built into unit U-1.'])
    w.says.now = careful
    expect(g().problems).toEqual([])
  })

  test('is called otherwise when somebody chooses another prefix or another name, and nothing of the old one is left', async () => {
    const base = await made()
    const other = `Z${g().prefix}`
    g().connect(base, { keeps: { prefix: other, names: { kinds: { part: 'Ersatzteil' }, links: { delivers: 'liefert' } } } })
    // until everything has its new name, the questions are answered here
    pathFor('P-1', [{ link: 'built_into' }, { link: 'waited_for' }], 'order')
    expect(await askedThere(base, 'Who waits for P-1?')).toEqual({ names: ['4711'], cannot: null, isThere: true })
    w.says.now = careful
    expect((await nodes(base)).find(({ name }) => name === 'P-1')!.labels.sort()).toEqual([`${other}Ersatzteil`, `${other}Thing`].sort())
    expect((await relations(base)).map(({ type }) => type).sort()).toEqual([`${other}IS_BUILT_INTO`, `${other}IS_WAITED_FOR_BY`, `${other}WAS_PLACED_BY`, `${other}liefert`].sort())
    expect(await listed(base)).toMatchObject({ differences: [], hidden: 0 })
    // the rules of the old names go, as far as no other base uses them
    const rules = JSON.stringify(await g().sees('SHOW CONSTRAINTS YIELD name, labelsOrTypes'))
    expect(rules).toContain(`${other}Thing`)
    expect(g().problems).toEqual([])
    await w.facts.setMap(AREA, OLGA, base, { kinds: KINDS.kinds, links: KINDS.links.filter(({ id }) => id !== 'delivers'), trusted: [], version: 1 })
    await g().settle()
    expect((await relations(base)).map(({ type }) => type)).not.toContain(`${other}liefert`)
    expect((await nodes(base)).map(({ name }) => name)).not.toContain('Nordwerk')
  })

  test('is only what may leave the area: of a text that is kept here the numbers go, and the answers are the same', async () => {
    g().leaves.now = (value) => (JSON.stringify(value).includes('Nordwerk') ? null : (JSON.parse(JSON.stringify(value).replaceAll('Süd', '[place]')) as Json))
    const base = await made()
    const all = JSON.stringify(await g().sees('MATCH (n) WHERE n.base = $base OPTIONAL MATCH (n)-[r]->() RETURN properties(n) AS n, properties(r) AS r', { base }))
    expect(all).not.toContain('Nordwerk')
    expect(all).not.toContain('Süd')
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['4711', 'Kranbau [place]', 'P-1', 'U-1', null as never])
    pathFor('Nordwerk', [{ link: 'delivers' }, { link: 'built_into' }, { link: 'waited_for' }, { link: 'placed_by' }], 'customer')
    expect(await askedThere(base, 'Who waits for something of Nordwerk?')).toEqual({ names: ['Kranbau Süd'], cannot: null, isThere: true })
    w.says.now = careful
  })

  test('shows a document only to whom it is open: digests of the roles stand beside a fact, and no role', async () => {
    const base = await made([{ key: 'open', text: page('Part P-40 is built into unit U-3.') }, { key: 'closed', text: page('Unit U-3 is waited for by order 4714.'), readers: ['role:editors'] }])
    const all = JSON.stringify(await g().sees('MATCH ()-[r]->() WHERE r.base = $base RETURN properties(r) AS its', { base }))
    expect([all.includes('editors'), all.includes('readers')]).toEqual([false, true])
    expect(await askedThere(base, ORDERS)).toEqual({ names: [], cannot: 'nothing', isThere: true })
    expect((await w.facts.ask(AREA, EDDIE, base, ORDERS)).answers.map(({ thing }) => thing.name)).toEqual(['4714'])
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'closed', text: page('Unit U-3 is waited for by order 4714.'), readers: 'all' }] })
    await w.read()
    await w.readFacts()
    expect(await askedThere(base, ORDERS)).toEqual({ names: ['4714'], cannot: null, isThere: true })
  })
})

describe('What somebody changes over there', () => {
  const Q = 'Which orders wait because of part P-40?'
  const FORTY = [{ key: 'one', text: page('Part P-40 is built into unit U-3.', 'Supplier Alder AG delivers part P-40.') }, { key: 'two', text: page('Unit U-3 is waited for by order 4714.') }]

  test('is noticed: a node of ours that was deleted is shown, questions are answered here, and it can be put back with its relations', async () => {
    const base = await made(FORTY)
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base DETACH DELETE n', { name: 'U-3', base })
    expect(await askedThere(base, Q)).toEqual({ names: ['4714'], cannot: null, isThere: false })
    const { differences } = await listed(base)
    expect(differences).toMatchObject([{ what: 'thing', kind: 'gone', thing: { kind: 'unit', name: 'U-3' }, facts: 2, mayTakeOver: true, changed: [], held: null }])
    expect(await g().writer().now(AREA, base)).toMatchObject({ state: 'ready', differences: 1 })
    const troubles = (await w.sql`select code, message from troubles where code = ${FACT_GRAPH_TROUBLES.changed} and message like ${`%"${base}"%`}`) as Array<{ message: string }>
    expect(troubles).toHaveLength(1)
    expect(troubles[0]!.message).not.toContain('U-3')

    const [one] = differences
    g().held.is = true
    expect(await there().decide(AREA, EDDIE, base, [{ what: 'thing', id: one!.id, kind: 'gone' }], 'put_back')).toEqual({ settled: 1 })
    // nobody has to decide it twice, and until it is written there the answer comes from here
    expect([(await listed(base)).differences, (await nodes(base)).length, await askedThere(base, Q)]).toEqual([[], 3, { names: ['4714'], cannot: null, isThere: false }])
    g().held.is = false
    await g().settle()
    expect(await askedThere(base, Q)).toEqual({ names: ['4714'], cannot: null, isThere: true })
    expect([(await nodes(base)).length, (await relations(base)).length, (await listed(base)).differences]).toEqual([4, 3, []])
    expect([...(await w.sql`select 1 from troubles where code = ${FACT_GRAPH_TROUBLES.changed} and message like ${`%"${base}"%`}`)]).toEqual([])
  })

  test.each([
    { name: 'a relation that somebody made there, which nobody here knows', does: "CREATE (u)-[n:`TYPE`]->(other) SET n.id = 'theirs', n.number = 999999999, n.base = r.base, n.readers = r.readers" },
    { name: 'a fact of ours that begins at another thing there', does: "WITH u, other, r, properties(r) AS p DELETE r CREATE (u)-[n:`TYPE`]->(other) SET n = p" },
  ])('answers nobody while it says something else than what stands here: $name', async ({ does }) => {
    const base = await made([...FORTY, { key: 'apart', text: page('Unit U-9 is waited for by order 4799.') }])
    expect(await askedThere(base, Q)).toEqual({ names: ['4714'], cannot: null, isThere: true })
    const type = own('IS_WAITED_FOR_BY')
    await g().sees(`MATCH (u { base: $base, name: 'U-3' }), (:\`${own('Thing')}\` { base: $base, name: 'U-9' })-[r:\`${type}\`]->(other) ${does.replace('TYPE', type)}`, { base })
    expect(await g().sees('MATCH (u { base: $base, name: $name })-->(o) RETURN o.name AS name ORDER BY name', { base, name: 'U-3' })).toEqual([{ name: '4714' }, { name: '4799' }])
    expect(await askedThere(base, Q)).toEqual({ names: ['4714'], cannot: null, isThere: false })
  })

  test('can be taken over: whoever deletes a node says that its facts are not right, and they are refused in the name of the person who takes it over', async () => {
    const base = await made(FORTY)
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base DETACH DELETE n', { name: '4714', base })
    await g().settle()
    const [one] = (await listed(base)).differences
    // a program cannot say it, whoever may not decide about facts neither, and one that has seen something else changes nothing
    expect(await there().decide(AREA, ROBOT, base, [one!], 'take_over').catch((error: { code: string }) => error.code)).toBe('person_only')
    expect(await there().decide(AREA, SVEN, base, [one!], 'take_over').catch((error: { code: string }) => error.code)).toBe('not_allowed')
    expect(await there().decide(AREA, EDDIE, base, [{ ...one!, kind: 'changed' }], 'take_over')).toEqual({ settled: 0 })
    expect(await there().decide(AREA, EDDIE, base, [one!], 'take_over')).toEqual({ settled: 1 })
    expect((await listed(base)).differences).toEqual([])
    expect(await askedThere(base, Q)).toEqual({ names: [], cannot: 'nothing', isThere: true })
    expect((await listed(base)).differences).toEqual([])
    const refused = (await w.sql`select state, decided_by as by from knowledge_facts where base_id = ${base} and state = 'refused'`) as Array<{ by: string }>
    expect(refused).toHaveLength(1)
    expect(refused[0]!.by).toBe('eddie')
    expect((await w.record()).filter(({ type }) => type.startsWith('base.graph_')).at(-1)).toEqual({ type: 'base.graph_taken_over', by: 'eddie', details: { base, count: 1, facts: 1 } })
    expect(JSON.stringify(await w.record())).not.toContain('4714')
  })

  test('of one relation is one line: taken over it is refused, put back it is there again', async () => {
    const base = await made(FORTY)
    const cut = () => g().sees(`MATCH ()-[r:\`${own('DELIVERS')}\`]->() WHERE r.base = $base DELETE r`, { base })
    await cut()
    await g().settle()
    const { differences } = await listed(base)
    expect(differences).toMatchObject([{ what: 'fact', kind: 'gone', fact: { link: 'delivers', words: 'Supplier Alder AG delivers part P-40.' }, thing: null, mayTakeOver: true }])
    await there().decide(AREA, EDDIE, base, differences, 'put_back')
    await g().settle()
    expect(await relations(base)).toHaveLength(3)
    await cut()
    await g().settle()
    await there().decide(AREA, EDDIE, base, (await listed(base)).differences, 'take_over')
    await g().settle()
    expect([(await relations(base)).length, (await nodes(base)).map(({ name }) => name), (await listed(base)).differences]).toEqual([2, ['4714', 'P-40', 'U-3'], []])
  })

  test('of a name is taken over as the name of the thing, and what the documents write stays another name of it', async () => {
    const base = await made(FORTY)
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base SET n.name = $new', { name: 'Alder AG', new: 'Alder Group', base })
    await lookedThrough()
    const { differences } = await listed(base)
    expect(differences).toMatchObject([{ what: 'thing', kind: 'changed', thing: { name: 'Alder AG' }, changed: [{ name: 'name', there: 'Alder Group' }], mayTakeOver: true }])
    expect(await there().decide(AREA, EDDIE, base, differences, 'take_over')).toEqual({ settled: 1 })
    await g().settle()
    expect((await listed(base)).differences).toEqual([])
    expect((await nodes(base)).find(({ name }) => name === 'Alder Group')).toMatchObject({ also: ['Alder AG'] })
    const [thing] = (await w.facts.things(AREA, EDDIE, base, { find: 'alder ag' })).things
    expect(thing).toMatchObject({ name: 'Alder Group', also: ['Alder AG'] })
    // a document that writes the old name is read again, and it is the same thing. The last one that says it takes both names along
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'three', text: page('Supplier Alder AG delivers part P-50.') }] })
    await w.read()
    await readAndApprove(base)
    await g().settle()
    expect((await relations(base)).filter(({ from }) => from === 'Alder Group').map(({ to }) => to).sort()).toEqual(['P-40', 'P-50'])
    for (const name of ['one', 'three']) await w.bases.erase(AREA, OLGA, base, name)
    await g().settle()
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['4714', 'U-3'])
    expect((await w.sql`select name from knowledge_things where base_id = ${base} order by name`).map(({ name }: { name: string }) => name)).toEqual(['4714', 'U-3'])
  })

  test('of a thing that changes here at the same time is not written over: both names stand on the page until somebody decides', async () => {
    const base = await made(FORTY)
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base SET n.name = $new', { name: 'Alder AG', new: 'Alder Group', base })
    const [thing] = (await w.facts.things(AREA, EDDIE, base, { find: 'alder ag' })).things
    // nobody has looked over there since: the write itself finds it
    expect(await w.t.store.inArea(AREA, (tx) => renameThing(tx, base, thing!.id, { name: 'Alder SE', key: 'alder se', loose: 'alder se' }, 'eddie', new Date()))).toBe('done')
    await g().settle()
    const names = async () => (await nodes(base)).map(({ name }) => name)
    expect(await names()).toEqual(['4714', 'Alder Group', 'P-40', 'U-3'])
    const { differences } = await listed(base)
    expect(differences).toMatchObject([{ what: 'thing', kind: 'changed', thing: { name: 'Alder SE' }, changed: [{ name: 'name', there: 'Alder Group' }] }])
    expect(await there().decide(AREA, EDDIE, base, differences, 'put_back')).toEqual({ settled: 1 })
    await g().settle()
    expect([await names(), (await listed(base)).differences]).toEqual([['4714', 'Alder SE', 'P-40', 'U-3'], []])
  })

  test('to a name that another thing has is refused with a reason, and put back', async () => {
    const base = await made([{ key: 'one', text: page('Supplier Alder AG delivers part P-40.', 'Supplier Birke Holding delivers part P-40.') }])
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base SET n.name = $new', { name: 'Alder AG', new: 'birke  holding', base })
    await lookedThrough()
    const { differences } = await listed(base)
    expect(await there().decide(AREA, EDDIE, base, differences, 'take_over').catch((error: Error) => error.message)).toContain('Another thing of this base has this name already.')
    expect(await there().decide(AREA, EDDIE, base, differences, 'put_back')).toEqual({ settled: 1 })
    await g().settle()
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['Alder AG', 'Birke Holding', 'P-40'])
  })

  test('of the words of a document can only be put back, and a label or a value of their own on our node is no difference', async () => {
    const base = await made(FORTY)
    await g().sees(`MATCH ()-[r:\`${own('DELIVERS')}\`]->() WHERE r.base = $base SET r.words = 'Something else.'`, { base })
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base SET n.colour = \'red\', n:Important', { name: 'P-40', base })
    await lookedThrough()
    const { differences } = await listed(base)
    expect(differences).toMatchObject([{ what: 'fact', kind: 'changed', changed: [{ name: 'words', there: 'Something else.' }], mayTakeOver: false }])
    expect(await there().decide(AREA, EDDIE, base, differences, 'take_over')).toEqual({ settled: 0 })
    await there().decide(AREA, EDDIE, base, differences, 'put_back')
    await g().settle()
    expect((await relations(base)).map(({ words }) => words)).toContain('Supplier Alder AG delivers part P-40.')
    // what they have made of our node stays, whatever is written afterwards
    await w.facts.setMap(AREA, OLGA, base, { kinds: KINDS.kinds.map((kind) => (kind.id === 'part' ? { ...kind, title: 'Spare' } : kind)), links: KINDS.links, trusted: [], version: 1 })
    await g().settle()
    expect(await g().sees('MATCH (n { name: $name }) WHERE n.base = $base RETURN n.colour AS colour, labels(n) AS labels', { name: 'P-40', base })).toEqual([{ colour: 'red', labels: expect.arrayContaining(['Important', own('Spare'), own('Thing')]) as never }])
  })

  test('is shown to a person only as far as they may read the documents that say it', async () => {
    const base = await made([{ key: 'open', text: page('Part P-40 is built into unit U-3.') }, { key: 'closed', text: page('Unit U-3 is waited for by order 4714.'), readers: ['role:finance-head'] }])
    await w.facts.begin(AREA, OLGA, base, { sources: null, names: null, again: false }, 5)
    await w.readFacts()
    await approveClosed(base)
    await g().settle()
    expect(await relations(base)).toHaveLength(2)
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base DETACH DELETE n', { name: '4714', base })
    await g().settle()
    expect(await listed(base)).toMatchObject({ differences: [], hidden: 1 })
    expect(await listed(base, OLGA)).toMatchObject({ differences: [{ thing: { name: '4714' } }], hidden: 0 })
    const { id } = (await listed(base, OLGA)).differences[0]!
    expect(await there().decide(AREA, EDDIE, base, [{ what: 'thing', id, kind: 'gone' }], 'take_over')).toEqual({ settled: 0 })
    expect(await there().decide(AREA, OLGA, base, [{ what: 'thing', id, kind: 'gone' }], 'put_back')).toEqual({ settled: 1 })
    await g().settle()
    // of a node about which they may read one fact of two, they take over that one. The other one is still right, and comes back with the node
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base DETACH DELETE n', { name: 'U-3', base })
    await g().settle()
    expect(await there().decide(AREA, EDDIE, base, (await listed(base)).differences, 'take_over')).toEqual({ settled: 1 })
    await g().settle()
    expect((await relations(base)).map(({ from, to }) => [from, to])).toEqual([['U-3', '4714']])
    expect(await listed(base, OLGA)).toEqual({ differences: [], hidden: 0, next: null })
  })
  /** What only the head of finance may read, they approve. */
  async function approveClosed(base: string): Promise<void> {
    for (const { document } of (await w.facts.waiting(AREA, OLGA, base)).groups) await w.facts.decide(AREA, OLGA, base, (await w.facts.ofDocument(AREA, OLGA, base, document)).facts.map(({ id }) => id), { was: 'draft', is: 'approved' })
  }

  test('never touches what is not ours: a node that they hang on ours stays with it, and the owner of the base says whose it is', async () => {
    const before = JSON.stringify(await theirs())
    const base = await made(FORTY)
    await g().sees('MATCH (n { name: $name }) WHERE n.base = $base CREATE (:Machine { id: 7, name: \'M-7\' })-[:USES { since: 2020 }]->(n)', { name: 'Alder AG', base })
    await w.bases.change(AREA, EDDIE, base, { remove: ['one'] })
    await w.read()
    await g().settle()
    // no fact of the document is left, and the node to which something of theirs leads waits for a person
    expect((await relations(base)).map(({ document }) => document)).toEqual(['two'])
    expect(await listed(base)).toMatchObject({ differences: [], hidden: 1 })
    expect((await listed(base, OLGA)).differences).toMatchObject([{ kind: 'held', thing: null, held: { name: 'Alder AG', by: ['USES'], relations: 1 }, mayTakeOver: true }])
    // questions are asked there meanwhile: nothing of ours is missing
    expect(await askedThere(base, 'Which units does order 4714 wait for?')).toMatchObject({ cannot: 'cannot' })
    const { differences } = await listed(base, OLGA)
    expect(await there().decide(AREA, EDDIE, base, differences, 'take_over')).toEqual({ settled: 0 })
    expect(await there().decide(AREA, OLGA, base, differences, 'take_over')).toEqual({ settled: 1 })
    await g().settle()
    expect(await listed(base, OLGA)).toEqual({ differences: [], hidden: 0, next: null })
    expect(await g().sees('MATCH (:Machine { id: 7 })-[r:USES]->(n) RETURN n.name AS name, n.id AS id, n.base AS base, r.since AS since')).toEqual([{ name: 'Alder AG', id: null, base: null, since: 2020 }])
    await g().sees('MATCH (m:Machine { id: 7 })-[:USES]->(n) DETACH DELETE m, n')
    expect(JSON.stringify(await theirs())).toBe(before)
  })
  const theirs = () => g().sees('MATCH (n) WHERE n.base IS NULL RETURN labels(n) AS labels, properties(n) AS its ORDER BY elementId(n)')

  test('that nobody here knows is taken away when it bears our key, and left alone when it does not', async () => {
    const base = await made(FORTY)
    const { key } = await graphOf(base)
    await g().sees(`CREATE (:\`${own('Thing')}\`:\`${own('Part')}\` { id: $id, number: 999999, name: 'P-999', base: $base })`, { id: `${key}-999999`, base })
    await g().sees(`CREATE (:\`${own('Part')}\` { name: 'P-998' })`)
    await g().settle()
    expect((await nodes(base)).map(({ name }) => name)).not.toContain('P-999')
    expect(await g().sees(`MATCH (n:\`${own('Part')}\` { name: 'P-998' }) RETURN n.name AS name`)).toEqual([{ name: 'P-998' }])
    await g().sees(`MATCH (n:\`${own('Part')}\` { name: 'P-998' }) DETACH DELETE n`)
  })
})

describe('A name that a person has given', () => {
  test('and the one before change places when it was another name of the same thing', async () => {
    const base = await made([{ key: 'one', text: page('Supplier Nordwerk delivers part P-1.') }, { key: 'two', text: page('Supplier Nordwerk GmbH delivers part P-2.') }])
    await joinAll(w, base)
    const [thing] = (await w.facts.things(AREA, EDDIE, base, { find: 'nordwerk' })).things
    const rename = (name: string) => w.t.store.inArea(AREA, (tx) => renameThing(tx, base, thing!.id, { name, key: name.toLowerCase(), loose: 'nordwerk' }, 'eddie', new Date()))
    expect(await rename('Nordwerk GmbH')).toBe('done')
    expect((await w.facts.things(AREA, EDDIE, base, { find: 'nordwerk' })).things).toEqual([{ id: thing!.id, kind: 'supplier', name: 'Nordwerk GmbH', also: ['Nordwerk'] }])
    const said = await w.facts.around(AREA, EDDIE, base, thing!.id)
    // each document still says its own name
    expect(said.facts.map(({ words, from }) => [words, from.name]).sort()).toEqual([['Supplier Nordwerk GmbH delivers part P-2.', 'Nordwerk GmbH'], ['Supplier Nordwerk delivers part P-1.', 'Nordwerk']])
    await g().settle()
    expect((await nodes(base)).map(({ name }) => name)).toEqual(['Nordwerk GmbH', 'P-1', 'P-2'])
    expect(await w.t.store.inArea(AREA, async (tx) => countDifferences(tx, (await listFactGraphs(tx, base))[0]!.id))).toBe(0)
  })
})
