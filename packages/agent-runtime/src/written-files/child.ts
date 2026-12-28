/**
 * The process that makes one file: the order comes over the standard input as JSON, and the file goes to the standard output in Base64. `writer.ts`
 * starts it with an empty environment, and ends it when it takes too long or too much memory: the template and the data come from others.
 */
import { type FileOrder, makeFile } from './make.ts'

await Bun.write(Bun.stdout, JSON.stringify(makeFile((await Bun.stdin.json()) as FileOrder)))
