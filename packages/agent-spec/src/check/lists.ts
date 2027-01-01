/** The short form of lists (docs/agents/short-lists.md): only an answer with a list of objects gets shorter by it. */
import { type Agent, filePath } from '../schema/index.ts'
import { holdsRows } from '../short-table/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

export function checkLists(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents) as Agent[]) {
    const { answer } = agent.lists ?? {}
    if (answer === undefined || answer === 'json' || (!agent.chat && holdsRows(agent.output))) continue
    add({
      code: 'NO_LIST_IN_ANSWER', file: filePath('agents', agent.id), path: ['lists', 'answer'],
      message: agent.chat ? `The agent "${agent.id}" answers people in words, and "lists.answer" says how a list stands in its answer.` : `The answer of the agent "${agent.id}" has no list of objects, and "lists.answer" says how one stands in it.`,
      fix: `Take "answer" out ${HERE}.`,
    })
  }
}
