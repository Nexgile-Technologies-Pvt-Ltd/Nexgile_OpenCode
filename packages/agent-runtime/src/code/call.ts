/**
 * One program of a run in a sealed box (SBX-1). It changes nothing outside, so like a rule it does not go through the gateway. Everything
 * else holds for it as for an action: the switch of the area, its stops, its checks of the content, and the record, in which the program and
 * what came of it stand before anybody uses it.
 */
import { type Actor, type AskedAsHelper, type BoxCall, type BoxFile, type BoxLanguage, type BoxLimit, type BoxLimits, type BoxState, type BoxTimes, busyPauseMs, callersOf, type CodeFile, type CodeRefusal, type DurableContext, type Json, LONGEST_BUSY_MS, notNowPauseMs, type Problem, type RunEvent, type RunScope, type StepOptions } from '../contracts/index.ts'
import { untilContinued } from '../stops/index.ts'
import { sha256 } from '../store/index.ts'
import { checkIn, checkOut, hidden, type KnownFiles, type NoteOfContent } from './content.ts'
import type { CodeDesk, PlaceForCode } from './desk.ts'
import { FolderFileLost } from './lost.ts'

export interface CodeCall extends AskedAsHelper {
  ctx: DurableContext
  scope: RunScope
  actor: Actor
  workflowId: string
  /** The agent that runs it, or null for a step of the workflow. */
  agentId: string | null
  step: string
  /** Names the call in the run, and is the key of its durable steps. */
  key: string
  writtenBy: 'people' | 'agent'
  language: BoxLanguage
  program: string
  files?: readonly BoxFile[]
  /**
   * Of a step whose input can hold values that the area hides: the program gets these files in place of `files`, which hold the signs and stand
   * in the record. It is asked anew each time that the program begins, because no true value is ever kept.
   */
  known?: () => Promise<KnownFiles>
  /** Of an agent, whose files can be large: in place of `files`. They are fetched each time that the program begins, and stand in no saved step. */
  folder?: { list: readonly CodeFile[]; open(): Promise<readonly BoxFile[]> }
  /** Puts away what the program gave before its answer is saved. The answer then has this in `kept`, and its files without their bytes. */
  keep?(ran: RanCode): Promise<Json>
  /** The hosts that the program may reach. Without them it has no network. */
  sites?: readonly string[]
  /** Less than what the server allows. What is not named has the limit of the server, and more is refused. */
  limits?: Partial<BoxLimits>
  /** An agent goes on with less: where `limits` has more than the server allows, that of the server holds. */
  takesLess?: boolean
  /** When the time of the run is over. */
  until?: Date | null
}

/** What a program gave that began, as the content checks let it go on. */
export interface RanCode {
  /** Null: it was broken off. */
  exit: number | null
  output: string
  errors: string
  files: readonly BoxFile[]
  times: BoxTimes
}

/** A file that the program has written, as it can be kept. */
export interface FileOut extends CodeFile {
  /** Its bytes as base64. */
  content: string
}

/** What a program printed and wrote was checked as everything that comes from outside. */
export type CodeAnswer =
  /** It came to its end by itself, with an error of its own when `exit` is not 0. */
  | { kind: 'ended'; exit: number; output: string; errors: string; files: FileOut[]; times: BoxTimes; kept?: Json }
  | { kind: 'broke_off'; limit: BoxLimit; most: number; output: string; errors: string; times: BoxTimes; kept?: Json }
  /** The box died three times in a row. */
  | { kind: 'lost'; message: string }
  | { kind: 'refused'; code: CodeRefusal; message: string }

export const inBytes = ({ name, content }: Pick<FileOut, 'name' | 'content'>): BoxFile => ({ name, bytes: new Uint8Array(Buffer.from(content, 'base64')) })

const MB = 1024 * 1024
/** "The program was broken off: " and one of these. */
export const LIMIT_WORDS: Record<BoxLimit, (most: number) => string> = {
  time: (seconds) => `it took longer than ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`,
  memory: (bytes) => `it needed more than ${Math.floor(bytes / MB)} MB of memory`,
  processes: (most) => `it began more than ${most} processes at once`,
  disk: (bytes) => `it wrote more than ${Math.floor(bytes / MB)} MB`,
  output: (bytes) => `it printed more than ${Math.floor(bytes / 1024)} KB`,
  files: (most) => `it wrote more than ${most} files`,
}
const LIMIT_OF: Record<BoxLimit, keyof BoxLimits> = { time: 'seconds', memory: 'memory', processes: 'processes', disk: 'disk', output: 'output', files: 'files' }

