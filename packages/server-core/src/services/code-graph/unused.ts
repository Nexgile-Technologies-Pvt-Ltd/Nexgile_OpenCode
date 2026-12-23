/** Code of one repository that is probably never used (DBR-8, `@nexgile/protocol`'s code-unused.ts), for people and the agent. */
import type { UnusedCode } from '@nexgile/code-graph'
import type { CodeUnusedAnswer, CodeUnusedRequest } from '@nexgile/shared/protocol'
import type { CodeGraphAccess } from './answers.ts'
import { askForData } from './uses.ts'

export async function answerCodeUnused(access: CodeGraphAccess, { request, folder, workspaceRootPath }: { request: CodeUnusedRequest; folder: string; workspaceRootPath: string }): Promise<CodeUnusedAnswer> {
  const answer = await askForData<UnusedCode>(access, 'unused', {}, { repository: request.repository, folder, workspaceRootPath })
  if (answer.state !== 'answered') return answer
  const { found, foundTotal, named, namedTotal, startable, startableTotal, files, cut } = answer.found
  return { state: 'answered', graph: answer.graph, found, foundTotal, named, namedTotal, startable, startableTotal, files, cut }
}
