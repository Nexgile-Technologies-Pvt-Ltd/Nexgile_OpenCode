/** Which functions of action workers a package names: as reads, as actions, and in steps of the kind `code`. */
import { type AgentPackage, FunctionCallSchema, walkSteps } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/index.ts'
import type { FunctionName } from '../store/index.ts'

export interface NeededFunction extends FunctionName {
  connection: string
  outputSchema: JsonObject | null
}

/** Each of them once, in the order of the package. */
export function functionsOf(pkg: AgentPackage): NeededFunction[] {
  const found = new Map<string, NeededFunction>()
  const add = (one: NeededFunction) => found.set(JSON.stringify([one.connection, one.name, one.version, one.kind, one.outputSchema]), one)
  const addCall = (kind: FunctionName['kind'], { connection, call, output }: { connection: string; call: unknown; output?: unknown }) => {
    const read = FunctionCallSchema.safeParse(call)
    if (read.success) add({ connection, name: read.data.function, version: read.data.version, kind, outputSchema: (output ?? null) as JsonObject | null })
  }
  for (const read of Object.values(pkg.reads)) addCall('read', read)
  for (const action of Object.values(pkg.actions)) addCall('action', action)
  for (const workflow of Object.values(pkg.workflows)) {
    walkSteps(workflow, (step) => {
      if (step.kind === 'code') add({ connection: step.connection, name: step.function, version: step.version, kind: 'read', outputSchema: step.output as unknown as JsonObject })
    })
  }
  return [...found.values()]
}
