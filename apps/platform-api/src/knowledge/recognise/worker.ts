/**
 * The reader of scanned pages (DRD-5), run as its own process by `recognise/run.ts`, like `ingest-worker.ts` and under
 * the same limits: `bun recognise/worker.ts <content type> '{"pages":[3,4],"languages":["eng","deu"],"languageDir":null}'`
 * with the file's bytes on stdin. It prints one JSON object a line, as soon as it has read a page
 * (`{ page, text, confidence }`, or `{ page, failed }`), and exits 0.
 *
 * After a page that failed it exits, because the engine or the PDF reader may be broken then; the parent starts
 * another for the pages that are left. Exit 2: the file cannot be opened. Exit 4: the engine or a language is missing.
 */
import { CONVERT_ERROR_EXIT, ENGINE_MISSING_EXIT } from '../converter-exits.ts'
import { openPages, type PageSource } from './draw.ts'
import { openEngine, type TextEngine } from './engine.ts'
import type { PageResult } from './pages.ts'

export interface RecogniseRequest {
  pages: readonly number[]
  languages: readonly string[]
  languageDir: string | null
}

const print = (result: PageResult) => Bun.write(Bun.stdout, `${JSON.stringify(result)}\n`)

/** The page's result; `failed` for one that cannot be drawn or read. */
async function readPage(source: PageSource, engine: TextEngine, page: number): Promise<PageResult> {
  try {
    return { page, ...engine.read(await source.draw(page)) }
  } catch {
    return { page, failed: 'convert_error' }
  }
}

/** Opens what `work` opens, or ends the process with `code`, naming the error only: a message can quote the file. */
async function orExit<T>(code: number, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    process.stderr.write(`recognise: ${err instanceof Error ? err.name : 'unknown'}\n`)
    process.exit(code)
  }
}

async function main(): Promise<void> {
  const { pages, languages, languageDir } = JSON.parse(process.argv[3] ?? '') as RecogniseRequest
  const bytes = new Uint8Array(await Bun.stdin.arrayBuffer())
  const source = await orExit(CONVERT_ERROR_EXIT, () => openPages(bytes, process.argv[2] ?? ''))
  const engine = await orExit(ENGINE_MISSING_EXIT, () => openEngine(languages, languageDir))
  for (const page of pages) {
    const result = await readPage(source, engine, page)
    await print(result)
    if ('failed' in result) break
  }
  process.exit(0)
}

if (import.meta.main) await main()
