/**
 * The whole graph on a real PostgreSQL (KNW-5, #2159): the picture, the lists and the file have the numbers that somebody else counts out of the same rows, for every filter and for two people with
 * different rights; what to look at; the shortest way; a part when there is too much; and the record.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type LookedAt, ONLY_HERE } from '../../../knowledge-bases/there.ts'
import { dayOf } from '../../../ledger/index.ts'
import { manyFacts } from '../../__tests__/many.ts'
import { AREA, EDDIE, type FactsWorld, factsWorld, NILS, OLGA, SVEN } from '../../__tests__/world.ts'
import { type FactsDeskParts, KnowledgeFacts } from '../../index.ts'
import { savedAsJson } from '../file.ts'
import type { WholeFilter } from '../desk.ts'

let w: FactsWorld
let all: Row[]
beforeAll(async () => {
  w = await factsWorld()
  await manyFacts(w, { facts: 3_000, hub: 400 })
  const { sql } = w
  await sql`select setval(pg_get_serial_sequence('knowledge_things', 'id'), 200000000)`
  // of everything something: facts that wait, that a rule approved, that nobody was asked about; months; secret documents; and names that a person has joined
  await sql`update knowledge_facts set state = 'draft', decided_by = null, decided_at = null where id % 7 = 0`
  await sql`update knowledge_facts set state = 'refused' where id % 41 = 1 and state = 'approved'`
  await sql`update knowledge_facts set state = 'gone' where id % 43 = 2 and state = 'approved'`
  await sql`update knowledge_facts set by_rule = true where id % 3 = 0 and state = 'approved'`
  await sql`update knowledge_facts set sure = 40 + id % 61 where id % 5 <> 0`
  await sql`update knowledge_facts set made_at = timestamptz '2026-11-01T00:00:00Z' + (id % 60) * interval '13 hours'`
  // what only the people of the editors may read
  await sql`update search_documents set readers = array['role:editors'] where name in ('doc-3', 'doc-7', 'doc-11', 'doc-12')`
  // and things that nothing else names
  await sql`update knowledge_facts set document_id = (select id from search_documents where name = 'doc-7') where to_id > 100000000 and to_id % 50 = 0`
  await sql`update knowledge_things set root_id = id - 1 where name like 'Thing %-50'`
  await sql`analyze knowledge_facts, knowledge_things, search_documents`
  all = (await sql`
    select f.id::int as id, a.kind as "fromKind", b.kind as "toKind", a.root_id::int as "from", b.root_id::int as "to", f.link, f.state, f.by_rule as "byRule", f.sure::int as sure, f.made_at as "foundAt", d.name as document, d.readers is not null as "isSecret"
    from knowledge_facts f join knowledge_things a on a.id = f.from_id join knowledge_things b on b.id = f.to_id join search_documents d on d.id = f.document_id order by f.id`) as Row[]
}, 60_000)
afterAll(() => w.drop())

interface Row {
  id: number
  fromKind: string
  toKind: string
  from: number
  to: number
  link: string
  state: string
  byRule: boolean
  sure: number | null
  foundAt: Date
  document: string
  isSecret: boolean
}
const BIG = 'big'
/** The same question as the program has it, asked of the plain rows. */
function rowsFor(filter: WholeFilter, maySeeAll: boolean): Row[] {
  const { kinds = [], links = [], document = null, sinceDay = null, untilDay = null, sure = null, confirmed = 'yes' } = filter
  return all.filter((row) =>
    (maySeeAll || !row.isSecret) &&
    (confirmed === 'no' ? row.state === 'draft' : confirmed === 'all' ? ['draft', 'approved'].includes(row.state) : row.state === 'approved') &&
    (confirmed === 'person' ? !row.byRule : confirmed === 'rule' ? row.byRule : true) &&
    (kinds.length === 0 || kinds.includes(row.fromKind) || kinds.includes(row.toKind)) && (links.length === 0 || links.includes(row.link)) && (document === null || row.document === document) &&
    (sure === null || (row.sure !== null && row.sure >= sure)) &&
    (sinceDay === null || dayOf(row.foundAt, 'Europe/Berlin') >= sinceDay) && (untilDay === null || dayOf(row.foundAt, 'Europe/Berlin') <= untilDay))
}
const thingsOf = (rows: readonly Row[], kind?: string): number => new Set(rows.flatMap((row) => [...(kind === undefined || row.fromKind === kind ? [row.from] : []), ...(kind === undefined || row.toKind === kind ? [row.to] : [])])).size

