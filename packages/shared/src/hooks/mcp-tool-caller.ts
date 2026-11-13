/**
 * The host side of mcp_tool hooks (MSH-13): a tool of a source connected in this session, called
 * through the session's MCP pool. The hook reads the tool's own answer (`answerOnly`): the text of
 * its content blocks, its structured content when it has no content, and an empty string when it
 * said nothing, which means "no objection" like an empty stdout from a command hook.
 */
import type { McpClientPool } from '../mcp/mcp-pool.ts';
import { proxyToolName } from '../mcp/proxy-tool-name.ts';
import type { HookMcpToolCaller } from './network-actions.ts';

export function createPoolMcpToolCaller(getPool: () => McpClientPool | undefined): HookMcpToolCaller {
  return async ({ server, tool, arguments: args, signal }) => {
    const pool = getPool();
    if (!pool) throw new Error('this session has no MCP servers');
    if (!pool.isConnected(server)) {
      const connected = pool.getConnectedSlugs();
      throw new Error(`the source "${server}" is not enabled in this session${connected.length ? ` (enabled: ${connected.join(', ')})` : ''}`);
    }
    const result = await pool.callTool(proxyToolName(server, tool), args, { signal, answerOnly: true });
    return { text: result.content, isError: result.isError };
  };
}