/** Why the program has no result, in words for a person. Null: it has one. What the program itself said is not in it, because it is data of the case. */
export function problemOf(answer: CodeAnswer): Problem | null {
  switch (answer.kind) {
    case 'ended':
      return answer.exit === 0 ? null : { code: 'code_failed', message: 'The program ended with an error of its own.', details: { exit: answer.exit } }
    case 'broke_off':
      return { code: `code_${answer.limit}`, message: `The program was broken off: ${LIMIT_WORDS[answer.limit](answer.most)}.`, details: { limit: answer.limit, most: answer.most } }
    case 'lost':
      return { code: 'code_lost', message: answer.message }
    case 'refused':
      return { code: `code_${answer.code}`, message: answer.message }
  }
}

/** Beside the time of the program: for a place in the line, for the box, and for the way there and back. */
const AROUND_MS = 240_000
/** So long a run waits for a service that does not answer, before it goes on without the program. */
const LONGEST_AWAY_MS = 300_000
/** Each time the box of a program dies, it gets another one. */
const MOST_LOST = 3
/** However long the database is away: a run that gave up here would have a program in its record that never ended. */
const RECORD: StepOptions = { timeoutMs: 30_000, attempts: Number.MAX_SAFE_INTEGER, backoffMs: 1_000, retryOn: 'any_error' }

type Ran = { is: 'over'; answer: CodeAnswer; way: BoxState['way']; limits: BoxLimits | null; /** At most one for each place. */ notes: NoteOfContent[] }
type Saved = Ran | { is: 'stopped'; stopId: string } | { is: 'later'; why: 'away' | 'busy'; message: string }

/** Runs the program and gives what became of it. It rejects only when the run is canceled, or when its own record cannot be written. */
export async function runCode(desk: CodeDesk, call: CodeCall): Promise<CodeAnswer> {
  const { ctx, key, step, language, writtenBy, program, files = [], folder, sites = [], until = null } = call
  const list = folder?.list ?? files.map(({ name, bytes }) => ({ name, bytes: bytes.byteLength, digest: sha256(bytes) }))
  await write(desk, call, 'asked', { type: 'code.asked', v: 1, step, requestKey: key, language, writtenBy, program, files: list.map(({ name, bytes, digest }) => ({ name, bytes, digest })), sites: [...sites] })
  const { answer, way, limits, notes } = await untilOver(desk, call, until)
  for (const note of notes) await write(desk, call, note.place === 'to_system' ? 'content-in' : 'content-out', { type: 'content.checked', v: 2, step: null, requestKey: key, ...note })
  const ran = answer.kind === 'ended' || answer.kind === 'broke_off' ? answer : null
  await write(desk, call, 'ended', {
    type: 'code.ended', ...(way === 'e2b' ? { v: 2, way } : { v: 1, way }), step, requestKey: key,
    result: answer.kind === 'ended' ? (answer.exit === 0 ? 'done' : 'failed') : answer.kind,
    limit: answer.kind === 'broke_off' ? answer.limit : null,
    refusal: answer.kind === 'refused' ? answer.code : null,
    limits, times: ran?.times ?? null, exit: answer.kind === 'ended' ? answer.exit : null,
    output: ran?.output ?? '', errors: ran?.errors ?? '',
    files: answer.kind === 'ended' ? answer.files.map(({ name, bytes, digest }) => ({ name, bytes, digest })) : [],
  })
  return answer
}

const write = (desk: CodeDesk, { ctx, scope, actor, key }: CodeCall, what: string, event: RunEvent): Promise<Json> =>
  ctx.step(`${key}/code-${what}`, async (): Promise<Json> => {
    await desk.options.record.append({ scope, eventKey: `${key}/code.${what}`, actor: event.type === 'content.checked' ? { kind: 'system' } : actor, event })
    return null
  }, RECORD)

const refused = (code: CodeRefusal, message: string, notes: NoteOfContent[] = []): Ran => ({ is: 'over', answer: { kind: 'refused', code, message }, way: null, limits: null, notes })

