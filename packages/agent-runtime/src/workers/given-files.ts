/**
 * The files of a call, for the worker that works on it (FIL-5, docs/agents/worker-protocol.md#files). In its input stands the number of a file, and
 * the worker asks for the bytes. A file that a function has made comes in here before its result, and the result names it.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type CameAlong, type ContentChecks, type Json, placeOfFile, type RunRecord, type SentFile } from '../contracts/index.ts'
import { filePlaces, filesStandingIn } from '../files/index.ts'
import { withNumbers } from '../files/in-answer.ts'
import { FILE_ID } from '../files/in-input.ts'
import { checkedFile, contentEvent } from '../gateway/in-files.ts'
import type { CameAlongFiles, FilesToSend } from '../gateway/parts.ts'
import type { NotWanted } from '../store/index.ts'
import type { CallAtWork, WorkerExchange, WorkerKey } from './exchange.ts'

export interface WorkerFilesDeps {
  exchange: Pick<WorkerExchange, 'atWork'>
  /** Those of the case. */
  filesToSend: FilesToSend
  content: Pick<ContentChecks, 'check'>
  record: Pick<RunRecord, 'append'>
  cameAlong: Required<Pick<CameAlongFiles, 'mostIn' | 'take'>>
  /** Whether the area has files at all. */
  isOn(areaId: string): boolean
}

export type NotAtWork = NotWanted | 'not_begun'
/** Why a worker does not get what it asked for, or why nobody takes what it brought. */
export type NoFile =
  /** Nobody waits for this call any more, or the worker has not said that the function begins. */
  | { why: NotAtWork }
  /** `not_there`: the call has no such file. `held`: the rules for the content do not let it go. `not_taken`: as `message` says. */
  | { why: 'not_there' | 'held' | 'not_taken'; message: string }

/** What an answer of a worker has in the place of a file that it handed over. */
const HANDED_OVER = /^came:(.+)$/
const handedOver = (id: string): string => `came:${id}`
const NOT_THERE: NoFile = { why: 'not_there', message: 'This call has no such file.' }

export class WorkerFiles {
  constructor(private readonly deps: WorkerFilesDeps) {}

  /** A file whose number stands in the input of the call. That it goes out is written down before the first byte does. */
  async give(key: WorkerKey, ticket: string, id: string, signal: AbortSignal): Promise<{ file: SentFile } | NoFile> {
    const { exchange, filesToSend, isOn } = this.deps
    const call = await exchange.atWork(key, ticket)
    if ('why' in call) return call
    if (!isOn(key.area) || !FILE_ID.test(id)) return NOT_THERE
    const at = filesStandingIn(call.input).get(id)
    const file = at === undefined ? undefined : (await filesToSend.of(call.scope, [id])).get(id)
    if (!file) {
      const elsewhere = at === undefined ? null : ((await filesToSend.elsewhere?.(call.scope, [id])) ?? null)
      return elsewhere === null ? NOT_THERE : { why: 'not_there', message: elsewhere }
    }
    // the gateway has asked the rules, and people where a rule wanted that, before the call went out. For a step nobody has
    if (!call.files?.includes(id)) {
      const held = await this.held(call, at!, file, signal)
      if (held !== null) return { why: 'held', message: held }
      const { step: requestKey, connection, scope } = call
      const { name, mediaType, size, digest } = file
      await this.deps.record.append({ scope, eventKey: `file.sent:${requestKey}:${id}`, actor: { kind: 'system' }, event: { type: 'file.sent', v: 1, requestKey, connection, file: id, name, mediaType, size, digest } })
    }
    return { file }
  }

  /** Why the rules do not let it go, or null. Nobody is asked: the function runs already. */
  private async held({ scope, workflow, step }: CallAtWork, field: string, file: SentFile, signal: AbortSignal): Promise<string | null> {
    const { content, filesToSend, record } = this.deps
    const rules = await filesToSend.rulesFor(scope)
    if (rules === 'nothing') return null
    const answer = await checkedFile({ content, filesToSend }, scope, { field, file, isOpened: true, rules }, { run: scope.runId, workflow }, signal)
    const said = contentEvent(step, 'to_system', answer)
    if (said) await record.append({ scope, actor: { kind: 'system' }, ...said })
    if (answer.verdict === 'pass') return null
    return answer.verdict === 'refuse' ? 'This file holds something that must not leave.' : 'This file holds something that the rules of this area hide or ask about, or nobody can read it. In a file nothing can be hidden, and nobody is asked while a function runs.'
  }

  /** A file that the function has made. What comes back stands for it in the output. One that no output names is deleted with those that nobody has begun with. */
  async take(key: WorkerKey, ticket: string, about: { name: string | null; mediaType: string | null }, bytes: AsyncIterable<Uint8Array>): Promise<{ file: string } | NoFile> {
    const { exchange, cameAlong, isOn } = this.deps
    const call = await exchange.atWork(key, ticket)
    if ('why' in call) return call
    if (!isOn(key.area)) return { why: 'not_taken', message: 'Files are switched off in this area.' }
    const taken = await cameAlong.take(key.area, call.connection, about, bytes, cameAlong.mostIn(key.area))
    if ('why' in taken) return { why: 'not_taken', message: taken.why }
    return 'taken' in taken ? { file: handedOver(taken.taken) } : { why: 'not_taken', message: 'It did not come in as a whole.' }
  }
}

/** An output of a function with the places of the files that its worker handed over, for whoever keeps them for the run. */
export function handedOverIn(schema: DataSchema | null, output: Json): { output: Json; files?: CameAlong[] } {
  if (schema === null) return { output }
  const files = new Map<string, { place: string; file: CameAlong }>()
  for (const { id } of filePlaces(schema, output)) {
    const taken = typeof id === 'string' ? HANDED_OVER.exec(id)?.[1] : undefined
    if (typeof id === 'string' && taken !== undefined && !files.has(id)) files.set(id, { place: placeOfFile(files.size), file: { name: null, mediaType: null, taken } })
  }
  if (files.size === 0) return { output }
  return { output: withNumbers(schema, output, new Map([...files].map(([id, { place }]) => [id, place]))) ?? null, files: [...files.values()].map(({ file }) => file) }
}
