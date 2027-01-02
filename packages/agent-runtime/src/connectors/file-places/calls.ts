/** The calls about files of a connector, beside the others that it has. */
import type { CallMemory, FoundWrite, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { outputSchemaOf } from '../output.ts'
import type { Keeper } from './keeper.ts'
import { fileCallIn, openedBy, workOf } from './operation.ts'
import { beforehand, changeFiles, findDone, readFiles } from './work.ts'

export interface FileCallsOptions<System> {
  /** One call from its settings to its outcome, as the connector does all of its calls. */
  run(way: 'read' | 'write', call: ToolCall, work: (system: System) => Promise<ToolOutcome>, signal?: AbortSignal): Promise<ToolOutcome>
  /** `changes`: a file is put, or something is made or taken away. */
  keeperOf(call: ToolCall, system: System, use: { changes: boolean }): Promise<Keeper>
  now(): Date
}

export interface FileCalls {
  opens: Required<ToolConnector>['opens']
  /** Null: this call is not about files. */
  read(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> | null
  write(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> | null
  findWrite(call: ToolCall, signal?: AbortSignal): Promise<FoundWrite | null> | null
}

export function fileCallsOf<System>({ run, keeperOf, now }: FileCallsOptions<System>): FileCalls {
  return {
    opens: openedBy,
    read(call, signal) {
      const asked = fileCallIn(call.operation, 'read')
      if (!asked) return null
      const schema = outputSchemaOf(call.outputSchema)
      return run('read', call, async (system) => {
        const work = workOf(asked, call)
        if (work.do !== 'list' && work.do !== 'fetch') throw new TypeError('This call changes something, and it is none of a read.')
        return readFiles(work, { keeper: await keeperOf(call, system, { changes: false }), schema, now }, call)
      }, signal)
    },
    write(call, signal) {
      const asked = fileCallIn(call.operation, 'write')
      if (!asked) return null
      const schema = outputSchemaOf(call.outputSchema)
      const memory = call.memory && inOneCall(call.memory)
      return run('write', call, async (system) => {
        const work = workOf(asked, call)
        if (work.do === 'list' || work.do === 'fetch') throw new TypeError('This call changes nothing, and it is none of an action.')
        return changeFiles(work, { keeper: await beforehand(() => keeperOf(call, system, { changes: true })), schema, now, lastMet: call.lastMet }, memory)
      }, signal)
    },
    findWrite(call, signal) {
      const asked = fileCallIn(call.operation, 'write')
      if (!asked) return null
      const schema = outputSchemaOf(call.outputSchema)
      return (async () => {
        let found: FoundWrite | null = null
        const outcome = await run('read', call, async (system) => {
          found = await findDone(workOf(asked, call), { keeper: await keeperOf(call, system, { changes: false }), schema, now, lastMet: call.lastMet }, call.memory)
          return { kind: 'done', output: null, at: now().toISOString(), version: null, more: false, notes: [] }
        }, signal)
        return outcome.kind === 'done' ? found : { kind: 'not_known', code: outcome.code, message: outcome.message, cannotTell: true }
      })()
    },
  }
}

/** A call can begin anew on a second connection, and then it knows what the first one has written down. */
function inOneCall(memory: CallMemory): CallMemory {
  let { known } = memory
  return {
    get known() {
      return known
    },
    async write(value) {
      await memory.write(value)
      known = value
    },
  }
}
