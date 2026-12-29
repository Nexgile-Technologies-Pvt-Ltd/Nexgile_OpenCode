/** Where a source of an answer opens. */
import type { Part } from './talk.ts'

type Document = NonNullable<Part<'source'>['document']>

/** A document of a knowledge base is `knowledge/<base>/<name>` in the record, and its version is the edition from which its text has been so. Null: it stands elsewhere. */
export function inBase({ page, version }: Pick<Document, 'page' | 'version'>): { base: string; name: string; version: number | null } | null {
  const found = /^knowledge\/([^/]+)\/(.+)$/s.exec(page)
  const number = Number(version)
  return found && { base: found[1]!, name: found[2]!, version: Number.isSafeInteger(number) && number > 0 ? number : null }
}

/** The place where the document opens on the web. Null: it has none. */
export function onWeb(address: string): URL | null {
  const url = URL.parse(address)
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') return null
  // the page of a knowledge base in the Console itself, which an answer without that base still names
  return /\/areas\/[^/]+\/knowledge-bases\/[^/]+\/document$/.test(url.pathname) ? null : url
}

/** The first of these places that the document still has, else the first part. A place with others in it holds them too: `Returns` for `Returns > Exceptions`. */
export function firstPlace(parts: ReadonlyArray<{ place: string }>, places: readonly string[]): number {
  const isIn = (place: string, wanted: string): boolean => place === wanted || place.startsWith(`${wanted} > `)
  for (const wanted of places) {
    const at = parts.findIndex(({ place }) => place === wanted)
    if (at >= 0) return at
  }
  const at = parts.findIndex(({ place }) => places.some((wanted) => isIn(place, wanted)))
  return Math.max(0, at)
}

/** A version that nobody has written, but a program has worked out from the text, says nothing to a person, and a page of the web has none. */
export const isForPeople = (version: string): boolean => version !== 'unknown' && !/^[0-9a-f]{12,}$/i.test(version)

/** The page of a document of a knowledge base, out of its address in the record. An address of any other place stays a text. */
export const pageOfDocument = (address: string | null): string | null => /\/(areas\/[^/?#]+\/knowledge-bases\/[^/?#]+\/document\?[^#]+)$/.exec(address ?? '')?.[1] ?? null
