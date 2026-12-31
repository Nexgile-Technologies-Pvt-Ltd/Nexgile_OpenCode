/** Very many facts in one base, without a document that was read: for the tests of how fast it is (KBS-9, KNW-4). */
import type { FactPath } from '../path.ts'
import { ADA, AREA, EDDIE, type FactsWorld, OLGA, RULES } from './world.ts'

export const LINKS = 6
const kinds = Array.from({ length: LINKS + 1 }, (_, at) => ({ id: `k${at}`, title: `Kind ${at}`, about: '' }))
const links = Array.from({ length: LINKS }, (_, at) => ({ id: `l${at}`, title: `leads to ${at}`, back: '', from: `k${at}`, to: `k${at + 1}`, one: null, about: '' }))
export const map = { kinds, links, trusted: [] }
/** So many things of each kind, when there are so many facts. */
export const thingsFor = (facts: number): number => Math.round(facts / LINKS / 5.5)

/** The base `big`: from each thing about five and a half facts lead to the next kind, and from thing 1 so many more as `hub` says. */
export async function manyFacts(w: Pick<FactsWorld, 'bases' | 'facts' | 'read' | 'sql'>, { facts, hub }: { facts: number; hub: number }): Promise<void> {
  const [documents, things] = [facts / 100, thingsFor(facts)]
  await w.bases.make(AREA, ADA, { id: 'big', ...RULES })
  await w.bases.change(AREA, EDDIE, 'big', { put: [{ key: 'first', text: '# First\n\nNothing.' }] })
  await w.read()
  await w.facts.setMap(AREA, OLGA, 'big', { kinds, links, trusted: [], version: 0 })
  const { sql } = w
  const begun = performance.now()
  const [{ shelf }] = (await sql`select shelf_id::text as shelf from knowledge_bases where id = 'big'`) as [{ shelf: string }]
  await sql`
    insert into search_documents (area_id, id, shelf_id, name, title, digest, about, parts, words)
    select ${AREA}, ('00000000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ${shelf}::uuid, 'doc-' || n, 'Document ' || n, 'd' || n, '{"version": "1", "notes": []}'::jsonb, 1, 10 from generate_series(1, ${documents}::int) n`
  // thing 1 of the kind 0 is number 1, and the kinds follow each other. The last one has many links
  await sql`
    insert into knowledge_things (area_id, base_id, id, kind, name, key, loose, root_id, made_at) overriding system value
    select ${AREA}, 'big', k * ${things}::int + n, 'k' || k, 'Thing ' || k || '-' || n, 'thing ' || k || '-' || n, 'thing' || k || 'x' || n, k * ${things}::int + n, now() from generate_series(0, ${LINKS}::int) k, generate_series(1, ${things}::int) n`
  await sql`
    insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, decided_by, decided_at, made_at)
    select ${AREA}, 'big', ('00000000-0000-7000-8000-' || lpad((1 + n % ${documents}::int)::text, 12, '0'))::uuid, (n % ${LINKS}::int) * ${things}::int + 1 + floor(random() * ${things}::int), 'l' || (n % ${LINKS}::int),
      (n % ${LINKS}::int + 1) * ${things}::int + 1 + floor(random() * ${things}::int), 'The words of fact ' || n || ', as they stand in the document.', 1, 'Page ' || (n % 40), 'approved', 'eddie', now(), now()
    from generate_series(1, ${facts}::int) n on conflict do nothing`
  // one supplier of everything
  await sql`
    insert into knowledge_things (area_id, base_id, id, kind, name, key, loose, root_id, made_at) overriding system value
    select ${AREA}, 'big', 100000000 + n, 'k1', 'Hub ' || n, 'hub ' || n, 'hub' || n, 100000000 + n, now() from generate_series(1, ${hub}::int) n`
  await sql`
    insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, decided_by, decided_at, made_at)
    select ${AREA}, 'big', '00000000-0000-7000-8000-000000000001'::uuid, 1, 'l0', 100000000 + n, 'One of many.', 1, 'Page 1', 'approved', 'eddie', now(), now() from generate_series(1, ${hub}::int) n`
  console.log(`Made in ${Math.round((performance.now() - begun) / 1000)} s`)
  await sql`analyze knowledge_facts, knowledge_things, search_documents`
}

export const p95 = (times: number[]): number => times.toSorted((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
export const path = (start: number, steps: Array<[link: string, isBack: boolean]>, answer: string): FactPath => ({ start: { id: String(start), kind: 'k0', name: 'x' }, steps: steps.map(([link, isBack]) => ({ link, isBack })), answer, end: null })
export const who = { base: 'big', edition: 1, reader: ['role:clerk', 'person:sven'] }
export const forward = links.map(({ id }): [string, boolean] => [id, false])
/** How long it took at the 95th percentile. */
export async function timed(times: number, one: () => Promise<unknown>): Promise<number> {
  const all: number[] = []
  for (let i = 0; i < times; i++) {
    const begun = performance.now()
    await one()
    all.push(performance.now() - begun)
  }
  return p95(all)
}
