/** Where the files lie that somebody has handed in as a link (STP-7). The row of the file itself is in `./files.ts`, and says of each file what stands here. */
import { partOf, sqlOf, type AreaTx } from './internal.ts'

/** Of a file that was handed in as a link: where it lies, and which version of it. */
export interface LinkOfFile {
  /** In the settings of the area, and as it was called when the file was handed in. */
  place: string
  title: string
  connection: string
  /** Below the place, as people read it. */
  path: string
  key: Readonly<Record<string, string>>
  version: string
  /** Its bytes are not here: each reading asks the system for them. */
  stays: boolean
  /** The system looks for viruses, as an administrator has said. */
  looksItself: boolean
}

export async function addLinkOfFile(tx: AreaTx, id: string, l: LinkOfFile): Promise<void> {
  await sqlOf(tx)`
    insert into linked_files (area_id, file_id, place, title, connection, path, key, version, stays, looks_itself)
    values (${tx.area}, ${id}, ${l.place}, ${l.title}, ${l.connection}, ${l.path}, ${JSON.stringify(l.key)}::text::jsonb, ${l.version}, ${l.stays}, ${l.looksItself})`
}

/** For the columns of a file. Null: nobody has handed it in as a link. */
export const linkOf = (tx: AreaTx) => partOf(tx)`(
  select jsonb_build_object('place', l.place, 'title', l.title, 'connection', l.connection, 'path', l.path, 'key', l.key, 'version', l.version, 'stays', l.stays, 'looksItself', l.looks_itself)::text
  from linked_files l where l.area_id = files.area_id and l.file_id = files.id)`

/** Of a row of `files f`: its bytes are not here, and take no room. */
export const isElsewhere = (tx: AreaTx) => partOf(tx)`exists (select 1 from linked_files l where l.area_id = f.area_id and l.file_id = f.id and l.stays)`
