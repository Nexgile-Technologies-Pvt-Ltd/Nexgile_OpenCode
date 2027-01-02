/**
 * What people do about a note or a term beside the company map (CMP-6, docs/cloud/company-map-notes.md): say which of two meanings is right, or ask whoever wrote the other one.
 *
 * Whoever may approve in the map decides, for an entry that they see (a word, a number and a rule are seen whole or not at all, parts.ts) and a note that they may read. When the note is right, its words go into the entry as a draft in the name of whoever
 * wrote them, and somebody approves it as every other draft: nothing here makes a text count. Whoever wrote one of the two hears what was decided, with no word of a place that is not for them.
 */
import { isDeepStrictEqual } from 'node:util'
import type { OrgTx } from '@nexgile/db'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { sourcesOfSaying } from '@nexgile/agent-ontology/sayings'
import type { Source } from '@nexgile/agent-spec/schema'
import type { CompanyNote, CompanyNoteChoice } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { mayApprove, mayWrite, openSources, type Viewer } from '../access.ts'
import { seenEntry, type SeenEntry } from '../counting.ts'
import { putFinds, type CompanyFind } from '../drafts.ts'
import { nameOf } from '../needs.ts'
import { namesOfPeople, personIdIn } from '../people.ts'
import { decide, record, type Decider, type MapEnv } from '../service.ts'
import { readEntry } from '../store.ts'
import { NOTES } from './read.ts'
import { askedAbout, decideRow, membersAmong, saidById, type SeenRow, sourceKeyOf } from './store.ts'
import { termsUse } from './term-uses.ts'
import { entryBeside, noteView } from './view.ts'

export interface DecideEnv extends MapEnv {
  notifier: Pick<Notifier, 'notify'>
}
/** Somebody is asked about the same note once in this time. */
export const ASK_AGAIN_MS = 24 * 3_600_000

