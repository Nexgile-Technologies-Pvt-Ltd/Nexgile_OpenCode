/**
 * Coverage files (SCN-5): which lines a repository's tests run through, as the usual tools write it down. Read for the search for behaviour without a test, when
 * the repository holds such a file, and by the tool `measure`, before and after a test was added.
 *
 * - LCOV (`lcov.info`; Jest, Vitest, Bun, c8, Go and Rust with a converter, gcov): `SF:`, `DA:<line>,<hits>`.
 * - Cobertura XML (`coverage.xml`, `cobertura.xml`; coverage.py, .NET, Istanbul): `<class filename>` with `<line number hits>`.
 * - JaCoCo XML (`jacoco.xml`): `<package name>`, `<sourcefile name>` with `<line nr mi ci>`.
 * - Clover XML (`clover.xml`; PHPUnit): `<file path>` with `<line num type count>`.
 * - Istanbul JSON (`coverage-final.json`): statements with their hits.
 * - Go (`coverage.out`, `cover.out`): `file.go:10.2,12.3 2 1`.
 *
 * The paths in such a file are absolute, or begin at some folder: `coverageOf` holds them against the files of the repository. Pure.
 */

export interface CoveredFile {
  path: string
  /** Lines with code of which the tool says whether a test runs them. */
  lines: number
  covered: number
  /** Lines with code that no test runs, in order. */
  open: number[]
}
export interface Coverage {
  /** By path. */
  files: Map<string, CoveredFile>
  lines: number
  covered: number
  /** With one digit behind the point; null: the file names no line. */
  percent: number | null
}

export const COVERAGE_LIMITS = { fileBytes: 64 * 1024 * 1024, files: 50_000, openOfFile: 5_000 } as const

/** Where the usual tools put it, the best known first; `name` alone counts in any folder. */
const NAMES: ReadonlyMap<string, number> = new Map(['lcov.info', 'coverage-final.json', 'cobertura.xml', 'cobertura-coverage.xml', 'coverage.cobertura.xml', 'coverage.xml', 'jacoco.xml', 'jacocotestreport.xml', 'clover.xml', 'coverage.out', 'cover.out', 'coverage.lcov'].map((name, i) => [name, i]))
export const isCoverageFile = (path: string): boolean => NAMES.has(path.slice(path.lastIndexOf('/') + 1).toLowerCase()) && !/(?:^|\/)node_modules\//.test(path)
/** The nearest to the root of the repository first; the packages of a workspace each have one, and all of them count. */
export const byWeight = (a: string, b: string): number => a.split('/').length - b.split('/').length || (NAMES.get(a.slice(a.lastIndexOf('/') + 1).toLowerCase()) ?? 99) - (NAMES.get(b.slice(b.lastIndexOf('/') + 1).toLowerCase()) ?? 99) || (a < b ? -1 : 1)

/** Line → times a test ran it, by the path that the tool wrote. */
type Hits = Map<string, Map<number, number>>

function add(hits: Hits, path: string, line: number, times: number): void {
  if (!Number.isInteger(line) || line < 1) return
  let of = hits.get(path)
  if (!of) {
    if (hits.size >= COVERAGE_LIMITS.files) return
    hits.set(path, (of = new Map()))
  }
  of.set(line, Math.max(of.get(line) ?? 0, times))
}

function lcov(text: string): Hits {
  const hits: Hits = new Map()
  let file = ''
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('SF:')) file = line.slice(3).trim()
    else if (line.startsWith('DA:') && file) {
      const [n, times] = line.slice(3).split(',')
      add(hits, file, Number(n), Number(times) || 0)
    } else if (line === 'end_of_record') file = ''
  }
  return hits
}

