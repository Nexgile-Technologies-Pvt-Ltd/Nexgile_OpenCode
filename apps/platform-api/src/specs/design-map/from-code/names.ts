/**
 * DGN-1: what people call the parts that find.ts found. A folder is named after what it is for a machine (`ordering-api`), and people say
 * "Ordering". The words that only say so are taken away; the name from the files stays beside it (`called`), and is shown below.
 *
 * Only of a service: "Letters worker" and "Phone app" say what the thing is. And only while the shorter name is still the name of one part
 * alone: of `orders-api` and an application `orders`, both keep all of theirs.
 */
import { nameKey } from '../build.ts'
import type { FoundPart } from './find.ts'

/** What a machine needs to know of a service, at the end of its name. */
const TECHNICAL = /[\s_-]+(?:(?:micro)?services?|svc|ms|apis?|rest|http|grpc|servers?|back-?end|srv)$/i
const LEAST = 3

const shorter = (name: string): string => {
  let said = name
  for (let next = said.replace(TECHNICAL, ''); next !== said; next = said.replace(TECHNICAL, '')) said = next
  return (said.match(/\p{L}/gu) ?? []).length < LEAST ? name : said
}

/** The parts with the names that people use, and the arrows with them. */
export function asPeopleCallThem(parts: readonly FoundPart[]): FoundPart[] {
  const short = new Map(parts.map((p) => [p, p.kind === 'service' ? shorter(p.name) : p.name]))
  const users = Map.groupBy(parts.flatMap((p) => [...new Set([p.key, nameKey(short.get(p)!)])]), (key) => key)
  const keys = new Map<string, string>()
  const named = parts.map((p) => {
    const name = short.get(p)!
    if (name === p.name || users.get(nameKey(name))!.length > 1) return p
    keys.set(p.key, nameKey(name))
    return { ...p, name, key: nameKey(name) }
  })
  if (keys.size === 0) return named
  const now = (key: string) => keys.get(key) ?? key
  return named.map((p) => ({
    ...p,
    uses: p.uses.map(now),
    ...(p.reaches ? { reaches: p.reaches.map((r) => ({ ...r, key: now(r.key) })) } : {}),
    ...(p.words ? { words: p.words.map((w) => ({ ...w, key: now(w.key) })) } : {}),
  }))
}

/** What the files call a part that has another name for people; null where people say what the files say. */
export const technicalNameOf = (p: Pick<FoundPart, 'called' | 'key' | 'kind'>): string | null => (p.kind === 'service' && p.called !== undefined && nameKey(p.called) !== p.key ? p.called : null)
