/**
 * LRN-3: the notes of an automation in the database (migration 0420, the rules in note-rules.ts).
 *
 * A run (`agent_prompt`) gets the page with its first message and proposes changes with the tool `note_for_next_run`
 * (mcp/tools/note-for-next-run.ts). They are held with the run (`holdRunNotes`) and applied when it ends well
 * (`settleRunNotes`, called by service.ts `endRun` in the same transaction, with the automation's row locked): a run that fails, is
 * canceled or skipped writes nothing. A Test reads the notes and writes none. Each change of the page is a version, the newest
 * `AUTOMATION_LIMITS.noteVersions` stay.
 *
 * What finds no room when a run ends waits (`no_room`) and is added once somebody shortened the page. People change the page
 * note by note (`changeNotes`), take a version back (`restoreNotes`) and switch the notes off. Audit rows name counts and fields,
 * never the words, and neither does a log line.
 */
import type { OrgTx } from '@nexgile/db'
import { AUTOMATION_LIMITS, type AutomationNotes, type AutomationNoteVersion, type ChangeAutomationNotesBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { secretInTyped } from '../knowledge/hide-secrets.ts'
import {
  fitsPage,
  type NoteAuthor,
  type NotesForRun,
  type NotesPage,
  pageChars,
  type RunNoteChange,
  type StoredNote,
  touchedNotes,
  withPersonChanges,
  withRunChanges,
  withWaiting,
  wordsChanged,
} from './note-rules.ts'
import { peopleNames, readRun, type AutomationRow, type RunRow } from './store.ts'

/** Words of ended runs that wait for room, at most: the oldest go first. */
const WAITING_MAX = 50

interface PageRow extends NotesPage {
  notes: StoredNote[]
  keeps: boolean
  version: number
}
const EMPTY: PageRow = { keeps: true, version: 0, nextNo: 1, notes: [] }

const PAGE = (tx: OrgTx) => tx.fragment`keeps, version, next_no as "nextNo", notes`

export async function readPage(tx: OrgTx, automationId: string): Promise<PageRow> {
  const [row] = await tx.named('automations.notes')<PageRow>`select ${PAGE(tx)} from automation_notes where org_id = ${tx.orgId} and automation_id = ${automationId}`
  return row ?? EMPTY
}

/** The page of an automation whose row the caller has locked. */
async function lockPage(tx: OrgTx, automationId: string): Promise<PageRow> {
  await tx.named('automations.notes_make')`insert into automation_notes (org_id, automation_id) values (${tx.orgId}, ${automationId}) on conflict do nothing`
  const [row] = await tx.named('automations.notes_lock')<PageRow>`select ${PAGE(tx)} from automation_notes where org_id = ${tx.orgId} and automation_id = ${automationId} for update`
  if (!row) throw new Error('automations: the notes are gone')
  return row
}

/** A page over its size (no way leads there today) may still be made shorter. */
const isShorter = (after: readonly StoredNote[], before: readonly StoredNote[]): boolean => after.length <= before.length && pageChars(after) < pageChars(before)

interface VersionBy {
  kind: 'run' | 'person' | 'restored'
  runId?: string
  changedBy?: string
  restoredVersion?: number
}

/** Writes the page as its next version. */
async function savePage(tx: OrgTx, automationId: string, page: NotesPage & { version: number }, by: VersionBy, at: Date): Promise<void> {
  const notes = JSON.stringify(page.notes)
  await tx.named('automations.notes_save')`
    update automation_notes set notes = ${notes}::text::jsonb, next_no = ${page.nextNo}, version = ${page.version}, updated_at = ${at}
    where org_id = ${tx.orgId} and automation_id = ${automationId}`
  await tx.named('automations.notes_version')`
    insert into automation_note_versions (org_id, automation_id, version, kind, run_id, changed_by, restored_version, notes, created_at)
    values (${tx.orgId}, ${automationId}, ${page.version}, ${by.kind}, ${by.runId ?? null}, ${by.changedBy ?? null}, ${by.restoredVersion ?? null}, ${notes}::text::jsonb, ${at})`
  await tx.named('automations.notes_versions_trim')`
    delete from automation_note_versions where org_id = ${tx.orgId} and automation_id = ${automationId} and version <= ${page.version - AUTOMATION_LIMITS.noteVersions}`
}

// ── what waits ───────────────────────────────────────────────────────────────

interface WaitingRow {
  id: string
  runId: string
  runAt: Date
  change: Extract<RunNoteChange, { op: 'add' }>
}

const waitingNotes = (tx: OrgTx, automationId: string) => tx.named('automations.notes_waiting')<WaitingRow>`
  select c.id, c.run_id as "runId", r.created_at as "runAt", c.change
  from automation_note_changes c join automation_runs r on r.org_id = c.org_id and r.id = c.run_id
  where c.org_id = ${tx.orgId} and c.automation_id = ${automationId} and c.state = 'no_room' order by c.id`

async function dropChanges(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('automations.notes_changes_drop')`delete from automation_note_changes where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
}

/** The page with the waiting words that fit now; those that were added are not waiting any more. */
async function addWaiting(tx: OrgTx, automationId: string, page: NotesPage, at: Pick<NoteAuthor, 'v' | 'at'>): Promise<NotesPage> {
  const waiting = (await waitingNotes(tx, automationId)).map((w) => ({ id: w.id, part: w.change.part, text: w.change.text, by: { runId: w.runId, runAt: w.runAt.toISOString() } }))
  if (waiting.length === 0) return page
  const { left, ...next } = withWaiting(page, waiting, at)
  const stays = new Set(left.map((w) => w.id))
  await dropChanges(
    tx,
    waiting.filter((w) => !stays.has(w.id)).map((w) => w.id),
  )
  return next
}

// ── a run ────────────────────────────────────────────────────────────────────

/** Whether the runs of an automation read and write notes. */
export async function keepsNotes(tx: OrgTx, automationId: string): Promise<boolean> {
  return (await readPage(tx, automationId)).keeps
}

/** Whether what a person decides in the chat of a run is kept for the next one: a Test leaves nothing behind. */
export async function runKeepsNotes(tx: OrgTx, automationId: string, runId: string): Promise<boolean> {
  const run = await readRun(tx, runId)
  return run !== null && run.automationId === automationId && !run.test && (await keepsNotes(tx, automationId))
}

/** What a run's first message says of the notes; null: it keeps none. */
export async function notesForRun(tx: OrgTx, automationId: string, mayWrite: boolean): Promise<NotesForRun | null> {
  const page = await readPage(tx, automationId)
  if (!page.keeps) return null
  return { notes: page.notes, noRoom: (await waitingNotes(tx, automationId)).map((w) => ({ part: w.change.part, text: w.change.text })), mayWrite }
}

const heldChanges = async (tx: OrgTx, runId: string): Promise<Array<{ id: string; change: RunNoteChange }>> =>
  tx.named('automations.notes_held')<{ id: string; change: RunNoteChange }>`
    select id, change from automation_note_changes where org_id = ${tx.orgId} and run_id = ${runId} and state = 'held' order by id for update`

const insertChange = (tx: OrgTx, automationId: string, runId: string, state: 'held' | 'no_room', change: RunNoteChange, at: Date) => tx.named('automations.notes_hold')`
  insert into automation_note_changes (id, org_id, automation_id, run_id, state, change, created_at)
  values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${automationId}, ${runId}, ${state}, ${JSON.stringify(change)}::text::jsonb, ${at})`

/** What a run asks for: a note's number stands for the words it read. */
export type AskedNoteChange = { op: 'add'; part: StoredNote['part']; text: string } | { op: 'change'; note: number; text: string } | { op: 'remove'; note: number }

export type HeldNotes =
  | { kind: 'held'; changes: number; chars: number; changed: NotesChanged | null }
  | { kind: 'unknown'; note: number }
  | { kind: 'too_long'; chars: number; notes: number }
  | { kind: 'too_many' }
  | { kind: 'off' }

/** Whether a run asked for this already: the same new words, or the same as its last change of that note. */
function askedBefore(before: readonly RunNoteChange[], asked: AskedNoteChange): boolean {
  if (asked.op === 'add') return before.some((h) => h.op === 'add' && h.part === asked.part && h.text === asked.text)
  const last = before.findLast((h) => h.op !== 'add' && h.no === asked.note)
  if (asked.op === 'remove') return last?.op === 'remove'
  return last?.op === 'change' && last.text === asked.text
}

const authorOf = (run: Pick<RunRow, 'id' | 'createdAt'>, v: number, at: Date): NoteAuthor => ({ runId: run.id, runAt: run.createdAt.toISOString(), v, at: at.toISOString() })

/**
 * What a run asks for, checked against the page as it would be with everything this run asked for; nothing is held unless all of it can
 * be. The same words a second time are held once. `atOnce`: the run ended already (its chat goes on with a person, or a person let
 * the call through later), so the page is changed now. The caller holds the run's row, and with `atOnce` the automation's.
 */
export async function holdRunNotes(tx: OrgTx, run: RunRow, asked: readonly AskedNoteChange[], at: Date, atOnce = false): Promise<HeldNotes> {
  const page = atOnce ? await lockPage(tx, run.automationId) : await readPage(tx, run.automationId)
  if (!page.keeps) return { kind: 'off' }
  const held = atOnce ? [] : (await heldChanges(tx, run.id)).map((h) => h.change)
  const by = authorOf(run, page.version + 1, at)
  const fresh: RunNoteChange[] = []
  for (const a of asked) {
    const all = [...held, ...fresh]
    // the same words again: held once
    if (askedBefore(all, a)) continue
    if (a.op === 'add') {
      fresh.push({ ...a, base: page.version })
      continue
    }
    const read = page.notes.find((n) => n.no === a.note)
    if (!read || all.some((h) => h.op === 'remove' && h.no === a.note)) return { kind: 'unknown', note: a.note }
    fresh.push(a.op === 'change' ? { op: 'change', no: a.note, part: read.part, was: read.text, text: a.text, base: page.version } : { op: 'remove', no: a.note, was: read.text, base: page.version })
  }
  if (held.length + fresh.length > AUTOMATION_LIMITS.noteChangesPerRun) return { kind: 'too_many' }
  const after = withRunChanges(page, [...held, ...fresh], by, undefined, { anySize: true })
  const chars = pageChars(after.notes)
  if (!fitsPage(after.notes) && !isShorter(after.notes, page.notes)) return { kind: 'too_long', chars, notes: after.notes.length }
  if (atOnce) return { kind: 'held', changes: fresh.length, chars, changed: await applyChanges(tx, run, page, fresh, at) }
  for (const c of fresh) await insertChange(tx, run.automationId, run.id, 'held', c, at)
  return { kind: 'held', changes: fresh.length, chars, changed: null }
}

/** The notes that people changed or took away after version `base`. */
async function touchedByPeople(tx: OrgTx, automationId: string, base: number): Promise<Set<number>> {
  const rows = await tx.named('automations.notes_since')<{ kind: string; notes: StoredNote[] }>`
    select kind, notes from automation_note_versions where org_id = ${tx.orgId} and automation_id = ${automationId} and version >= ${base} order by version`
  const touched = new Set<number>()
  // version `base` is the page the run read; version 0 has no row, and no notes either
  let before: readonly StoredNote[] = []
  rows.forEach((row, i) => {
    if ((i > 0 || base === 0) && row.kind !== 'run') for (const no of touchedNotes(before, row.notes)) touched.add(no)
    before = row.notes
  })
  return touched
}

/** How many notes came and went with a change of the page, and how many found no room; `keeps`: the switch was turned. */
export interface NotesChanged {
  version: number
  added: number
  removed: number
  noRoom?: number
  keeps?: boolean
}

/** A run's changes on the page as it is now (locked by the caller); null: the page stays as it is. */
async function applyChanges(tx: OrgTx, run: RunRow, page: PageRow, changes: readonly RunNoteChange[], now: Date): Promise<NotesChanged | null> {
  if (changes.length === 0) return null
  const by = authorOf(run, page.version + 1, now)
  const byPeople = await touchedByPeople(tx, run.automationId, Math.min(...changes.map((c) => c.base)))
  const { noRoom, ...mine } = withRunChanges(page, changes, by, byPeople)
  const next = await addWaiting(tx, run.automationId, mine, by)
  for (const w of noRoom) await insertChange(tx, run.automationId, run.id, 'no_room', { op: 'add', ...w, base: page.version }, now)
  if (noRoom.length > 0) await dropChanges(tx, (await waitingNotes(tx, run.automationId)).slice(0, -WAITING_MAX).map((w) => w.id))
  const words = wordsChanged(page.notes, next.notes)
  const [added, removed] = [words.added.length, words.removed.length]
  if (added + removed > 0) await savePage(tx, run.automationId, { ...next, version: page.version + 1 }, { kind: 'run', runId: run.id }, now)
  else if (noRoom.length === 0) return null
  return { version: added + removed > 0 ? page.version + 1 : page.version, added, removed, noRoom: noRoom.length }
}

/** A run ended: what it asked for is applied when it ended well, and forgotten when not. The caller holds the automation's row. */
export async function settleRunNotes(tx: OrgTx, run: RunRow, now: Date): Promise<NotesChanged | null> {
  const held = await heldChanges(tx, run.id)
  if (held.length === 0) return null
  const page = run.status === 'succeeded' ? await lockPage(tx, run.automationId) : null
  await dropChanges(
    tx,
    held.map((h) => h.id),
  )
  if (!page?.keeps) return null
  return applyChanges(
    tx,
    run,
    page,
    held.map((h) => h.change),
    now,
  )
}

// ── people ───────────────────────────────────────────────────────────────────

/** 422 when words look like a credential: a note is read by everybody who sees the automation, and by a model. */
function refuseSecrets(texts: readonly string[]): void {
  for (const text of texts) {
    const found = secretInTyped(text)
    if (found) throw new ApiError('secret_in_page', 'The note looks like it holds a password or a key, so nothing was saved.', { details: { rule: found.rule } })
  }
}

const conflict = (message: string) => new ApiError('version_conflict', message, { details: { reason: 'note_changed' } })

/** A person's changes of the page (the automation's row locked by the caller); null: nothing changed. */
export async function changeNotes(tx: OrgTx, automation: AutomationRow, callerId: string, body: z.output<typeof ChangeAutomationNotesBody>, now: Date): Promise<NotesChanged | null> {
  refuseSecrets(body.changes.flatMap((c) => ('text' in c ? [c.text] : [])))
  const page = await lockPage(tx, automation.id)
  const v = page.version + 1
  const by: NoteAuthor = { runId: null, runAt: null, v, at: now.toISOString() }
  const made = withPersonChanges(page, body.changes, by)
  if ('conflict' in made) throw conflict('Somebody or a run changed this note since you opened it; nothing was changed. Look at it again.')
  const chars = pageChars(made.notes)
  const max = AUTOMATION_LIMITS.notesChars
  if (!fitsPage(made.notes) && !isShorter(made.notes, page.notes)) {
    throw new ApiError('limit_reached', `There would be ${made.notes.length} notes with ${chars} characters, and there may be ${AUTOMATION_LIMITS.notes} with ${max}. Shorten or remove a note first.`, { details: { limit: 'automation_notes', max, chars } })
  }
  let next: NotesPage = made
  if (made.cleared) {
    await dropChanges(
      tx,
      (await waitingNotes(tx, automation.id)).map((w) => w.id),
    )
  } else if (body.changes.length > 0) next = await addWaiting(tx, automation.id, made, by)
  const words = wordsChanged(page.notes, next.notes)
  const changed = words.added.length + words.removed.length > 0
  if (changed) await savePage(tx, automation.id, { ...next, version: v }, { kind: 'person', changedBy: callerId }, now)
  const keeps = body.keeps !== undefined && body.keeps !== page.keeps ? body.keeps : undefined
  if (keeps !== undefined) {
    await tx.named('automations.notes_keep')`update automation_notes set keeps = ${keeps}, updated_at = ${now} where org_id = ${tx.orgId} and automation_id = ${automation.id}`
  }
  if (!changed && keeps === undefined) return null
  return { version: changed ? v : page.version, added: words.added.length, removed: words.removed.length, ...(keeps === undefined ? {} : { keeps }) }
}

/** The page of an earlier version comes back, as a version of its own; null: it is that page already. */
export async function restoreNotes(tx: OrgTx, automation: AutomationRow, callerId: string, version: number, seen: number, now: Date): Promise<NotesChanged | null> {
  const page = await lockPage(tx, automation.id)
  if (seen !== page.version) throw conflict('The notes changed since you opened them; nothing was changed. Look at them again.')
  const [old] = version === 0 ? [{ notes: [] as StoredNote[] }] : await tx.named('automations.notes_old')<{ notes: StoredNote[] }>`select notes from automation_note_versions where org_id = ${tx.orgId} and automation_id = ${automation.id} and version = ${version}`
  if (!old) throw new ApiError('not_found')
  const words = wordsChanged(page.notes, old.notes)
  if (words.added.length + words.removed.length === 0) return null
  const v = page.version + 1
  await savePage(tx, automation.id, { notes: old.notes, nextNo: page.nextNo, version: v }, { kind: 'restored', changedBy: callerId, restoredVersion: version }, now)
  return { version: v, added: words.added.length, removed: words.removed.length }
}

// ── views ────────────────────────────────────────────────────────────────────

/** Which of the runs still have their record. */
async function runsThere(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('automations.notes_runs')<{ id: string }>`select id from automation_runs where org_id = ${tx.orgId} and id = any(${`{${[...new Set(ids)].join(',')}}`}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

export async function notesJson(tx: OrgTx, automation: AutomationRow, canManage: boolean): Promise<z.input<typeof AutomationNotes>> {
  const page = await readPage(tx, automation.id)
  const byHand = [...new Set(page.notes.filter((n) => n.runAt === null).map((n) => n.v))]
  const [runs, authors, waiting] = [
    await runsThere(tx, page.notes.flatMap((n) => (n.runId ? [n.runId] : []))),
    byHand.length === 0
      ? []
      : await tx.named('automations.notes_authors')<{ version: number; changedBy: string | null }>`
          select version, changed_by as "changedBy" from automation_note_versions
          where org_id = ${tx.orgId} and automation_id = ${automation.id} and version = any(${`{${byHand.join(',')}}`}::int[])`,
    await waitingNotes(tx, automation.id),
  ]
  const names = await peopleNames(tx, authors.map((a) => a.changedBy))
  const nameOf = new Map(authors.map((a) => [a.version, a.changedBy ? (names.get(a.changedBy)?.name ?? null) : null]))
  return {
    keeps: page.keeps,
    isRead: automation.action.type === 'agent_prompt',
    version: page.version,
    notes: page.notes.map((n) => ({
      no: n.no,
      part: n.part,
      text: n.text,
      source: n.runAt ? { kind: 'run' as const, runId: n.runId && runs.has(n.runId) ? n.runId : null, at: n.runAt } : { kind: 'person' as const, name: nameOf.get(n.v) ?? null, at: n.at },
    })),
    chars: pageChars(page.notes),
    noRoom: waiting.map((w) => ({ runId: w.runId, at: w.runAt.toISOString(), part: w.change.part, text: w.change.text })),
    canManage,
  }
}

export async function noteVersionsJson(tx: OrgTx, automationId: string, q: { limit: number; cursor?: string }): Promise<{ items: Array<z.input<typeof AutomationNoteVersion>>; nextCursor: string | null }> {
  const before = q.cursor === undefined ? null : /^[1-9]\d{0,8}$/.test(q.cursor) ? Number(q.cursor) : Number.NaN
  if (Number.isNaN(before)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  // one more than asked for: what the last one of the page changed is told by the version before it
  const rows = await tx.named('automations.notes_versions')<{ version: number; kind: 'run' | 'person' | 'restored'; runId: string | null; changedBy: string | null; restoredVersion: number | null; notes: StoredNote[]; createdAt: Date }>`
    select version, kind, run_id as "runId", changed_by as "changedBy", restored_version as "restoredVersion", notes, created_at as "createdAt"
    from automation_note_versions where org_id = ${tx.orgId} and automation_id = ${automationId} and (${before}::int is null or version < ${before}::int)
    order by version desc limit ${q.limit + 1}`
  const page = rows.slice(0, q.limit)
  const names = await peopleNames(tx, page.map((r) => r.changedBy))
  const last = page[page.length - 1]
  return {
    items: page.map((r, i) => {
      // the oldest version that is kept shows its whole page as new: what stood before it is not known any more
      const words = wordsChanged(rows[i + 1]?.notes ?? [], r.notes)
      return {
        version: r.version,
        kind: r.kind,
        runId: r.runId,
        person: r.changedBy ? (names.get(r.changedBy)?.name ?? null) : null,
        restoredVersion: r.restoredVersion,
        at: r.createdAt.toISOString(),
        ...words,
        notes: r.notes.length,
      }
    }),
    nextCursor: rows.length > q.limit && last ? String(last.version) : null,
  }
}
