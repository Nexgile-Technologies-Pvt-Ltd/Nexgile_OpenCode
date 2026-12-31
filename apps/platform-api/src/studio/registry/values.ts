/**
 * What people note about agents in their own words (BLD-3): the notes of one agent with what they were before, and changes of many at once. Every
 * change writes its audit row in its own transaction. No row and no log line holds a name or a value that somebody typed.
 *
 * Whoever changes a note may change the project of the agent. A field can ask for more: that they answer for the agent, or are Owner or Admin.
 */
import type { OrgTx } from '@nexgile/db'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import {
  registryKeyOf, STUDIO_VALUES_LIMITS as V, type StudioAgentNotes, type StudioAgentRef, type StudioFieldKind, type StudioNoteValue, type StudioRegistryConflict, type StudioRowNote, type StudioValueProblem,
  type StudioValuesInput, type StudioValuesSet,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import { person } from '../projects/store.ts'
import { requireInProjects, rightsInProjects } from '../rights.ts'
import { EMPTY, fit, FREE, isEmpty, isSameValue, readAs, type Kept, type Shape } from './note-kinds.ts'
import { record, registryOf, type RegistryEnv, type Writer } from './notes.ts'
import { findOutside, listNotes, listOutside, lockRegistry, thoseWithFiles } from './store.ts'
import * as db from './values-store.ts'

/** The signed-in person, as far as a note asks. */
export interface Reader {
  userId: string
  standing: Standing
}
export const mayEdit = ({ standing }: Reader): boolean => memberAllows(standing, 'studio.package.edit')
/** Owners and Admins, and whoever has their right. */
export const runsRegistry = ({ standing }: Reader): boolean => memberAllows(standing, 'studio.runtime.manage')

/** Whether somebody who may change the project of an agent changes this field of it too. */
export const mayChangeField = (changedBy: db.FieldRow['changedBy'], ownerId: string | null, by: Reader): boolean =>
  changedBy === 'edit' || runsRegistry(by) || (changedBy === 'answers' && ownerId === by.userId)

/** The members, when a field asks for one. */
export async function membersFor(tx: OrgTx, fields: readonly db.FieldRow[]): Promise<ReadonlySet<string>> {
  return fields.some(({ kind }) => kind === 'person') ? new Set((await db.listMembers(tx)).map(({ id }) => id)) : new Set()
}

/** Characters as a person counts them, and as the schemas do: a sign that takes two places is one. */
export const isLonger = (value: string, most: number): boolean => value.length > most && [...value].length > most
const cut = (value: string, most: number): string => (isLonger(value, most) ? [...value].slice(0, most).join('') : value)

export interface NoteNow {
  key: string
  field: db.FieldRow | null
  name: string
  kind: StudioFieldKind
  /** As its field reads it now. */
  kept: Kept
  problem: StudioValueProblem | null
  row: db.ValueRow | null
}

/** A note of one agent alone names a member only when a field of that kind was there before. */
const kindOf = (field: db.FieldRow | null, kept: Kept): StudioFieldKind => field?.kind ?? (kept.personId === null ? 'text' : 'person')

export function noteNow(row: db.ValueRow, field: db.FieldRow | null, isMember: (id: string) => boolean): NoteNow {
  const { kept, problem } = readAs(field ?? FREE, row, isMember)
  return { key: row.nameKey, field, name: field?.name ?? row.name, kind: kindOf(field, kept), kept, problem, row }
}

export function valueJson({ kept, problem, row }: NoteNow, most = V.text as number): StudioNoteValue | null {
  if (!row || isEmpty(kept)) return null
  const isCut = kept.vals.some((value) => isLonger(value, most))
  return {
    values: isCut ? kept.vals.map((value) => cut(value, most)) : [...kept.vals], person: person(kept.personId, row.personName), problem, isCut,
    changedBy: person(row.changedBy, row.changedByName), changedAt: row.changedAt.toISOString(),
  }
}
export const rowNoteJson = (note: NoteNow): StudioRowNote => ({ field: note.field?.id ?? null, name: note.name, kind: note.kind, value: valueJson(note, V.shown), revision: note.row?.revision ?? 0 })
export const emptyNote = (field: db.FieldRow): NoteNow => ({ key: field.nameKey, field, name: field.name, kind: field.kind, kept: EMPTY, problem: null, row: null })

const HISTORY = 200
const noAgent = () => new ApiError('not_found', 'There is no such agent.')

/** The notes of one agent: every field, then those of its own by their names, and what they were before. */
export async function notesOf(tx: OrgTx, of: StudioAgentRef, by: Reader): Promise<StudioAgentNotes> {
  let [ownerId, isTheirs]: [string | null, boolean] = [null, mayEdit(by)]
  if ('outsideId' in of) {
    const row = await findOutside(tx, of.outsideId)
    if (!row) throw new ApiError('not_found', 'There is no such agent of another platform.')
    ownerId = row.ownerId
  } else {
    if ((await thoseWithFiles(tx, [of])).length === 0) throw noAgent()
    ownerId = (await listNotes(tx, of.projectId)).find(({ agent }) => agent === of.agent)?.ownerId ?? null
    isTheirs = isTheirs && ((await rightsInProjects(tx, 'studio.package.edit', [of.projectId], { ...by.standing, userId: by.userId })).get(of.projectId) ?? false)
  }
  const fields = await db.listFields(tx)
  const members = await membersFor(tx, fields)
  const isMember = (id: string): boolean => members.has(id)
  const byKey = new Map(fields.map((field) => [field.nameKey, field]))
  const rows = new Map((await db.valuesOf(tx, [of])).map((row) => [row.nameKey, noteNow(row, byKey.get(row.nameKey) ?? null, isMember)]))
  const own = [...rows.values()].filter(({ field, kept }) => !field && !isEmpty(kept)).toSorted((a, b) => (a.key < b.key ? -1 : 1))
  const notes = [...fields.map((field) => rows.get(field.nameKey) ?? emptyNote(field)), ...own]
  return {
    notes: notes.map((note) => ({
      field: note.field?.id ?? null, name: note.name, kind: note.kind, value: valueJson(note), revision: note.row?.revision ?? 0,
      choices: note.field?.choices ?? [], several: note.field?.several ?? false, isRequired: note.field?.isRequired ?? false, changedBy: note.field?.changedBy ?? 'edit',
      mayChange: isTheirs && (!note.field || mayChangeField(note.field.changedBy, ownerId, by)),
    })),
    mayAdd: isTheirs && own.length < V.own,
    history: (await db.historyOf(tx, of, HISTORY)).map((past) => {
      const field = byKey.get(past.nameKey) ?? null
      return { field: field?.id ?? null, name: field?.name ?? past.name, kind: kindOf(field, past), values: past.vals, person: person(past.personId, past.personName), by: person(past.changedBy, past.changedByName), at: past.changedAt.toISOString(), byFile: past.byFile }
    }),
  }
}

// ── changes ──────────────────────────────────────────────────────────────────

export interface Wanted {
  of: StudioAgentRef
  /** Of a field, or the name of a note of this agent alone. */
  field: db.FieldRow | null
  name: string
  kept: Kept
  /** `revision` of the note that the person saw. Null: whatever is there now, because the caller has just read it. */
  revision: number | null
}

const WHY: Record<StudioValueProblem, (name: string, field: Shape) => string> = {
  no_number: (name) => `"${name}" is a number. Write it like 1250.5, without a word beside it.`,
  no_day: (name) => `"${name}" is a day. Write it like 2026-05-12.`,
  no_choice: (name, { choices }) => `"${name}" has only these choices: ${choices.slice(0, 20).join(', ')}${choices.length > 20 ? ' and more' : ''}.`,
  one_choice: (name) => `"${name}" can have only one value.`,
  no_member: (name) => `"${name}" is a member of the organisation, and this is none. Choose somebody else.`,
}
const wrong = (nth: number, field: 'note' | 'values' | 'of', reason: string, message: string) => new ApiError('validation_failed', message, { details: { field: `changes.${nth}.${field}`, reason } })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The field with this id, or the field or the note of one agent with this name. */
export function noteWith(fields: readonly db.FieldRow[], note: string): Pick<Wanted, 'field' | 'name'> | null {
  const byId = fields.find(({ id }) => id === note)
  if (byId) return { field: byId, name: byId.name }
  if (UUID.test(note)) return null
  const field = fields.find(({ nameKey }) => nameKey === registryKeyOf(note)) ?? null
  return { field, name: field?.name ?? note }
}

/** All of them or none. Changes that say what is noted already change nothing, so the same request twice is no mistake. */
export async function setValues(env: RegistryEnv, tx: OrgTx, by: Writer, reader: Reader, { changes }: z.output<typeof StudioValuesInput>): Promise<StudioValuesSet> {
  await lockRegistry(tx)
  const fields = await db.listFields(tx)
  const members = await membersFor(tx, fields)
  const wanted = changes.map(({ of, note, values, revision }, nth): Wanted => {
    const found = noteWith(fields, note)
    if (!found) throw wrong(nth, 'note', 'no_field', 'This field is not there any more. Load the page again.')
    if (secretsInWords([found.name, ...values].join('\n')).length > 0) throw wrong(nth, 'values', 'secret', `A password or a key stands in "${found.name}". Everybody of the organisation could read it.`)
    const shape = found.field ?? FREE
    const fitted = fit(shape, values, (id) => members.has(id))
    if (!fitted.ok) throw wrong(nth, 'values', fitted.problem, WHY[fitted.problem](found.name, shape))
    return { of, ...found, kept: fitted.kept, revision }
  })
  const seen = new Set<string>()
  wanted.forEach(({ of, name }, nth) => {
    const key = `${db.refKey(of)} ${registryKeyOf(name)}`
    if (seen.has(key)) throw wrong(nth, 'note', 'twice', `"${name}" stands there twice for the same agent.`)
    seen.add(key)
  })
  return { changed: (await write(env, tx, by, reader, wanted, false)).changed }
}

export interface Written {
  changed: number
  agents: number
}

/** Writes them after every rule was asked: the agent is there, the person may change it and this field, nobody was faster, and there is room. The caller holds the registry. */
export async function write(env: RegistryEnv, tx: OrgTx, by: Writer, reader: Reader, wanted: readonly Wanted[], byFile: boolean): Promise<Written> {
  const refs = [...new Map(wanted.map(({ of }) => [db.refKey(of), of])).values()]
  const own = refs.flatMap((ref) => ('outsideId' in ref ? [] : [ref]))
  await requireInProjects(tx, 'studio.package.edit', own.map(({ projectId }) => projectId), { ...reader.standing, userId: reader.userId })
  const there = new Set((await thoseWithFiles(tx, own)).map(db.refKey))
  const outside = refs.length > own.length ? new Map((await listOutside(tx)).map((row) => [row.id, row])) : new Map<string, { name: string; ownerId: string | null }>()
  const missing = refs.filter((ref) => ('outsideId' in ref ? !outside.has(ref.outsideId) : !there.has(db.refKey(ref)))).length
  if (missing > 0) throw new ApiError('not_found', missing === 1 ? 'One of these agents is not there any more. Load the list again.' : `${missing} of these agents are not there any more. Load the list again.`, { details: { reason: 'no_agent', total: missing } })

  if (wanted.some(({ field }) => field && field.changedBy !== 'edit') && !runsRegistry(reader)) {
    const owners = new Map((await listNotes(tx)).map(({ projectId, agent, ownerId }) => [`${projectId} ${agent}`, ownerId]))
    const ownerOf = (of: StudioAgentRef): string | null => ('outsideId' in of ? outside.get(of.outsideId)!.ownerId : (owners.get(db.refKey(of)) ?? null))
    const shut = wanted.find(({ of, field }) => field && !mayChangeField(field.changedBy, ownerOf(of), reader))
    if (shut) {
      const { name, changedBy } = shut.field!
      throw new ApiError('forbidden', changedBy === 'manages' ? `Only an Owner or an Admin changes "${name}".` : `Only the person who answers for the agent, an Owner or an Admin changes "${name}".`, { details: { reason: 'field_right', field: name } })
    }
  }

  const rows = new Map((await db.valuesOf(tx, refs)).map((row) => [`${db.refOfRow(row)} ${row.nameKey}`, row]))
  const stale: Array<{ nth: number; name: string; by: db.ValueRow | null; field: db.FieldRow | null }> = []
  const next = wanted.flatMap(({ of, field, name, kept, revision }, nth): db.NewValue[] => {
    const nameKey = field?.nameKey ?? registryKeyOf(name)
    const now = rows.get(`${db.refKey(of)} ${nameKey}`) ?? null
    if (isSameValue(now ?? EMPTY, kept)) return []
    // whoever saw nothing there writes over nothing when somebody took it away meanwhile, or long ago
    const sawIt = revision === null || revision === (now?.revision ?? 0) || (revision === 0 && isEmpty(now ?? EMPTY))
    if (!sawIt) stale.push({ nth, field, name: 'outsideId' in of ? outside.get(of.outsideId)!.name : of.agent, by: now })
    return [{
      id: now?.id ?? Bun.randomUUIDv7(), projectId: 'outsideId' in of ? null : of.projectId, agent: 'outsideId' in of ? null : of.agent, outsideId: 'outsideId' in of ? of.outsideId : null,
      name: field?.name ?? now?.name ?? name, nameKey, vals: kept.vals, personId: kept.personId, revision: (now?.revision ?? 0) + 1,
    }]
  })
  if (stale.length > 0) {
    const details: StudioRegistryConflict = {
      reason: 'changed', agents: stale.slice(0, 20).map(({ name, by: now }) => ({ name, by: now && person(now.changedBy, now.changedByName) })), total: stale.length,
      notes: stale.map(({ nth, by: now, field }, index) => ({ nth, revision: now?.revision ?? 0, ...(index < 20 && { value: now && valueJson(noteNow(now, field, () => true), V.shown) }) })),
    }
    throw new ApiError('conflict', 'Somebody noted something else there meanwhile. Nothing was changed. Look at what is there now, then do it again.', { details })
  }

  const fixed = new Set((await db.listFields(tx)).map(({ nameKey }) => nameKey))
  const left = new Map<string, db.ValueRow | db.NewValue>(rows)
  for (const row of next) left.set(`${db.refOfRow(row)} ${row.nameKey}`, row)
  const counts = new Map<string, number>()
  for (const row of left.values()) if (!fixed.has(row.nameKey) && !isEmpty(row)) counts.set(db.refOfRow(row), (counts.get(db.refOfRow(row)) ?? 0) + 1)
  // one that has more, because a field is not fixed any more, can still be changed
  const grows = next.find((row) => !fixed.has(row.nameKey) && !isEmpty(row) && isEmpty(rows.get(`${db.refOfRow(row)} ${row.nameKey}`) ?? EMPTY) && counts.get(db.refOfRow(row))! > V.own)
  if (grows) throw new ApiError('limit_reached', `An agent can have at most ${V.own} notes of its own.`, { details: { limit: 'studio_agent_notes', max: V.own } })

  await db.writeValues(tx, next, by.userId, new Date(env.now()), byFile)
  const agents = new Set(next.map(db.refOfRow)).size
  if (next.length > 0) {
    await record(env, tx, by, 'studio.registry.noted', registryOf(tx), { agents, projects: [...new Set(next.flatMap(({ projectId }) => projectId ?? []))].slice(0, 20), what: ['notes'], notes: next.length, ...(byFile && { byFile }) })
  }
  return { changed: next.length, agents }
}
