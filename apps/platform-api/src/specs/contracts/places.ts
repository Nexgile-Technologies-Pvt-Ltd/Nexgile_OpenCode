/**
 * Where the parts of a long API contract begin (DSI-1), in the words an agent gets with a page of it
 * (`read_spec_document`): the first page names the routes, each page what its `$ref`s lead to. With them an agent reads
 * one route and its schemas, and not a file of 2 MB page by page. A model's session keeps a longer answer in a file and
 * reads a summary of it, so what is named here has a limit too.
 */
import type { ContractPlace, ContractPlaces } from '@nexgile/spec-model/contracts/places'
import { contractWork, type ContractWork } from './runner.ts'

/** The first page of a contract that is longer than any page, when the call names no `limit`: most of it is not what is asked for. */
export const CONTRACT_FIRST_PAGE_CHARS = 4000
/** The most characters that name places on one page. */
export const MAX_PLACES_CHARS = 24_000

const REF = /#\/components\/([A-Za-z]+)\/([^"'\s,}\]]{1,200})/g

/** As many of `parts` as there is room for, and how many are left out. */
function within(parts: string[], room: number): string {
  let used = 0
  const taken = parts.findIndex((part) => (used += part.length + 2) > room)
  return taken < 0 ? parts.join('; ') : `${parts.slice(0, taken).join('; ')}${taken > 0 ? '; ' : ''}and ${parts.length - taken} more`
}

/** The names are the file's: one that is no name does not fill the answer. */
const nameOf = (name: string) => name.replace(/\s+/g, ' ').slice(0, 200)

/** `/refunds: GET 12, POST 340`. */
function byPath(routes: readonly ContractPlace[]): string[] {
  const paths = new Map<string, string[]>()
  for (const { name, offset } of routes) {
    const [, method, path] = /^([A-Z]+) (.*)$/s.exec(name) ?? [null, '', name]
    paths.set(path!, [...(paths.get(path!) ?? []), `${method} ${offset}`.trim()])
  }
  return [...paths].map(([path, places]) => `${nameOf(path)}: ${places.join(', ')}`)
}

/** Null when there is nothing to name. */
export function contractPlacesText(places: ContractPlaces, page: { markdown: string; offset: number }): string | null {
  const lines: string[] = []
  const names = page.offset === 0
  if (names && places.routes.length > 0) lines.push(`Routes (${places.routes.length}): ${within(byPath(places.routes), MAX_PLACES_CHARS)}`)
  const wanted = new Map<string, Set<string>>()
  for (const [, kind, name] of page.markdown.matchAll(REF)) wanted.set(kind!, (wanted.get(kind!) ?? new Set()).add(name!.replaceAll('~1', '/').replaceAll('~0', '~')))
  const refs = places.components.flatMap(({ kind, places: parts }) => parts.filter((p) => wanted.get(kind)?.has(p.name)).map((p) => `${kind}/${nameOf(p.name)} ${p.offset}`))
  if (refs.length > 0) lines.push(`Components this page refers to: ${within(refs, MAX_PLACES_CHARS / 4)}`)
  // a file of schemas alone has no routes that lead to them
  if (names && places.routes.length === 0) for (const { kind, places: parts } of places.components) lines.push(`components.${kind} (${parts.length}): ${within(parts.map((p) => `${nameOf(p.name)} ${p.offset}`), MAX_PLACES_CHARS / 2)}`)
  if (lines.length === 0) return null
  return `_Where parts of the file begin, not part of the document: call again with the number as offset and a limit of some thousand characters to read one._\n\n${lines.join('\n')}`
}

/** What to say after `page` of the contract `text`; null also when its reading was stopped or failed: the pages are there without it. */
export async function readContractPlaces(text: string, page: { markdown: string; offset: number }, work: ContractWork = contractWork()): Promise<string | null> {
  const key = new Bun.CryptoHasher('sha256').update(text).digest('hex')
  try {
    const places = work.places.get(key) ?? (await work.runner.run({ task: 'places', text }))
    work.places.set(key, places)
    return contractPlacesText(places, page)
  } catch {
    return null
  }
}
