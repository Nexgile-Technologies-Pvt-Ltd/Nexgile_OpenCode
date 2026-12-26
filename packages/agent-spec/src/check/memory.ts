/** What agents remember: whose memory it is has to be known in every case (docs/agents/memory.md). */
import { filePath, type Agent, type ObjectData } from '../schema/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** Why this input cannot say whose memory it is, or null. */
function problemWith(input: ObjectData | undefined, field: string): string | null {
  const shape = input && Object.hasOwn(input.properties, field) ? input.properties[field]! : undefined
  if (!shape) return `has no field "${field}"`
  if (!(shape.type === 'integer' || (shape.type === 'string' && shape.format !== 'file'))) return `has a field "${field}", which is neither a text nor a whole number`
  if (shape.nullable || !input!.required?.includes(field)) return `does not always have a value in "${field}"`
  return null
}

export function checkMemory(known: Known, add: Add): void {
  const agents = Object.values(known.pkg.agents)
  for (const agent of agents) {
    const field = agent.memory?.about
    if (field === undefined) continue
    const file = filePath('agents', agent.id)
    const problem = problemWith(agent.input, field)
    if (problem !== null) {
      add({
        code: 'MEMORY_WITHOUT_SUBJECT', file, path: ['memory', 'about'],
        message: `The input of the agent "${agent.id}" ${problem}, and its memory is about it.`,
        fix: `Name a text or a whole number of "input" ${HERE}, and write it into "required" of the input. Or take "about" out: then all cases share one memory.`,
      })
      continue
    }
    // the input of a helper comes from the model that asks it, and a model never says whose memory it is
    for (const lead of agents) checkLead(lead, agent, field, add)
  }
  for (const test of Object.values(known.pkg.tests)) {
    test.memory?.forEach(({ agent: id, about }, index) => {
      const agent = known.agent(id)
      if (!agent) return
      const isAbout = agent.memory?.about !== undefined
      if (agent.memory && isAbout === (about !== undefined)) return
      add({
        code: 'MEMORY_WITHOUT_SUBJECT', file: filePath('tests', test.id), path: ['memory', index],
        message: !agent.memory ? `The agent "${id}" has no memory, and the test says what it remembers.` : isAbout ? `The memory of "${id}" is about "${agent.memory.about}", and the test does not say about which one.` : `The agent "${id}" has one memory for all cases, and the test names one with "about".`,
        fix: !agent.memory ? `Take this entry out ${HERE}, or add "memory" to ${filePath('agents', id)}.` : isAbout ? `Add "about" ${HERE}, with the value that "${agent.memory.about}" has in this test.` : `Take "about" out ${HERE}.`,
      })
    })
  }
}

function checkLead(lead: Agent, helper: Agent, field: string, add: Add): void {
  const index = lead.team?.helpers.findIndex(({ agent }) => agent === helper.id) ?? -1
  if (index < 0 || lead.id === helper.id) return
  const problem = problemWith(lead.input, field)
  if (problem === null) return
  add({
    code: 'MEMORY_WITHOUT_SUBJECT', file: filePath('agents', lead.id), path: ['team', 'helpers', index, 'agent'],
    message: `The memory of the helper "${helper.id}" is about "${field}", and the input of "${lead.id}" ${problem}. What a model hands over does not say whose memory it is.`,
    fix: `Add "${field}" to "input" and to its "required" in ${filePath('agents', lead.id)}, or take "about" out of the memory in ${filePath('agents', helper.id)}.`,
  })
}
