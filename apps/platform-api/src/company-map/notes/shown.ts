/**
 * What a note on a database and a term of Specs say of themselves since there is a map (CMP-6, docs/cloud/company-map-notes.md): with an entry that counts, they show its text, and there is one
 * place where it is changed. Their own rows stay as people wrote them, so without the map (`cloud.company_map` off) each says again what it said.
 *
 * It goes by the rights of the person for whom it is asked. For work that nobody asked for, whose result many people read, only what rests on no source is there.
 */
import type { OrgTx } from '@nexgile/db'
import type { OnCompanyMap } from '@nexgile/platform-client'
import { memberNow, type Standing } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { openSources, type OpenSources, type Viewer } from '../access.ts'
import { countingEntries } from '../counting.ts'
import { nameOf } from '../needs.ts'
import { namesOfPeople, personIdIn } from '../people.ts'
import { sayingOf } from './saying.ts'
import { type Belongs, standingOfNotes, standingOfTerms } from './store.ts'

/** For whom the map is asked. */
export interface AskedFor {
  isOn: boolean
  /** Null: nobody asked for it, and what comes out is for many. */
  userId: string | null
  /** What whoever asks may do, where the request says it. Left out: it is looked up. */
  standing?: Standing | undefined
  now: number | Date
}

const MOST = { title: 400, text: 2_000, name: 200 } as const
const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`)
const NO_SOURCE: OpenSources = { all: false, keys: new Set(), closed: new Set() }

async function onMap(tx: OrgTx, { isOn, userId, standing: given, now }: AskedFor, standingOf: (open: OpenSources) => Promise<Map<string, Belongs>>): Promise<Map<string, OnCompanyMap>> {
  const isForMany = userId === null && given === undefined
  const standing = !isOn ? null : (given ?? (userId === null ? ({ role: 'viewer' } as const) : await memberNow(tx, userId)))
  if (!standing) return new Map()
  const viewer: Viewer = { userId, standing, isPerson: false }
  const belongs = await standingOf(isForMany ? NO_SOURCE : await openSources(tx, viewer))
  if (belongs.size === 0) return new Map()
  const keys = [...new Map([...belongs.values()].map(({ kind, entryId }) => ({ kind, id: entryId })).map((key) => [nameOf(key), key])).values()]
  const { entries } = await countingEntries(tx, viewer, { now, keys })
  const nameOfPerson = await namesOfPeople(tx, entries.map(({ content }) => personIdIn(content.owner)))
  const counting = new Map(entries.flatMap((entry) => {
    const text = sayingOf(entry)
    // nothing is said out of an entry that names what does not count
    return text === null || entry.missing.length > 0 || (isForMany && entry.sources.length > 0) ? [] : [[nameOf(entry), { title: clip(entry.title, MOST.title), text: clip(text, MOST.text), responsible: nameOfPerson(personIdIn(entry.content.owner))?.name?.slice(0, MOST.name) ?? null }] as const]
  }))
  return new Map([...belongs].map(([id, { became, kind, entryId, isOutdated }]) => {
    const entry = nameOf({ kind, id: entryId })
    const says = counting.get(entry)
    // with words that somebody called right the entry waits for its approval, as every other draft
    const state = became === 'own' || (became === 'differs' && !isOutdated) ? became : isOutdated ? 'outdated' : became === 'entry' && says ? 'taken_over' : 'proposed'
    return [id, { state, entry, title: says?.title ?? null, text: says?.text ?? null, responsible: says?.responsible ?? null }]
  }))
}
/** By the id of the note. */
export const notesOnMap = (tx: OrgTx, asked: AskedFor, connectionId: string): Promise<Map<string, OnCompanyMap>> => onMap(tx, asked, (open) => standingOfNotes(tx, open, connectionId))
/** By the id of the term. */
export const termsOnMap = (tx: OrgTx, asked: AskedFor, ids: readonly string[]): Promise<Map<string, OnCompanyMap>> => (ids.length === 0 ? Promise.resolve(new Map()) : onMap(tx, asked, (open) => standingOfTerms(tx, open, ids)))

/** The text that counts for it: the one of its entry, or its own. */
export const textNow = (own: string, map: OnCompanyMap | undefined, most: number): string => (map?.state === 'taken_over' ? clip(map.text!, most) : own)
/**
 * What is stored when somebody saves it. The text of an entry is changed in the map and nowhere else, so another text is refused. Whoever changes the rest of it saves what they saw, and then it
 * still says the same as its entry.
 */
export function textToKeep(own: string, map: OnCompanyMap | undefined, given: string, most: number): string {
  const shown = textNow(own, map, most)
  if (map?.state !== 'taken_over' || given === shown) return given
  if (given === own) return shown
  throw new ApiError('conflict', `This text stands in the company map now, as “${map.title}”. Change it there, and it changes here too.`, { details: { reason: 'in_company_map', entry: map.entry } })
}

/** What an agent reads for the meaning of a term: the one that counts, and that somebody says something else, as long as nobody has decided. */
export function meaningForAgents(own: string, map: OnCompanyMap | undefined): string {
  if (map?.state === 'differs' && map.text !== null) return `${own} BUT the company map says something else: “${map.text}” Nobody has decided which of the two is right: ask the person.`
  // the same word there, and no program can say whether the two mean the same (USE-5)
  if (map?.state === 'known' && map.text !== null) return `${own} (The company map says of it: “${map.text}”)`
  if (map?.state === 'outdated') return `The company map says that nobody is to go by this meaning any more: “${own}” Ask the person what counts now.`
  return own
}
