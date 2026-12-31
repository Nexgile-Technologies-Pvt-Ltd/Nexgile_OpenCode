import { all, type Read } from './pager'

const quoted = (text: string): string => `"${text.replaceAll('"', '""')}"`

/** Every row as a table with commas. Titles are written by customers. */
export async function exportRows(read: Read, write: (line: string) => Promise<void>): Promise<number> {
  let count = 0
  await write('id,title')
  for await (const row of all(read)) {
    await write(`${row.id},${quoted(row.title)}`)
    count++
  }
  return count
}
