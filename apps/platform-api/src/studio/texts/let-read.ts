/**
 * Lets agents read a skill (#1771): its name goes to the end of `skills` in their files, or with `always` (LIB-3) to the end of `always_read`, and
 * out of `skills`. Comments stay. An agent that may call no tool (`max_tool_calls: 0`) could never open it, so it may do that from now on. Pure: it
 * can run on a thread (`../reading`).
 */
import { bytesOfDraft, bytesOfWords, valueOfFile, wordsOf } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { CALLS_FOR_SKILLS } from '@nexgile/agent-spec/skills'
import type { Texts } from '../reading/tasks.ts'

export interface LetReadTask {
  /** Files of agents. */
  files: Texts
  /** The name of the skill. */
  skill: string
  /** They read it at every call. Without it, they open it when they need it, and one that always reads it stays as it is. */
  always?: boolean
  /** It has files beside its text. An agent opens them with a call of a tool, also one that always reads the text. */
  hasFiles?: boolean
}
/**
 * `files`: those that are different now. `broken`: those in which nobody can say what is written, so nothing is written into them. `full`: those
 * of agents that always read as many texts as they can.
 */
export interface LetRead {
  files: Texts
  broken: string[]
  full: string[]
}

export function letRead({ files, skill, always = false, hasFiles = false }: LetReadTask): LetRead {
  const answer: LetRead = { files: [], broken: [], full: [] }
  for (const [path, content] of files) {
    const bytes = bytesOfWords(content)
    const value = valueOfFile(path, bytes) as Record<string, unknown> | null | undefined
    const agent = typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null
    const [skills, first] = agent ? [agent.skills ?? [], agent.always_read ?? []] : []
    if (!agent || !Array.isArray(skills) || !Array.isArray(first)) answer.broken.push(path)
    else if (first.includes(skill) || (!always && skills.includes(skill))) continue
    else if (always && first.length >= PACKAGE_LIMITS.alwaysRead) answer.full.push(path)
    else {
      const calls = (!always || hasFiles) && agent.max_tool_calls === 0 ? { max_tool_calls: CALLS_FOR_SKILLS } : {}
      answer.files.push([path, wordsOf(bytesOfDraft(path, { ...(always ? alwaysReads(agent, skills, first, skill) : { ...agent, skills: [...skills, skill] }), ...calls }, bytes))])
    }
  }
  return answer
}

function alwaysReads(agent: Record<string, unknown>, skills: readonly unknown[], first: readonly unknown[], skill: string): Record<string, unknown> {
  const next: Record<string, unknown> = { ...agent, always_read: [...first, skill] }
  if (!skills.includes(skill)) return next
  const { skills: _, ...without } = next
  const left = skills.filter((one) => one !== skill)
  // a list with nothing in it says nothing
  return left.length === 0 ? without : { ...next, skills: left }
}
