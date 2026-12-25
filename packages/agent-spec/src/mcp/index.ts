/**
 * What a tool of an MCP server is to a package: its definition, whether it can be used, and the digest that pins it.
 *
 * Whoever approves a tool and whoever calls it have to come to the same digest, so both take it from here. (docs/agents/mcp.md)
 */
export { MAX_TOOL_BYTES, readTool, toolDigest } from './tool.ts'
export type { HeaderParameter, PinnedTool, ReadTool, ToolDefinition } from './tool.ts'