/** Asks until the program has run or was refused for good: it waits while a stop holds, while all boxes are at work, and for a while when the service is away. */
async function untilOver(desk: CodeDesk, call: CodeCall, until: Date | null): Promise<Ran> {
  const { ctx, key, scope } = call
  let awayMs = 0
  let busyMs = 0
  let isAgain = false
  for (let round = 1, away = 0, busy = 0; ; round++) {
    const saved = (await ctx.step(round === 1 ? key : `${key}/again-${round}`, (_, signal) => once(desk, call, isAgain, signal) as unknown as Promise<Json>, optionsOf(call))) as unknown as Saved
    if (saved.is === 'over') return saved
    isAgain = saved.is === 'stopped'
    if (saved.is === 'stopped') await untilContinued(ctx, saved.stopId, key, until)
    else {
      const isBusy = saved.why === 'busy'
      if (isBusy ? busyMs >= LONGEST_BUSY_MS : awayMs >= LONGEST_AWAY_MS) return refused(isBusy ? 'busy' : 'no_box', saved.message)
      const pauseMs = isBusy ? busyPauseMs(++busy, `${scope.runId}/${key}`) : notNowPauseMs(++away)
      if (isBusy) busyMs += pauseMs
      else awayMs += pauseMs
      const next = new Date(ctx.now().getTime() + pauseMs)
      await ctx.sleepUntil(until !== null && until < next ? until : next)
    }
    if (until !== null && ctx.now() >= until) return refused('overdue', `The time of the run was over ${saved.is === 'stopped' ? 'while a person had stopped it' : saved.why === 'busy' ? 'before a box was free' : 'while the service of the boxes did not answer'}. The program did not run.`)
  }
}

/** What a program needs to begin, without its place in a run. */
type Call = Omit<CodeCall, 'ctx' | 'actor' | 'step' | 'until'>

/**
 * A person lets a program of a run run once more, to see whether the same comes out. The rules, the limits and the checks of the content hold as
 * they do in a run; nothing of it goes into the run or its record, and nobody waits for a place in the line.
 */
export async function runAside(desk: CodeDesk, call: Call, signal: AbortSignal): Promise<CodeAnswer | { kind: 'not_now'; why: 'stopped' | 'busy' | 'away' }> {
  const saved = await once(desk, call, false, signal, true)
  return saved.is === 'over' ? saved.answer : { kind: 'not_now', why: saved.is === 'stopped' ? 'stopped' : saved.why }
}

/** The program changes nothing outside of its box, so whatever went wrong on our side, it may begin again: for about eight minutes. */
const optionsOf = ({ limits }: CodeCall): StepOptions => ({ timeoutMs: (limits?.seconds ?? 3600) * 1000 + AROUND_MS, attempts: 10, backoffMs: 1_000, retryOn: 'any_error' })

const AWAY = { is: 'later', why: 'away', message: 'The service of the sealed boxes does not answer.' } as const

async function once(desk: CodeDesk, call: Call, isAgain: boolean, signal: AbortSignal, isAside = false): Promise<Saved> {
  const { scope, workflowId, agentId, key, files = [] } = call
  const off = await desk.whyOff(scope.areaId)
  if (off) return refused(off.code, off.message)
  const agents = agentId === null ? [] : [agentId, ...callersOf(call)].map((id) => ({ agentId: id }))
  for (const about of agents.length === 0 ? [{}] : agents) {
    const stop = await desk.options.stops.covering({ areaId: scope.areaId, runId: scope.runId, workflowId, ...about }, isAside ? undefined : { scope, step: key, again: isAgain })
    if (stop) return { is: 'stopped', stopId: stop.stopId }
  }
  let known: KnownFiles | undefined
  let opened: readonly BoxFile[] | undefined
  try {
    known = await call.known?.()
    // with the true values in them, the files come from `known`
    opened = known ? undefined : await call.folder?.open()
  } catch (error) {
    if (error instanceof FolderFileLost) return refused('bad_call', error.message)
    throw error
  }
  const given = { known, files: known?.files ?? opened ?? files }
  // the next place takes what this one cannot: it is away, all of its boxes are at work, or its walls are too weak for this program
  let best: Saved | null = null
  let held: NoteOfContent[] = []
  for (const place of desk.placesOf(scope.areaId)) {
    const saved = await inPlace(desk, place, call, given, signal)
    if (!isNotTaken(saved, place)) return saved.is === 'over' ? { ...saved, notes: [...held.filter((one) => !saved.notes.some((other) => other.place === one.place)), ...saved.notes] } : saved
    if (saved.is === 'over') held = saved.notes
    best = best === null || rankOf(saved) > rankOf(best) ? saved : best
  }
  return best ?? AWAY
}

