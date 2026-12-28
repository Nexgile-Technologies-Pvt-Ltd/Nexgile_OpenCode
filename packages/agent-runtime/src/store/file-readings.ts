/** What the record says about the reading of files (FIL-3): what is in each one, and what of it an agent did not get. For lists; the events themselves are in `events.ts`. */
import type { RunEvent } from '../contracts/index.ts'
import { all, type AreaTx, sqlOf } from './internal.ts'

type Reading = Extract<RunEvent, { type: 'file.read'; v: 2 }>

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
