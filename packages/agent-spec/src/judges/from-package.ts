/** What the package says to and about the agents whose work is judged: what they are told, and which tools they have. */
import { isNoText } from '../files/bytes.ts'
import { type AgentPackage, isProgram, nameOfHelper, skillOfFile } from '../schema/index.ts'
import { isSearchRead } from './fits.ts'
import type { SeenTool } from './seen.ts'

/** What says how a tool is called and what it does. */
export type PartsOfPackage = Pick<AgentPackage, 'agents' | 'reads' | 'actions' | 'rules'>

const own = <T>(files: Readonly<Record<string, T>> | undefined, id: string): T | undefined => (files && Object.hasOwn(files, id) ? files[id] : undefined)

/** Characters of the files of one skill that a judge reads beside its text. */
const MOST_OF_FILES = 40_000

/** What else an agent can read in a skill (LIB-2): its notes, examples and tables. A program and a picture say nothing about how it is to answer. */
function textsOfSkill({ skillFiles }: AgentPackage, skill: string): string[] {
  let room = MOST_OF_FILES
  return Object.entries(skillFiles).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([id, content]) => {
    const { skill: of, path } = skillOfFile(id)
    if (of !== skill || isNoText(content) || isProgram(path)) return []
    if (content.length > room) return [`### ${path}\n(This file is left out here, because it is long.)`]
    room -= content.length
    return [`### ${path}\n${content}`]
  })
}

/** What these agents are told, in the words of the package. */
export function toldTo(pkg: AgentPackage, agents: readonly string[]): string {
  const parts = [...new Set(agents)].filter((id) => Object.hasOwn(pkg.agents, id)).map((id) => {
    const { title, role, instructions, skills = [], always_read: always = [] } = pkg.agents[id]!
    return [`# ${title}`, role, instructions, ...[...always, ...skills].flatMap((skill) => [`## ${skill}\n${pkg.skills[skill]?.body ?? ''}`, ...textsOfSkill(pkg, skill)])].map((part) => part.trim()).join('\n\n')
  })
  return parts.join('\n\n')
}

/** The tools that these agents have, each once, with what the package says about them. */
export function toolsOf(pkg: PartsOfPackage, agents: Iterable<string>): SeenTool[] {
  const found = new Map<string, SeenTool>()
  const add = (tool: SeenTool): void => void (found.has(tool.name) || found.set(tool.name, tool))
  const about = (one: { title?: string; description?: string | undefined } | undefined) => ({ ...(one?.title !== undefined && { title: one.title }), ...(one?.description !== undefined && { about: one.description }) })
  for (const id of new Set(agents)) {
    const agent = own(pkg.agents, id)
    if (!agent) continue
    for (const tool of [...agent.tools, ...(agent.team?.tools ?? [])]) {
      const [kind, name] = [tool.slice(0, tool.indexOf(':')), tool.slice(tool.indexOf(':') + 1)]
      const read = kind === 'read' ? own(pkg.reads, name) : undefined
      add({ name, kind: read && isSearchRead(read) ? 'search' : kind === 'read' || kind === 'action' || kind === 'rule' ? kind : 'other', ...about(read ?? (kind === 'action' ? own(pkg.actions, name) : kind === 'rule' ? own(pkg.rules, name) : undefined)) })
    }
    for (const helper of agent.team?.helpers ?? []) {
      const name = nameOfHelper(helper)
      const file = helper.package === undefined ? own(pkg.agents, name) : undefined
      add({ name, kind: 'other', ...(file && { title: file.title, about: file.role }) })
    }
    if (agent.memory) add({ name: 'memory', title: 'Its memory', kind: 'other' })
    if (agent.calculate) add({ name: 'calculate', title: 'Calculate with a program', kind: 'other' })
  }
  return [...found.values()]
}
