/**
 * The closed process that looks for the records of a list in documents (`../index.ts` starts it). Its environment is empty, and it opens no file and no line. The rows and the texts come over
 * the standard input and live as long as the process, a few seconds. It says keys and the words of the documents that name them, and nobody reads its error output.
 */
import { type AskedNumber, type FoundRecord, type ListHead, ListOfRecords, type ListRow, numbersOf, type TextOfDocument } from '../settle.ts'

const lines = (await Bun.stdin.text()).split('\n')
const { rows, ...head } = JSON.parse(lines[0]!) as ListHead & { rows: number | null }
const documents = lines.slice(1 + (rows ?? 0)).filter(Boolean).map((line) => JSON.parse(line) as TextOfDocument)
const found: Array<FoundRecord[] | AskedNumber[]> = rows === null ? documents.map((document) => numbersOf(head, document)) : new ListOfRecords(head, lines.slice(1, 1 + rows).map((line) => JSON.parse(line) as ListRow)).in(documents)
const out = Bun.stdout.writer()
for (const one of found) out.write(`${JSON.stringify(one)}\n`)
await out.end()
