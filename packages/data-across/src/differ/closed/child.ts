/**
 * The closed process that holds what several systems say beside each other (`../index.ts` starts it). Its environment is empty and it opens no file and no line. The rows come over the standard
 * input and live as long as the process. An error says nothing of a row, because nobody reads the error output.
 */
import { linesOf } from '../../match/closed/lines.ts'
import { type DifferRow, Looking, type ToLook } from '../look.ts'

const lines = linesOf(new Uint8Array(await Bun.stdin.arrayBuffer()))
const { of, rows } = lines.next().value as { of: ToLook; rows: number[] }
const looking = new Looking(of)
for (const [part, count] of rows.entries()) for (let at = 0; at < count; at++) looking.add(part, lines.next().value as DifferRow)
const out = Bun.stdout.writer()
out.write(JSON.stringify(looking.end()))
await out.end()
