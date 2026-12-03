/**
 * The tools of the Specs MCP server (HND-01 step 4). `registerSpecsMcpTools` registers every module of
 * `SPECS_MCP_TOOL_MODULES` that the client's allow-list keeps (client-tools.ts), then answers `tools/call` through them
 * (tools/define.ts). SAG-02 added its two read tools (`search_knowledge`, `read_knowledge_file`); SAG-05 adds its tool
 * modules to the array in its own pull request, and their names and schemas to `SPECS_MCP_TOOLS`
 * (`@nexgile/platform-client/mcp-tools`).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { allowedToolsOf } from '../client-tools.ts'
import { addCommentTool } from './add-comment.ts'
import { installToolCalls, type McpToolContext, type McpToolDeps, type SpecsMcpToolModule } from './define.ts'
import { getWorkItemTool } from './get-work-item.ts'
import { linkPullRequestTool } from './link-pull-request.ts'
import { listProjectsTool } from './list-projects.ts'
import { listSpecDocumentsTool } from './list-spec-documents.ts'
import { listWorkItemsTool } from './list-work-items.ts'
import { readKnowledgeFileTool } from './read-knowledge-file.ts'
import { readSpecDocumentTool } from './read-spec-document.ts'
import { searchKnowledgeTool } from './search-knowledge.ts'
import { suggestSpecChangeTool } from './suggest-spec-change.ts'
import { updateWorkItemStatusTool } from './update-work-item-status.ts'
import { whoamiTool } from './whoami.ts'

/** The ten tools of step 4 and SAG-02's two knowledge tools, in the order `tools/list` names them. */
export const SPECS_MCP_TOOL_MODULES: readonly SpecsMcpToolModule[] = [
  whoamiTool,
  listProjectsTool,
  listWorkItemsTool,
  getWorkItemTool,
  listSpecDocumentsTool,
  readSpecDocumentTool,
  searchKnowledgeTool,
  readKnowledgeFileTool,
  updateWorkItemStatusTool,
  linkPullRequestTool,
  addCommentTool,
  suggestSpecChangeTool,
]

export function registerSpecsMcpTools(server: McpServer, deps: McpToolDeps, ctx: McpToolContext, modules: readonly SpecsMcpToolModule[] = SPECS_MCP_TOOL_MODULES): void {
  const allowed = allowedToolsOf(ctx.principal.clientId)
  for (const m of modules) if (allowed === null || allowed.includes(m.name)) m.register(server, deps, ctx)
  installToolCalls(
    server,
    modules.map((m) => m.name),
    ctx,
  )
}
