/** What people have said about two approved sources that disagree (KDL-5): one row for each field and each two sources, with the newest answer. */
import type { Json } from '../contracts/index.ts'
import { all, sqlOf, type AreaTx } from './internal.ts'

export interface SourceInVersion {
  key: string
  version: string
}

export interface SourceAnswerRow {
  package: string
  agent: string
  field: string
  /** Sorted by key. */
  between: [SourceInVersion, SourceInVersion]
  /** The key of the one that is right. Null: none of the two. */
  right: string | null
  note: string | null
  /** Both as the person saw them, in the order of `between`. */
  said: [SaidRow, SaidRow]
  person: string
  at: Date
  runId: string
}

export interface SaidRow {
  title: string
  address: string | null
  owner: string
  quote: string
  /** What it says for the field, and for which cases it holds. Not there in rows of before. */
  value?: Json
  holdsFor?: Record<string, string[]>
}

export async function putSourceAnswer(tx: AreaTx, one: SourceAnswerRow): Promise<void> {
  const [first, second] = one.between
  await sqlOf(tx)`
    insert into source_answers (area_id, package, agent, field, first_source, first_version, second_source, second_version, right_source, note, said, answered_by, answered_at, run_id)
    values (${tx.area}, ${one.package}, ${one.agent}, ${one.field}, ${first.key}, ${first.version}, ${second.key}, ${second.version}, ${one.right}, ${one.note}, ${JSON.stringify(one.said)}::text::jsonb, ${one.person}, ${one.at}, ${one.runId})
    on conflict (area_id, package, agent, field, first_source, second_source) do update set first_version = excluded.first_version, second_version = excluded.second_version, right_source = excluded.right_source, note = excluded.note,
      said = excluded.said, answered_by = excluded.answered_by, answered_at = excluded.answered_at, run_id = excluded.run_id`
}

/** Why somebody took one source for the right one can speak of the case. Which one it was stays: it is about two documents. */
export async function forgetNotes(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`update source_answers set note = null where area_id = ${tx.area} and note is not null and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

/** Without `package`, `agent` or `sources`: of all of them. `sources`: only those about two of these. The newest first. */
export async function listSourceAnswers(tx: AreaTx, by: { package?: string | null; agent?: string | null; sources?: readonly string[] | null } = {}): Promise<SourceAnswerRow[]> {
  const { package: name = null, agent = null, sources = null } = by
  const keys = JSON.stringify(sources ?? [])
  const rows = all(
    await sqlOf(tx)<Omit<SourceAnswerRow, 'between' | 'said'> & { first: string; firstVersion: string; second: string; secondVersion: string; said: string }>`
      select package, agent, field, first_source as first, first_version as "firstVersion", second_source as second, second_version as "secondVersion", right_source as "right", note, said::text as said,
        answered_by as person, answered_at as at, run_id as "runId"
      from source_answers
      where area_id = ${tx.area} and (${name}::text is null or package = ${name}) and (${agent}::text is null or agent = ${agent})
        and (${sources === null} or (${keys}::text::jsonb ? first_source and ${keys}::text::jsonb ? second_source))
      order by answered_at desc, field, first_source, second_source`,
  )
  return rows.map(({ first, firstVersion, second, secondVersion, said, ...row }) => ({ ...row, between: [{ key: first, version: firstVersion }, { key: second, version: secondVersion }], said: JSON.parse(said) as [SaidRow, SaidRow] }))
}
