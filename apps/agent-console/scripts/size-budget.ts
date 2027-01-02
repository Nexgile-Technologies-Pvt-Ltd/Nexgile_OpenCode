/**
 * The budgets of the Console: `vite build` fails when a start needs more than this. Counted is what a browser loads until a page stands
 * there, compressed as the Runtime sends it: the document, its code and styles, the texts of one language, the longest, and the code of the
 * largest page, with the late texts (`src/i18n/late.ts`) that it brings along.
 */
import { gzipSync } from 'node:zlib'
import type { Plugin, Rollup } from 'vite'
import { LATE, lateOf } from '../src/i18n/late.ts'
import english from '../src/i18n/locales/en.json'
import { LATE_FILE, START } from './late-texts.ts'

export const BUDGET_KB = 200
/** Of the pages for employees (`src/work`), which people also open on the way, with the largest of them. */
export const WORK_KB = 250
/** Of the page on which people without an account talk. They wait for it on the website of somebody else, and most of them on a telephone. */
export const TALK_KB = 30

/** What every system of the catalogue can do (`loadSummaries`): it comes after the list of the systems stands on its page, and only the search waits for it. */
const AFTER_THE_PAGE = /\/agent-connectors\/src\/catalogue\/files\/summaries\.ts$/

type Chunk = Pick<Rollup.OutputChunk, 'type' | 'code' | 'imports' | 'isEntry' | 'isDynamicEntry'> & Partial<Pick<Rollup.OutputChunk, 'facadeModuleId' | 'dynamicImports'>> & { viteMetadata?: { importedCss: Set<string> } }
type Files = Record<string, Chunk | Pick<Rollup.OutputAsset, 'type' | 'source'>>

/** Many pages need the same files, so each is looked at once: this takes most of the time of a build otherwise. */
const once = <File extends object, Found>(look: (file: File) => Found): ((file: File) => Found) => {
  const known = new WeakMap<File, { found: Found }>()
  return (file) => {
    const before = known.get(file)
    if (before) return before.found
    const found = look(file)
    known.set(file, { found })
    return found
  }
}

const zipped = once((file: Files[string]): number => gzipSync(file.type === 'chunk' ? file.code : file.source, { level: 9 }).byteLength)

/** Whether a chunk has texts, and which: those of a start, or the beginning of late ones. */
const textsIn = ({ facadeModuleId }: Chunk): string | null => LATE_FILE.exec(facadeModuleId ?? '')?.[1] ?? null
/** The build is told of these files by their names (`late-texts.ts`), and no page begins with one. */
const isLateText = (file: Files[string]): boolean => file.type === 'chunk' && ![null, START].includes(textsIn(file))
/** A page that names a late text has asked for all with this beginning. */
const LATE_TEXT = new RegExp(`["'\`]((${LATE.toReversed().join('|').replaceAll('.', '\\.')})\\.[\\w.]*)(["'\`]|\\$\\{)?`, 'g')
const LATE_KEYS = Object.keys(english).filter((key) => lateOf(key) !== null)
/** As the code names them: without the ending for one and for many. */
const WHOLE_KEYS = new Set(LATE_KEYS.flatMap((key) => [key, key.replace(/_[a-z]+$/, '')]))
/** The late texts that the code of a page names. An event such as `memory.used` and a route such as `models.list` have names like texts, and nobody loads a text for them. */
const lateTextsOf = once(({ code }: Chunk): string[] => {
  const names = [...code.matchAll(LATE_TEXT)].filter(([, name, , end]) => (end !== undefined && end !== '${' ? WHOLE_KEYS.has(name!) : LATE_KEYS.some((key) => key.startsWith(name!))))
  return names.map(([, , beginning]) => beginning!)
})

/** The files that a chunk needs before it runs, with itself. */
function neededBy(name: string, files: Files, found = new Set<string>()): Set<string> {
  const file = files[name]
  if (!file || found.has(name)) return found
  found.add(name)
  if (file.type === 'chunk') {
    for (const css of file.viteMetadata?.importedCss ?? []) found.add(css)
    for (const other of file.imports) neededBy(other, files, found)
  }
  return found
}

interface PageSize {
  name: string
  bytes: number
}
const largestOf = (pages: readonly PageSize[]): PageSize => pages.reduce((most, one) => (one.bytes > most.bytes ? one : most), { name: '', bytes: 0 })
/** The pages for employees have a frame of their own, which loads the page in it. */
const WORK = /\/work\/WorkApp\.tsx$/

