/**
 * EAS-5: the words in the code of a project's repositories, for the tab "Code" of the search page. The platform's own index answers for the
 * repositories that it has (WIS-1), the machine of the project's agent for the others, as `search_code_all` asks it (RPO-5.2); a machine that
 * sleeps is not started for a search, and the page says so with a button that starts it (`specs.codeRepositories.read`).
 *
 * - Every project role may (`specs.project.view`), as each of them may ask the agent. Where the organisation limits the agent to what the
 *   person can open on the Git host (BRN-4), the others are left out before the machine is asked, and named.
 * - A word of the project's list of terms is looked for by the name in the code too (LNG-4).
 * - The words and what was found go into no log.
 */
import { SEARCH_EVERYWHERE_LIMITS, SPECS_SEARCH_LIMITS, type SearchCodePage } from '@nexgile/platform-client'
import { withCodeNames } from '@nexgile/spec-model/terms'
import { searchProjectCode, type ProjectCodeFound } from '../../../code-index/hosted/search/for-projects.ts'
import type { SearchedCode } from '../../../code-index/reading.ts'
import { workspaceState } from '../../../code-index/store.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { findMarks } from '../../../text-search/highlight.ts'
import { readQuestion } from '../../../text-search/words.ts'
import { projectRunnerFacts } from '../../agent-jobs/dispatcher.ts'
import { narrowFacts, personScopeCheck } from '../../agent-jobs/person-scope.ts'
import { accessWorkspace } from '../../code-repositories.ts'
import { connectedCode, onDemandFor, type ConnectedCode } from '../../code-uses/machine.ts'
import { filePage } from '../../repo-sync/host-pages.ts'
import { usableTerms } from '../../terms.ts'

const NOTHING = { items: [], notSearched: [] } satisfies Partial<SearchCodePage>
const MARKS_MAX = 200

/** What was found, as the page shows it. Pure. */
export function codePage(q: string, readable: readonly ConnectedCode[], hidden: readonly ConnectedCode[], found: SearchedCode & { machine?: ProjectCodeFound['machine'] }): SearchCodePage {
  const { marks } = readQuestion(q)
  const byId = new Map(readable.map((r) => [r.gitRepositoryId.toLowerCase(), r]))
  // A machine that sleeps or says nothing is one sentence with a button, not a failure of each repository
  const machine = found.machine?.state === 'asleep' || found.machine?.state === 'no_answer' ? { state: found.machine.state, ids: new Set(found.machine.repositoryIds) } : null
  const waiting = readable.filter((r) => machine?.ids.has(r.gitRepositoryId))
  const notSearched = [
    ...readable.flatMap((r) => {
      if (waiting.includes(r)) return []
      const state = found.repositories.get(r.gitRepositoryId.toLowerCase())?.state
      return state === 'searched' ? [] : [{ repository: r.fullName, why: state === 'reading' ? ('reading' as const) : ('failed' as const) }]
    }),
    ...hidden.map((r) => ({ repository: r.fullName, why: 'not_readable' as const })),
  ]
  return {
    state: found.words === 0 ? 'no_words' : 'searched',
    items: found.hits.slice(0, SEARCH_EVERYWHERE_LIMITS.code).flatMap((hit) => {
      const repository = byId.get(hit.repositoryId.toLowerCase())
      if (!repository) return []
      const { path, startLine, endLine, line, symbols } = hit
      const text = hit.text?.slice(0, SEARCH_EVERYWHERE_LIMITS.codeTextChars) ?? null
      const commit = found.repositories.get(hit.repositoryId.toLowerCase())?.commit ?? null
      return [{
        repository: repository.fullName, path, startLine, endLine, line, symbols, text, commit,
        marks: text === null ? [] : findMarks(text, marks).slice(0, MARKS_MAX),
        url: filePage({ provider: repository.provider, htmlUrl: repository.htmlUrl }, { path, commit, branch: repository.defaultBranch, from: line }, 3_000),
      }]
    }),
    notSearched: notSearched.slice(0, SEARCH_EVERYWHERE_LIMITS.codeNamed),
    ...(machine && waiting.length > 0 ? { machine: { state: machine.state, repositories: waiting.slice(0, SEARCH_EVERYWHERE_LIMITS.codeNamed).map((r) => r.fullName), count: waiting.length } } : {}),
  }
}

export async function searchCodeOf(deps: Pick<AppDeps, 'db' | 'git' | 'flags' | 'runnerCalls' | 'hostedCode'>, asked: { orgId: string; projectId: string; userId: string; q: string }): Promise<SearchCodePage> {
  const { orgId, projectId, userId } = asked
  // before the transaction: it may ask the Git host
  const scope = await personScopeCheck(deps)({ orgId, projectId, userId })
  const seen = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const connected = (await connectedCode(tx, projectId)).filter((r) => !r.removed)
      const facts = narrowFacts(await projectRunnerFacts(tx, projectId, onDemandFor(deps, orgId)), scope)
      const workspaceId = facts.accessKey ? await accessWorkspace(tx, projectId, facts.accessKey) : facts.workspaceId
      const ws = workspaceId ? await workspaceState(tx, workspaceId) : null
      const isRunning = ws?.state === 'running' && ws.desiredState === 'running'
      const terms = await usableTerms(tx, { flagEnabled: (key, who) => deps.flags.isEnabled(key, who) }, projectId, userId)
      return { connected, workspaceId: isRunning ? workspaceId : null, terms }
    },
    { userId, name: 'specs.search.code' },
  )
  const readable = scope ? seen.connected.filter((r) => scope.readable.has(r.gitRepositoryId.toLowerCase())) : seen.connected
  const hidden = seen.connected.filter((r) => !readable.includes(r))
  if (seen.connected.length === 0) return { state: 'no_repository', ...NOTHING }
  if (readable.length === 0) return codePage(asked.q, [], hidden, { words: 1, hits: [], repositories: new Map() })
  const { query } = withCodeNames(asked.q, seen.terms, SPECS_SEARCH_LIMITS.queryChars)
  try {
    // a runner knows sessions of chats and jobs alone: this one is no chat's, so it holds no repository open
    const found = await searchProjectCode(deps, { orgId, projectId, workspaceId: seen.workspaceId, userId, repositoryIds: readable.map((r) => r.gitRepositoryId), query, session: `chat:${userId}`, waitMs: 0 })
    if (found.machine.state === 'asleep' && found.repositories.size === 0) return { state: 'asleep', ...NOTHING }
    return codePage(query, readable, hidden, found)
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    // it still fetches the repositories, or it said nothing in time
    return { state: 'no_answer', ...NOTHING }
  }
}
