/**
 * The Specs agent's web channel (AGT-8), registered by the cloud runner only (`registerRunnerHandlers`; the desktop
 * never calls it). platform-api's `specs-agent` service is the only caller (the cloud table marks it
 * `callers: 'platform'`), for the Specs MCP tools `search_web` and `read_web_page` of an Ask the agent turn:
 *
 * - `specs:agentWebOpen` (workspaceId, `SpecAgentWebOpenRequest`) → `SpecAgentWebPage`: the reader opens the address
 *   (the cloud runner's `web-reader.ts`: a Chromium of its own through the gateway's `browse` listener), then this
 *   handler decides whether the page blocks the browser (`webPageBlock`: a captcha or challenge, 403, 429, a server
 *   error; for the results page any error) and cuts the answer to the limits (`fitSpecAgentWebPage`).
 *
 * The request is checked before anything opens: an http(s) address without a user name, password or fragment, and a
 * kind (`invalid_argument` otherwise, naming the field, never its value). Without a reader (the browser has no network
 * in this runner) every call answers `failed` with reason `no_browser`. A page is never logged: neither its address
 * beyond its host, nor its text.
 *
 * `workspaceId` is the runner's one local workspace (SAG-01's `runnerWorkspaceId`): it only has to exist.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import {
  checkSpecAgentWebOpenRequest,
  fitSpecAgentWebPage,
  SpecAgentWebRequestError,
  unopenedWebPage,
  webPageBlock,
  type SpecAgentWebOpenRequest,
  type SpecAgentWebPage,
} from '@nexgile/shared/specs/agent-web'
import type { RpcServer } from '@nexgile/server-core/transport'

export const HANDLED_CHANNELS = [RPC_CHANNELS.specs.AGENT_WEB_OPEN] as const

/** What opens a page for the Specs agent (the cloud runner's web reader). */
export interface SpecAgentWebReader {
  /** Opens the address; answers `ok` with the page as read, or why it was not opened. Never throws for a page. */
  open(request: SpecAgentWebOpenRequest): Promise<SpecAgentWebPage>
}

function checkWorkspace(workspaceId: unknown): void {
  if (typeof workspaceId !== 'string' || !getWorkspaceByNameOrId(workspaceId)) {
    throw new CodedError('HANDLER_ERROR', 'unknown_workspace: Workspace not found.', { reason: 'unknown_workspace' })
  }
}

/** The page as the reader answered it, judged and cut: `ok` becomes `blocked` when the page blocks the browser. */
export function judgeSpecAgentWebPage(page: SpecAgentWebPage, request: SpecAgentWebOpenRequest): SpecAgentWebPage {
  const fitted = fitSpecAgentWebPage(page)
  if (fitted.outcome !== 'ok') return { ...fitted, title: '', text: '', truncated: false, links: [] }
  const block = webPageBlock(fitted, request.kind)
  if (block) return { ...unopenedWebPage(fitted.url, 'blocked', block, fitted.status) }
  return fitted
}

export function registerSpecAgentWebHandlers(server: RpcServer, reader: SpecAgentWebReader | null): void {
  server.handle(RPC_CHANNELS.specs.AGENT_WEB_OPEN, async (_ctx, workspaceId: unknown, raw: unknown): Promise<SpecAgentWebPage> => {
    checkWorkspace(workspaceId)
    let request: SpecAgentWebOpenRequest
    try {
      request = checkSpecAgentWebOpenRequest(raw)
    } catch (error) {
      if (error instanceof SpecAgentWebRequestError) throw new CodedError('HANDLER_ERROR', `invalid_argument: ${error.message}`, { reason: 'invalid_argument' })
      throw error
    }
    if (!reader) return unopenedWebPage(request.url, 'failed', 'no_browser')
    let page: SpecAgentWebPage
    try {
      page = await reader.open(request)
    } catch {
      page = unopenedWebPage(request.url, 'failed', 'network')
    }
    return judgeSpecAgentWebPage(page, request)
  })
}
