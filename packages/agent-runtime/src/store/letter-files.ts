/** The attached file in which a letter stands (`in_file` of `danger_reports`, `person_asks` and `promises`, docs/agents/letters-in-files.md). */
import { type AreaTx, partOf, sqlOf } from './internal.ts'

export interface LetterFile {
  id: string
  /** Null: the file is not here any more. */
  name: string | null
}
export type RawLetterFile = { inFile: string | null; fileName: string | null }

export const letterFile = ({ inFile, fileName }: RawLetterFile): LetterFile | null => (inFile === null ? null : { id: inFile, name: fileName })
/** `of`: what the query calls the row. One that came with an answer to a question stands in another table. */
export function letterFileOf(tx: AreaTx, of: 'd' | 'p') {
  const part = partOf(tx)
  const [area, file] = of === 'd' ? [part`d.area_id`, part`d.in_file`] : [part`p.area_id`, part`p.in_file`]
  return part`${file} as "inFile", coalesce((select f.name from files f where f.area_id = ${area} and f.id = ${file} and f.state <> 'gone'), (select q.name from question_files q where q.area_id = ${area} and q.id = ${file} and q.state <> 'gone')) as "fileName"`
}

/** When files came to a case: with a run, out of a system, or with an answer to a question. What an agent or a step has made is none of them, and one that was deleted since is. */
export async function whenFilesCame(tx: AreaTx, caseId: string): Promise<Date[]> {
  return (await sqlOf(tx)<{ at: Date }>`
    select f.added_at as at from files f join runs r on r.area_id = f.area_id and r.id = f.run_id where f.area_id = ${tx.area} and r.case_id = ${caseId} and f.given_as not in ('agent', 'workflow')
    union all select f.added_at from question_files f join questions q on q.area_id = f.area_id and q.id = f.question_id join runs r on r.area_id = q.area_id and r.id = q.run_id where f.area_id = ${tx.area} and r.case_id = ${caseId}
    order by at`).map(({ at }) => at)
}