const FILTERS: Record<string, WholeFilter> = {
  'nothing chosen': {}, 'one kind': { kinds: ['k2'] }, 'two kinds': { kinds: ['k0', 'k5'] }, 'a kind that nobody has': { kinds: ['nothing'] }, 'one relation': { links: ['l1'] }, 'three relations': { links: ['l0', 'l3', 'l5'] },
  'a relation and a kind that has none of it': { links: ['l1'], kinds: ['k6'] }, 'a document': { document: 'doc-5' }, 'a secret document': { document: 'doc-7' }, 'a document that is not there': { document: 'doc-999' },
  'from a day': { sinceDay: '2026-11-20' }, 'until a day': { untilDay: '2026-11-15' }, 'one day': { sinceDay: '2026-11-14', untilDay: '2026-11-14' }, 'a time that ends before it begins': { sinceDay: '2026-11-20', untilDay: '2026-11-01' },
  'over 70 %': { sure: 70 }, 'over 0 %': { sure: 0 }, 'quite sure': { sure: 100 }, 'by a person': { confirmed: 'person' }, 'by the rule': { confirmed: 'rule' }, 'what waits': { confirmed: 'no' }, 'approved and waiting': { confirmed: 'all' },
  'everything at once': { kinds: ['k1', 'k3'], links: ['l0', 'l2', 'l3'], sure: 55, sinceDay: '2026-11-03', untilDay: '2026-11-28', confirmed: 'all' }, 'a document by the rule': { document: 'doc-20', confirmed: 'rule' },
}

describe.each([['Eddie, who may read everything,', EDDIE, true], ['Sven, who may not read some documents,', SVEN, false]] as const)('%s', (_name, asker, maySeeAll) => {
  test.each(Object.entries(FILTERS))('gets the same numbers in the picture and in every list: %s', async (_filter, filter) => {
    const rows = rowsFor(filter, maySeeAll)
    const at = [AREA, asker, BIG, filter] as const
    const picture = await w.facts.whole.picture(...at)
    expect(picture).toMatchObject({ facts: rows.length, things: thingsOf(rows), isPart: false, isCrowded: false, version: 1 })
    // each kind with its things and its facts, and each line
    const kinds = [...new Set(rows.flatMap(({ fromKind, toKind }) => [fromKind, toKind]))].sort()
    expect(picture.circles.map(({ kind, things, facts }) => [kind, things, facts])).toEqual(kinds.map((kind) => [kind, thingsOf(rows, kind), rows.filter((row) => row.fromKind === kind || row.toKind === kind).length]))
    const lines = Map.groupBy(rows, ({ fromKind, link, toKind }) => `${fromKind} ${link} ${toKind}`)
    expect(new Map(picture.lines.map(({ from, link, to, facts }) => [`${from} ${link} ${to}`, facts]))).toEqual(new Map([...lines].map(([line, those]) => [line, those.length])))
    // the lists
    const facts = await w.facts.whole.facts(...at)
    expect(facts.count).toBe(rows.length)
    expect(facts.facts.map(({ id }) => Number(id))).toEqual(rows.slice(0, 50).map(({ id }) => id))
    expect((await w.facts.whole.things(...at)).count).toBe(picture.things)
    for (const { kind, things } of picture.circles) expect((await w.facts.whole.things(...at, { kind, limit: 1 })).count).toBe(things)
    for (const { from, to, link, facts: those } of picture.lines) expect((await w.facts.whole.facts(AREA, asker, BIG, { ...filter, links: [link], from, to }, { limit: 1 })).count).toBe(those)
  })

  test('comes to the end of each list, and finds everything there once', async () => {
    const [ids, things] = [[] as number[], new Map<string, number>()]
    for (let after: string | null = null; ; ) {
      const page = await w.facts.whole.facts(AREA, asker, BIG, {}, { after, limit: 200 })
      expect(page.count === null).toBe(after !== null)
      ids.push(...page.facts.map(({ id }) => Number(id)))
      if (page.next === null) break
      after = page.next
    }
    const rows = rowsFor({}, maySeeAll)
    expect(ids).toEqual(rows.map(({ id }) => id))
    for (const by of ['facts', 'name'] as const) {
      things.clear()
      let before: { facts: number; name: string } | null = null
      for (let after = 0; ; ) {
        const page = await w.facts.whole.things(AREA, asker, BIG, {}, { by, after, limit: 200 })
        for (const thing of page.things) {
          if (by === 'facts' && before) expect(thing.facts).toBeLessThanOrEqual(before.facts)
          things.set(thing.id, thing.facts)
          before = thing
        }
        if (page.next === null) break
        after = page.next
      }
      expect(things.size).toBe(thingsOf(rows))
      for (const [id, count] of [...things].slice(0, 40)) expect(count).toBe(rows.filter((row) => row.from === Number(id) || row.to === Number(id)).length)
    }
  })
})