/** A page that is one of its parts at a time: the inbox is the list, or one request. It counts with the largest of them. */
const IN_PARTS = /\/src\/pages\/Inbox\.tsx$/

/** The page of visitors stands beside the Console, and is no part of its start. */
const isOfVisitors = (name: string, file: Files[string]): boolean => name === 'talk.html' || (file.type === 'chunk' && file.isEntry && /\/talk\.html$/.test(file.facadeModuleId ?? ''))
export const talkSize = (files: Files): number => {
  const its = new Set<string>()
  for (const [name, file] of Object.entries(files)) if (isOfVisitors(name, file)) neededBy(name, files, its)
  return [...its].reduce((sum, name) => sum + zipped(files[name]!), 0)
}

/** What a start needs with the largest page, and what the pages for employees need with the largest of them. */
export function startSize(files: Files): { bytes: number; page: string; work: PageSize | null } {
  const start = new Set<string>()
  for (const [name, file] of Object.entries(files)) if (!isOfVisitors(name, file) && !isLateText(file) && (name.endsWith('.html') || (file.type === 'chunk' && file.isEntry))) neededBy(name, files, start)
  const sizeOf = (names: Iterable<string>): number => [...names].reduce((sum, name) => sum + (files[name] ? zipped(files[name]) : 0), 0)
  /** The longest language of each. */
  const texts = new Map<string, number>()
  const pages: string[] = []
  for (const [name, file] of Object.entries(files)) {
    if (file.type !== 'chunk' || !(file.isDynamicEntry || isLateText(file)) || AFTER_THE_PAGE.test(file.facadeModuleId ?? '')) continue
    const part = textsIn(file)
    if (part !== null) texts.set(part, Math.max(texts.get(part) ?? 0, sizeOf([...neededBy(name, files)].filter((one) => !start.has(one)))))
    else pages.push(name)
  }
  /** What comes with these chunks after a start, with their late texts. */
  const sizeWith = (...names: string[]): number => {
    const needs = [...new Set(names.flatMap((name) => [...neededBy(name, files)]))].filter((one) => !start.has(one))
    const late = new Set(needs.flatMap((one) => { const part = files[one]; return part?.type === 'chunk' ? lateTextsOf(part) : [] }))
    return [...late].reduce((sum, one) => sum + (texts.get(one) ?? 0), sizeOf(needs))
  }
  const alone = sizeOf(start) + (texts.get(START) ?? 0)
  const frame = pages.find((name) => WORK.test((files[name] as Chunk).facadeModuleId ?? ''))
  // a page that opens in the frame for employees alone has the budget of that front
  const inConsole = new Set(Object.entries(files).flatMap(([name, file]) => (file.type === 'chunk' && name !== frame ? (file.dynamicImports ?? []) : [])))
  const isTheirsAlone = (name: string): boolean => frame !== undefined && !inConsole.has(name) && ((files[frame] as Chunk).dynamicImports?.includes(name) ?? false)
  const inParts = pages.filter((name) => IN_PARTS.test((files[name] as Chunk).facadeModuleId ?? ''))
  /** A part with the page around it. */
  const withWhole = (name: string): string[] => [name, ...inParts.filter((whole) => (files[whole] as Chunk).dynamicImports?.includes(name))]
  const largest = largestOf(pages.filter((name) => !isTheirsAlone(name)).map((name) => ({ name, bytes: sizeWith(...withWhole(name)) })))
  const work = frame === undefined ? null : largestOf(pages.filter((name) => (files[frame] as Chunk).dynamicImports?.includes(name)).map((name) => ({ name, bytes: alone + sizeWith(frame, name) })))
  return { bytes: alone + largest.bytes, page: largest.name, work }
}

export function sizeBudget(kb = BUDGET_KB, workKb = WORK_KB): Plugin {
  return {
    name: 'console-size-budget',
    apply: 'build',
    writeBundle(_, files) {
      const { bytes, page, work } = startSize(files as Files)
      const check = (what: string, size: number, most: number, more = ', with the largest page'): void => {
        const words = `${what} needs ${(size / 1000).toFixed(1)} KB of ${most} KB, compressed${more}`
        if (size > most * 1000) this.error(`${words}. Load what the first page does not show when it is needed.`)
        this.info(words)
      }
      check(`A start (${page})`, bytes, kb)
      check('The page of visitors', talkSize(files as Files), TALK_KB, '')
      if (work) check(`The front for employees (${work.name})`, work.bytes, workKb)
    },
  }
}
