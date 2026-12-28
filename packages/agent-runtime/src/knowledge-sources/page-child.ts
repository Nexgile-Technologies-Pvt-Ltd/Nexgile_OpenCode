/** The process that reads one page (`page.ts`): its bytes come over the standard input, and what was found in it goes to the standard output as JSON. No message of an error does, because it can quote the page. */
import { type PageOrder, readPage } from './page.ts'

const bytes = new Uint8Array(await Bun.stdin.arrayBuffer())
await Bun.write(Bun.stdout, JSON.stringify(readPage(bytes, JSON.parse(process.argv[2]!) as PageOrder)))
