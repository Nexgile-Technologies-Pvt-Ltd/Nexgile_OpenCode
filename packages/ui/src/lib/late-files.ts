/**
 * The part of a Vite config with which the files of a part that is loaded later are fetched first and then run (`fetched-first.ts`, which says why). It is for
 * every `import()` of the program: a page, a window, a text, a library behind a button. What the document itself begins with is `first-files.ts`'s.
 */
import { fileURLToPath } from 'node:url'
import { importsOf } from './fetched-first.ts'

/** Vite puts a function of this module around each `import()`. */
const OF_VITE = '\0vite/preload-helper.js'
const ITS_ID = /^\0vite\/preload-helper\.js$/
const ITS_BEGINNING = 'export const __vitePreload = '
/** Also for a program that puts the name of a file together by itself, which Vite leaves as it is. */
export const FETCHED_FIRST = fileURLToPath(new URL('fetched-first.ts', import.meta.url))

interface Built {
  type: 'chunk' | 'asset'
  fileName: string
  code?: string
  imports?: readonly string[]
}

/** Throws when a file does not say at its beginning which others it needs: with that one missing, the rest would run into the loss that this is there against. */
export function checkBeginnings(files: Record<string, Built>): void {
  for (const { type, fileName, code = '', imports = [] } of Object.values(files)) {
    if (type !== 'chunk') continue
    const read = new Set(importsOf(code).map((file) => new URL(file, `http://here/${fileName}`).pathname.slice(1)))
    const missing = imports.find((file) => !read.has(file))
    if (missing !== undefined || read.size !== new Set(imports).size) throw new Error(`late-files: ${fileName} does not begin with the files that it needs${missing === undefined ? '' : `, such as ${missing}`}`)
  }
}

/** A plugin of Vite, which this package does not depend on. */
export function lateFiles() {
  let base = '/'
  let hasLists = true
  let isUsed = false
  return {
    name: 'late-files',
    apply: 'build' as const,
    enforce: 'pre' as const,
    configResolved(config: { base: string; build: { modulePreload: unknown } }) {
      base = config.base || './'
      hasLists = config.build.modulePreload !== false
    },
    // Its other functions stay: they call the one that stands here
    transform: {
      filter: { id: ITS_ID },
      handler(code: string, id: string) {
        if (id !== OF_VITE || code.split(ITS_BEGINNING).length !== 2) return null
        isUsed = true
        const way = hasLists ? 'byLink' : 'byReading'
        return {
          code: `import { ${way}, fetchedFirst } from ${JSON.stringify(FETCHED_FIRST)}\n${code.replace(ITS_BEGINNING, 'const ofVite = ')}\nexport const __vitePreload = fetchedFirst(${way}, ${JSON.stringify(base)}, import.meta.url)\n`,
          map: null,
        }
      },
    },
    writeBundle(_options: unknown, files: unknown) {
      if (!isUsed) throw new Error('late-files: this version of Vite loads its parts in another way')
      if (!hasLists) checkBeginnings(files as Record<string, Built>)
    },
  }
}
