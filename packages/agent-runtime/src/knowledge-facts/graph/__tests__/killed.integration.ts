/**
 * The program that keeps the facts of a base in a Neo4j is killed 50 times at a random moment (KNW-4), while documents come, change and go, two names are
 * joined and taken apart, the labels get another beginning, everything moves back here and there again, and somebody deletes nodes of ours: in the end
 * each fact lies there once, as it is here, and nothing lies there that is not here.
 */
import { expect, test } from 'bun:test'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { countDifferences, countGraphChanges, listFactGraphs } from '../../../store/index.ts'
import { randomFrom } from '../../../testing/index.ts'
import { KINDS } from '../../__tests__/company.ts'
import { ADA, AREA, EDDIE, factsWorld, OLGA, RULES } from '../../__tests__/world.ts'

const KILLS = 50
const DOCUMENTS = 60
const HELD_MS = 300
/** Three facts in each document, and in every fifth one the same supplier under another name. */
const text = (at: number, change: number): string => `# Unit U-${at}\n\nPart P-${at} is built into unit U-${at + 1_000 * change}.\n\nSupplier ${at % 5 === 0 ? 'Nordwerk GmbH' : 'Nordwerk'} delivers part P-${at}.\n\nUnit U-${at + 1_000 * change} is waited for by order ${4_000 + at}.`

