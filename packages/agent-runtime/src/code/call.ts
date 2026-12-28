/**
 * One program of a run in a sealed box (SBX-1). It changes nothing outside, so like a rule it does not go through the gateway. Everything
 * else holds for it as for an action: the switch of the area, its stops, its checks of the content, and the record, in which the program and
 * what came of it stand before anybody uses it.
 */
import { type Actor, type BoxCall, type BoxFile, type BoxLanguage, type BoxLimit, type BoxLimits, type BoxState, type BoxTimes, busyPauseMs, type CodeFile, type CodeRefusal, type DurableContext, type Json, LONGEST_BUSY_MS, notNowPauseMs, type Problem, type RunEvent, type RunScope, type StepOptions } from '../contracts/index.ts'
import { untilContinued } from '../stops/index.ts'
import { sha256 } from '../store/index.ts'
import { checkIn, checkOut, hidden, type KnownFiles, type NoteOfContent } from './content.ts'
import type { CodeDesk } from './desk.ts'

export interface CodeCall {
  ctx: DurableContext
  scope: RunScope
  actor: Actor
  workflowId: string
  /** The agent that runs it, or null for a step of the workflow. */
  agentId: string | null
  /** The agent that asked `agentId` as its helper. */
  calledBy?: string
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
  /** The hosts that the program may reach. Without them it has no network. */
  sites?: readonly string[]
  /** Less than what the server allows. What is not named has the limit of the server, and more is refused. */
  limits?: Partial<BoxLimits>
  /** When the time of the run is over. */
  until?: Date | null
}

/** A file that the program has written, as it can be kept. */
export interface FileOut extends CodeFile {
  /** Its bytes as base64. */
  content: string
}

/** What a program printed and wrote was checked as everything that comes from outside. */
export type CodeAnswer =
  /** It came to its end by itself, with an error of its own when `exit` is not 0. */
  | { kind: 'ended'; exit: number; output: string; errors: string; files: FileOut[]; times: BoxTimes }
  | { kind: 'broke_off'; limit: BoxLimit; most: number; output: string; errors: string; times: BoxTimes }
  /** The box died three times in a row. */
  | { kind: 'lost'; message: string }
  | { kind: 'refused'; code: CodeRefusal; message: string }

export const inBytes = ({ name, content }: Pick<FileOut, 'name' | 'content'>): BoxFile => ({ name, bytes: new Uint8Array(Buffer.from(content, 'base64')) })

const MB = 1024 * 1024
const LIMIT_WORDS: Record<BoxLimit, (most: number) => string> = {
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
  const { ctx, key, step, language, writtenBy, program, files = [], sites = [], until = null } = call
  await write(desk, call, 'asked', { type: 'code.asked', v: 1, step, requestKey: key, language, writtenBy, program, files: files.map(({ name, bytes }) => ({ name, bytes: bytes.byteLength, digest: sha256(bytes) })), sites: [...sites] })
  const { answer, way, limits, notes } = await untilOver(desk, call, until)
  for (const note of notes) await write(desk, call, note.place === 'to_system' ? 'content-in' : 'content-out', { type: 'content.checked', v: 1, step: null, requestKey: key, ...note })
  const ran = answer.kind === 'ended' || answer.kind === 'broke_off' ? answer : null
  await write(desk, call, 'ended', {
    type: 'code.ended', v: 1, step, requestKey: key,
    result: answer.kind === 'ended' ? (answer.exit === 0 ? 'done' : 'failed') : answer.kind,
    limit: answer.kind === 'broke_off' ? answer.limit : null,
    refusal: answer.kind === 'refused' ? answer.code : null,
    way, limits, times: ran?.times ?? null, exit: answer.kind === 'ended' ? answer.exit : null,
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

/** The program changes nothing outside of its box, so whatever went wrong on our side, it may begin again: for about eight minutes. */
const optionsOf = ({ limits }: CodeCall): StepOptions => ({ timeoutMs: (limits?.seconds ?? 3600) * 1000 + AROUND_MS, attempts: 10, backoffMs: 1_000, retryOn: 'any_error' })

async function once(desk: CodeDesk, call: CodeCall, isAgain: boolean, signal: AbortSignal): Promise<Saved> {
  const { scope, workflowId, agentId, calledBy, key, language, program, files = [], sites = [], writtenBy } = call
  const { boxes, stops, content } = desk.options
  const off = await desk.whyOff(scope.areaId)
  if (off || !boxes) return refused(off!.code, off!.message)
  const agents = [agentId, calledBy].flatMap((id) => (typeof id === 'string' ? [{ agentId: id }] : []))
  for (const about of agents.length === 0 ? [{}] : agents) {
    const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, workflowId, ...about }, { scope, step: key, again: isAgain })
    if (stop) return { is: 'stopped', stopId: stop.stopId }
  }
  const service = await desk.service()
  if (!service) return { is: 'later', why: 'away', message: 'The service of the sealed boxes does not answer.' }
  const limits: BoxLimits = { ...service.limits, ...call.limits }
  const known = await call.known?.()
  let box: BoxCall = { language, program, files: known?.files ?? files, sites, limits, writtenBy }
  const notes: NoteOfContent[] = []
  if (sites.length > 0) {
    // what the program can send out is looked at as the input of an action is
    const looked = await checkIn(content, scope, box, signal)
    if (looked.note) notes.push(looked.note)
    if (looked.isHeld) return refused('content', 'The program was to reach a site outside, and it or one of its files holds something that the rules of the area do not let out.', notes)
    box = looked.box
  }
  let end = await boxes.run(box, signal)
  for (let times = 1; end.kind === 'lost' && times < MOST_LOST; times++) end = await boxes.run(box, signal)
  if (end.kind === 'refused') return end.code === 'busy' || end.code === 'no_box' ? { is: 'later', why: end.code === 'busy' ? 'busy' : 'away', message: end.message } : refused(end.code, end.message, notes)
  const ran = { is: 'over', way: service.way, limits } as const
  if (end.kind === 'lost') return { ...ran, answer: { kind: 'lost', message: `The box broke ${MOST_LOST} times before the program was done.` }, notes }
  const seen = await checkOut(content, scope, { output: end.output, errors: known ? known.said(end.errors) : end.errors, files: end.kind !== 'ended' ? [] : known ? known.taken(end.files) : end.files }, signal)
  if (seen.note) notes.push(seen.note)
  if (!seen.shown) return refused('content', 'What the program has printed or written holds something that the rules of the area do not let in.', notes)
  const { output, errors, files: written } = known ? hidden(known, seen.shown) : seen.shown
  if (end.kind === 'broke_off') return { ...ran, answer: { kind: 'broke_off', limit: end.limit, most: limits[LIMIT_OF[end.limit]], output, errors, times: end.times }, notes }
  const kept = written.map(({ name, bytes }) => ({ name, bytes: bytes.byteLength, digest: sha256(bytes), content: Buffer.from(bytes).toString('base64') }))
  // a program that a signal has ended has no number of its own: a shell says it so
  return { ...ran, answer: { kind: 'ended', exit: end.code ?? 128 + (end.signal ?? 0), output, errors, files: kept, times: end.times }, notes }
}
