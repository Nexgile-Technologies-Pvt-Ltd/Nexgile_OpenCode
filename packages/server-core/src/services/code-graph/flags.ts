/** Where one repository reads feature flags (DBR-5, `@nexgile/protocol`'s code-flags.ts), for people and the agent. */
import type { FlagReads } from '@nexgile/code-graph'
import type { CodeFlagsAnswer, CodeFlagsRequest } from '@nexgile/shared/protocol'
import type { CodeGraphAccess } from './answers.ts'
import { askForData } from './uses.ts'

export async function answerCodeFlags(access: CodeGraphAccess, { request, folder, workspaceRootPath }: { request: CodeFlagsRequest; folder: string; workspaceRootPath: string }): Promise<CodeFlagsAnswer> {
  const answer = await askForData<FlagReads>(access, 'flags', { names: request.names }, { repository: request.repository, folder, workspaceRootPath })
  if (answer.state !== 'answered') return answer
  const { flags, unknown, unknownTotal, unresolved, unresolvedTotal, readers, cut } = answer.found
  return { state: 'answered', graph: answer.graph, flags, unknown, unknownTotal, unresolved, unresolvedTotal, readers, cut }
}
