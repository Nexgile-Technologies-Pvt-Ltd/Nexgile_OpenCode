/**
 * Looks at what the approved entries of a package rest on, and stops the use of what is not true any more: the tools of MCP servers
 * (docs/agents/mcp.md), and databases, services and documents (docs/agents/map-watch.md).
 */
export { confirmEntry, type Confirmation, type EntryAnswer } from './confirm.ts'
export { reasonOfFinding } from './words.ts'
export { SourceWatch, type DatabaseAnswer, type MapWatchSettings, type RoundResult, type ServiceAnswer, type SourceWatchDeps } from './sources.ts'
export { confirmTool, ToolWatch, toolUsesOf, type ConfirmAnswer, type SeenTool, type ToolLook, type ToolUse, type ToolWatchDeps } from './tools.ts'
