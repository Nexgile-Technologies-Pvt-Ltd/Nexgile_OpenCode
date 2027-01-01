/** The process that `--report` names. */
import { processOf, type Process } from '@nexgile/agent-ontology/checks'
import type { BusinessMap } from '@nexgile/agent-ontology/entry'
import { startOf } from '@nexgile/agent-spec/cut'
import { valueOfFile, type PackageFiles } from '@nexgile/agent-spec/files'
import { AgentSchema, partOfPath, WorkflowSchema, type Agent, type PartName, type Workflow } from '@nexgile/agent-spec/schema'
import { CommandError, EXIT, wrongUse } from './exit.ts'

/** `refund`, a workflow of the package. Or `object/order`, once or several times: then nobody has built the process yet, and it is only about these. */
export function processesIn(words: readonly string[], files: PackageFiles, map: BusinessMap): Process[] {
  const objects = words.flatMap((word) => /^object\/([a-z0-9-]+)$/.exec(word)?.[1] ?? [])
  for (const id of objects) if (!map.entries.some(({ kind, content }) => kind === 'object' && content.id === id)) throw wrongUse(`There is no object/${id} in the package.`)
  const names = words.filter((word) => !word.startsWith('object/'))
  if (names.length === 0) return [{ title: objects.length === 1 ? 'The process with this object' : 'The process with these objects', objects, tools: [] }]

  const readAll = <T>(part: PartName, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): Record<string, T> =>
    Object.fromEntries([...files].flatMap(([path, bytes]) => {
      const place = partOfPath(path)
      if (place?.part !== part || place.id === undefined) return []
      const read = schema.safeParse(valueOfFile(path, bytes))
      return read.success ? [[place.id, read.data]] : []
    }))
  const workflows = readAll<Workflow>('workflows', WorkflowSchema)
  const agents = readAll<Agent>('agents', AgentSchema)
  for (const name of names) {
    if (Object.hasOwn(workflows, name)) continue
    if (files.has(`workflows/${name}.yaml`)) throw nobodyKnows(`The workflow "${name}"`)
    const all = Object.keys(workflows)
    throw wrongUse(`There is no workflow "${startOf(name, 80)}" in the package. ${all.length > 0 ? `There are: ${all.join(', ')}.` : 'For a process that nobody has built yet, name its objects: --report object/order.'}`)
  }
  const processes = names.map((name) => processOf(name, { workflows, agents }, map))
  for (const { unknown: [first] } of processes) if (first !== undefined) throw nobodyKnows(`The ${first}, which this process uses,`)
  return [...processes, ...(objects.length > 0 ? [{ title: 'The other objects', objects, tools: [] }] : [])]
}

const nobodyKnows = (what: string): CommandError => new CommandError(EXIT.problem, 'broken_workflow', `${what} is not there or has a mistake, so nobody knows what it needs. "nexgile-agents check" names it.`)
