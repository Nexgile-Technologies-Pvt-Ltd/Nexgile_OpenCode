/**
 * An action for which the catalogue has a function, because it takes more than one request (`packages/agent-connectors/src/run`). The function gets
 * the input and a way to ask the system, and never the secret. What came of its requests decides what is known about the whole:
 *
 * - The system said no, or nobody heard it, before anything was changed: nothing has happened.
 * - A part was changed, and then it went wrong: nobody knows. With `repeat: key` the ledger lets the same function run again, and it goes on from
 *   what it has written down.
 */
import { createHash } from 'node:crypto'
import { type AppFile, type AppFunction, type AskedAnswer, type AskHow, BadInput, ChangedThere, type FunctionParts, InUse, KeptClosed, NotAllowed, NotDone, NotInAnswer, NotReady, NotYet, type PrepareParts, StillAtWork, TookLonger } from '@nexgile/agent-connectors/run'
import type { ActionDescription, AppRequest } from '@nexgile/agent-connectors/schema'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { type CallMemory, type CameAlong, IN_USE, type Json, type JsonObject, placeOfFile, STILL_AT_WORK, TOO_MANY_CALLS, type ToolCall, type Turn } from '../../contracts/index.ts'
import { isAway } from '../../store/index.ts'
import { isTime, paused } from '../deadline.ts'
import { CallFailure, SETTINGS_AWAY, VERSION_CHANGED } from '../failure.ts'
import { readFile } from '../http/file-body.ts'
import { fileOf } from './body.ts'

/** One request of the function, and what came of it. */
export interface Answered {
  status: number
  value: Json | undefined
  headers: Headers
  at: Date
  notes: string[]
  file: AskedAnswer['file']
}
export type AskSystem = (request: AppRequest, values: JsonObject, how: AskHow, isRead: boolean) => Promise<Answered>

/** What came of a request, as a function reads it. */
export const answerFor = ({ status, value, headers, file }: Answered): AskedAnswer => ({ status, value, version: headers.get('etag'), headerOf: (name) => headers.get(name), file })

/** `note` and the rest as for a function that prepares a request. */
export interface FunctionCall extends Omit<PrepareParts, 'ask'> {
  kind: 'read' | 'write'
  /** Where the system has to send its events, for the function that tells it. */
  told?: FunctionParts['told']
  /** What a person has said yes to before. */
  agreed?: FunctionParts['agreed']
  aiWords?: true
  below?: string
  /** `make-file of Todoist` */
  what: string
  named: AppFunction
  action: Pick<ActionDescription, 'code'>
  limit: number
  call: Pick<ToolCall, 'files' | 'memory'>
  ask: AskSystem
  signal: AbortSignal
  /** How a function waits between two looks. A test waits shorter. */
  pause?: typeof paused
  /** The turn with the record that the change is about, which ends after this function. */
  held?: Turn | null
}

export const TOOK_TOO_LONG = 'This took so long that another change of the same thing may have begun. Nothing more was asked of the system.'
/** Our turn with something, before anything was changed. Null: nobody here keeps turns. */
export async function turnWith(memory: CallMemory | undefined, name: string, signal: AbortSignal): Promise<Turn | null> {
  if (memory?.turn === undefined) return null
  const turn = await memory.turn({ name, isOfAccount: false }, signal).catch((error: unknown) => {
    throw new CallFailure('not_sent', isAway(error) ? SETTINGS_AWAY : 'not_written', NOT_SEEN)
  })
  if (turn === null) throw new CallFailure('not_sent', TOO_MANY_CALLS, STILL_WORKS, true)
  return turn
}
/** What is done while our turn lasts. When nobody knows whether something is still on its way, the others wait until the turn is over by itself. */
export async function inTurn<T>(turn: Turn | null, work: () => Promise<T>): Promise<T> {
  let isOpen = false
  try {
    return await work()
  } catch (error) {
    isOpen = !(error instanceof CallFailure) || error.kind === 'not_known'
    throw error
  } finally {
    await turn?.end(!isOpen)
  }
}
const NOT_SEEN = 'Whether another change of the same thing is at work could not be seen, so nothing more was asked of the system.'
const STILL_WORKS = 'Another change of the same thing is still at work. Try it again in a moment.'

/** The file of the case behind a number in the input. */
export function appFileOf(files: ToolCall['files'], id: Json | undefined, signal: AbortSignal, bad: (message: string) => CallFailure): AppFile {
  const file = fileOf(files, String(id), bad)
  const { name, mediaType: type, size, digest, link } = file
  return { name, type, size, digest, ...(link !== undefined && { link }), read: () => readFile(file, signal), sha1: () => sha1Of(readFile(file, signal)) }
}
async function sha1Of(parts: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const sum = createHash('sha1')
  for await (const part of parts) sum.update(part)
  return new Uint8Array(sum.digest())
}