const conflict = (reason: string, message: string, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
export const aboutOf = ({ word, schema, table }: Pick<SeenRow, 'word' | 'schema' | 'table'>): string => word ?? `${schema}.${table}`
const KINDS_OF = { entry: 'entry', this: 'chosen', both: 'own' } as const satisfies Record<CompanyNoteChoice, string>

/** It was read, and it or its entry was changed since: whoever presses has the words before in front of them. */
const refuseChanged = ({ became, known, version }: SeenRow): void => {
  if (became !== null && became !== 'none' && known === null) throw conflict('version_conflict', 'Somebody changed one of the two since you opened it, and no program has compared them yet. Look at it again in a minute.', { currentVersion: version })
}

async function held(tx: OrgTx, viewer: Viewer, id: string): Promise<{ row: SeenRow; entry: SeenEntry | null }> {
  const row = await saidById(tx, { viewer, open: await openSources(tx, viewer) }, id)
  if (!row) throw new ApiError('not_found')
  const entry = row.state === 'none' || row.state === 'unread' ? null : await seenEntry(tx, viewer, { kind: row.kind!, id: row.entryId! })
  return { row, entry }
}

const listOf = ({ source }: EntryContent): Source[] => (Array.isArray(source) ? source : source ? [source] : [])

/** The entry with the words of the note. Its own sources stay before, so that it is found at its place again. */
async function withWordsOf(tx: OrgTx, row: SeenRow, entry: SeenEntry, at: string): Promise<CompanyFind> {
  const key = row.from === 'note' ? await sourceKeyOf(tx, row.placeId!) : null
  const [place] = sourcesOfSaying({
    about: row.word !== null ? { word: row.word } : { table: aboutOf(row) }, text: row.text, since: row.saidAt.toISOString().slice(0, 10), place: row.place!,
    where: row.from === 'note' ? `Note on the database ${key}` : row.placeKey === null ? 'Term of Specs' : `Term of Specs, project ${row.placeKey}`,
  }, at)
  // the entry keeps whom it is for: words out of a database that fewer people may ask do not open it, and do not close it
  const before = listOf(entry.content).filter((one) => !(one.kind === 'person' && one.ref === place!.ref && one.place === place!.place))
  const { id: _id, state: _state, approved: _approved, ...content } = entry.content as EntryContent & { state?: unknown; approved?: unknown }
  return { kind: entry.kind, content: { ...content, id: entry.id, description: row.text, source: [...before, place!] } } as CompanyFind
}

/** An earlier decision made these words a draft of the entry. Whoever decides otherwise now does not leave it behind for somebody who approves it: it goes, unless somebody has changed more than the words since. */
async function withoutItsDraft(env: DecideEnv, tx: OrgTx, act: Decider, { became, entryDigest }: SeenRow, key: SeenEntry): Promise<void> {
  const row = became === 'chosen' ? await readEntry(tx, key) : null
  if (row?.entry.state !== 'draft' || row.digest !== entryDigest || !row.entry.inUse) return
  const rest = ({ description: _description, source: _source, ...content }: EntryContent & { description?: string }) => content
  if (isDeepStrictEqual(rest(row.entry.content), rest(row.entry.inUse.content))) await decide(env, tx, act, { kind: key.kind, id: key.id }, { decision: 'reject', revision: row.revision, means: 'back', note: '' })
}

export async function decideNote(env: DecideEnv, tx: OrgTx, act: Decider, id: string, { right, expectedVersion }: { right: CompanyNoteChoice; expectedVersion: number }): Promise<CompanyNote> {
  const { viewer, person } = act
  if (!mayApprove(viewer)) throw new AuthzRefusal('company_map.approve', 'role', 'forbidden')
  const { row, entry } = await held(tx, viewer, id)
  if (row.version !== expectedVersion) throw conflict('version_conflict', 'Somebody decided about this, or changed it, since you opened it. Look at it again.', { currentVersion: row.version })
  if (!entry) refuseChanged(row)
  if (!entry) throw conflict('out', 'Its entry is not in the company map any more, so there is nothing to decide.')
  const at = new Date(env.now())
  let digest: string | null = null
  if (right === 'this') {
    const find = await withWordsOf(tx, row, entry, at.toISOString())
    await putFinds(env, tx, act, viewer, { from: NOTES, finds: [find], writer: row.writerId, onto: new Map([[0, nameOf(entry)]]), takes: { at: new Map([[0, null]]), userId: person.userId } })
    digest = (await readEntry(tx, entry))?.digest ?? null
  } else await withoutItsDraft(env, tx, act, row, entry)
  await decideRow(tx, id, { became: KINDS_OF[right], entryDigest: digest, by: person.userId, at })
  await termsUse(tx, [{ from: row.from, id: row.id, entry: right === 'entry' ? entry : null }], at)
  await record(env, tx, act, 'company_map.note_decided', { entry: nameOf(entry), from: row.from, right })
  await tellWriters(env, tx, act, { row, entry, right, at })
  return noteView((await held(tx, viewer, id)).row, viewer, await entryBeside(tx, viewer, entry), await namesOfPeople(tx, [person.userId, row.askedBy]))
}

/** Both hear of it: whoever wrote the note, and whoever wrote the entry or is responsible for it. Each of them gets a link to what they may see, and nothing of what they may not. Nobody is told of what they did themselves (the notifier leaves out `actorId`). */
async function tellWriters({ notifier }: DecideEnv, tx: OrgTx, { person }: Decider, { row, entry, right, at }: { row: SeenRow; entry: SeenEntry; right: CompanyNoteChoice; at: Date }): Promise<void> {
  const written = await readEntry(tx, entry)
  const ofEntry = [...(written?.writers ?? []), personIdIn(entry.content.owner)]
  const people = [...new Set([row.writerId, ...ofEntry].filter((one): one is string => one !== null))]
  const here = await membersAmong(tx, people)
  const actorName = (await namesOfPeople(tx, [person.userId]))(person.userId)?.name ?? null
  for (const userId of people) {
    const standing = here.has(userId) ? await memberNow(tx, userId) : null
    if (!standing) continue
    const viewer: Viewer = { userId, standing, isPerson: true }
    const theirs = await seenEntry(tx, viewer, entry)
    // for whoever may not see the entry there is none, and nothing of theirs changed
    if (!theirs) continue
    await notifier.notify(tx, {
      type: 'company_map.note_decided', orgId: tx.orgId, recipients: [userId], actorId: person.userId, dedupeKey: `company_map.note_decided:${row.rowId}:${at.getTime()}`,
      payload: { right, isYours: userId === row.writerId, actorName, word: (userId === row.writerId ? aboutOf(row) : theirs.title).slice(0, 200), entry: { kind: theirs.kind, id: theirs.id } },
    })
  }
}

export async function askWriter(env: DecideEnv, tx: OrgTx, act: Decider, id: string): Promise<CompanyNote> {
  const { viewer, person } = act
  if (!mayApprove(viewer) && !mayWrite(viewer)) throw new AuthzRefusal('company_map.write', 'role', 'forbidden')
  const { row, entry } = await held(tx, viewer, id)
  if (!entry) refuseChanged(row)
  if (!entry) throw conflict('out', 'It belongs to no entry of the company map, so there is nothing to ask about.')
  const at = new Date(env.now())
  if (row.askedAt && at.getTime() - row.askedAt.getTime() < ASK_AGAIN_MS) throw conflict('asked', 'Whoever wrote it was asked within the last day. Give them some time.')
  const standing = row.writerId === null ? null : await memberNow(tx, row.writerId)
  if (!standing || row.writerId === person.userId) throw conflict('gone', row.writerId === person.userId ? 'You wrote this yourself.' : 'Whoever wrote it is not here any more. Decide without them, or ask whoever is responsible for the entry.')
  const theirs = await seenEntry(tx, { userId: row.writerId, standing, isPerson: true }, entry)
  await askedAbout(tx, id, { by: person.userId, at })
  await env.notifier.notify(tx, {
    type: 'company_map.note_asked', orgId: tx.orgId, recipients: [row.writerId!], actorId: person.userId, dedupeKey: `company_map.note_asked:${id}:${at.getTime()}`,
    payload: { word: aboutOf(row).slice(0, 200), actorName: (await namesOfPeople(tx, [person.userId]))(person.userId)?.name ?? null, entry: theirs && { kind: theirs.kind, id: theirs.id } },
  })
  await record(env, tx, act, 'company_map.note_asked', { entry: nameOf(entry), from: row.from })
  return noteView((await held(tx, viewer, id)).row, viewer, await entryBeside(tx, viewer, entry), await namesOfPeople(tx, [row.decidedBy, person.userId]))
}

