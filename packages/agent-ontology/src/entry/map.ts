/** The map as a whole: ids that stay taken, entries that went, names that are there twice, and owners who are gone. */
import { inLatin } from '@nexgile/agent-spec/writing'
import type { EntryKind } from '../kinds.ts'
import { contentText } from './canonical.ts'
import { newEntry, type Refusal } from './change.ts'
import { entryKey, keyOf, type Actor, type BusinessMap, type EntryContent, type MapEntry } from './entry.ts'

export type MapChanged = { ok: true; map: BusinessMap } | (Omit<Refusal, 'code'> & { code: 'id_is_taken' | 'id_was_used' | 'not_there' })

/**
 * The kinds that share their ids with this one, itself too. A read and an action are both tools of an agent, and a policy tells tools apart by their names. An object and a thing are both tables of a
 * question, which names them by their ids: with one id for the two it means the object, and the thing is never found.
 */
export const sharedIds = <Kind extends EntryKind>(kind: Kind): readonly Kind[] => (SHARED.find((kinds) => kinds.includes(kind)) as readonly Kind[] | undefined) ?? [kind]
const SHARED: readonly (readonly EntryKind[])[] = [['read', 'action'], ['object', 'thing']]

/** Every id that is in use or was once: a removed entry leaves its id behind, so that an old approval or record never points to something else. With those of the kinds that share theirs. */
export function takenIds(map: BusinessMap, kind: EntryKind): Set<string> {
  const kinds = new Set(sharedIds(kind))
  return new Set([...map.entries.filter((entry) => kinds.has(entry.kind)).map((entry) => entry.content.id), ...map.removed.filter((entry) => kinds.has(entry.kind)).map((entry) => entry.id)])
}

/** At most this many characters, as `PACKAGE_LIMITS.id`, with room for `-2` to `-9999`. */
const ID_LENGTH = 59

/** Letters of which an id has none: those of Japanese, Arabic, Greek. */
const OTHER_LETTERS = /(?!\p{Script=Latin})\p{L}/u
/** An id from a title: "Kunden-Rechnung (EU)" becomes `kunden-rechnung-eu`. "고객" becomes `gogaek`, and a title of Chinese signs the kind, `object`. `kind`: of an entry, or a word for what else has an id of this sort. `instead`: another name for it, for a title in other letters: `turnover` says more than `maechul`, and `number-17` tells nobody what it is. */
export function idFrom(title: string, kind: EntryKind | 'source', instead?: string): string {
  const letters: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', æ: 'ae', ø: 'o', å: 'a', œ: 'oe', ł: 'l', đ: 'd' }
  const id = inLatin(instead !== undefined && OTHER_LETTERS.test(title) ? instead : title)
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1-$2')
    .toLowerCase()
    .replace(/[äöüßæøåœłđ]/g, (letter) => letters[letter]!)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, ID_LENGTH)
    .replace(/^-+|-+$/g, '')
  // Words that no id may be: devices of Windows, and what every JavaScript object has.
  return id === '' || /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|constructor|prototype)$/.test(id) ? (id === '' ? kind : `${id}-${kind}`) : id
}

/** The id itself when it is free, or with the next number: `customer`, `customer-2`. */
export function freeId(wanted: string, taken: ReadonlySet<string>): string {
  if (!taken.has(wanted)) return wanted
  const stem = wanted.slice(0, ID_LENGTH).replace(/-+$/, '')
  for (let number = 2; ; number++) if (!taken.has(`${stem}-${number}`)) return `${stem}-${number}`
}

export function addEntry(map: BusinessMap, kind: EntryKind, content: EntryContent, by: Actor, at: string): MapChanged {
  if (map.entries.some((entry) => entry.kind === kind && entry.content.id === content.id)) return { ok: false, code: 'id_is_taken', message: `There is already ${article(kind)} "${content.id}".` }
  if (map.removed.some((entry) => entry.kind === kind && entry.id === content.id)) return { ok: false, code: 'id_was_used', message: `"${content.id}" was ${article(kind)} that somebody took out. Choose another id, so that old records stay clear.` }
  return { ok: true, map: { ...map, entries: [...map.entries, newEntry(kind, content, by, at)] } }
}

export function removeEntry(map: BusinessMap, kind: EntryKind, id: string, by: Actor, at: string): MapChanged {
  const gone = map.entries.find((entry) => entry.kind === kind && entry.content.id === id)
  if (!gone) return { ok: false, code: 'not_there', message: `There is no ${kind} "${id}".` }
  const { origin, lastFound } = gone
  return {
    ok: true,
    map: {
      entries: map.entries.filter((entry) => entry !== gone),
      removed: [...map.removed, { kind, id, title: gone.content.title, at, by, ...(origin === undefined ? {} : { origin }), ...(lastFound === undefined ? {} : { lastFound }) }],
    },
  }
}

const article = (kind: EntryKind) => (/^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`)

/**
 * Entries of one kind with the same name that come from different places: "Customer" in finance and in service. They may mean the same or
 * not, and only a person knows. So nothing is joined; the page shows them side by side.
 */
export function sameNames(map: BusinessMap): { kind: EntryKind; name: string; ids: string[] }[] {
  const groups = new Map<string, { kind: EntryKind; name: string; ids: string[] }>()
  for (const entry of map.entries) {
    const name = entry.content.title.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
    const key = entryKey(entry.kind, name)
    const group = groups.get(key)
    if (group) group.ids.push(entry.content.id)
    else groups.set(key, { kind: entry.kind, name, ids: [entry.content.id] })
  }
  return [...groups.values()].filter((group) => group.ids.length > 1)
}

/**
 * The entries whose owner cannot decide any more: the person left, or nobody has the role now. What was approved stays in use, because the
 * person had the right when they signed. A change needs a new owner first, and the new owner approves again.
 */
export function withoutOwner(map: BusinessMap, people: { persons: ReadonlySet<string>; roles: ReadonlySet<string> }): MapEntry[] {
  return map.entries.filter(({ content: { owner } }) => owner === undefined || !(owner.startsWith('person:') ? people.persons : people.roles).has(owner))
}

export const sameContent = (left: EntryContent, right: EntryContent): boolean => contentText(left) === contentText(right)
export const mapIndex = (map: BusinessMap): Map<string, MapEntry> => new Map(map.entries.map((entry) => [keyOf(entry), entry]))