/** The program did not begin there, for a reason of the place and not of the program. What may not leave the network may still run inside of it. */
const isNotTaken = (saved: Saved, { isOutside }: PlaceForCode): boolean =>
  saved.is === 'later' || (saved.is === 'over' && saved.answer.kind === 'refused' && (saved.answer.code === 'too_weak' || saved.answer.code === 'too_large' || (isOutside && saved.answer.code === 'content' && saved.way === null)))
/** When no place takes it: one with a place soon is waited for before one that is away, and what no waiting changes is said only when nothing else is. */
const rankOf = (saved: Saved): number => (saved.is !== 'later' ? 0 : saved.why === 'away' ? 1 : 2)

async function inPlace(desk: CodeDesk, { boxes, isOutside, name, service: serviceOf }: PlaceForCode, call: Call, { known, files }: { known: KnownFiles | undefined; files: readonly BoxFile[] }, signal: AbortSignal): Promise<Saved> {
  const { scope, language, program, sites = [], writtenBy } = call
  const { content } = desk.options
  const service = await serviceOf()
  if (!service) return AWAY
  const limits: BoxLimits = { ...service.limits, ...call.limits }
  if (call.takesLess) for (const name of Object.keys(limits) as Array<keyof BoxLimits>) limits[name] = Math.min(limits[name], service.limits[name])
  let box: BoxCall = { language, program: known?.program ?? program, files, sites, limits, writtenBy }
  const notes: NoteOfContent[] = []
  for (const system of [...(name === null ? [] : [name]), ...sites]) {
    const why = await desk.options.whyNotTo?.(scope.areaId, { runId: scope.runId }, system)
    if (why) return refused('content', why)
  }
  if (sites.length > 0 || isOutside) {
    // what leaves, or what the program can send out, is looked at as the input of an action is
    const looked = await checkIn(content, scope, box, signal)
    if (looked.note) notes.push(looked.note)
    if (looked.isHeld) return refused('content', isOutside ? 'The program was to run outside of this network, and it or one of its files holds something that the rules of the area do not let out.' : 'The program was to reach a site outside, and it or one of its files holds something that the rules of the area do not let out.', notes)
    box = looked.box
  }
  let end = await boxes.run(box, signal)
  for (let times = 1; end.kind === 'lost'; times++) {
    // when it was the service that went away, and not the box, no number of tries at once helps: it is waited for
    if (!(await serviceOf({ now: true }))) return AWAY
    if (times === MOST_LOST) break
    end = await boxes.run(box, signal)
  }
  if (end.kind === 'refused') return end.code === 'busy' || end.code === 'no_box' ? { is: 'later', why: end.code === 'busy' ? 'busy' : 'away', message: end.message } : refused(end.code, end.message, notes)
  const ran = { is: 'over', way: service.way, limits } as const
  if (end.kind === 'lost') return { ...ran, answer: { kind: 'lost', message: `The box broke ${MOST_LOST} times before the program was done.` }, notes }
  const seen = await checkOut(content, scope, { output: end.output, errors: known ? known.said(end.errors) : end.errors, files: end.kind !== 'ended' ? [] : known ? known.taken(end.files) : end.files }, signal)
  if (seen.note) notes.push(seen.note)
  if (!seen.shown) return refused('content', 'What the program has printed or written holds something that the rules of the area do not let in.', notes)
  const { output, errors, files: written } = known ? hidden(known, seen.shown) : seen.shown
  // a program that a signal has ended has no number of its own: a shell says it so
  const exit = end.kind === 'ended' ? (end.code ?? 128 + (end.signal ?? 0)) : null
  const kept = call.keep && { kept: await call.keep({ exit, output, errors, files: written, times: end.times }) }
  if (end.kind === 'broke_off') return { ...ran, answer: { kind: 'broke_off', limit: end.limit, most: limits[LIMIT_OF[end.limit]], output, errors, times: end.times, ...kept }, notes }
  const out = written.map(({ name, bytes }) => ({ name, bytes: bytes.byteLength, digest: sha256(bytes), content: kept ? '' : Buffer.from(bytes).toString('base64') }))
  return { ...ran, answer: { kind: 'ended', exit: exit!, output, errors, files: out, times: end.times, ...kept }, notes }
}