/** "Invoice 11/2026" is a name over there and no way into a folder, and nothing of it may be lost. */
export const nameOfCame = (name: string | null): string | null => name?.replaceAll(/[/\\]/g, '-') ?? null
export const typeOfCame = (name: string | null, type: string | null): string | null => type ?? (name === null ? null : mediaTypeOf(name))

/** What it writes down are numbers of what it has made, and no more. */
const MOST_WRITTEN = 4_000
/** Or what nobody could say afterwards: what stood there before the change, and what the system would take money for once more. */
const MOST_BEFORE = 2_000_000

/** A mistake in a function of the catalogue. */
export class WrongFunction extends Error {}

export async function byFunction({ kind, what, named, action, limit, call: { files, memory }, ask, signal, pause = paused, held, ...parts }: FunctionCall): Promise<Omit<Answered, 'status' | 'file'> & { files: CameAlong[] }> {
  let last: Answered | null = null
  let isChanged = false
  /** Whether something was changed before the last request. */
  let wasChanged = false
  /** It has written something down for the next call of the same attempt. */
  let hasNoted = (memory?.known ?? null) !== null
  /** Something is prepared that would stand there twice, such as a draft. */
  let hasPrepared = false
  const came: CameAlong[] = []
  const turns: Turn[] = []
  /** Something is on its way, and nobody has seen its end. */
  let isOpen = false
  const notSent = (code: string) => (message: string) => new CallFailure(isChanged ? 'not_known' : kind === 'read' ? 'refused' : 'not_sent', code, message)
  /**
   * Our own database is away, and nothing was changed over there: the run waits for it, and then begins this once more. When something is prepared already, it is as after the end of
   * a program in this moment: only this attempt has written down how to find it, and the next one would prepare it a second time.
   */
  const notWritten = (error: unknown, message: string): Error => {
    if (!isAway(error) || isChanged) return notSent('not_written')(message)
    return hasNoted && hasPrepared ? new NotYet(`${message} The same try goes on with what it has prepared.`) : notSent(SETTINGS_AWAY)(message)
  }
  const ours = async <T>(asked: Promise<T | null>): Promise<T> => {
    const got = await asked.catch((error: unknown) => {
      throw notWritten(error, NOT_SEEN)
    })
    if (got === null) throw new CallFailure(isChanged ? 'not_known' : 'not_sent', TOO_MANY_CALLS, STILL_WORKS, true)
    return got
  }
  try {
    const value = await named({
      ...parts,
      limit,
      known: memory?.known ?? null,
      async ask(request, values = parts.input, how = {}) {
        const isRead = (request.method === 'GET' || request.method === 'HEAD') && how.costs !== true
        if (kind === 'read' && how.costs) throw new WrongFunction(`The function "${action.code}" for ${what} costs money, and this is a read.`)
        if (kind === 'read' && !isRead && request.method !== 'POST') throw new WrongFunction(`The function "${action.code}" for ${what} changes something, and this is a read.`)
        const changes = kind === 'write' && !isRead && how.prepares !== true
        const prepares = kind === 'write' && !isRead && how.prepares === true && how.mayRepeat !== true
        wasChanged = isChanged
        if (changes && [...(held ? [held] : []), ...turns].some((turn) => !turn.isOurs())) throw notSent(TOO_MANY_CALLS)(TOOK_TOO_LONG)
        try {
          last = await ask(request, values, how, isRead || kind === 'read')
          hasPrepared ||= prepares
        } catch (error) {
          // only a clear no is one: whatever else came of a change, it may have happened
          const isNo = error instanceof CallFailure && (error.kind === 'refused' || error.kind === 'not_sent')
          if (changes && !isNo) isChanged = true
          if (prepares && !isNo) hasPrepared = true
          throw how.within !== undefined && isTime(error) && !signal.aborted ? new TookLonger(`${what} did not answer within ${how.within / 1_000} seconds.`) : error
        }
        isChanged ||= changes && (how.hasDone?.(last.value) ?? last.status < 400)
        return answerFor(last)
      },
      file: (id) => appFileOf(files, id, signal, notSent('bad_input')),
      keep: ({ name, type, bytes, taken }) => placeOfFile(came.push({ name: nameOfCame(name), mediaType: typeOfCame(name, type), ...(taken === undefined ? { bytes } : { taken }) }) - 1),
      async writeDown(noted, holds) {
        const size = JSON.stringify(noted).length
        if (kind !== 'read' && holds === 'before' && size > MOST_BEFORE) throw notSent('bad_input')('What stands there now is too long to be kept, and nobody could put it back. Change less of it at once.')
        if (kind === 'read' || size > (holds === undefined ? MOST_WRITTEN : MOST_BEFORE)) throw new WrongFunction(`The function "${action.code}" for ${what} writes down what nobody can keep.`)
        if (memory) await writtenDown(() => memory.write(noted), signal).catch((error: unknown) => {
          throw notWritten(error, 'What the next try needs could not be written down, so nothing more was asked of the system.')
        })
        if (memory) hasNoted = true
      },
      async turn(name, isOfAccount = false) {
        if (kind === 'read' || memory?.turn === undefined) return
        turns.push(await ours(memory.turn({ name: `${what} ${name}`, isOfAccount }, signal)))
      },
      async inRun() {
        if (kind === 'read' || memory?.inRun === undefined) return []
        const { turn, written } = await ours(memory.inRun(signal))
        turns.push(turn)
        return written
      },
      // when the time of the call ends meanwhile, a change is on its way whose end nobody has seen
      wait: (ms) => pause(ms, signal).catch((error: unknown) => { throw isChanged ? new NotYet('The time of the call was over before the system had done it.') : error }),
    })
    const { at = new Date(), headers = new Headers(), notes = [] } = (last ?? {}) as Partial<Answered>
    return { value, at, headers, notes, files: came }
  } catch (error) {
    isOpen = isChanged
    if (error instanceof WrongFunction) throw error
    if (error instanceof NotYet) throw new CallFailure('not_known', 'timeout', error.message, false, error.clearInMs)
    if (error instanceof NotDone) throw new CallFailure(wasChanged ? 'not_known' : 'refused', 'server_refused', error.message)
    if (error instanceof NotReady) throw notSent(codeOf(error))(error.message)
    const failure = error instanceof BadInput ? notSent('bad_input')(error.message)
      : error instanceof ChangedThere || error instanceof NotAllowed ? refusedBefore(error)
      : (otherAnswer(error, `The system gave an answer that "${action.code}" of the catalogue does not expect for ${what}.`) ?? error)
    if (!(failure instanceof CallFailure) || kind === 'read') throw failure
    // a part of the work is done, so a no to the next part is no no to the whole
    if (isChanged) throw failure.kind === 'not_known' || failure.kind === 'unusable' ? failure : new CallFailure('not_known', failure.code, `A part of this was done, and then it went wrong. ${failure.message}`)
    // it was a question that went wrong, and nothing was changed before it
    throw beforeChange(failure)
  } finally {
    for (const turn of turns) await turn.end(!isOpen)
  }
}

