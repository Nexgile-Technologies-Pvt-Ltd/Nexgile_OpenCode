/**
 * The Specs MCP source of a runner session: SAG-09's chats (`specs-chat-…`, spec-agent-chat.ts) and KB-1.2's agent
 * jobs (`specs-job-…`, spec-agent-jobs.ts) read a project through HND-01's `/mcp` with a short-lived `specs:read` token
 * of the person who asked.
 *
 * - `probeSpecsMcp`: an MCP `initialize` on the address with the token; any 2xx answer within the time is reachable.
 * - The organisation's list of allowed MCP servers (`allowedMcpServers`) is not about this source: while it has the
 *   address it was made with, the engine builds it whatever the list says (`setProductMcpServer`, #1298). Without
 *   that the Specs agent of an organisation that manages the list answered without any Specs tool.
 * - `makeSpecsMcpSource`: the source folder (`type: 'mcp'`, HTTP, `authType: 'bearer'`), a `permissions.json` whose
 *   `allowedMcpPatterns` are the caller's (the app scopes them to `mcp__<slug>__`): a chat's
 *   `SPEC_AGENT_CHAT_TOOL_PATTERNS` (the read tools and AGT-2's suggestions-only writes), a job's
 *   `SPEC_AGENT_READ_TOOL_PATTERNS` (the read tools alone); and the token as its `source_bearer` credential (never in
 *   the config file). A folder of that name left over is replaced.
 * - `removeSpecsMcpSource`: the credential, then the folder.
 * - `sweepSpecsMcpSources`: removes the folders of a prefix that no running turn uses (a runner that stopped while it
 *   held them).
 *
 * Nothing here logs the token or the address's answer.
 */
import { existsSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { deleteSource, getSourceCredentialManager, getSourcePath, loadSource, saveSourceConfig } from '@nexgile/shared/sources'
import type { FolderSourceConfig } from '@nexgile/shared/sources'
import { setProductMcpServer } from '@nexgile/shared/managed-settings/own-servers'

/** How long the MCP check may take. */
export const SPECS_MCP_PROBE_MS = 5_000

/** Whether the Specs MCP server answers `initialize` with the token (true: the tools can be used). */
export type McpProbe = (mcp: { url: string; token: string }, timeoutMs: number) => Promise<boolean>

/** `initialize` on the server's address with the token; any 2xx answer within `timeoutMs` is reachable. */
export const probeSpecsMcp: McpProbe = async (mcp, timeoutMs) => {
  try {
    const res = await fetch(mcp.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${mcp.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'nexgile-specs-agent', version: '1' } } }),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
    await res.body?.cancel().catch(() => {})
    return res.status >= 200 && res.status < 300
  } catch {
    return false
  }
}

export interface SpecsMcpSourceLog {
  warn(message: string): void
}

const errName = (err: unknown) => (err instanceof Error ? err.name : 'error')

/** The source's credential and folder. `tag` starts the log line of a credential that could not be removed. */
export async function removeSpecsMcpSource(root: string, slug: string, log: SpecsMcpSourceLog, tag: string): Promise<void> {
  // first: a folder of this name that outlives the removal is a source like every other one
  setProductMcpServer(root, slug, null)
  const source = loadSource(root, slug)
  if (source) {
    try {
      await getSourceCredentialManager().delete(source)
    } catch (err) {
      log.warn(`${tag}: source ${slug} credential not removed: ${errName(err)}`)
    }
  }
  deleteSource(root, slug)
}

/** Stores `token` as the source's bearer credential (a follow-up's token replaces the last one). */
export async function saveSpecsMcpToken(root: string, slug: string, token: string): Promise<void> {
  const source = loadSource(root, slug)
  if (!source) throw new Error('The Specs source is gone.')
  await getSourceCredentialManager().save(source, { value: token, tokenType: 'Bearer' })
}

export interface SpecsMcpSourceLook {
  /** Shown where the app lists a session's sources. */
  name: string
  icon: string
  /** The `allowedMcpPatterns` of Explore mode, beside the app's default ones (every tool named like a read). */
  patterns: readonly string[]
  /** The `blockedTools`: tools of the source the session may not call in any mode, whatever they are named. */
  blocked?: readonly string[]
}

/** The source: config, the caller's tool patterns, and the token. A source of that name left over is replaced. */
export async function makeSpecsMcpSource(
  root: string,
  slug: string,
  mcp: { url: string; token: string },
  look: SpecsMcpSourceLook,
  at: number,
  log: SpecsMcpSourceLog,
  tag: string,
): Promise<void> {
  if (existsSync(getSourcePath(root, slug))) await removeSpecsMcpSource(root, slug, log, tag)
  const config: FolderSourceConfig = {
    id: `${slug}_${at.toString(36)}`,
    name: look.name,
    slug,
    enabled: true,
    provider: 'nexgile-specs',
    type: 'mcp',
    mcp: { transport: 'http', url: mcp.url, authType: 'bearer' },
    // a chat's skills and prompt name these tools: they stay declared though they are over a tenth of a model's context
    mcpSettings: { alwaysLoad: true },
    isAuthenticated: true,
    icon: look.icon,
    createdAt: at,
    updatedAt: at,
  }
  saveSourceConfig(root, config)
  const permissions = { allowedMcpPatterns: [...look.patterns], ...(look.blocked?.length ? { blockedTools: [...look.blocked] } : {}) }
  writeFileSync(join(getSourcePath(root, slug), 'permissions.json'), `${JSON.stringify(permissions, null, 2)}\n`)
  await saveSpecsMcpToken(root, slug, mcp.token)
  // #1298: the organisation's list of allowed MCP servers is about the servers people add, not about this one
  setProductMcpServer(root, slug, mcp.url)
}

/**
 * Removes the source folders of the workspace whose name starts with `prefix` and that `inUse` does not claim. The
 * folder list is read at once, before the first removal; `inUse` is asked again for each, so a turn that started
 * meanwhile keeps its source.
 */
export async function sweepSpecsMcpSources(root: string, prefix: string, inUse: (slug: string) => boolean, log: SpecsMcpSourceLog, tag: string): Promise<void> {
  const dir = join(root, 'sources')
  if (!existsSync(dir)) return
  let names: string[]
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(prefix)).map((e) => e.name)
  } catch (err) {
    log.warn(`${tag}: the sources folder could not be read: ${errName(err)}`)
    return
  }
  for (const name of names) {
    if (inUse(name)) continue
    await removeSpecsMcpSource(root, name, log, tag).catch((err) => log.warn(`${tag}: leftover source ${name} not removed: ${errName(err)}`))
  }
}
