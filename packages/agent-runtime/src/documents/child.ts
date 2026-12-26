/**
 * The process that reads one file: its form is the argument, its bytes come over the standard input, and the parts of its text go to the standard
 * output as JSON. `reader.ts` starts it with an empty environment and ends it when it takes too long or too much memory. Nothing of the file
 * goes anywhere else, and no message of an error does, because it can quote the file.
 */
import { unreadable } from '@nexgile/agent-spec/documents'
import { convert, type Form } from './convert.ts'
import { cut, type ReadFile } from '@nexgile/agent-spec/documents'

let result: ReadFile
try {
  result = cut(await convert(process.argv[2] as Form, new Uint8Array(await Bun.stdin.arrayBuffer())))
} catch {
  result = unreadable('damaged')
}
await Bun.write(Bun.stdout, JSON.stringify(result))
