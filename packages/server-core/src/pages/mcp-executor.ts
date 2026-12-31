/**
 * Pages MCP action executor.
 *
 * Backs PageActionBroker.executors.executeMcp for mcp-kind grants: resolves
 * the source fresh on every call (so credential updates and OAuth refreshes
 * are picked up), builds its server config through the SAME path sessions use
 * (../sources/build-servers.ts), connects it into a workspace-scoped
 * McpClientPool, and executes the tool. The broker has already validated the
 * lease, nonce, replay cache, and grant before this runs — and enforces the
 * per-action timeout by aborting `signal`.
 *
 * Thrown errors become `{ok: false, error}` action results in the page;
 * returned strings become `{ok: true, body}`.
 */

import {
  loadWorkspaceSources,
  isSourceUsable,
  isRefreshableSource,
  getSourceCredentialManager,
  TokenRefreshManager,
  type LoadedSource,
} from '@nexgile/shared/sources'
import { McpClientPool, proxyToolName } from '@nexgile/shared/mcp'
import { ownSignInRuleOf, ownSignInsFor } from '@nexgile/shared/sources/own-sign-ins'
import type { PageActionOptions } from '@nexgile/shared/pages'
import type { Logger } from '@nexgile/server-core/runtime'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { buildServersFromSources } from '../sources/build-servers'
import { assertPageSourceUsable, pageSignInNeeded, pageTurn } from './source-gate'

/** Cap on tool-result text returned to a page (mirrors the api-kind cap in rpc/pages.ts). */
export const MCP_ACTION_BODY_MAX_CHARS = 512 * 1024

/** A person's own connections are closed when they pressed nothing for so long. */
const PERSON_IDLE_MS = 10 * 60_000

export interface PagesMcpExecutorDeps {
  workspaceRootPath: string
  /** Workspace-scoped pool, shared across all pages of the workspace */
  pool: McpClientPool
  /** Another one, for the sources that one person signs in to themselves (CTL-7): their connections are never anybody else's. */
  personPool?: () => McpClientPool
  log: Logger
  /** Why this tool is not called with these arguments, or null (AUT-7: a goal is measured with tools that only read). */
  mayCall?: (tool: Pick<Tool, 'name' | 'annotations'> | undefined, args: Record<string, unknown>) => string | null
  /** The tool of an API source may be called too, and not the tools of MCP servers alone. */
  isApiCalled?: boolean
  /** Test seams — default to the real implementations */
  loadSources?: (workspaceRootPath: string) => LoadedSource[]
  buildServers?: typeof buildServersFromSources
  refreshManager?: Pick<TokenRefreshManager, 'ensureFreshToken'>
}

export function createPagesMcpExecutor(deps: PagesMcpExecutorDeps) {
  const loadSources = deps.loadSources ?? loadWorkspaceSources
  const buildServers = deps.buildServers ?? buildServersFromSources
  // One manager per workspace executor so refresh-failure cooldowns persist
  // across calls (the instance-scoped rate limit is the whole point).
  const refreshManager =
    deps.refreshManager ??
    new TokenRefreshManager(getSourceCredentialManager(), {
      log: msg => deps.log.debug(msg),
    })

  const people = new Map<string, { pool: McpClientPool; idle?: ReturnType<typeof setTimeout> }>()
  function poolOf(person: string): McpClientPool {
    const theirs = people.get(person) ?? { pool: deps.personPool?.() ?? new McpClientPool({ workspaceRootPath: deps.workspaceRootPath }) }
    people.set(person, theirs)
    clearTimeout(theirs.idle)
    theirs.idle = setTimeout(() => {
      people.delete(person)
      void theirs.pool.disconnectAll()
    }, PERSON_IDLE_MS)
    theirs.idle.unref?.()
    return theirs.pool
  }

  return async (
    invocation: { sourceSlug: string; toolName: string; args: Record<string, unknown> },
    options: PageActionOptions,
  ): Promise<unknown> => {
    const { sourceSlug, toolName, args } = invocation

    const sources = loadSources(deps.workspaceRootPath)
    const source = sources.find(s => s.config.slug === sourceSlug)
    if (!source) {
      throw new Error(`Source "${sourceSlug}" not found in this workspace`)
    }
    // Sessions heal expired-but-refreshable tokens in their own refresh
    // cycle; pages have none, so heal here before the build — otherwise an
    // expired OAuth token dead-ends as "not connectable: Token expired"
    // forever. A failed refresh marks the source needs_auth (disk +
    // in-memory), which the gate below turns into the stable auth error.
    const rule = ownSignInRuleOf(source)
    if (rule?.mode !== 'own' && isSourceUsable(source) && isRefreshableSource(source)) {
      await refreshManager.ensureFreshToken(source)
    }
    assertPageSourceUsable(source)

    // Fresh build per call: picks up rotated credentials; ensureConnected
    // below only reconnects when the config actually changed.
    const built = await buildServers([source], undefined, undefined, undefined, deps.log, pageTurn(options.by))
    const config = built.mcpServers[sourceSlug]
    const api = deps.isApiCalled ? built.apiServers[sourceSlug] : undefined
    if (!config && !api) {
      if (built.apiServers[sourceSlug]) {
        throw new Error(`Source "${sourceSlug}" is an API source — use an api-kind grant instead of mcp`)
      }
      const buildError = built.errors.find(e => e.sourceSlug === sourceSlug)
      if (rule && buildError) {
        const state = (await ownSignInsFor([rule], pageTurn(options.by))).get(rule.slug)?.state
        throw new Error(state === 'needed' || state === 'ended' ? pageSignInNeeded(rule) : buildError.error)
      }
      if (buildError) {
        // The build may have just marked the source needs_auth (e.g. an
        // expired token with no refresh path) — prefer the stable auth
        // error over generic connect prose so the page and the reconnect
        // banner tell one story.
        const fresh = loadSources(deps.workspaceRootPath).find(s => s.config.slug === sourceSlug)
        if (fresh) assertPageSourceUsable(fresh)
        throw new Error(`Source "${sourceSlug}" is not connectable: ${buildError.error}`)
      }
      throw new Error(`Source "${sourceSlug}" did not produce an MCP server config`)
    }

    const pool = rule ? poolOf(options.by ?? '') : deps.pool
    if (config) await pool.ensureConnected(sourceSlug, config)
    else if (api) {
      await pool.disconnect(sourceSlug)
      await pool.connectInProcess(sourceSlug, api.instance as never, api.key)
    }
    const refused = deps.mayCall?.(pool.getTools(sourceSlug).find(tool => tool.name === toolName), args)
    if (refused) throw new Error(refused)

    const result = await pool.callTool(proxyToolName(sourceSlug, toolName), args, {
      signal: options.signal,
    })
    if (result.isError) {
      throw new Error(result.content || `Tool ${toolName} on ${sourceSlug} failed`)
    }
    if (result.content.length > MCP_ACTION_BODY_MAX_CHARS) {
      const marker = `\n…[truncated — full result was ${result.content.length} chars]`
      return result.content.slice(0, MCP_ACTION_BODY_MAX_CHARS - marker.length) + marker
    }
    return result.content
  }
}
