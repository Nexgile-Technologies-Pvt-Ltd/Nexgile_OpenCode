/**
 * What a model would change in the company map (DRF-4), before anything of it comes in. It is the same comparison as for the drafts of every other program (drafts.ts), and one thing more: a number of
 * the model that the map has already under its name, from elsewhere. Only a person knows whether the two are one.
 */
import type { OrgTx } from '@nexgile/db'
import { keyOf, newsText, proposedContent, textDigest, type Compared } from '@nexgile/agent-ontology/entry'
import { sameFormula } from '@nexgile/agent-ontology/from-models'
import { PACKAGE_LIMITS, type Source } from '@nexgile/agent-spec/schema'
import { COMPANY_MAP_LIMITS, type CompanyModelCompare, type CompanyModelCompared } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Viewer } from '../access.ts'
import { comparedBy, comparedJson, readDrafts, type CompanyFind, type ReadDrafts } from '../drafts.ts'
import { isGroup } from '../needs.ts'
import type { MapEnv } from '../service.ts'
import { asEntry, stateOf, type MapRow } from '../store.ts'
import { rememberedChoices, type Remembered } from './store.ts'

/** The number that the map has beside the one of the model. */
export interface Ours {
  row: MapRow
  /** It came from this place of this model before. Otherwise the two only have one name. */
  isSame: boolean
  says: 'same' | 'other'
  /** The number of the model came in before and waits beside the entry: the digest of that proposal. */
  waits: string | null
}
export interface ModelRead {
  /** The program that the entries are of, as everywhere in the map: `power-bi`. */
  from: string
  finds: CompanyFind[]
  read: ReadDrafts
  compared: ReadonlyMap<number, Compared>
  /** Finds that are an entry which came from another place, by their place in the list. */
  onto: Map<number, string>
  /** Finds of which nothing comes in: an object that says less than the entry, because no source has its table any more, and a link that the map has already from elsewhere. */
  stays: ReadonlySet<number>
  ours: ReadonlyMap<number, Ours>
  /** Where each number stands in the model, and the digest of what it says there. */
  places: ReadonlyMap<number, { at: string; digest: string }>
  remembered: Map<string, Remembered>
}

const sourcesOf = ({ source }: { source?: unknown }): Source[] => (Array.isArray(source) ? source : [source]).filter(isGroup) as unknown as Source[]
/** Where it stands in this model. */
const placeIn = (content: Record<string, unknown>, model: string): string | null => {
  const own = sourcesOf(content).find(({ kind, ref }) => kind === 'code' && ref === model)
  return typeof own?.place === 'string' ? own.place.toWellFormed().replaceAll('\0', '') : null
}
const plain = (text: string): string => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
const namesOf = ({ title, also }: { title?: unknown; also?: unknown }): string[] => [title, ...(Array.isArray(also) ? also : [])].flatMap((name) => (typeof name === 'string' && name.trim() !== '' ? [plain(name)] : []))

/** What a link joins, whichever side it is told from. Null: it does not say it. */
function ends({ from, to, many }: Record<string, unknown>): string | null {
  if (!isGroup(from) || !isGroup(to) || !Array.isArray(from.fields) || !Array.isArray(to.fields)) return null
  const told = (one: typeof from, other: typeof from, way: unknown) => JSON.stringify([one.object, other.object, ...(one.fields as unknown[]).map((field, at) => [field, (other.fields as unknown[])[at]]).sort(), way ?? null])
  return [told(from, to, many), told(to, from, many === 'from' ? 'to' : many === 'to' ? 'from' : many)].sort()[0]!
}

/** The name of a number that stands beside another one with the same name: `Turnover (shop)`. */
export function besideOurs(title: string, model: string): string {
  const [name, of] = [[...title], [...model]]
  const end = ` (${of.length > 40 ? `${of.slice(0, 39).join('')}…` : model})`
  const room = PACKAGE_LIMITS.title - [...end].length
  return title.endsWith(end) ? title : `${name.length <= room ? title : `${name.slice(0, room - 1).join('')}…`}${end}`
}

type Sent = Pick<z.output<typeof CompanyModelCompare>, 'name' | 'format' | 'entries'>

