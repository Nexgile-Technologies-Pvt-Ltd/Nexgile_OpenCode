/**
 * DBR-10 (#1021): what the agent reads and records in a session that goes through a program whose source is lost (the MCP
 * tools of `mcp/tools/program.ts`; docs/specs/lost-programs.md).
 *
 * - Nothing it records counts by itself: a screen waits until a person accepts it, and a rule is made of nothing before.
 * - What it named is kept as `unchecked` and compared with the words of the pages when the session ends (session.ts).
 * - A screen that it describes again keeps what is known, also what a person wrote; only what is new is added.
 * - Credentials in texts are covered, and of a value in a password's field only the length is kept.
 */
import type { OrgTx } from '@nexgile/db'
import { LOST_PROGRAM_LIMITS as LIMITS, READ_PROGRAM_LIMITS } from '@nexgile/platform-client'
import type { SpecsMcpToolInput, SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { programPictureName } from '@nexgile/shared/specs/program-picture'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { addedTo, claimsOf, isEmptyEntry, joinEntries, keptValue, markedAddress, programKey, wantedThings, type ScreenEntry, type WantedThing } from '@nexgile/spec-model/program-screens'
import { ApiError } from '../../http/errors.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { record } from './common.ts'
import { checkEntry, endLive, fieldOf, productionOf, sizes } from './service.ts'
import * as store from './store.ts'
import type { ProgramRow, SessionRow } from './store.ts'

/** The session that a token was issued for. */
export interface ProgramTurnRef {
  orgId: string
  projectId: string
  programId: string
  sessionId: string
}

const over = () => new ApiError('forbidden', 'This session is over: nothing more can be recorded. Stop here.')

async function running(tx: OrgTx, turn: ProgramTurnRef): Promise<{ program: ProgramRow; session: SessionRow }> {
  // the program first, as every change of it does
  const program = await store.findProgram(tx, turn.projectId, turn.programId, true)
  const session = program && (await store.findSession(tx, turn.sessionId))
  if (!program || session?.status !== 'running' || session.programId !== program.id) throw over()
  return { program, session }
}

/** One thing to look at, in words for the agent. */
function inWords(w: WantedThing, screens: ReadonlyMap<string, string>): string {
  const on = w.screenId ? ` on the screen "${screens.get(w.screenId) ?? ''}"` : ''
  switch (w.kind) {
    case 'start':
      return 'The first screen: nothing is known yet.'
    case 'screen':
      return `The screen "${w.name}", which the button "${w.button}"${on} opens.`
    case 'leads':
      return `Where the button "${w.name}"${on} leads to.`
    case 'limit':
      return `The limits of the field "${w.name}"${on}: ${w.missing === 'both' ? 'no value was tried yet' : w.missing === 'refused' ? 'no value was refused yet' : w.missing === 'larger' ? 'only small numbers were refused, and no large one was tried yet' : 'no value was taken yet'}.`
    case 'empty':
      return `What happens when the field "${w.name}"${on} is left empty.`
    default:
      return `A picture of the screen "${w.name}": record it again.`
  }
}

export async function readForAgent(tx: OrgTx, turn: ProgramTurnRef): Promise<SpecsMcpToolOutput<'read_program'>> {
  const { program } = await running(tx, turn)
  const screens = await store.screensOf(tx, program.id)
  const tries = await store.triesOf(tx, program.id)
  const notes = await store.notesOf(tx, program.id)
  const why = new Map(notes.flatMap((n) => (n.kind === 'aside' && n.key ? [[n.key, n.text] as const] : [])))
  // a picture belongs to every screen that is recorded, so it is asked for only where the session made none
  const open = wantedThings(screens.map((s) => ({ ...store.seenScreen(s, s.entry, tries.get(s.id) ?? [], []), hasPicture: true })))
  const wanted = open.filter((w) => !why.has(w.key))
  const names = new Map(screens.map((s) => [s.id, s.name]))
  let room: number = READ_PROGRAM_LIMITS.chars
  let cut = false
  return {
    program: { name: program.name, about: program.about, address: program.testAddress },
    screens: screens.map((s) => {
      const whole = {
        name: s.name,
        address: s.place,
        fields: s.entry.fields.map((f) => ({
          ...f,
          tried: (tries.get(s.id) ?? []).filter((t) => programKey(t.field) === programKey(f.name)).map((t) => ({ value: t.value, taken: t.taken })),
        })),
        buttons: s.entry.buttons,
        messages: s.entry.messages.map((m) => m.text),
      }
      room -= JSON.stringify(whole).length
      if (room >= 0) return whole
      cut = true
      return { ...whole, fields: [], buttons: [], messages: [] }
    }),
    cut,
    wanted: wanted.slice(0, READ_PROGRAM_LIMITS.wanted).map((w) => inWords(w, names)),
    wishes: notes.filter((n) => n.kind === 'wish' && !n.doneAt).map((n) => n.text),
    // told, not only left out of `wanted`: the button is still on the screen, and the agent would press it again
    aside: open
      .filter((w) => why.has(w.key))
      .slice(0, READ_PROGRAM_LIMITS.wanted)
      .map((w) => `${inWords(w, names)} Set aside: ${why.get(w.key)}`),
    questions: notes.filter((n) => n.kind === 'question').map((n) => ({ question: n.text, answer: n.answer })),
  }
}

const said = (text: string): string => redactSecretsInText(text)
const cutTo = (text: string, max: number): string => (Array.from(text).length > max ? Array.from(text).slice(0, max).join('') : text)
const clean = (text: string, max: number): string => cutTo(said(text), max).trim() || '…'

type Marked = { production: true }

/** Records a screen, or adds what is new to it. `production`: the agent came to the real system, and the session is over. */
export async function recordScreen(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  turn: ProgramTurnRef,
  input: SpecsMcpToolInput<'record_screen'>,
): Promise<SpecsMcpToolOutput<'record_screen'> | Marked> {
  const { program, session } = await running(tx, turn)
  const at = new Date(ctx.now())
  if (input.address && markedAddress(input.address, await productionOf(tx, program.projectId))) {
    await endLive(tx, ctx, actor, session, 'production_address', at)
    return { production: true }
  }
  const name = clean(input.name, LIMITS.nameChars)
  const now: ScreenEntry = {
    fields: input.fields.map((f) => ({
      name: clean(f.name, LIMITS.nameChars),
      kind: f.kind,
      maxLength: f.maxLength ?? null,
      options: f.kind === 'choice' ? (f.options ?? []).map((o) => clean(o, LIMITS.nameChars)) : [],
    })),
    buttons: input.buttons.map((b) => ({ name: clean(b.name, LIMITS.nameChars), leadsTo: b.leadsTo ? clean(b.leadsTo, LIMITS.nameChars) : null })),
    messages: input.messages.map((m) => ({ text: clean(m.text, LIMITS.textChars), when: m.when ? clean(m.when, LIMITS.textChars) : null })),
  }
  checkEntry(now, '')
  const pictureName = programPictureName('record_screen', input)
  const screens = await store.screensOf(tx, program.id)
  const known = screens.find((s) => programKey(s.name) === programKey(name))
  if (!known) {
    if (isEmptyEntry(now)) throw new ApiError('validation_failed', 'Nothing is on this screen: give its fields, buttons or messages.', { details: [{ path: 'fields', message: 'is empty, and so are buttons and messages' }] })
    if (screens.length >= LIMITS.screens) throw limitReached(ctx, 'lost_program_screens', LIMITS.screens)
    const place = input.address ? cutTo(input.address, LIMITS.addressChars) : null
    const id = await store.insertScreen(tx, program, { name, place, entry: now, byAgent: true, sessionId: session.id, pictureName, createdBy: actor.userId, accepted: false, unchecked: claimsOf(now) }, at)
    await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: id, change: 'added', ...sizes(now) })
    return { screen: name, isNew: true, added: claimsOf(now) }
  }
  const entry = joinEntries(known.entry, now)
  const added = addedTo(known.entry, entry)
  if (JSON.stringify(entry) === JSON.stringify(known.entry)) {
    // nothing new to read for a person: only its newest picture
    if (pictureName) await store.setScreenPicture(tx, known.id, session.id, pictureName)
    return { screen: known.name, isNew: false, added: [] }
  }
  // what an earlier session named and no page said is looked up once more when it is named again
  const again = claimsOf(now).filter((c) => known.missing.some((m) => programKey(m) === programKey(c)))
  const looked = new Set(again.map(programKey))
  await store.updateScreen(
    tx,
    known.id,
    {
      name: known.name,
      place: known.place ?? input.address ?? null,
      entry,
      accepted: known.accepted,
      waits: true,
      missing: known.missing.filter((m) => !looked.has(programKey(m))),
      unchecked: [...new Set([...known.unchecked, ...added, ...again])],
      acceptedBy: known.acceptedBy,
      acceptedAt: known.acceptedAt,
      sessionId: session.id,
      pictureName,
    },
    at,
  )
  await record(tx, ctx, actor, program, 'specs.lost_program.screen_changed', { screen_id: known.id, change: 'changed', ...sizes(entry) })
  return { screen: known.name, isNew: false, added }
}

