/** Lets agents read a skill (#1771): its name goes to the end of `skills` in their files, and comments stay. Pure: it can run on a thread (`../reading`). */
import { bytesOfDraft, valueOfFile } from '@nexgile/agent-spec/files'
import type { Texts } from '../reading/tasks.ts'

export interface LetReadTask {
  /** Files of agents. */
  files: Texts
  /** The name of the skill. */
  skill: string
}
/** `files`: those that are different now. `broken`: those in which nobody can say what is written, so nothing is written into them. */
export interface LetRead {
  files: Texts
  broken: string[]
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

export function letRead({ files, skill }: LetReadTask): LetRead {
  const answer: LetRead = { files: [], broken: [] }
  for (const [path, content] of files) {
    const bytes = encoder.encode(content)
    const agent = valueOfFile(path, bytes) as Record<string, unknown> | null | undefined
    const skills = typeof agent === 'object' && agent !== null && !Array.isArray(agent) ? (agent.skills ?? []) : null
    if (!Array.isArray(skills)) answer.broken.push(path)
    else if (!skills.includes(skill)) answer.files.push([path, decoder.decode(bytesOfDraft(path, { ...agent, skills: [...skills, skill] }, bytes))])
  }
  return answer
}
