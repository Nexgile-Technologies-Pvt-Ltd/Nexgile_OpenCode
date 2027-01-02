/**
 * What somebody does about a term of Specs beside the company map (USE-5, docs/specs/terms.md#beside-the-company-map): takes the meaning of the map, or offers their own words to it.
 *
 * Neither changes what counts in the map. Who takes the map's meaning needs the right on the term, and the term shows the words of the entry from then on, as one that was read by the program of CMP-6
 * does; its own stay in its row. Who offers a word needs the right to write in the map (`company_map.write`): it becomes a draft in their name, and somebody else approves it as every other draft.
 */
import type { OrgTx } from '@nexgile/db'
import { findOf } from '@nexgile/agent-ontology/sayings'
import type { SpecTerm, SpecTermOnMapBody } from '@nexgile/platform-client'
import type { Viewer } from '../../company-map/access.ts'
import { putFinds, type CompanyFind } from '../../company-map/drafts.ts'
import { keyOfName, nameOf } from '../../company-map/needs.ts'
import { NOTES } from '../../company-map/notes/read.ts'
import { keepRead, rowOfTerm, takenPlaces } from '../../company-map/notes/store.ts'
import { termsUse } from '../../company-map/notes/term-uses.ts'
import { type Doer, type MapEnv, record } from '../../company-map/service.ts'
import { lockMap, readEntry } from '../../company-map/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { lockList, onTheMap, recordTermChange, type TermRow, termById, termJson } from '../terms.ts'
import { WordsByStart } from './beside.ts'
import { countingWords } from './words.ts'

export interface OnMapEnv extends MapEnv {
  /** For the change of the term, which stands in the activity of its project. */
  specs: SpecsContext
}
export interface OnMapAct {
  actor: SpecsChangeActor
  doer: Doer
  viewer: Viewer & { userId: string }
}

const PLACE_CHARS = 170
const conflict = (reason: string, message: string, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** Each term has a place of its own among the notes and terms, and keeps it. */
async function placeOf(tx: OrgTx, term: string): Promise<string> {
  const taken = await takenPlaces(tx)
  const base = term.slice(0, PLACE_CHARS).trim()
  let place = base
  for (let n = 2; taken.has(place); n++) place = `${base} (${n})`
  return place
}

/** `viewer`: whoever asks may read the map, and write in it where they offer a word (the routes ask for both). */
export async function termOnMap(env: OnMapEnv, tx: OrgTx, { actor, doer, viewer }: OnMapAct, projectId: string | null, termId: string, body: SpecTermOnMapBody): Promise<SpecTerm> {
  // the map before the list of the terms: the program that reads the terms for the map holds them in this order too
  await lockMap(tx)
  await lockList(tx, projectId)
  const term = await termById(tx, projectId, termId)
  if (!term) throw new ApiError('not_found')
  const now = env.now()
  const asked = { isOn: true, userId: viewer.userId, standing: viewer.standing, now }
  const seen = async (row: TermRow): Promise<TermRow> => (await onTheMap(tx, asked, [row]))[0]!
  const shown = await seen(term)
  // pressed twice, or by two people at once: it is done already
  if (body.do === 'take' ? shown.map?.state === 'taken_over' && shown.map.entry === body.entry : shown.map?.state === 'proposed') return termJson(shown)
  if (term.revision !== body.revision) throw new ApiError('stale_revision', 'Somebody changed this term since you opened it: look at it again.', { details: { revision: term.revision } })
  const at = new Date(now)
  const before = await rowOfTerm(tx, termId)
  const row = { from: 'term' as const, id: termId, saidVersion: term.revision, rowId: before?.id ?? null, reason: null, by: null, byModel: null, isNews: true, place: before?.place ?? (await placeOf(tx, term.term)) }

  if (body.do === 'take') {
    const [word] = await countingWords(tx, viewer, now, [keyOfName(body.entry)])
    // an entry that they may not see is one that is not there
    if (!word || (shown.map?.entry !== body.entry && !new WordsByStart([word]).find(term.term))) throw conflict('not_on_map', 'The company map has no entry that counts for this word now.')
    await keepRead(tx, [{ ...row, became: 'entry', key: word.key, entryDigest: word.digest }], at, actor.userId)
    await termsUse(tx, [{ from: 'term', id: termId, entry: word.key }], at)
    await record(env, tx, doer, 'company_map.note_decided', { entry: nameOf(word.key), from: 'term', right: 'entry' })
    await recordTermChange(tx, env.specs, actor, 'updated', term, ['meaning'])
    return termJson(await seen(term))
  }

  if (shown.map && shown.map.title !== null) throw conflict('on_map', `The company map has this word already, as “${shown.map.title}”.`, { entry: shown.map.entry })
  const find = findOf({
    about: { word: term.term }, text: term.meaning, also: term.allowed, avoid: term.avoid, language: term.language, owner: `person:${term.ownerUserId ?? actor.userId}`, since: at.toISOString().slice(0, 10),
    // a project that not everybody may open is not named in the map
    where: 'Term of Specs', place: row.place,
  }, at.toISOString()) as CompanyFind
  const { placed: [name] } = await putFinds(env, tx, doer, viewer, { from: NOTES, finds: [find], writer: viewer.userId })
  if (!name) throw conflict('not_taken', 'The company map cannot take this word in: somebody took it out before, or it has signs that no entry can have.')
  const key = keyOfName(name)
  await keepRead(tx, [{ ...row, became: 'entry', key, entryDigest: (await readEntry(tx, key))?.digest ?? null }], at, actor.userId)
  await termsUse(tx, [{ from: 'term', id: termId, entry: key }], at)
  return termJson(await seen(term))
}
