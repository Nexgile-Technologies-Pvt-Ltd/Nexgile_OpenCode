/**
 * The places that an answer about code names, `shop/src/orders/confirm.ts:58` (WIS-2): each is looked up in the index before it becomes something to click on, so
 * a place that a model made up is never one. The lines around it go along with the answer, because the index of tomorrow is of another commit.
 */
import type { CoworkCodePlace } from '@nexgile/platform-client'
import type { KnownRepository } from '../../code-index/hosted/search/service.ts'
import { filePage } from '../../specs/repo-sync/host-pages.ts'
import type { FileRead } from './tools.ts'

export interface NamedPlace {
  /** As it stands in the answer. */
  at: string
  path: string
  line: number
  to?: number
}

/** `path:58`, `path:58-63`, `path:L58`, `path:58,63` (the first line counts), `path#L58-L63`. */
const PLACE = /^(.{1,1000}?)(?::|#)L?(\d{1,7})(?:\s?[-–]\s?L?(\d{1,7}))?(?:,.{0,40})?$/
const CODE = /`([^`\n]{3,1100})`/g
/** In plain words: a path with a folder and an ending. */
const PLAIN = /(?<![\w./\\:@`-])((?:[\w.@+~()[\]-]+\/)+[\w.@+~()[\]-]*\w\.\w{1,12}:\d{1,7}(?:[-–]\d{1,7})?)(?![\w/])/g
/** The signs that one can stand in, and what may touch it. A longer run of them is no path, and looking at it from each of its signs would take long. */
const RUN = /[\w.@+~()[\]/\\:`–-]+/g
const RUN_CHARS = 2000
/** A piece of code as an answer shows it: what stands there names nothing. */
const FENCES = /^(?: {0,3})(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^(?: {0,3})\1[`~]*\s*$|(?![\s\S]))/gm

export function placesIn(answer: string): NamedPlace[] {
  const found = new Map<string, NamedPlace>()
  const add = (at: string) => {
    const match = PLACE.exec(at.trim())
    // An address of a web page is no place
    if (!match || /^[a-z][a-z0-9+.-]*:\/\//i.test(at) || !/[./]/.test(match[1]!)) return
    const [line, to] = [Number(match[2]), match[3] ? Number(match[3]) : null]
    found.set(at, { at, path: match[1]!.trim(), line, ...(to !== null && to > line ? { to } : {}) })
  }
  const words = answer.replace(FENCES, '\n')
  for (const [, code] of words.matchAll(CODE)) add(code!)
  for (const [run] of words.replace(CODE, ' ').matchAll(RUN)) if (run.length <= RUN_CHARS) for (const [, place] of run.matchAll(PLAIN)) add(unwrapped(place!))
  return [...found.values()]
}

/** `(shop/src/a.ts:58)` in a sentence is in brackets; `(shop)/page.tsx:3` has a folder of this name. */
function unwrapped(place: string): string {
  let rest = place
  for (const [open, close] of ['()', '[]'] as const) while (rest.startsWith(open) && rest.split(open).length > rest.split(close).length) rest = rest.slice(1)
  return rest
}

export interface Lookup {
  /** By the name that the model knows, or by its full name. */
  repositories: ReadonlyArray<{ name: string; repository: KnownRepository }>
  /** Where a path without a repository was seen. */
  seen(path: string): readonly string[]
  /** Null: there is no such file. */
  file(repository: KnownRepository, path: string): Promise<FileRead | null>
}

/** Lines before and after the place, and the most of one place. */
const BEFORE = 8
const AFTER = 12
const LINES_MAX = 60
const LINE_CHARS = 500
/** Places of one answer that are shown with their lines. */
const PLACES_MAX = 40
const AT_ONCE = 4

/** `places`: those that are there. `lost`: those that name a repository of the chat, or a file that nobody has. */
export async function lookUp(named: readonly NamedPlace[], by: Lookup): Promise<{ places: CoworkCodePlace[]; lost: string[] }> {
  const all = by.repositories.flatMap(({ name, repository }) => [{ name: `${name}/`, repository }, { name: `${repository.fullName}/`, repository }])
  // `shop-api/` before `shop/`, and the full name before the short one that it ends with
  all.sort((a, b) => b.name.length - a.name.length)
  const found: Array<CoworkCodePlace | string | null> = named.map(() => null)
  let next = 0
  const work = async () => {
    for (let i = next++; i < named.length; i = next++) found[i] = i < PLACES_MAX ? await one(named[i]!) : null
  }
  const one = async (place: NamedPlace): Promise<CoworkCodePlace | string | null> => {
    const lower = place.path.toLowerCase()
    const begin = all.find(({ name }) => lower.startsWith(name.toLowerCase()))
    const tries = begin ? [{ repository: begin.repository, path: place.path.slice(begin.name.length) }] : []
    // The model left out the repository, or a folder has the name of one
    const [only, ...others] = by.seen(place.path)
    const repository = only !== undefined && others.length === 0 ? by.repositories.find((r) => r.repository.id === only)?.repository : undefined
    if (repository) tries.unshift({ repository, path: place.path })
    for (const { repository, path } of tries) {
      const file = await by.file(repository, path)
      if (file?.lines && place.line >= 1 && place.line <= file.lines.length) return placeOf(place, path, file, file.lines)
    }
    return tries.length > 0 || place.path.includes('/') ? place.at : null
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  return { places: found.filter((one) => one !== null && typeof one === 'object'), lost: found.filter((one) => typeof one === 'string') }
}

function placeOf({ at, line, to }: NamedPlace, path: string, { repository, commit }: FileRead, lines: readonly string[]): CoworkCodePlace {
  const last = to === undefined ? line : Math.min(to, lines.length)
  const from = Math.max(1, line - BEFORE)
  const text = lines.slice(from - 1, Math.min(last + AFTER, from - 1 + LINES_MAX)).map((one) => (one.length > LINE_CHARS ? `${one.slice(0, LINE_CHARS)} …` : one)).join('\n')
  const { id, fullName, provider, htmlUrl, defaultBranch } = repository
  return {
    at, repositoryId: id, provider, repository: fullName, path, line, ...(last > line ? { to: last } : {}), commit, branch: defaultBranch,
    url: filePage({ provider, htmlUrl }, { path, commit, branch: defaultBranch, from: line, to: last }), from, text,
  }
}
