/**
 * DBR-10 (#1021): a program whose source is lost, recovered from what can be seen of it (docs/specs/lost-programs.md).
 *
 * - **What a person writes counts at once.** What the agent describes, and a screen that is only a picture, waits until a
 *   person accepts it; what no page said that the agent opened is left out then.
 * - **Values are tried on a test system only**: somebody said that it is one, and its address is not marked as the real system.
 *   The marks of all programs of a project count together, because people share the systems.
 * - Audit entries and activity hold ids, counts and states, never a name, an address, a value or a message.
 *
 * Every function works in the caller's transaction and locks the program first, so that two people never lose a change.
 */
import type { OrgTx } from '@nexgile/db'
import {
  LOST_PROGRAM_LIMITS as LIMITS,
  type AddProgramNoteBody,
  type AddProgramScreenBody,
  type AddProgramTryBody,
  type AttachmentSummary,
  type CreateLostProgramBody,
  type LostProgram,
  type LostPrograms,
  type UpdateLostProgramBody,
  type UpdateProgramNoteBody,
  type UpdateProgramScreenBody,
} from '@nexgile/platform-client'
import { addressKey, changedIn, isEmptyEntry, keptValue, markedAddress, programKey, wantedThings, withoutUnseen, type ScreenEntry } from '@nexgile/spec-model/program-screens'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { readyAttachmentsOf } from '../attachments.ts'
import { peopleOf } from '../parity/reads.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { record, refused, requireProgram } from './common.ts'
import { newRules } from './document.ts'
import * as store from './store.ts'
import type { NoteRow, ProgramFields, ProgramRow, ScreenRow, SessionRow, TryRow } from './store.ts'

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

const nameTaken = () => refused('name_taken', 'There is one of this name already.')
const screenNameTaken = () => refused('screen_name_taken', 'The program has a screen of this name already.')
export const onProduction = () => refused('production_address', 'This address is marked as the real system. Give the address of a test system.')
const notATest = () => refused('not_a_test_system', 'Say first that this is a test system: values may be tried there only.')

/** What a person may do here; `mayStart` as far as the program itself does not say no. */
export interface May {
  enabled: boolean
  mayEdit: boolean
  mayStart: boolean
  /** What a session of the agent may cost at most. */
  mostUsd: number
}

// ── addresses ───────────────────────────────────────────────────────────────

/** The addresses that the project's programs mark as the real system. */
export async function productionOf(tx: OrgTx, projectId: string): Promise<string[]> {
  const [row] = await tx.named('specs.lost_programs.production')<{ marks: string[] | null }>`
    select array_agg(distinct m) as marks from lost_programs p cross join lateral unnest(p.production) as m where p.org_id = ${tx.orgId} and p.project_id = ${projectId}`
  return row?.marks ?? []
}

