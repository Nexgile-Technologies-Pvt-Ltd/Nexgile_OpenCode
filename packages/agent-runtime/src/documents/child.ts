/**
 * The process that reads one file: what to do is the argument, the file comes over the standard input (`givenFile`), and the parts of its text go to the standard
 * output as JSON. `reader.ts` starts it with an empty environment and ends it when it takes too long or too much memory. Nothing of the file
 * goes anywhere else, and no message of an error does, because it can quote the file.
 *
 * - a form such as `pdf`: the readers of before
 * - `whole` and a type: the readers of every kind (FIL-3)
 * - `list` and the type of an archive, an email or a PDF: the files in it. For a PDF perhaps how long its pages are looked at, in milliseconds
 * - `inside`, the type and an order: the texts of files in it, one line of JSON for each
 * - `rows`, the type and an order: the rows of a table as data. Which of them are wanted stands in front of the file
 * - `tables`, the type and an order: all tables of the file, with what stands in their columns (DAT-6)
 * - `begin`, the type and an order: the first rows of a table, as they are shown
 * - `starts`, the type and an order: the lines of a table of which each is to begin a run (#2215)
 * - `lines`, the type and an order: the lines of the file as a person reads them (FIL-4)
 * - `edges` and the type: what stands around its text, such as the head of a page (GRD-3)
 * - `print` and the type of a file of Word, Excel or PowerPoint: the file as a PDF (FIL-4)
 * - `unlock`, the type and an order: the file without the lock that a password opens. The passwords stand in front of the file
 *
 * The first two take two numbers more: how long the parts are, and how much of one stands in the next one again (KBS-4). An order has them in it.
 */
import type { OnlyRows } from '@nexgile/agent-spec/data-step'
import { cut, type ReadFile, unreadable } from '@nexgile/agent-spec/documents'
import type { ReadableContentType } from '@nexgile/file-readers/file-types'
import { partOf, wholeOf } from '@nexgile/file-readers/bytes'
import { officeHadNoRoom } from '@nexgile/file-readers/office-run'
import { givenFile } from '../own-process/asked.ts'
import { NO_ROOM_ON_DISK } from '../own-process/disk.ts'
import { convert, type Form } from './convert.ts'
import type { PrintedType } from './office/order.ts'
import type { InsideOrder } from './whole/look-inside.ts'
import type { UnlockOrder } from './unlock.ts'
import type { LinesOrder } from './whole/lines.ts'
import type { RowsAsked } from './whole/table.ts'
import type { StartTableOrder } from './whole/start-table.ts'
import type { TableBeginOrder } from './whole/table-begin.ts'
import type { TablesOrder } from './whole/tables.ts'

const [, , form = '', ...others] = process.argv
const bytes = await givenFile()
async function say(value: unknown, end = ''): Promise<void> {
  // what it would say is that the file is damaged
  if (officeHadNoRoom()) process.exit(NO_ROOM_ON_DISK)
  await Bun.write(Bun.stdout, `${JSON.stringify(value)}${end}`)
}

if (form === 'list') await say(await (await import('./whole/look-inside.ts')).listInside(bytes, others[0]!, others[1] === undefined ? undefined : Number(others[1])))
else if (form === 'inside') for await (const read of (await import('./whole/look-inside.ts')).readInside(bytes, others[0]!, JSON.parse(others[1]!) as InsideOrder)) await say(read, '\n')
else if (form === 'rows') {
  const { readRows } = await import('./whole/rows.ts')
  const { before = 0, ...order } = JSON.parse(others[1]!) as RowsAsked
  const only = before > 0 ? (JSON.parse(new TextDecoder().decode(bytes.subarray(0, before))) as OnlyRows) : undefined
  await say(await readRows(before > 0 ? partOf(bytes, before, bytes.length) : bytes, others[0]!, { ...order, ...(only && { only }) }))
} else if (form === 'tables') {
  const { readTables } = await import('./whole/tables.ts')
  await say(await readTables(bytes, others[0]!, JSON.parse(others[1]!) as TablesOrder))
} else if (form === 'begin') {
  const { readTableBegin } = await import('./whole/table-begin.ts')
  await say(await readTableBegin(bytes, others[0]!, JSON.parse(others[1]!) as TableBeginOrder))
} else if (form === 'starts') {
  const { readStartTable } = await import('./whole/start-table.ts')
  await say(await readStartTable(bytes, others[0]!, JSON.parse(others[1]!) as StartTableOrder))
} else if (form === 'lines') await say(await (await import('./whole/lines.ts')).readLines(bytes, others[0] as ReadableContentType, JSON.parse(others[1]!) as LinesOrder))
else if (form === 'edges') await say(await (await import('./edges.ts')).readEdges(bytes, others[0]!))
else if (form === 'print') await say(await (await import('./office/printed.ts')).printFile(wholeOf(bytes), others[0] as PrintedType))
else if (form === 'unlock') await say(await (await import('./unlock.ts')).unlockFile(bytes, others[0]!, JSON.parse(others[1]!) as UnlockOrder))
else {
  const type = form === 'whole' ? others.shift()! : ''
  const [length, shared] = others.map(Number)
  const cutting = length === undefined || shared === undefined ? undefined : { length, shared }
  let result: ReadFile
  try {
    result = form === 'whole' ? await (await import('./whole/read-whole.ts')).readWhole(bytes, type as ReadableContentType, cutting) : cut(await convert(form as Form, wholeOf(bytes)), cutting)
  } catch {
    result = { ...unreadable('damaged'), ...(form === 'whole' && { about: { holds: {}, noticed: [] } }) }
  }
  await say(result)
}
