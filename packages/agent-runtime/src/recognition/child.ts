/**
 * The process that reads one page: what to do is the argument, the file comes over the standard input (`givenFile`), and the answer goes to the
 * standard output. `page-reader.ts` starts it with an empty environment and ends it when it takes too long or too much memory. No message of an
 * error goes anywhere, because it can quote the file.
 */
import { openPageReader } from '@nexgile/text-recognition'
import type { InsideOf } from '../documents/whole/papers.ts'
import { givenFile } from '../own-process/asked.ts'
import { drawPage, type PageForm } from './draw.ts'
import { opened } from './inside.ts'

/** What the process is asked for. */
export interface PageOrder {
  form: PageForm
  page: number
  /** Where the paper lies in the file. Null: it is the file itself. */
  inside?: InsideOf | null
  languages: readonly string[]
  /** Of the languages that do not come with the program. */
  languageFolder: string | null
}

// a library of pictures says there what it does not like, and only the answer may stand there
console.log = () => {}

const { form, page, inside, languages, languageFolder } = JSON.parse(process.argv[2]!) as PageOrder
const picture = await drawPage(form, await opened(await givenFile(), inside), page)
const reader = await openPageReader(languages, languageFolder)
await Bun.write(Bun.stdout, JSON.stringify(reader.read(picture)))
