/**
 * What a line of a report of the use is about, as a text in a question to the database and as what it says (SEE-4, #2197). For the reports of an area
 * (`use.ts`) and for what it tells Studio (`use-told.ts`).
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { partOf, sqlOf, type AreaTx } from './internal.ts'
import type { UsagePayerKind } from './usage.ts'

export const USE_BY = ['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'choice', 'day', 'week', 'month'] as const
export type UseBy = (typeof USE_BY)[number]
export const TIMES_OF_USE = ['day', 'week', 'month'] as const satisfies readonly UseBy[]
export const isTime = (by: UseBy | null): by is (typeof TIMES_OF_USE)[number] => (TIMES_OF_USE as readonly (UseBy | null)[]).includes(by)
/** What a line is about. */
export type UseKey =
  | { by: 'package'; package: string }
  /** `agent` empty: a step without an agent. */
  | { by: 'agent'; package: string; agent: string }
  | { by: 'workflow'; package: string; workflow: string }
  | { by: 'release'; package: string; release: string; version: string | null }
  /** Both empty: no model was asked. */
  | { by: 'model'; connection: string; model: string }
  | { by: 'person'; kind: UsagePayerKind; id: string; name: string | null; email: string | null }
  /** Empty: none. */
  | { by: 'cost_centre'; costCentre: string }
  /** With which of several connections of the area the runs worked, by the names that the package has for them (TOL-2). None: there was nothing to choose. */
  | { by: 'choice'; package: string; choices: Array<{ name: string; key: string }> }
  /** The day, the Monday of the week, or the month as `2026-12`. */
  | { by: 'day' | 'week' | 'month'; at: string }

/** Between the parts of a key. No name can have it. */
export const SEAM = '\u001f'

/** The text of a day, of its week or of its month. */
export function timeKey(tx: AreaTx, by: (typeof TIMES_OF_USE)[number], day: SqlFragment): SqlFragment {
  const part = partOf(tx)
  switch (by) {
    case 'day': return part`to_char(${day}, 'YYYY-MM-DD')`
    case 'week': return part`to_char(date_trunc('week', ${day}), 'YYYY-MM-DD')`
    case 'month': return part`to_char(${day}, 'YYYY-MM')`
  }
}

/** What the area says about its days and its people, as values of a question over many runs. */
export interface AreaOfUse {
  timeZone: string
  /** From when on people are named. Null: they are not. */
  namedSince: string | null
}

/** The same in the facts `f` of a run that began on `day`. Of an agent and of a model it is what stands before each of the names that `listOfRun` has. */
export function keyOfRun(tx: AreaTx, by: UseBy | null, day: SqlFragment, { namedSince }: AreaOfUse): SqlFragment {
  const part = partOf(tx)
  const isNamed = part`f.at >= ${namedSince ?? 'infinity'}::text::timestamptz`
  switch (by) {
    case null: return part`''`
    case 'package': return part`f.package`
    case 'agent': return part`f.package || ${SEAM}`
    case 'workflow': return part`f.package || ${SEAM} || f.workflow`
    case 'release': return part`f.package || ${SEAM} || f.release_id`
    case 'model': return part`''`
    // whoever the area did not name when the run began is not named here either. Of a run that goes on, it is looked up
    case 'person': return part`case when f.payer_kind = 'key' then 'key' || ${SEAM} || f.payer when f.payer_kind = 'nobody' then 'nobody' || ${SEAM}
      when f.payer_kind is not null then case when ${isNamed} then f.payer_kind || ${SEAM} || f.payer else 'people' || ${SEAM} end
      when f.state in ('done', 'failed', 'canceled', 'overdue') then 'nobody' || ${SEAM}
      when ${isNamed} or payer_now(f.area_id, f.run_id) !~ '^(person|gone)' then payer_now(f.area_id, f.run_id)
      else 'people' || ${SEAM} end`
    case 'cost_centre': return part`coalesce(f.cost_centre, '')`
    // few runs have one, so those are found at once, and only theirs are read
    case 'choice': return part`case when f.run_id in (select x.id from runs x where x.area_id = ${tx.area} and x.connections is not null)
      then (select f.package || ${SEAM} || choices_text(r.connections) from runs r where r.area_id = f.area_id and r.id = f.run_id) else ${SEAM} end`
    default: return timeKey(tx, by, day)
  }
}

/** The first two are quick, and true for almost every run that asked one. */
export const askedModel = (tx: AreaTx): SqlFragment => partOf(tx)`(f.cost_usd > 0 or f.tokens_out > 0 or names_in_uses(f.uses, 'model:') <> '')`

/** Between the names of a list, and between the parts by which the runs are added up first. As the seam, no name can have them. */
export const COMMA = '\u001d'
/** A row for each name in such a text `list`, and one for none. */
export const eachName = (tx: AreaTx, by: 'agent' | 'model', list: SqlFragment, name: SqlFragment): SqlFragment =>
  partOf(tx)`cross join lateral unnest(case when ${list} = '' then array[${by === 'agent' ? '' : '/'}::text] else string_to_array(substr(${list}, 2), ${COMMA}) end) ${name}`

/** What the keys say, with the names that somebody or something has now. */
export async function namesOf(tx: AreaTx, keys: ReadonlyArray<{ by: UseBy; text: string }>): Promise<(by: UseBy, text: string) => UseKey> {
  const sql = sqlOf(tx)
  const behind = (is: (text: string) => boolean, by: UseBy): string => JSON.stringify([...new Set(keys.filter((key) => key.by === by && is(key.text)).map(({ text }) => text.split(SEAM)[1]!))])
  const [people, programs, releases] = [behind((text) => text.startsWith('person'), 'person'), behind((text) => text.startsWith('key'), 'person'), behind(() => true, 'release')]
  type Named = { id: string; name: string | null; email: string | null }
  const read = async (ids: string, rows: () => Promise<readonly Named[]>): Promise<Map<string, Named>> => new Map(ids === '[]' ? [] : (await rows()).map((row) => [row.id, row]))
  const persons = await read(people, () => sql<Named>`select p.id, shown_name(p) as name, p.email from people p where p.id = any(array(select jsonb_array_elements_text(${people}::text::jsonb)))`)
  const access = await read(programs, () => sql<Named>`select id, name, null as email from access_keys where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${programs}::text::jsonb)))`)
  const versions = await read(releases, () => sql<Named>`select id, version as name, null as email from releases where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${releases}::text::jsonb)))`)
  return (by, text) => {
    const [first, second = ''] = text.split(SEAM) as [string, string?]
    switch (by) {
      case 'package': return { by, package: first }
      case 'agent': return { by, package: first, agent: second }
      case 'workflow': return { by, package: first, workflow: second }
      case 'release': return { by, package: first, release: second, version: versions.get(second)?.name ?? null }
      case 'model': {
        // the name of a connection has no such sign, and that of a model can have many
        const at = text.indexOf('/')
        return { by, connection: text.slice(0, at), model: text.slice(at + 1) }
      }
      case 'person': {
        const who = first === 'person' ? persons.get(second) : first === 'key' ? access.get(second) : undefined
        return { by, kind: first as UsagePayerKind, id: second, name: who?.name ?? null, email: who?.email ?? null }
      }
      case 'cost_centre': return { by, costCentre: text }
      case 'choice': return { by, package: first, choices: second === '' ? [] : second.split(' ').map((one) => one.split('=') as [string, string]).map(([name, key]) => ({ name, key })) }
      default: return { by, at: text }
    }
  }
}