function checkAddress(path: string, value: string, mark = false): string {
  const key = addressKey(mark ? value.replace('*.', '') : value)
  let userinfo = false
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`)
    userinfo = url.username !== '' || url.password !== ''
  } catch {
    // `*.example.com` is no address; its key says whether the rest is one
  }
  if (key === null || userinfo) throw invalid(path, userinfo ? 'must not have a user name or a password' : 'must be a web address')
  return value
}

// ── reads ───────────────────────────────────────────────────────────────────

const iso = (d: Date | null) => d?.toISOString() ?? null
type People = Awaited<ReturnType<typeof peopleOf>>

const programJson = (p: ProgramRow, person: People) => ({
  id: p.id,
  version: p.version,
  name: p.name,
  about: p.about,
  kind: p.kind,
  testAddress: p.testAddress,
  test: p.testAt && { at: p.testAt.toISOString(), by: person(p.testBy) },
  production: p.production,
  createdBy: person(p.createdBy),
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
})

const tryJson = (t: TryRow, person: People, pictures: ReadonlySet<string>) => ({
  id: t.id,
  field: t.field,
  value: t.value,
  taken: t.taken,
  answer: t.answer,
  waits: !t.accepted,
  missing: t.missing,
  byAgent: t.byAgent,
  pictureId: t.attachmentId && pictures.has(t.attachmentId) ? t.attachmentId : null,
  by: person(t.createdBy),
  at: t.createdAt.toISOString(),
})

const screenJson = (s: ScreenRow, tries: readonly TryRow[], pictures: AttachmentSummary[], person: People) => {
  const ids = new Set(pictures.map((p) => p.id))
  return {
    id: s.id,
    number: s.number,
    version: s.version,
    name: s.name,
    place: s.place,
    ...s.entry,
    missing: s.missing,
    waits: s.waits,
    checking: s.unchecked.length > 0 || tries.some((t) => t.unchecked),
    added: s.waits && s.accepted ? changedIn(s.accepted, s.entry) : [],
    byAgent: s.byAgent,
    by: person(s.createdBy),
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    acceptedAt: iso(s.acceptedAt),
    acceptedBy: person(s.acceptedBy),
    pictures,
    tries: tries.map((t) => tryJson(t, person, ids)),
  }
}

const noteJson = (n: NoteRow, person: People) => ({
  id: n.id,
  kind: n.kind,
  key: n.key,
  text: n.text,
  answer: n.answer,
  byAgent: n.byAgent,
  by: person(n.createdBy),
  createdAt: n.createdAt.toISOString(),
  doneAt: iso(n.doneAt),
  doneBy: person(n.doneBy),
})

const sessionJson = (s: SessionRow & { screens: number; tries: number }, person: People) => ({
  id: s.id,
  status: s.status,
  error: s.errorCode,
  startedBy: person(s.startedBy),
  stoppedBy: person(s.stoppedBy),
  createdAt: s.createdAt.toISOString(),
  startedAt: iso(s.startedAt),
  finishedAt: iso(s.finishedAt),
  screens: s.screens,
  tries: s.tries,
  costUsd: Math.round(s.costUsd * 1_000_000) / 1_000_000,
  maxCostUsd: s.maxCostUsd,
})

export async function listPrograms(tx: OrgTx, projectId: string, may: Pick<May, 'enabled' | 'mayEdit'>): Promise<LostPrograms> {
  const rows = await store.programsOf(tx, projectId)
  const person = await peopleOf(tx, rows.flatMap((p) => [p.createdBy, p.testBy]))
  return {
    enabled: may.enabled,
    mayEdit: may.mayEdit,
    programs: rows.map((p) => ({ ...programJson(p, person), screens: p.screens, waiting: p.waiting, questions: p.questions, running: p.running, documentId: p.documentLive ? p.documentId : null })),
  }
}

export async function programDetail(tx: OrgTx, projectId: string, id: string, may: May): Promise<LostProgram> {
  const program = await requireProgram(tx, projectId, id)
  const screens = await store.screensOf(tx, id)
  const tries = await store.triesOf(tx, id)
  const pictures = await readyAttachmentsOf(tx, 'program_screen', screens.map((s) => s.id))
  const notes = await store.notesOf(tx, id)
  const session = await store.latestSession(tx, id)
  const busy = (await store.liveSession(tx, projectId)) !== null
  const { document, rules } = await newRules(tx, program, screens, tries)
  const person = await peopleOf(tx, [
    program.createdBy,
    program.testBy,
    ...screens.flatMap((s) => [s.createdBy, s.acceptedBy]),
    ...[...tries.values()].flat().map((t) => t.createdBy),
    ...notes.flatMap((n) => [n.createdBy, n.doneBy]),
    session?.startedBy,
    session?.stoppedBy,
  ])
  const aside = new Set(notes.flatMap((n) => (n.kind === 'aside' ? [n.key] : [])))
  const onReal = program.testAddress !== null && markedAddress(program.testAddress, await productionOf(tx, projectId)) !== null
  // without a test system no value may be tried, so none is asked for
  const mayTry = program.testAt !== null && !onReal
  const wanted = wantedThings(screens.map((s) => store.seenScreen(s, s.entry, tries.get(s.id) ?? [], pictures.get(s.id) ?? []))).filter((w) => !aside.has(w.key) && (mayTry || (w.kind !== 'limit' && w.kind !== 'empty')))
  const mayStart = may.mayStart && program.kind === 'web' && !onReal && !busy
  return {
    ...programJson(program, person),
    enabled: may.enabled,
    mayEdit: may.mayEdit,
    mayStart,
    ...(mayStart ? { mostUsd: may.mostUsd } : {}),
    onProduction: onReal,
    screens: screens.map((s) => screenJson(s, tries.get(s.id) ?? [], pictures.get(s.id) ?? [], person)),
    wanted: wanted.slice(0, LIMITS.wanted),
    wantedInAll: wanted.length,
    notes: notes.map((n) => noteJson(n, person)),
    session: session && sessionJson(session, person),
    document: document && { id: document.id, name: document.name, title: document.title, waiting: rules.reduce((n, s) => n + s.rules.filter((r) => !r.written).length, 0) },
    rules: rules.reduce((n, s) => n + s.rules.length, 0),
  }
}

// ── programs ────────────────────────────────────────────────────────────────

const noTwice = (marks: readonly string[]) => [...new Map(marks.map((m) => [m.toLowerCase(), m])).values()]

export async function createProgram(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: z.output<typeof CreateLostProgramBody>): Promise<string> {
  const at = new Date(ctx.now())
  await store.lockPrograms(tx, projectId)
  if ((await store.countPrograms(tx, projectId)) >= LIMITS.programs) throw limitReached(ctx, 'lost_programs', LIMITS.programs)
  const production = noTwice(body.production.map((m, i) => checkAddress(`body.production.${i}`, m, true)))
  const testAddress = body.testAddress && checkAddress('body.testAddress', body.testAddress)
  if (testAddress && markedAddress(testAddress, [...production, ...(await productionOf(tx, projectId))])) throw onProduction()
  if (testAddress && !body.isTest) throw notATest()
  let id: string
  try {
    id = await store.insertProgram(tx, projectId, { name: body.name, about: body.about, kind: testAddress ? 'web' : 'pictures', testAddress, testBy: body.isTest ? actor.userId : null, testAt: body.isTest ? at : null, production }, actor.userId, at)
  } catch (err) {
    if (store.isNameTaken(err)) throw nameTaken()
    throw err
  }
  await record(tx, ctx, actor, { id, projectId }, 'specs.lost_program.created', { kind: testAddress ? 'web' : 'pictures', test_system: body.isTest, production_addresses: production.length })
  return id
}

function sameVersion(have: number, asked: number): void {
  if (have !== asked) throw new ApiError('version_conflict', undefined, { details: { version: have } })
}

/** Answers whether a session of the program has to end now, and why: its address changed, or it is marked as the real system. */
export async function updateProgram(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string, body: z.output<typeof UpdateLostProgramBody>): Promise<void> {
  const at = new Date(ctx.now())
  await store.lockPrograms(tx, projectId)
  const before = await requireProgram(tx, projectId, id, true)
  sameVersion(before.version, body.version)
  const production = body.production ? noTwice(body.production.map((m, i) => checkAddress(`body.production.${i}`, m, true))) : before.production
  const testAddress = body.testAddress === undefined ? before.testAddress : body.testAddress && checkAddress('body.testAddress', body.testAddress)
  const moved = testAddress !== before.testAddress
  const isTest = body.isTest ?? (moved && testAddress !== null ? false : before.testAt !== null)
  if (testAddress && !isTest) throw notATest()
  const next: ProgramFields = {
    name: body.name ?? before.name,
    about: body.about === undefined ? before.about : body.about,
    kind: testAddress ? 'web' : 'pictures',
    testAddress,
    // who said it of the address that it has: said again only for another one
    testBy: !isTest ? null : before.testAt && !moved ? before.testBy : actor.userId,
    testAt: !isTest ? null : before.testAt && !moved ? before.testAt : at,
    production,
  }
  try {
    await store.updateProgram(tx, id, next, at)
  } catch (err) {
    if (store.isNameTaken(err)) throw nameTaken()
    throw err
  }
  const marks = await productionOf(tx, projectId)
  // a new address that is marked is refused; a mark on the address that it has is taken, and ends what runs there
  if (moved && testAddress && markedAddress(testAddress, marks)) throw onProduction()
  await record(tx, ctx, actor, before, 'specs.lost_program.updated', { test_address_changed: moved, test_system: isTest, production_addresses: production.length })
  const live = await store.liveSession(tx, projectId)
  if (!live) return
  const running = live.programId === id ? { ...before, ...next } : await store.findProgram(tx, projectId, live.programId)
  if (running?.testAddress && markedAddress(running.testAddress, marks)) await endLive(tx, ctx, actor, live, 'production_address', at)
  else if (live.programId === id && moved) await endLive(tx, ctx, actor, live, 'program_changed', at)
}

export async function deleteProgram(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  const program = await requireProgram(tx, projectId, id, true)
  const screens = await store.screensOf(tx, id)
  await store.deleteProgram(tx, id, new Date(ctx.now()))
  await record(tx, ctx, actor, program, 'specs.lost_program.deleted', { screens: screens.length }, program.name)
}

/** Ends a session that waits or runs; its wait sees it and stops the turn. */
export async function endLive(tx: OrgTx, ctx: Pick<SpecsContext, 'audit' | 'onActivityJob'>, actor: SpecsChangeActor, live: Pick<SessionRow, 'id' | 'projectId' | 'programId'>, error: 'stopped' | 'production_address' | 'program_changed' | 'feature_disabled', at: Date): Promise<void> {
  if (!(await store.endSession(tx, live.id, { status: 'stopped', error, by: error === 'stopped' ? actor.userId : null }, at))) return
  await recordEnd(tx, ctx, actor, live)
}

export async function recordEnd(tx: OrgTx, ctx: Pick<SpecsContext, 'audit' | 'onActivityJob'>, actor: SpecsChangeActor | null, of: Pick<SessionRow, 'id' | 'projectId' | 'programId'>): Promise<void> {
  const s = await store.latestSession(tx, of.programId)
  if (!s || s.id !== of.id) return
  await record(tx, ctx, actor, { id: of.programId, projectId: of.projectId }, 'specs.lost_program.session_ended', { session_id: s.id, status: s.status, error: s.errorCode, screens: s.screens, tries: s.tries, cost_usd: Math.round(s.costUsd * 1_000_000) / 1_000_000 })
}

// ── screens ─────────────────────────────────────────────────────────────────

export const sizes = (e: ScreenEntry) => ({ fields: e.fields.length, buttons: e.buttons.length, messages: e.messages.length })

/** Each name once: the second field of the same name is told apart by its own. */
export function checkEntry(entry: ScreenEntry, at = 'body.'): void {
  for (const [list, names] of [['fields', entry.fields.map((f) => f.name)], ['buttons', entry.buttons.map((b) => b.name)], ['messages', entry.messages.map((m) => m.text)]] as const) {
    const seen = new Set<string>()
    names.forEach((name, i) => {
      const key = programKey(name)
      if (seen.has(key)) throw invalid(`${at}${list}.${i}.${list === 'messages' ? 'text' : 'name'}`, 'is there twice')
      seen.add(key)
    })
  }
}

export const entryOf = ({ fields, buttons, messages }: ScreenEntry): ScreenEntry => ({ fields: fields.map((f) => ({ ...f, options: f.kind === 'choice' ? f.options : [] })), buttons, messages })

/** A place that belongs to the real system is refused, whoever gives it. */
async function checkPlace(tx: OrgTx, projectId: string, place: string | null): Promise<void> {
  if (place && /^https?:\/\//i.test(place) && markedAddress(place, await productionOf(tx, projectId))) throw onProduction()
}

export async function addScreen(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, body: z.output<typeof AddProgramScreenBody>): Promise<string> {
  const program = await requireProgram(tx, projectId, programId, true)
  const screens = await store.screensOf(tx, programId)
  if (screens.length >= LIMITS.screens) throw limitReached(ctx, 'lost_program_screens', LIMITS.screens)
  checkEntry(body)
  await checkPlace(tx, projectId, body.place)
  if (screens.some((s) => programKey(s.name) === programKey(body.name))) throw screenNameTaken()
  const entry = entryOf(body)
  const accepted = !isEmptyEntry(entry)
  const id = await store.insertScreen(tx, program, { name: body.name, place: body.place, entry, byAgent: false, createdBy: actor.userId, accepted }, new Date(ctx.now()))
  await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: id, change: 'added', ...sizes(entry) })
  return id
}

export async function requireScreen(tx: OrgTx, programId: string, id: string): Promise<ScreenRow> {
  const screen = await store.findScreen(tx, programId, id)
  if (!screen) throw new ApiError('not_found')
  return screen
}

/** What a person writes counts: they saw it. Names that no page said are gone from it unless they wrote them again. */
export async function updateScreen(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, id: string, body: z.output<typeof UpdateProgramScreenBody>): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  const screen = await requireScreen(tx, programId, id)
  sameVersion(screen.version, body.version)
  checkEntry(body)
  await checkPlace(tx, projectId, body.place)
  if ((await store.screensOf(tx, programId)).some((s) => s.id !== id && programKey(s.name) === programKey(body.name))) throw screenNameTaken()
  const at = new Date(ctx.now())
  const entry = entryOf(body)
  const counts = !isEmptyEntry(entry)
  const waits = !counts || ((await store.triesOf(tx, programId)).get(id) ?? []).some((t) => !t.accepted)
  await store.updateScreen(tx, id, { name: body.name, place: body.place, entry, accepted: counts ? entry : null, waits, missing: [], unchecked: [], acceptedBy: counts ? actor.userId : null, acceptedAt: counts ? at : null }, at)
  await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: id, change: 'changed', ...sizes(entry) })
}

export async function acceptScreen(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, id: string, version: number): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  const screen = await requireScreen(tx, programId, id)
  sameVersion(screen.version, version)
  if (!screen.waits) return
  // what a session that runs named is not compared with the pages yet
  const tries = (await store.triesOf(tx, programId)).get(id) ?? []
  if (screen.unchecked.length > 0 || tries.some((t) => t.unchecked)) throw refused('session_running', 'The agent works on this screen just now: wait until its session is over.')
  const entry = withoutUnseen(screen.entry, screen.missing)
  if (isEmptyEntry(entry)) throw refused('screen_empty', 'Nothing is written of this screen yet: write what is on it first.')
  const at = new Date(ctx.now())
  await store.updateScreen(tx, id, { ...screen, sessionId: null, pictureName: null, entry, accepted: entry, waits: false, missing: [], acceptedBy: actor.userId, acceptedAt: at }, at)
  await store.acceptTries(tx, id)
  await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: id, change: 'accepted', ...sizes(entry) })
}

export async function deleteScreen(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, id: string): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  const screen = await requireScreen(tx, programId, id)
  await store.deleteScreen(tx, id, new Date(ctx.now()))
  await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: id, change: 'deleted', ...sizes(screen.entry) })
}

// ── tries ───────────────────────────────────────────────────────────────────

/** Values are tried on a test system only: 409 otherwise. */
export async function requireTestSystem(tx: OrgTx, program: ProgramRow): Promise<void> {
  if (!program.testAt) throw notATest()
  if (program.testAddress && markedAddress(program.testAddress, await productionOf(tx, program.projectId))) throw onProduction()
}

/** The field of the screen that a try names, as the screen writes it. */
export const fieldOf = (screen: Pick<ScreenRow, 'entry'>, name: string): string | null => screen.entry.fields.find((f) => programKey(f.name) === programKey(name))?.name ?? null

export async function addTry(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, screenId: string, body: z.output<typeof AddProgramTryBody>): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  const screen = await requireScreen(tx, programId, screenId)
  await requireTestSystem(tx, program)
  const field = fieldOf(screen, body.field)
  if (!field) throw invalid('body.field', 'must be a field of the screen')
  if (body.pictureId && !((await readyAttachmentsOf(tx, 'program_screen', [screenId])).get(screenId) ?? []).some((p) => p.id === body.pictureId)) throw invalid('body.pictureId', 'must be a picture of the screen')
  const value = keptValue(field, body.value)
  // the same value with the same outcome is kept once, whoever tried it; one whose answer no page said is made anew
  const same = await store.sameTry(tx, screenId, { field, value, taken: body.taken, answer: body.answer })
  if (same?.missing) await store.deleteTry(tx, screenId, same.id)
  else if (same) {
    if (same.accepted && !body.pictureId) return
    await store.confirmTry(tx, same.id, body.pictureId)
    return record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: screenId, change: 'value_added', ...sizes(screen.entry) })
  }
  if ((await store.countTries(tx, screenId)) >= LIMITS.tries) throw limitReached(ctx, 'lost_program_tries', LIMITS.tries)
  await store.insertTry(tx, screen, { field, value, taken: body.taken, answer: body.answer, byAgent: false, createdBy: actor.userId, attachmentId: body.pictureId }, new Date(ctx.now()))
  await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: screenId, change: 'value_added', ...sizes(screen.entry) })
}

export async function deleteTry(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, screenId: string, tryId: string): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  const screen = await requireScreen(tx, programId, screenId)
  if (!(await store.deleteTry(tx, screenId, tryId))) throw new ApiError('not_found')
  await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: screenId, change: 'value_deleted', ...sizes(screen.entry) })
}

// ── notes ───────────────────────────────────────────────────────────────────

export async function addNote(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, body: z.output<typeof AddProgramNoteBody>): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  if ((await store.notesOf(tx, programId)).length >= LIMITS.notes) throw limitReached(ctx, 'lost_program_notes', LIMITS.notes)
  if (body.kind === 'aside') {
    const screens = await store.screensOf(tx, programId)
    const tries = await store.triesOf(tx, programId)
    const pictures = await readyAttachmentsOf(tx, 'program_screen', screens.map((s) => s.id))
    const wanted = wantedThings(screens.map((s) => store.seenScreen(s, s.entry, tries.get(s.id) ?? [], pictures.get(s.id) ?? [])))
    // it was looked at meanwhile, or its screen is gone
    if (!wanted.some((w) => w.key === body.key)) throw new ApiError('not_found')
  }
  const id = await store.insertNote(tx, program, { kind: body.kind, key: body.kind === 'aside' ? body.key : null, text: body.text, byAgent: false, createdBy: actor.userId }, new Date(ctx.now()))
  await record(tx, ctx, actor, program, 'specs.lost_program.note_changed', { note_id: id, kind: body.kind, change: 'added' })
}

export async function updateNote(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, noteId: string, body: z.output<typeof UpdateProgramNoteBody>): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  if (body.seenDoneAt !== undefined) {
    const note = (await store.notesOf(tx, programId)).find((n) => n.id === noteId)
    // two people answered the same question: the first answer is not replaced without its reader knowing it
    if (note && iso(note.doneAt) !== body.seenDoneAt) throw new ApiError('version_conflict')
  }
  const kind = await store.settleNote(tx, programId, noteId, { done: body.done, answer: body.answer, by: actor.userId }, new Date(ctx.now()))
  if (!kind) throw new ApiError('not_found')
  await record(tx, ctx, actor, program, 'specs.lost_program.note_changed', { note_id: noteId, kind, change: body.done ? 'settled' : 'reopened' })
}

export async function deleteNote(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, programId: string, noteId: string): Promise<void> {
  const program = await requireProgram(tx, projectId, programId, true)
  const kind = await store.deleteNote(tx, programId, noteId)
  if (!kind) throw new ApiError('not_found')
  await record(tx, ctx, actor, program, 'specs.lost_program.note_changed', { note_id: noteId, kind, change: 'deleted' })
}