export async function recordTry(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, turn: ProgramTurnRef, input: SpecsMcpToolInput<'record_try'>): Promise<SpecsMcpToolOutput<'record_try'>> {
  const { program, session } = await running(tx, turn)
  const screen = (await store.screensOf(tx, program.id)).find((s) => programKey(s.name) === programKey(input.screen) || programKey(s.name) === programKey(said(input.screen)))
  if (!screen) throw new ApiError('validation_failed', 'No screen of this name is recorded: record the screen first.', { details: [{ path: 'screen', message: 'is no screen that is recorded' }] })
  const field = fieldOf(screen, input.field) ?? fieldOf(screen, said(input.field))
  if (!field) throw new ApiError('validation_failed', 'The screen has no field of this name: record the screen with it first.', { details: [{ path: 'field', message: 'is no field of the screen' }] })
  const made = { field, value: keptValue(field, cutTo(said(input.value), LIMITS.valueChars)), taken: input.taken, answer: input.answer ? clean(input.answer, LIMITS.textChars) : null }
  // a later session tries the same values again: what came out the same is kept once, and one whose answer no page said is made anew
  const same = await store.sameTry(tx, screen.id, made)
  if (same?.missing) await store.deleteTry(tx, screen.id, same.id)
  const count = await store.countTries(tx, screen.id)
  if (same && !same.missing) return { screen: screen.name, field, tries: count }
  if (count >= LIMITS.tries) throw limitReached(ctx, 'lost_program_tries', LIMITS.tries)
  const at = new Date(ctx.now())
  await store.insertTry(tx, screen, { ...made, byAgent: true, createdBy: actor.userId, sessionId: session.id, pictureName: programPictureName('record_try', input) }, at)
  await store.setScreenWaits(tx, screen.id, at)
  return { screen: screen.name, field, tries: count + 1 }
}

export async function noteForAgent(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, turn: ProgramTurnRef, input: SpecsMcpToolInput<'note_program'>): Promise<SpecsMcpToolOutput<'note_program'>> {
  const { program } = await running(tx, turn)
  const notes = await store.notesOf(tx, program.id)
  const words = clean(input.text, LIMITS.noteChars)
  // the same thing is noted once, whoever noted it
  if (notes.some((n) => n.kind === input.kind && programKey(n.text) === programKey(words))) return { kind: input.kind, text: words }
  if (notes.length >= LIMITS.notes) throw limitReached(ctx, 'lost_program_notes', LIMITS.notes)
  await store.insertNote(tx, program, { kind: input.kind, key: null, text: words, byAgent: true, createdBy: actor.userId }, new Date(ctx.now()))
  return { kind: input.kind, text: words }
}
