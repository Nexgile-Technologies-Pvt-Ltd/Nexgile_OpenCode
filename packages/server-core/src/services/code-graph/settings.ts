/** Tables of one repository that look like settings (DBR-2, `@nexgile/protocol`'s code-settings.ts), for people and the agent. */
import type { SettingTables } from '@nexgile/code-graph'
import type { CodeSettingsAnswer, CodeSettingsRequest } from '@nexgile/shared/protocol'
import type { CodeGraphAccess } from './answers.ts'
import { askForData } from './uses.ts'

export async function answerCodeSettings(access: CodeGraphAccess, { request, folder, workspaceRootPath }: { request: CodeSettingsRequest; folder: string; workspaceRootPath: string }): Promise<CodeSettingsAnswer> {
  const answer = await askForData<SettingTables>(access, 'settings', {}, { repository: request.repository, folder, workspaceRootPath })
  if (answer.state !== 'answered') return answer
  const { tables, candidates, more } = answer.found
  return { state: 'answered', graph: answer.graph, tables, candidates, more }
}
