/** An agent that has something to call, and may call nothing (docs/agents/checks.md#no_tool_calls). */
import { filePath } from '../schema/index.ts'
import { CALLS_FOR_SKILLS, filesBeside } from '../skills/files.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

export function checkToolCalls(known: Known, add: Add): void {
  const { agents, skillFiles } = known.pkg
  for (const { id, max_tool_calls: calls, tools, skills = [], always_read: always = [], memory, calculate, write_files: files, team } of Object.values(agents)) {
    if (calls !== 0) continue
    const opened = [...skills, ...always.filter((name) => !skills.includes(name) && filesBeside(skillFiles, name).length > 0)]
    const names = [...opened, ...tools, ...(team?.helpers ?? []).map(({ agent }) => agent), ...(memory ? ['recall', 'remember'] : []), ...(calculate ? ['calculate'] : []), ...(files ? ['write-file'] : [])]
    if (names.length === 0) continue
    add({
      code: 'NO_TOOL_CALLS', file: filePath('agents', id), path: ['max_tool_calls'],
      message: `The agent "${id}" may call no tool in a step, and it needs a call for ${listed(names, 5)}. So it works without ${names.length === 1 ? 'it' : 'them'}.`,
      fix: `Write "max_tool_calls: ${CALLS_FOR_SKILLS}" ${HERE}, or as many calls as its work needs.`,
    })
  }
}