test(`${KILLS} kills: each fact lies there once, as it is here, and nothing else does`, async () => {
  const w = await factsWorld({ facts: 'in Neo4j' })
  const g = w.graph!
  const file = join(w.t.folder, 'graphs.json')
  const save = (): void => { writeFileSync(`${file}.new`, JSON.stringify([...g.settings.values()])); renameSync(`${file}.new`, file) }
  /** A program has taken everything away and written down that nothing goes there any more. */
  const isTaken = (): boolean => !readFileSync(file, 'utf8').includes('"big"')
  const password = decodeURIComponent(new URL(g.fake?.url ?? process.env.NEXGILE_FACTS_NEO4J!).password)
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/graph-program.ts`], { env: { ...process.env, GRAPH_PROGRAM: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, area: AREA, file, password, heldMs: HELD_MS }) }, stdout: 'pipe', stderr: 'inherit' })
    // so that it works already when it is killed
    await one.stdout.getReader().read()
    return one
  }
  const until = async (what: string, isIt: () => Promise<boolean> | boolean, ms = 30_000): Promise<void> => {
    for (const end = performance.now() + ms; !(await isIt()); await Bun.sleep(30)) if (performance.now() > end) throw new Error(`Not within ${ms} ms: ${what}`)
  }
  const inArea = <T>(work: Parameters<typeof w.t.store.inArea<T>>[1]): Promise<T> => w.t.store.inArea(AREA, work)
  const row = async () => (await inArea((tx) => listFactGraphs(tx, 'big')))[0] ?? null
  const isWhole = async (): Promise<boolean> => { const now = await row(); return now?.state === 'ready' && (await inArea((tx) => countGraphChanges(tx, now.id))) === 0 }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    const random = randomFrom(50)
    const bring = async (change: number, numbers: number[], remove: string[] = []): Promise<void> => {
      await w.bases.change(AREA, EDDIE, 'big', { put: numbers.map((at) => ({ key: `doc-${at}`, text: text(at, change) })), ...(remove.length > 0 && { remove }) })
      await w.read()
      await w.facts.begin(AREA, EDDIE, 'big', { sources: null, names: null, again: false }, 50)
      await w.readFacts()
    }
    await w.bases.make(AREA, ADA, { id: 'big', ...RULES })
    await w.bases.change(AREA, EDDIE, 'big', { put: [{ key: 'first', text: '# First\n\nNothing.' }] })
    await w.read()
    await w.facts.setMap(AREA, OLGA, 'big', { kinds: KINDS.kinds, links: KINDS.links, trusted: ['hand'], version: 0 })
    await bring(0, Array.from({ length: DOCUMENTS }, (_, at) => at))
    // of the company itself, and called as one of ours. Nobody may touch it
    await g.sees(`CREATE (:${g.prefix}Part { name: 'P-1', note: 'of the plant' })-[:STANDS_IN]->(:Hall_${g.prefix} { name: 'Hall 3' })`)
    g.connect('big')
    save()
    programs = await Promise.all([program(), program()])
    const pair = async (is: 'same' | 'two'): Promise<void> => {
      const [one] = (await w.facts.pairs(AREA, EDDIE, 'big', { state: is === 'same' ? 'open' : 'same' })).pairs
      await w.facts.decidePair(AREA, EDDIE, 'big', [one!.one.id, one!.two.id], { was: is === 'same' ? 'open' : 'same', is })
    }
    for (let kills = 1; kills <= KILLS; kills++) {
      if (kills % 5 === 0) await bring(kills, [...new Set(Array.from({ length: 6 }, () => random.below(DOCUMENTS - KILLS / 10)))], kills % 10 === 0 ? [`doc-${DOCUMENTS - kills / 10}`] : [])
      if (kills === 8) await pair('same')
      if (kills === 16) await pair('two')
      if (kills === 21) { g.connect('big', { keeps: { prefix: `${g.prefix}B_` } }); save() }
      if (kills === 28) await g.writer().takeAway(AREA, 'big', { by: 'ada', reason: 'We move.', replaces: 1 })
      if (kills === 36) {
        await until('everything was taken away', isTaken)
        expect(await g.sees(`MATCH (n) WHERE n.base = 'big' RETURN n.name AS name`)).toEqual([])
        save()
      }
      if (kills === 45) await g.sees(`MATCH (n:${g.prefix}B_Unit) WITH n ORDER BY n.number LIMIT 4 DETACH DELETE n`)
      await Bun.sleep(Math.random() * 120)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      programs.push(await program())
    }
    // what somebody has deleted over there waits for a person
    const differences = async (): Promise<number> => { const now = await row(); return now ? await inArea((tx) => countDifferences(tx, now.id)) : 0 }
    await until('the nodes that are gone are noticed', async () => (await differences()) > 0)
    await until('it has looked at all of them', isWhole)
    for (let more = 0; more < 5 && (await differences()) > 0; more++) {
      const { differences: those } = await w.there!.differences(AREA, EDDIE, 'big')
      await w.there!.decide(AREA, EDDIE, 'big', those.map(({ what, id, kind }) => ({ what, id, kind })), 'put_back')
      await Bun.sleep(500)
      await until('it is written again', isWhole)
    }

    const { version } = await w.facts.view(AREA, EDDIE, 'big')
    const wanted = (await w.sql`
      select f.id::text as id, a.name as from, f.link, b.name as to, d.name as document from knowledge_facts f
      join search_documents d on d.area_id = f.area_id and d.id = f.document_id and d.editions @> ${version}::int
      join knowledge_things x on x.area_id = f.area_id and x.id = f.from_id join knowledge_things a on a.area_id = f.area_id and a.id = x.root_id
      join knowledge_things y on y.area_id = f.area_id and y.id = f.to_id join knowledge_things b on b.area_id = f.area_id and b.id = y.root_id
      where f.area_id = ${AREA} and f.base_id = 'big' and f.state = 'approved'`) as Array<Record<'id' | 'from' | 'link' | 'to' | 'document', string>>
    const typeOf = new Map(KINDS.links.map(({ id, title }) => [id, `${g.prefix}B_${title.toUpperCase().replaceAll(' ', '_')}`]))
    const said = (all: Array<Record<string, unknown>>): string[] => all.map(({ id, from, type, to, document }) => `${id}: ${from} ${type} ${to} (${document})`).sort()
    expect(wanted.length).toBeGreaterThan(150)
    expect(said(await g.sees(`MATCH (a)-[r]->(b) WHERE r.base = 'big' RETURN toString(r.number) AS id, a.name AS from, type(r) AS type, b.name AS to, r.document_name AS document`))).toEqual(said(wanted.map((one) => ({ ...one, type: typeOf.get(one.link) }))))
    const names = (await g.sees(`MATCH (n) WHERE n.base = 'big' RETURN n.name AS name`)).map(({ name }) => String(name)).sort()
    expect(names).toEqual([...new Set(wanted.flatMap(({ from, to }) => [from, to]))].sort())
    // nothing of the names of before, and what was never ours is as it was
    expect(await g.sees(`MATCH (n:${g.prefix}Thing) RETURN n.name AS name`)).toEqual([])
    expect(await g.sees(`MATCH (n:${g.prefix}Part)-[r]->(m) RETURN n.name AS name, n.note AS note, keys(n) AS keys, type(r) AS type, m.name AS to`)).toMatchObject([{ name: 'P-1', note: 'of the plant', type: 'STANDS_IN', to: 'Hall 3' }])
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 170_000)
