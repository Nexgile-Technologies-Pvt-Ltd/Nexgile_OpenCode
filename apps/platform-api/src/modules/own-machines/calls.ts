/**
 * MCH-9 (#2334): one piece of work for a machine: a stream with the question, and one answer (wire/messages.ts). What a machine answers is read with the
 * shape that the work has, because somebody else runs that machine.
 */
import { RunnersAwayError } from '../runners/provider.ts'
import { CALL_RESULTS, CallAnswer, readAs, type CallFailure, type CallResult, type MachineCall } from './wire/messages.ts'
import type { MuxStream } from './wire/mux.ts'

/** The machine did not do what it was asked. */
export class MachineCallError extends Error {
  constructor(
    readonly code: CallFailure,
    message: string,
  ) {
    super(message)
    this.name = 'MachineCallError'
  }
}

/** The machine has no connection, or it broke before the machine answered. Whether it did the work is not known. */
export class MachineAwayError extends RunnersAwayError {}

/** Its connection stands, and no answer came in time. */
export class MachineSilentError extends MachineAwayError {}

/** One message as the answer, or what went wrong. */
export function oneAnswer(stream: MuxStream, timeoutMs: number): Promise<string | Uint8Array> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stream.close(1000, 'too late', { now: true })
      reject(new MachineSilentError(`the machine did not answer within ${Math.round(timeoutMs / 1000)} s`))
    }, timeoutMs)
    stream.handle({
      onMessage(message) {
        clearTimeout(timer)
        resolve(message)
        stream.close()
      },
      onClose(_code, reason) {
        clearTimeout(timer)
        reject(new MachineAwayError(reason || 'the connection to the machine broke'))
      },
    })
  })
}

export async function ask<C extends MachineCall>(stream: MuxStream, call: C, timeoutMs: number): Promise<CallResult<C['do']>> {
  const answer = oneAnswer(stream, timeoutMs)
  stream.send(JSON.stringify(call))
  stream.end()
  const said = readAs(CallAnswer, await answer)
  if (!said) throw new MachineCallError('failed', 'the machine answered something that is no answer')
  if (!said.ok) throw new MachineCallError(said.code, said.message)
  const result = CALL_RESULTS[call.do as keyof typeof CALL_RESULTS].safeParse(said.result)
  if (!result.success) throw new MachineCallError('failed', `the machine's answer to ${call.do} is not in its shape`)
  return result.data as CallResult<C['do']>
}