const codeOf = (error: NotReady): string => (error instanceof StillAtWork ? STILL_AT_WORK : error instanceof InUse ? IN_USE : TOO_MANY_CALLS)

/** Nobody has to be told which right is missing (`KeptClosed`). */
export class NoRightHelps extends CallFailure {}

const WRITE_AGAIN_MS = 500

/** While our own database is away for a moment, the call waits for it as long as its own time lasts. */
async function writtenDown(write: () => Promise<unknown>, signal: AbortSignal): Promise<void> {
  for (;;) {
    const away = await write().then(() => null, (error: unknown) => { if (!isAway(error)) throw error; return error })
    if (away === null) return
    await paused(WRITE_AGAIN_MS, signal).catch(() => { throw away })
  }
}

/** A function did not find in an answer what has to be there: a field, or a time in it. Null: something else went wrong. `says`: when it cannot name it. */
export const otherAnswer = (error: unknown, says: string): CallFailure | null =>
  error instanceof TypeError || error instanceof RangeError ? new CallFailure('unusable', 'bad_answer', error instanceof NotInAnswer ? `${says} ${error.message}` : says) : null

/** The function has read before the change that it cannot be: the record is not the one that the decision rests on, or the account may not. */
export const refusedBefore = (error: ChangedThere | NotAllowed): CallFailure =>
  new (error instanceof KeptClosed ? NoRightHelps : CallFailure)('refused', error instanceof ChangedThere ? VERSION_CHANGED : 'not_allowed', error.message)

/** What a function says that only asks, so nothing was changed, whatever it is. Everything else stays as it is. */
export function saidByQuestion(error: unknown): unknown {
  if (error instanceof NotYet) return new CallFailure('not_sent', 'timeout', error.message, true, error.clearInMs)
  if (error instanceof NotReady) return new CallFailure('not_sent', codeOf(error), error.message)
  if (error instanceof NotDone) return new CallFailure('refused', 'server_refused', error.message)
  return error
}

/** A question before a change that went wrong: whatever came of it, nothing was changed. */
export function beforeChange(failure: unknown): unknown {
  if (!(failure instanceof CallFailure) || (failure.kind !== 'not_known' && failure.kind !== 'unusable')) return failure
  return new CallFailure('not_sent', failure.code, `Nothing was changed. Before the change, something was asked, and that went wrong. ${failure.message}`, failure.mayPass, failure.waitMs)
}
