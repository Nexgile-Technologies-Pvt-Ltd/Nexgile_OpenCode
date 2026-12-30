/** What the agents of a package have that a judge can look at (EVA-1): tools, a search in documents or on web pages, somebody to talk with, a way to a person. */
import { type Agent, type AgentPackage, type Read, useOf } from '../schema/index.ts'
import type { JudgeNeeds } from './ready.ts'

type Parts = Pick<AgentPackage, 'reads'>

/** Whether a read looks for passages: in documents, in what was taken out of them, or on web pages. */
export const isSearchRead = (read: Pick<Read, 'call' | 'use'>): boolean => useOf(read) !== null && !('resource' in read.call)

/** All tools of these agents, as the package names them: "read:get-invoice". */
const toolsOf = (agents: readonly Agent[]): string[] => agents.flatMap(({ tools, team }) => [...tools, ...(team?.tools ?? [])])

/** Whether there is something to judge for a judge that needs this. A conversation of a single message has no earlier one: whoever knows the messages says that. */
export function hasFor(needs: JudgeNeeds, agents: readonly Agent[], { reads }: Parts): boolean {
  const tools = toolsOf(agents)
  const readOf = (tool: string) => (tool.startsWith('read:') ? reads[tool.slice('read:'.length)] : undefined)
  switch (needs) {
    // skills, a memory, calculating and files that an agent writes are tools too, and nobody named them there
    case 'tools': return tools.length > 0 || agents.some(({ team, skills = [], memory, calculate, write_files: files }) => team !== undefined || skills.length > 0 || memory !== undefined || calculate !== undefined || files !== undefined)
    case 'search': return tools.some((tool) => { const read = readOf(tool); return read !== undefined && isSearchRead(read) })
    case 'talk': return agents.some(({ chat }) => chat !== undefined)
    // whoever talks with people can say who takes care of it, and an action can open a ticket or ask somebody
    case 'person': return agents.some(({ chat }) => chat !== undefined) || tools.some((tool) => tool.startsWith('action:'))
  }
}