describe('Inside of a kind', () => {
  test('stand groups with their names, and what they are around, until the things themselves come', async () => {
    const first = await w.facts.whole.picture(AREA, EDDIE, BIG, {}, { open: ['k1'] })
    const inside = first.circles.filter((circle) => circle.inside === 'k1')
    expect(inside.reduce((sum, { things }) => sum + things, 0)).toBe(first.circles.find(({ place }) => place === 'k1')!.things)
    expect(inside[0]).toMatchObject({ what: 'around', thing: { id: '1', kind: 'k0', name: 'Thing 0-1' }, opens: true, isOpen: false })
    // the four hundred that only thing 1 belongs to have nothing else in common than the beginning of their names
    const second = await w.facts.whole.picture(AREA, EDDIE, BIG, {}, { open: [inside[0]!.place] })
    const named = second.circles.filter((circle) => circle.inside === inside[0]!.place)
    expect(named.map(({ what }) => what)).toEqual(expect.arrayContaining(['names']))
    const [begins, ends] = named.find(({ what }) => what === 'names')!.names!
    expect(begins.localeCompare(ends, 'en')).toBeLessThan(0)
    // and the list of that place has just those
    expect((await w.facts.whole.things(AREA, EDDIE, BIG, {}, { place: named[0]!.place, limit: 200 })).count).toBe(named[0]!.things)
    const third = await w.facts.whole.picture(AREA, EDDIE, BIG, {}, { open: [named[0]!.place] })
    const things = third.circles.filter(({ inside: at, what }) => at === named[0]!.place && what === 'thing')
    expect(things).toHaveLength(named[0]!.things)
    expect(things.every(({ thing }) => thing!.name !== '?' && thing!.kind === 'k1')).toBe(true)
  })

  test('a thing is found by its name, and the picture opens the way to it', async () => {
    const number = rowsFor({}, true).filter(({ to }) => to > 100_000_300).at(-1)!.to - 100_000_000
    const { things: [found] } = await w.facts.whole.things(AREA, EDDIE, BIG, {}, { find: `hub ${number}` })
    expect(found).toMatchObject({ name: `Hub ${number}`, kind: 'k1', facts: 1 })
    const picture = await w.facts.whole.picture(AREA, EDDIE, BIG, {}, { things: [found!.id] })
    expect(picture.at).toMatchObject([{ thing: found!.id }])
    expect(picture.circles.find(({ place }) => place === picture.at[0]!.place)).toMatchObject({ what: 'thing', thing: { name: `Hub ${number}` } })
    // those of a way, each with its place. One that nobody knows takes nothing from the others
    const several = await w.facts.whole.picture(AREA, EDDIE, BIG, {}, { things: ['99999999999', '1', found!.id, '1'] })
    expect(several.at).toEqual([{ thing: '1', place: expect.any(String) }, picture.at[0]!])
    for (const { thing, place } of several.at) expect(several.circles.find((circle) => circle.place === place)).toMatchObject({ what: 'thing', thing: { id: thing } })
    // one that is not among these facts, or not for this one
    expect((await w.facts.whole.picture(AREA, EDDIE, BIG, { links: ['l4'] }, { things: [found!.id] })).at).toEqual([])
    expect((await w.facts.whole.picture(AREA, EDDIE, BIG, {}, { things: ['99999999999'] })).at).toEqual([])
    expect(await w.facts.whole.things(AREA, EDDIE, BIG, {}, { find: 'nothing like this' })).toMatchObject({ things: [], count: 0, next: null })
    expect((await w.facts.whole.things(AREA, EDDIE, BIG, {}, { find: '100%_' })).count).toBe(0)
  })

  test('there is never a hint of what somebody may not read', async () => {
    const secret = new Set(all.filter(({ isSecret }) => isSecret).flatMap(({ from, to }) => [from, to]))
    for (const row of rowsFor({ confirmed: 'all' }, false)) for (const thing of [row.from, row.to]) secret.delete(thing)
    expect(secret.size).toBeGreaterThanOrEqual(5)
    const [id] = secret
    for (const filter of [{}, { confirmed: 'all' }] as WholeFilter[]) {
      const picture = await w.facts.whole.picture(AREA, SVEN, BIG, filter, { open: ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6'], things: [String(id)] })
      expect(picture.at).toEqual([])
      expect(picture.circles.filter(({ thing }) => thing && secret.has(Number(thing.id)))).toEqual([])
      const list = await w.facts.whole.things(AREA, SVEN, BIG, filter, { by: 'name', limit: 200 })
      expect(list.things.filter((thing) => secret.has(Number(thing.id)))).toEqual([])
      expect(await w.facts.whole.way(AREA, SVEN, BIG, filter, String(id), '1')).toMatchObject({ start: null, steps: null })
    }
    const looks = await w.facts.whole.looks(AREA, SVEN, BIG)
    expect(looks.alone.first.filter(({ thing }) => secret.has(Number(thing.id)) && !all.some((row) => !row.isSecret && [row.from, row.to].includes(Number(thing.id))))).toEqual([])
  })

  test('is nothing for whoever may not read the base, and for one that is not there', async () => {
    const { whole } = w.facts
    const all: Record<string, () => Promise<unknown>> = {
      picture: () => whole.picture(AREA, NILS, BIG, {}), things: () => whole.things(AREA, NILS, BIG, {}), facts: () => whole.facts(AREA, NILS, BIG, {}), looks: () => whole.looks(AREA, NILS, BIG),
      way: () => whole.way(AREA, NILS, BIG, {}, '1', '2'), save: () => whole.save(AREA, NILS, BIG, {}, 'json'), 'no base': () => whole.picture(AREA, EDDIE, 'no-base', {}),
    }
    for (const [name, work] of Object.entries(all)) expect([name, await work().catch((error: { code?: string }) => error.code)]).toEqual([name, 'not_there'])
  })
})

describe('A large graph', () => {
  const desk = (whole: FactsDeskParts['whole']): KnowledgeFacts => new KnowledgeFacts({ store: w.t.store, clock: w.clock, drafts: { hasModel: () => false } as never, hasModel: () => false, ring: () => {}, whole: whole! })
  test('is a part when there are more facts than somebody can look at, always the same one, and says so', async () => {
    const { whole } = desk({ facts: 1_000 })
    const [one, other] = [await whole.picture(AREA, EDDIE, BIG, {}, { open: ['k0', 'k3'] }), await whole.picture(AREA, EDDIE, BIG, {}, { open: ['k0', 'k3'] })]
    expect(one).toMatchObject({ isPart: true, facts: 1_000 })
    expect(other).toEqual(one)
    expect(await whole.things(AREA, EDDIE, BIG, {})).toMatchObject({ isPart: true, count: one.things })
    // the list goes over all of them all the same
    expect((await whole.facts(AREA, EDDIE, BIG, {})).count).toBe(rowsFor({}, true).length)
    // the same number of facts, and not one more: it is all there
    const few = rowsFor({ links: ['l2'] }, true).length
    expect(await desk({ facts: few }).whole.picture(AREA, EDDIE, BIG, { links: ['l2'] })).toMatchObject({ isPart: false, facts: few })
    expect(await desk({ facts: few - 1 }).whole.picture(AREA, EDDIE, BIG, { links: ['l2'] })).toMatchObject({ isPart: true, facts: few - 1 })
    expect((await desk({ facts: few - 1 }).whole.looks(AREA, EDDIE, BIG)).isPart).toBe(true)
  })

  test('is a part when the database takes too long, and a sentence when it does not answer at all', async () => {
    const { whole } = desk({ ms: 400, few: 300 })
    const locked = Promise.withResolvers<void>()
    const free = Promise.withResolvers<void>()
    const holding = w.sql.begin(async (sql) => {
      await sql`lock table knowledge_things in access exclusive mode`
      locked.resolve()
      await free.promise
    })
    await locked.promise
    const begun = performance.now()
    expect(await whole.picture(AREA, EDDIE, BIG, {}).catch((error: { code?: string }) => error.code)).toBe('too_slow')
    expect(performance.now() - begun).toBeLessThan(3_000)
    // it is free again while the second look goes on
    const late = whole.picture(AREA, EDDIE, BIG, {})
    await Bun.sleep(600)
    free.resolve()
    await holding
    expect(await late).toMatchObject({ isPart: true, facts: 300 })
    expect(await whole.picture(AREA, EDDIE, BIG, {})).toMatchObject({ isPart: false, facts: rowsFor({}, true).length })
  })
})

describe('The shortest way between two things', () => {
  test('names each fact with its words, and goes over none that somebody may not read or has not chosen', async () => {
    const way = await w.facts.whole.way(AREA, EDDIE, BIG, {}, '100000001', '1')
    expect(way).toMatchObject({ start: { name: 'Hub 1' }, end: { name: 'Thing 0-1' }, isPart: false, notAsked: [], steps: [{ isBack: true, to: { id: '1' }, fact: { link: 'l0', words: 'One of many.', state: 'approved' } }] })
    const [first] = rowsFor({}, true).filter(({ from }) => from !== 1)
    const long = await w.facts.whole.way(AREA, EDDIE, BIG, {}, String(first!.from), '1')
    let at = first!.from
    for (const { fact, isBack, to } of long.steps!) {
      const row = all.find(({ id }) => id === Number(fact.id))!
      expect([isBack ? row.to : row.from, isBack ? row.from : row.to]).toEqual([at, Number(to.id)])
      at = Number(to.id)
    }
    expect(at).toBe(1)
    expect(await w.facts.whole.way(AREA, EDDIE, BIG, { links: ['l5'] }, '100000001', '1')).toMatchObject({ start: null, end: null, steps: null })
    expect(await w.facts.whole.way(AREA, EDDIE, BIG, {}, '1', '1')).toMatchObject({ start: { id: '1' }, end: { id: '1' }, steps: [] })
  })
})

describe('Facts to take along', () => {
  test('are all of them that this one may read, and who has taken them stands in the record', async () => {
    for (const [asker, maySeeAll] of [[EDDIE, true], [SVEN, false]] as const) {
      const filter: WholeFilter = { links: ['l0', 'l1'], confirmed: 'all' }
      const rows = rowsFor(filter, maySeeAll)
      const saved = await new KnowledgeFacts({ store: w.t.store, clock: w.clock, drafts: {} as never, hasModel: () => false, ring: () => {}, whole: { atOnce: 97 } }).whole.save(AREA, asker, BIG, filter, 'json')
      const file = JSON.parse((await Array.fromAsync(savedAsJson(saved))).join(''))
      expect(file.facts.map(({ id }: { id: string }) => Number(id))).toEqual(rows.map(({ id }) => id))
      expect(file.things).toHaveLength(thingsOf(rows))
      expect(file).toMatchObject({ count: rows.length, notAsked: [], version: 1 })
      expect((await w.record()).at(-1)).toEqual({ type: 'base.facts_saved', by: asker.id, details: { base: BIG, version: 1, facts: rows.length, format: 'json' } })
    }
  })
})

describe('What to look at', () => {
  test('names that can be the same, contradictions, things without a relation and kinds with one thing, each until somebody has done something about it', async () => {
    const base = await w.company('looks', [
      { key: 'orders', text: '# Orders\n\nOrder 1 was placed by customer Alder.\n\nOrder 2 was placed by customer Alder GmbH.\n\nUnit U-1 is waited for by order 1.\n\nUnit U-2 is waited for by order 2.' },
      { key: 'halls', text: '# Halls\n\nUnit U-1 stands in site hall North.\n\nUnit U-2 stands in site hall North.' },
      { key: 'letter', text: '# Letter\n\nUnit U-1 stands in site hall South.\n\nPart P-77 is built into unit U-9.' },
      { key: 'secret', text: '# Secret\n\nUnit U-2 stands in site bunker.', readers: ['role:editors'] },
    ])
    await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)
    await w.readFacts()
    const at = [AREA, EDDIE, base] as const
    const before = await w.facts.whole.looks(...at)
    expect(before).toMatchObject({ pairs: 1, contradictions: { count: 0 }, single: [], isPart: false })
    // nothing is approved yet, so nothing has a relation
    expect(before.alone.count).toBe((await w.facts.whole.things(...at, { confirmed: 'no' })).count)
    expect(before.alone.first.every(({ why, fact }) => why === 'waits' && fact.words !== '')).toBe(true)

    const groups = (await w.facts.waiting(...at)).groups
    // each leads to the list in which somebody decides about it
    expect(before.alone.first.map(({ document }) => document)).toEqual(before.alone.first.map(({ fact }) => groups.find(({ name }) => name === fact.document.name)!.document))
    const decide = async (name: string, is: 'approved' | 'refused') => {
      const { facts } = await w.facts.ofDocument(...at, groups.find((one) => one.name.endsWith(name))!.document)
      for (const { id, words } of facts) await w.facts.decide(...at, [id], { was: 'draft', is: words.includes('P-77') ? 'refused' : is })
    }
    for (const name of ['orders', 'halls', 'letter', 'secret']) await decide(name, 'approved')
    const looks = await w.facts.whole.looks(...at)
    expect(looks).toMatchObject({ pairs: 1, single: [], contradictions: { count: 2 } })
    // as many on each side, so the one that was read first comes first
    expect(looks.contradictions.first.toSorted((a, b) => (a.thing.name < b.thing.name ? -1 : 1))).toMatchObject([{ thing: { name: 'U-1' }, link: 'stands_in', side: 'from', others: 2 }, { thing: { name: 'U-2' }, link: 'stands_in', side: 'from', others: 2 }])
    expect(looks.alone.first.map(({ thing, why, fact }) => [thing.name, why, fact.words])).toEqual([['P-77', 'refused', 'Part P-77 is built into unit U-9.'], ['U-9', 'refused', 'Part P-77 is built into unit U-9.']])
    // Sven may not know that anything stands in the bunker, nor that something contradicts it
    expect((await w.facts.whole.looks(AREA, SVEN, base)).contradictions).toMatchObject({ count: 1, first: [{ thing: { name: 'U-1' } }] })

    // one of the two halls was wrong, and "Alder" and "Alder GmbH" are one: then one customer is left
    const { facts } = await w.facts.whole.facts(...at, { links: ['stands_in'] })
    await w.facts.decide(...at, facts.filter(({ words }) => words.includes('South') || words.includes('bunker')).map(({ id }) => id), { was: 'approved', is: 'refused' })
    const [{ one, two }] = (await w.facts.pairs(...at)).pairs as [Awaited<ReturnType<typeof w.facts.pairs>>['pairs'][number]]
    await w.facts.decidePair(...at, [one.id, two.id], { was: 'open', is: 'same' })
    const after = await w.facts.whole.looks(...at)
    expect(after).toMatchObject({ pairs: 0, contradictions: { count: 0, first: [] }, single: [{ kind: 'customer', thing: { name: 'Alder' } }, { kind: 'site', thing: { name: 'hall North' } }] })
    expect(after.alone.first.map(({ thing }) => thing.name).sort()).toEqual(['P-77', 'U-9', 'bunker', 'hall South'])
    // both orders lead to the one customer now
    const picture = await w.facts.whole.picture(...at, {}, { open: ['customer', 'order'] })
    expect(picture.circles.filter(({ inside }) => inside === 'customer')).toMatchObject([{ thing: { name: 'Alder' }, facts: 2 }])
  })

  test('a base without a fact has nothing to look at, and an empty picture', async () => {
    const base = await w.company('empty', [{ key: 'one', text: '# One\n\nNothing.' }])
    expect(await w.facts.whole.looks(AREA, EDDIE, base)).toEqual({ pairs: 0, contradictions: { count: 0, first: [] }, alone: { count: 0, first: [] }, single: [], isPart: false })
    expect(await w.facts.whole.picture(AREA, SVEN, base, {}, { open: ['part'], things: ['1'] })).toMatchObject({ circles: [], lines: [], things: 0, facts: 0, at: [] })
    expect(await w.facts.whole.facts(AREA, OLGA, base, {})).toMatchObject({ facts: [], count: 0, next: null })
    expect(JSON.parse((await Array.fromAsync(savedAsJson(await w.facts.whole.save(AREA, OLGA, base, {}, 'json')))).join(''))).toMatchObject({ facts: [], things: [], count: 0 })
  })
})

describe('Documents of another system that does not answer', () => {
  test('are left out of the way, of a list and of the file, however many of them come up one behind the other', async () => {
    // every document with a thing of the way comes from there, and each of them has the same two things
    await w.sql`update search_documents set name = 'sharepoint:' || name where area_id = ${AREA} and name in ('doc-1', 'doc-2', 'doc-4', 'doc-5', 'doc-6', 'doc-8', 'doc-9')`
    try {
      const look = async (_area: string, _base: string, names: readonly string[]): Promise<LookedAt> => {
        const closed = names.filter((name) => name.startsWith('sharepoint:'))
        // one after the other, as a system that is asked for a few at a time
        return { closed: new Set(closed.slice(0, 1)), gone: new Set(), sources: closed.length > 0 ? ['IT Service'] : [], isNew: false }
      }
      const facts = new KnowledgeFacts({ store: w.t.store, clock: w.clock, drafts: {} as never, hasModel: () => false, ring: () => {}, there: { ...ONLY_HERE, look } })
      const isOpen = ({ document }: { document: { name: string } }) => !document.name.startsWith('sharepoint:')
      const way = await facts.whole.way(AREA, EDDIE, BIG, {}, '100000001', '1')
      expect(way).toMatchObject({ steps: null, notAsked: ['IT Service'] })
      const list = await facts.whole.facts(AREA, EDDIE, BIG, {}, { limit: 200 })
      expect([list.facts.length, list.facts.every(isOpen), list.notAsked]).toEqual([200, true, ['IT Service']])
      const saved = await facts.whole.save(AREA, EDDIE, BIG, {}, 'json')
      const file = JSON.parse((await Array.fromAsync(savedAsJson(saved))).join(''))
      expect(file.facts.length).toBeGreaterThan(500)
      expect([file.facts.every(isOpen), file.notAsked]).toEqual([true, ['IT Service']])
      // what is around a thing goes the same way
      const around = await facts.around(AREA, EDDIE, BIG, '1')
      expect([around.facts.every(isOpen), around.notAsked]).toEqual([true, ['IT Service']])
    } finally {
      await w.sql`update search_documents set name = replace(name, 'sharepoint:', '') where area_id = ${AREA}`
    }
  })
})
