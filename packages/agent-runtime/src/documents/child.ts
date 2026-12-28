/**
 * The process that reads one file: its form is the argument, or `whole` and its type for the readers of every kind (FIL-3), its bytes come over the standard input, and the parts of its text go to the standard
 * output as JSON. `reader.ts` starts it with an empty environment and ends it when it takes too long or too much memory. Nothing of the file
 * goes anywhere else, and no message of an error does, because it can quote the file.
 */
import { unreadable } from '@nexgile/agent-spec/documents'
import type { ReadableContentType } from '@nexgile/file-readers/file-types'
import { convert, type Form } from './convert.ts'
import { cut, type ReadFile } from '@nexgile/agent-spec/documents'

const [, , form = '', type = ''] = process.argv
const bytes = new Uint8Array(await Bun.stdin.arrayBuffer())
let result: ReadFile
try {
  result = form === 'whole' ? await (await import('./whole/read-whole.ts')).readWhole(bytes, type as ReadableContentType) : cut(await convert(form as Form, bytes))
} catch {
  result = { ...unreadable('damaged'), ...(form === 'whole' && { about: { holds: {}, noticed: [] } }) }
}
await Bun.write(Bun.stdout, JSON.stringify(result))
