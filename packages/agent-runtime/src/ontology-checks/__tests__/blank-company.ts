/** Tables of a made-up business with holes everywhere, written with nothing in the holes or with blank texts, and what the map says about them. */
import { checkMap } from '@nexgile/agent-ontology/checks'
import { EMPTY_MAP } from '@nexgile/agent-ontology/entry'
import { draftFromDatabase, placeDrafts, type TableListing } from '@nexgile/agent-ontology/from-sql'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { randomFrom } from '../../testing/random.ts'

export const DAY = '2026-12-26'
type Row = (string | number | null)[]
/** Some tables of a business, with keys that are declared or not, links that are right, half right or wrong, and holes everywhere. */
function company(seed: number, types: readonly string[]): { create: string; rows: Map<string, Row[]> } {
  const { below, pick } = randomFrom(seed)
  const [partners, orders] = [20 + below(60), 40 + below(160)]
  /** Nothing in some rows: in none, in a few, or in nearly all. */
  const holes = () => { const share = pick([0, 5, 40, 90]); return (value: string): string | null => (below(100) < share ? null : value) }
  /** The code of one of `count`, and now and then of one that is not there. */
  const oneOf = (letter: string, count: number) => { const [wrong, hole] = [pick([0, 0, 3, 30]), holes()]; return () => hole(`${letter}-${below(100) < wrong ? 9000 + below(50) : 1000 + below(count)}`) }
  const column = () => pick(types)
  const [parent, tax, partner, payer, returned, ref, carrier, label, order, place] = [oneOf('P', partners), holes(), oneOf('P', partners), oneOf('P', partners), oneOf('O', orders), oneOf('P', partners), holes(), holes(), oneOf('O', orders), holes()]
  const isDeclared = below(2) === 0
  return {
    create: `create table partners (partner_code varchar(12) ${isDeclared ? 'primary key' : ''}, name text, parent_partner_code ${column()}, tax_no ${column()});
      create table orders (order_no varchar(12) ${isDeclared ? 'primary key' : ''}, partner_code ${column()}, payer_partner_code ${column()}, return_order_no ${column()}, ref3 ${column()}, carrier ${column()}, pieces int);
      create table labels (label_no ${column()}, order_no ${column()}, place ${column()});`,
    rows: new Map<string, Row[]>([
      ['partners', Array.from({ length: partners }, (_, n) => [`P-${1000 + n}`, `Partner ${n}`, parent(), tax(`T${7000 + n}`)])],
      ['orders', Array.from({ length: orders }, (_, n) => [`O-${1000 + n}`, partner(), payer(), returned(), ref(), carrier(pick(['north', 'south', 'by hand'])), below(3)])],
      ['labels', Array.from({ length: 30 + below(50) }, (_, n) => [label(`L-${n}`), order(), place(pick(['left', 'right']))])],
    ]),
  }
}

/** The script that makes the tables of a company. `blanks`: no hole is `null`, each is a text of up to three spaces. */
export function companyScript(seed: number, types: readonly string[], blanks: boolean): string {
  const { create, rows } = company(seed, types)
  const { below } = randomFrom(seed)
  const written = (value: string | number | null) => (typeof value === 'number' ? String(value) : value !== null ? `'${value}'` : blanks ? `'${' '.repeat(below(4))}'` : 'null')
  return `${create}\n${[...rows].map(([table, some]) => `insert into ${table} values ${some.map((row) => `(${row.map(written).join(', ')})`).join(', ')};`).join('\n')}`
}

/** The drafts from these tables, and what the checks say about each of them. */
export async function draftsAndChecks({ reader, rows }: OpenedDatabase, tables: readonly TableListing[]) {
  const drafts = await draftFromDatabase({ reader, tables, exampleValues: true })
  const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, `${DAY}T00:00:00Z`)
  const checks = await checkMap({ map, databases: new Map([[reader.name, { reader, rows }]]), today: DAY })
  return { tables: drafts.tables, links: drafts.links, keys: [...drafts.keys], questions: drafts.questions, dropped: drafts.dropped, entries: map.entries, checks: Object.fromEntries(checks) }
}
