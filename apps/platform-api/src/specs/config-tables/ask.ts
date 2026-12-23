/** DBR-2: asking the project's agent machine which tables of a repository look like settings, for a person and for an agent. */
import type { ConfigTableCandidates } from '@nexgile/platform-client'
import type { CodeSettingsRequest } from '@nexgile/shared/protocol'
import { callCodeIndex } from '../../code-index/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { codeUrl } from '../agent-chat/citations.ts'
import { machineOf, notAnswered, onDemandFor, type ConnectedCode } from '../code-uses/machine.ts'
import { candidatesAnswer } from './candidates.ts'
import { tablesOf } from './store.ts'

/** The runner answers within 1 s where there is no graph yet; from the graph of a large repository in a few seconds. */
const CANDIDATES_TIMEOUT_MS = 20_000

export type CandidatesDeps = Pick<AppDeps, 'db' | 'flags' | 'logger'> & Parameters<typeof callCodeIndex>[0]

/** `repo`: a repository that is connected to the project, and that the person may read. No transaction is open while the runner is asked. */
export async function askCandidates(deps: CandidatesDeps, of: { orgId: string; projectId: string; userId: string }, repo: ConnectedCode): Promise<ConfigTableCandidates> {
  const { orgId, projectId, userId } = of
  if (!deps.flags.isEnabled('cloud.code_graph', { orgId })) return { state: 'no_graph', reason: 'off' }
  const { machine, tables } = await deps.db.withOrg(orgId, async (tx) => ({ machine: await machineOf(tx, projectId, repo.gitRepositoryId, onDemandFor(deps, orgId)), tables: await tablesOf(tx, projectId) }), { userId, name: 'specs.config_tables.candidates' })
  if ('answer' in machine) return machine.answer
  const request: CodeSettingsRequest = { repository: repo.fullName }
  let raw: unknown
  try {
    raw = await callCodeIndex<unknown>(deps, { orgId, workspaceId: machine.workspaceId }, 'codeGraph:settingTables', [request], { timeoutMs: CANDIDATES_TIMEOUT_MS, actingFor: { userId } })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    return notAnswered(err)
  }
  const answer = candidatesAnswer(raw, { url: (file, line, commit) => codeUrl(repo, file, line, commit), tables })
  if (answer) return answer
  deps.logger.warn('The runner answered the tables of a repository in a form that does not read', { event: 'specs.config_tables.bad_answer', project_id: projectId })
  return { state: 'unavailable', reason: 'no_answer' }
}
