/**
 * AUT-7: asks a connected source for a goal's number, in the name of whoever set the goal.
 *
 * It goes the way of the sources of a chat: the person may use sources, the source is on for the workstream and no set of rules leaves it out, and where
 * people sign in to it themselves the person's own account asks. Of an MCP server only a tool that says itself that it only reads is called; of an
 * API only `GET`, whose tool is then the path.
 */
import { stillMay } from '@nexgile/shared/agent/person-rights'
import { sourceAllowedByRules } from '@nexgile/shared/agent/rule-checks'
import { McpClientPool } from '@nexgile/shared/mcp'
import { isProjectToolOn, type LoadedProject } from '@nexgile/shared/projects'
import { forWorkFrom, rulesOfWork, saidBy } from '@nexgile/shared/rule-sets/in-force'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { loadWorkspaceSources, type LoadedSource } from '@nexgile/shared/sources'
import type { Logger } from '../runtime'
import { createPagesMcpExecutor, type PagesMcpExecutorDeps } from '../pages/mcp-executor'
import { PAGE_SOURCE_AUTH_REQUIRED_PREFIX } from '../pages/source-gate'
import { NotMeasured, type AskSource } from './goal-measure'

const ASK_MS = 60_000

export interface GoalSourcesDeps {
  log: Logger
  pool?: (workspaceRootPath: string) => McpClientPool
  loadSources?: (workspaceRootPath: string) => LoadedSource[]
  buildServers?: PagesMcpExecutorDeps['buildServers']
}

/** The arguments of a tool as the person typed them. */
function inputOf(text: string): Record<string, unknown> {
  if (!text) return {}
  try {
    const input: unknown = JSON.parse(text)
    if (input && typeof input === 'object' && !Array.isArray(input)) return input as Record<string, unknown>
  } catch {
    // Said below
  }
  throw new NotMeasured('What the tool is given is no JSON object, such as {"query": "errors"}.')
}

export function goalSources({ log, pool: newPool = workspaceRootPath => new McpClientPool({ workspaceRootPath }), loadSources = loadWorkspaceSources, buildServers }: GoalSourcesDeps) {
  return ({ workspaceRootPath, config }: LoadedProject, personId: string | undefined): AskSource => async ({ source: name, tool, input }, signal) => {
    const from = personId ? [`person:${personId}`] : []
    const may = stillMay(personId, 'sources')
    if (may === 'no') noteRefusedWork({ by: 'right', what: 'sources', from })
    if (may !== 'yes') throw new NotMeasured('Whoever set this goal may not use connected sources here.')
    const source = loadSources(workspaceRootPath).find(one => one.config.slug === name)
    if (!source) throw new NotMeasured(`There is no source "${name}" in this workspace.`)
    if (!isProjectToolOn(config.tools, 'sources', name)) throw new NotMeasured(`The source ${source.config.name} is off for this workstream.`)
    if (!forWorkFrom(from, () => sourceAllowedByRules(undefined, workspaceRootPath, source))) {
      noteRefusedWork({ by: 'rules', what: 'sources', from })
      throw new NotMeasured(`The rules do not allow the source ${source.config.name}${saidBy(rulesOfWork(from), 'sources')}.`)
    }
    const isApi = source.config.type === 'api'
    const pool = newPool(workspaceRootPath)
    const ask = createPagesMcpExecutor({
      workspaceRootPath,
      pool,
      personPool: () => pool,
      log,
      loadSources: () => [source],
      ...(buildServers ? { buildServers } : {}),
      isApiCalled: true,
      mayCall: found => {
        if (!found) return `${source.config.name} has no tool "${tool}".`
        return isApi || found.annotations?.readOnlyHint === true ? null : `The tool "${tool}" of ${source.config.name} does not say that it only reads. A goal is measured with tools that change nothing.`
      },
    })
    const given = inputOf(input)
    try {
      const answer = await ask(
        isApi ? { sourceSlug: name, toolName: `api_${name}`, args: { path: tool, method: 'GET', params: given } } : { sourceSlug: name, toolName: tool, args: given },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]), ...(personId ? { by: personId } : {}) },
      )
      return String(answer)
    } catch (error) {
      signal.throwIfAborted()
      const why = error instanceof Error ? error.message : String(error)
      throw new NotMeasured(why.startsWith(PAGE_SOURCE_AUTH_REQUIRED_PREFIX) ? `${source.config.name} needs a new sign-in: Settings, Sources.` : why)
    } finally {
      await pool.disconnectAll().catch(() => {})
    }
  }
}
