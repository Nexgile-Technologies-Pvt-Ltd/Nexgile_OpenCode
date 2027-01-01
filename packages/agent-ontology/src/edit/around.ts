/** What somebody has to have in front of them before they change an entry (GRF-2): everything that hangs on it, and everything that all of these name. */
import { idIn, type MapText, type MapTexts } from './types.ts'
import { examplesWith, usesIn } from './uses.ts'

/** The keys of these entries, of those that name them, of those that name those, and of everything that one of all these names itself. */
export function around(map: MapTexts, keys: Iterable<string>): Set<string> {
  const named = new Map<string, string[]>()
  const users = new Map<string, string[]>()
  for (const [key, text] of map) for (const { to } of usesIn(text, map)) { named.set(key, [...(named.get(key) ?? []), to]); users.set(to, [...(users.get(to) ?? []), key]) }
  const walk = (start: Iterable<string>, next: ReadonlyMap<string, readonly string[]>): Set<string> => {
    const seen = new Set([...start].filter((key) => map.has(key)))
    for (const key of seen) for (const one of next.get(key) ?? []) if (map.has(one)) seen.add(one)
    return seen
  }
  const above = walk(keys, users)
  for (const { kind, id } of examplesWith(map, new Set([...above].map(idIn)))) above.add(`${kind}/${id}`)
  return walk(above, named)
}

export const only = (map: MapTexts, keys: ReadonlySet<string>): MapTexts => new Map([...map].filter((one): one is [string, MapText] => keys.has(one[0])))