export async function readModelDrafts(env: MapEnv, tx: OrgTx, viewer: Viewer, { name, format, entries }: Sent): Promise<ModelRead> {
  const from = format.replaceAll('_', '-')
  const remembered = await rememberedChoices(tx, name)
  const finds: CompanyFind[] = entries.map((find) => {
    const place = find.kind === 'number' ? placeIn(find.content, name) : null
    // somebody said that these are two numbers, and so it is called like that from then on
    return place !== null && remembered.get(place)?.choice === 'both' ? { ...find, content: { ...find.content, title: besideOurs(find.content.title, name) } } : find
  })
  const read = await readDrafts(tx, viewer, finds)
  const own = read.rows.filter((row) => !row.removed && read.own.has(row))

  // an object that came from here before its table was connected, or whose table is not connected any more
  const first = await comparedBy(env, read, from)
  const earlier = new Map(own.flatMap((row) => { const place = row.entry.kind === 'object' ? placeIn(row.entry.content, name) : null; return place === null ? [] : [[place, keyOf(asEntry(row.entry))] as const] }))
  const onto = new Map<number, string>()
  const stays = new Set<number>()
  for (const [at, { becomes }] of first) {
    const { kind, content } = finds[at]!
    if (kind !== 'object' || becomes !== 'added') continue
    const key = earlier.get(placeIn(content, name) ?? '')
    if (key === undefined || [...onto.values()].includes(key)) continue
    onto.set(at, key)
    if (sourcesOf(content)[0]?.kind !== 'database') stays.add(at)
  }
  const compared = onto.size === 0 ? first : await comparedBy(env, read, from, onto)

  // what the map calls the objects of the model
  const objects = new Map([...compared].flatMap(([at, { id }]) => (finds[at]!.kind === 'object' && typeof finds[at]!.content.id === 'string' ? [[finds[at]!.content.id as string, id] as const] : [])))
  const called = (side: unknown) => (isGroup(side) ? { ...side, object: objects.get(String(side.object)) ?? side.object } : side)
  const links = new Set(own.flatMap(({ entry: { kind, content } }) => (kind === 'link' ? (ends(content) ?? []) : [])))
  for (const [at, { becomes }] of compared) {
    const { kind, content } = finds[at]!
    if (kind === 'link' && becomes === 'added' && links.has(ends({ ...content, from: called(content.from), to: called(content.to) }) ?? '')) stays.add(at)
  }
  const saysSame = (theirs: CompanyFind['content'], ours: Record<string, unknown>): boolean =>
    (objects.get(String(theirs.object)) ?? theirs.object) === ours.object && sameFormula(theirs.formula as string, ours.formula as string) && sameFormula(theirs.where as string | undefined, ours.where as string | undefined) &&
    theirs.day === ours.day && (theirs.unit === undefined || ours.unit === undefined || theirs.unit === ours.unit)

  const byKey = new Map(own.map((row) => [keyOf(asEntry(row.entry)), row]))
  const named = new Map<string, MapRow[]>()
  for (const row of own) {
    if (row.entry.kind !== 'number' || placeIn(row.entry.content, name) !== null) continue
    for (const word of new Set(namesOf(row.entry.content))) { const same = named.get(word); if (same) same.push(row); else named.set(word, [row]) }
  }
  const ours = new Map<number, Ours>()
  const places = new Map<number, { at: string; digest: string }>()
  for (const [at, { becomes, id, content: next }] of compared) {
    const { kind, content } = finds[at]!
    if (kind !== 'number') continue
    const place = placeIn(content, name)
    if (place !== null) places.set(at, { at: place, digest: await textDigest(newsText(entries[at]!.content as Parameters<typeof newsText>[0])) })
    const own = becomes === 'proposed' || becomes === 'unchanged' ? byKey.get(`number/${id}`) : undefined
    if (own) {
      const words = newsText(next)
      const waits = becomes === 'proposed' ? null : own.entry.proposals?.find((one) => newsText(proposedContent(one, own.entry.content)) === words)?.digest
      if (waits !== undefined) ours.set(at, { row: own, isSame: true, says: saysSame(content, own.entry.content) ? 'same' : 'other', waits })
    }
    if (becomes !== 'added') continue
    const [title] = namesOf({ title: content.title })
    // one with exactly this name before one that is only called so too, and one that people approved before a draft
    const [row] = [...new Set(namesOf(content).flatMap((word) => named.get(word) ?? []))].map((one) => ({ one, rank: (plain(one.entry.content.title) === title ? 0 : 2) + (one.entry.state === 'approved' ? 0 : 1) })).sort((left, right) => left.rank - right.rank || (left.one.entry.content.id < right.one.entry.content.id ? -1 : 1)).map(({ one }) => one)
    if (row) ours.set(at, { row, isSame: false, says: saysSame(content, row.entry.content) ? 'same' : 'other', waits: null })
  }
  return { from, finds, read, compared, onto, stays, ours, places, remembered }
}

/** What somebody said before about exactly this number, as long as both sides are what they were. */
export function saidBefore({ ours, places, remembered }: Pick<ModelRead, 'ours' | 'places' | 'remembered'>, at: number): 'ours' | null {
  const [other, place] = [ours.get(at), places.get(at)]
  if (!other || !place) return null
  const said = remembered.get(place.at)
  return said?.choice === 'ours' && said.digest === place.digest && said.entry === keyOf(asEntry(other.row.entry)) ? 'ours' : null
}

export async function compareModel(env: MapEnv, tx: OrgTx, viewer: Viewer, sent: Sent): Promise<CompanyModelCompared> {
  const model = await readModelDrafts(env, tx, viewer, sent)
  return {
    entries: comparedJson(model.read, model.finds, model.compared).slice(0, COMPANY_MAP_LIMITS.entries).map((found) => {
      // said as what the map has already: what is not in this answer at all cannot come in, and the page says so
      const one = model.stays.has(found.at) ? { ...found, becomes: 'unchanged' as const, changes: [], brings: [] } : found
      const other = model.ours.get(one.at)
      const row = other?.row
      return { ...one, ours: other && row ? { id: row.entry.content.id, title: row.entry.content.title, state: stateOf(row), digest: row.digest, content: row.entry.content, isSame: other.isSame, says: other.says } : null, choice: saidBefore(model, one.at) }
    }),
  }
}