function go(text: string): Hits {
  const hits: Hits = new Map()
  for (const raw of text.split('\n')) {
    const said = /^(\S+\.go):(\d+)\.\d+,(\d+)\.\d+ \d+ (\d+)$/.exec(raw.trim())
    if (!said) continue
    const [from, to] = [Number(said[2]), Number(said[3])]
    for (let line = from; line <= to && line - from < 5_000; line++) add(hits, said[1]!, line, Number(said[4]))
  }
  return hits
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const attributesOf = (tag: string): Record<string, string> => {
  const found: Record<string, string> = {}
  for (const [, name, double, single] of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) found[name!] = (double ?? single ?? '').replace(/&(amp|lt|gt|quot|apos);/g, (_all, entity: string) => ENTITIES[entity]!)
  return found
}

/** The three dialects of XML, by their elements. Nothing in it is resolved: no document type, no entity but the five. */
function xml(text: string): Hits {
  const hits: Hits = new Map()
  let [folder, file] = ['', '']
  for (const [, name, rest] of text.matchAll(/<(package|sourcefile|class|file|line)\b([^>]*)>/g)) {
    const a = attributesOf(rest!)
    if (name === 'package') folder = a.name ?? ''
    else if (name === 'sourcefile') file = folder ? `${folder}/${a.name ?? ''}` : a.name ?? ''
    // JaCoCo's classes hold no lines of their own, and name the file apart
    else if (name === 'class') file = a.filename ?? file
    else if (name === 'file') file = a.path ?? a.name ?? ''
    else if (file) {
      if (a.nr !== undefined) add(hits, file, Number(a.nr), Number(a.ci) || 0)
      else if (a.number !== undefined) add(hits, file, Number(a.number), Number(a.hits) || 0)
      else if (a.num !== undefined && a.type !== 'method') add(hits, file, Number(a.num), Number(a.count) || 0)
    }
  }
  return hits
}

function istanbul(text: string): Hits {
  const hits: Hits = new Map()
  const all = JSON.parse(text) as Record<string, { path?: unknown; statementMap?: Record<string, { start?: { line?: unknown } }>; s?: Record<string, unknown> }>
  if (all === null || typeof all !== 'object' || Array.isArray(all)) return hits
  for (const [key, of] of Object.entries(all)) {
    const path = typeof of?.path === 'string' ? of.path : key
    for (const [id, statement] of Object.entries(of?.statementMap ?? {})) add(hits, path, Number(statement?.start?.line), Number(of.s?.[id]) || 0)
  }
  return hits
}

function hitsOf(text: string): Hits {
  const head = text.slice(0, 2_000).trimStart()
  try {
    if (head.startsWith('{')) return istanbul(text)
  } catch {
    return new Map()
  }
  if (head.startsWith('<')) return xml(text)
  if (/^mode: (?:set|count|atomic)/.test(head)) return go(text)
  return lcov(text)
}

const partsOf = (path: string): string[] => path.replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.')

/** The file of the repository that the tool means: the one with the longest end in common, when no other has as much. */
function pathIn(files: ReadonlyMap<string, string[]>, said: string): string | null {
  const parts = partsOf(said)
  const same = files.get(parts.at(-1) ?? '') ?? []
  let [best, length, isAlone] = [null as string | null, 0, true]
  for (const path of same) {
    const own = partsOf(path)
    let n = 0
    while (n < own.length && n < parts.length && own[own.length - 1 - n] === parts[parts.length - 1 - n]) n++
    // all of the shorter one has to fit, else it is another file of that name
    if (n < Math.min(own.length, parts.length)) continue
    if (n > length) [best, length, isAlone] = [path, n, true]
    else if (n === length) isAlone = false
  }
  return isAlone ? best : null
}

/** What these files say of the files of a repository. Null: none of them names a line of one. */
export function coverageOf(texts: readonly string[], paths: Iterable<string>): Coverage | null {
  const byName = new Map<string, string[]>()
  for (const path of paths) {
    const name = path.slice(path.lastIndexOf('/') + 1)
    const same = byName.get(name)
    if (same) same.push(path)
    else byName.set(name, [path])
  }
  const all = new Map<string, Map<number, number>>()
  for (const text of texts) {
    for (const [said, lines] of hitsOf(text)) {
      const path = pathIn(byName, said)
      if (!path) continue
      const known = all.get(path)
      if (!known) all.set(path, lines)
      else for (const [line, times] of lines) known.set(line, Math.max(known.get(line) ?? 0, times))
    }
  }
  if (all.size === 0) return null
  const files = new Map<string, CoveredFile>()
  let [lines, covered] = [0, 0]
  for (const [path, hits] of all) {
    const open = [...hits].filter(([, times]) => times === 0).map(([line]) => line).sort((a, b) => a - b)
    files.set(path, { path, lines: hits.size, covered: hits.size - open.length, open: open.slice(0, COVERAGE_LIMITS.openOfFile) })
    lines += hits.size
    covered += hits.size - open.length
  }
  return { files, lines, covered, percent: lines === 0 ? null : percentOf(covered, lines) }
}

/** With one digit; never 100 while a line is open. */
export function percentOf(covered: number, lines: number): number {
  const percent = Math.round((covered / lines) * 1_000) / 10
  return covered < lines ? Math.min(percent, 99.9) : percent
}
