/** What the record says about the reading of files (FIL-3): what is in each one, and what of it an agent did not get. For lists; the events themselves are in `events.ts`. */
import type { PagesOfPaper, RunEvent } from '../contracts/index.ts'
import { all, type AreaTx, sqlOf } from './internal.ts'

type Reading = Extract<RunEvent, { type: 'file.read'; v: 2 }>

/** An action looks into so many of them, those that were read last. */
const MOST_PILES = 5

/** The files of the case of this run in which an agent found several papers, one behind the other. */
export async function listPiles(tx: AreaTx, runId: string): Promise<string[]> {
  const rows = all(await sqlOf(tx)<{ file: string }>`
    select e.details ->> 'file' as file from runs one join runs r on r.area_id = one.area_id and r.case_id = one.case_id join run_events e on e.area_id = r.area_id and e.run_id = r.id
    where one.area_id = ${tx.area} and one.id = ${runId} and e.type = 'file.read' and e.details -> 'holds' @> '[{"what":"documents"}]'::jsonb
    group by 1 order by max(e.at) desc, 1 limit ${MOST_PILES}`)
  return rows.map(({ file }) => file)
}

/** A file with several papers: all of them, and out of which ones something was done in its case. */
export type UsedPapers = { file: string; all: PagesOfPaper[]; used: PagesOfPaper[] }

/** By the number of the file, what actions of its case have done with its papers: not what has failed, and not what somebody or the run itself has taken back. */
export async function usedPapersOf(tx: AreaTx, files: ReadonlyArray<{ id: string; caseId: string | null }>): Promise<Map<string, UsedPapers>> {
  const cases = [...new Set(files.flatMap(({ caseId }) => caseId ?? []))]
  if (cases.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<UsedPapers>`
    select a.note #>> '{papers,file}' as file, (array_agg(a.note #> '{papers,all}' order by a.claimed_at desc, a.id desc))[1] as "all", jsonb_agg(one.pages) as used
    from runs r join action_attempts a on a.area_id = r.area_id and a.run_id = r.id cross join lateral jsonb_array_elements(a.note #> '{papers,used}') as one(pages)
    where r.area_id = ${tx.area} and r.case_id in (select jsonb_array_elements_text(${JSON.stringify(cases)}::text::jsonb))
      and a.note #>> '{papers,file}' in (select jsonb_array_elements_text(${JSON.stringify(files.map(({ id }) => id))}::text::jsonb))
      and case coalesce(a.contradiction ->> 'kind', '') when 'did_not_happen' then false when 'happened_after_all' then true else a.state = 'done' end
      and (select u.id from action_attempts u where u.area_id = ${tx.area} and u.undoes = a.id and u.state = 'done' limit 1) is null
      and (select u.id from action_attempts u where u.area_id = ${tx.area} and u.makes_up_for = a.id and u.state = 'done' limit 1) is null
    group by 1`)
  return new Map(rows.map((row) => [row.file, row]))
}

/** By the number of the file. Of a case with several runs, the last one that read it counts. A file that no agent has got yet is not there. */
export async function readingsOf(tx: AreaTx, files: ReadonlyArray<{ id: string; caseId: string | null }>): Promise<Map<string, Reading>> {
  const cases = [...new Set(files.flatMap(({ caseId }) => caseId ?? []))]
  if (cases.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ details: string }>`
    select distinct on (e.key) e.details::text as details from runs r join run_events e on e.area_id = r.area_id and e.run_id = r.id
    where r.area_id = ${tx.area} and r.case_id in (select jsonb_array_elements_text(${JSON.stringify(cases)}::text::jsonb))
      and e.key in (select jsonb_array_elements_text(${JSON.stringify(files.map(({ id }) => `file.read:${id}`))}::text::jsonb))
      and e.type = 'file.read' and e.v = 2 and e.details is not null
    order by e.key, e.at desc`)
  return new Map(rows.map(({ details }) => JSON.parse(details) as Reading).map((reading) => [reading.file, reading]))
}
