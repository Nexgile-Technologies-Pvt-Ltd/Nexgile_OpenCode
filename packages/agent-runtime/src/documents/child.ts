/**
 * The process that reads one file: its form is the argument, its bytes come over the standard input, and its text goes to the standard
 * output as JSON. `reader.ts` starts it with an empty environment and ends it when it takes too long or too much memory. Nothing of the file
 * goes anywhere else, and no message of an error does, because it can quote the file.
 */
import { unreadable, type Converted } from './blocks.ts'
import { convert, type Form } from './convert.ts'

let result: Converted
try {
  result = await convert(process.argv[2] as Form, new Uint8Array(await Bun.stdin.arrayBuffer()))
} catch {
  result = unreadable('damaged')
}
await Bun.write(Bun.stdout, JSON.stringify(result))
