/** The attached file in which a letter stands (`in_file` of `danger_reports`, `person_asks` and `promises`, docs/agents/letters-in-files.md). */
import { type AreaTx, partOf } from './internal.ts'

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
