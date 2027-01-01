/**
 * The shapes of the Agent Client Protocol, version 1, as far as `nexgile acp` uses them. Field names are the protocol's
 * own. Only what the agent sends or reads is here; the client's own business is left out. See
 * https://agentclientprotocol.com/protocol/v1 and `docs/terminal/acp.md`.
 */

/** The one integer that a version-1 agent reports and echoes (the protocol bumps it only for a breaking change). */
export const ACP_PROTOCOL_VERSION = 1

// ---- content that a message or a step carries ----

export interface TextBlock { type: 'text'; text: string }
export interface ImageBlock { type: 'image'; data: string; mimeType: string; uri?: string }
export interface AudioBlock { type: 'audio'; data: string; mimeType: string }
export interface ResourceLinkBlock { type: 'resource_link'; name: string; uri: string; title?: string; description?: string; mimeType?: string; size?: number }
export interface EmbeddedResourceBlock {
  type: 'resource'
  resource: { uri: string; text: string; mimeType?: string } | { uri: string; blob: string; mimeType?: string }
}
export type ContentBlock = TextBlock | ImageBlock | AudioBlock | ResourceLinkBlock | EmbeddedResourceBlock

// ---- capabilities ----

export interface ClientCapabilities {
  fs?: { readTextFile?: boolean; writeTextFile?: boolean }
  terminal?: boolean
  auth?: { terminal?: boolean }
}

export interface AgentCapabilities {
  loadSession?: boolean
  promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean }
  mcpCapabilities?: { http?: boolean; sse?: boolean }
}

export interface AuthMethod { id: string; name: string; description?: string }

// ---- initialize ----

export interface InitializeParams {
  protocolVersion: number
  clientCapabilities?: ClientCapabilities
  clientInfo?: { name: string; title?: string; version?: string }
}
export interface InitializeResult {
  protocolVersion: number
  agentCapabilities: AgentCapabilities
  agentInfo: { name: string; title?: string; version: string }
  authMethods: AuthMethod[]
}

// ---- sessions ----

export interface McpServerStdio { name: string; command: string; args?: string[]; env?: Array<{ name: string; value: string }> }
export interface SessionNewParams { cwd: string; mcpServers?: McpServerStdio[] }
export interface SessionModeState { currentModeId: string; availableModes: Array<{ id: string; name: string; description?: string }> }
export interface SessionNewResult { sessionId: string; modes?: SessionModeState; configOptions?: ConfigOption[] }
export interface SessionLoadParams { sessionId: string; cwd: string; mcpServers?: McpServerStdio[] }
export interface SessionLoadResult { modes?: SessionModeState; configOptions?: ConfigOption[] }
export interface SessionPromptParams { sessionId: string; prompt: ContentBlock[] }
export interface SessionPromptResult { stopReason: StopReason }
export interface SessionCancelParams { sessionId: string }
export interface SessionSetModeParams { sessionId: string; modeId: string }
export interface SessionSetConfigOptionParams { sessionId: string; configId: string; value: string | boolean; type?: 'boolean' }

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'

// ---- config options (modes and models as the current API prefers) ----

export interface ConfigOptionChoice { value: string; name: string; description?: string }
export interface ConfigOption {
  id: string
  name: string
  description?: string
  category?: 'mode' | 'model' | 'model_config' | 'speed' | 'thought_level'
  type: 'select' | 'boolean'
  currentValue: string | boolean
  options?: ConfigOptionChoice[]
}

// ---- a step the agent takes (a tool call) ----

export type ToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other'
export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'
export interface ToolCallLocation { path: string; line?: number }
export type ToolCallContent =
  | { type: 'content'; content: ContentBlock }
  | { type: 'diff'; path: string; oldText: string | null; newText: string }
  | { type: 'terminal'; terminalId: string }
export interface ToolCall {
  toolCallId: string
  title: string
  name?: string
  kind?: ToolKind
  status?: ToolStatus
  content?: ToolCallContent[]
  locations?: ToolCallLocation[]
  rawInput?: unknown
}
export interface ToolCallUpdate {
  toolCallId: string
  title?: string
  name?: string
  kind?: ToolKind
  status?: ToolStatus
  content?: ToolCallContent[]
  locations?: ToolCallLocation[]
  rawInput?: unknown
}

// ---- session/update (agent -> client notification) ----

export interface PlanEntry { content: string; priority: 'high' | 'medium' | 'low'; status: 'pending' | 'in_progress' | 'completed' }
export interface AvailableCommand { name: string; description?: string; input?: { hint?: string } }

export type SessionUpdate =
  | { sessionUpdate: 'user_message_chunk'; messageId?: string; content: ContentBlock }
  | { sessionUpdate: 'agent_message_chunk'; messageId?: string; content: ContentBlock }
  | { sessionUpdate: 'agent_thought_chunk'; messageId?: string; content: ContentBlock }
  | ({ sessionUpdate: 'tool_call' } & ToolCall)
  | ({ sessionUpdate: 'tool_call_update' } & ToolCallUpdate)
  | { sessionUpdate: 'plan'; entries: PlanEntry[] }
  | { sessionUpdate: 'available_commands_update'; availableCommands: AvailableCommand[] }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }

export interface SessionNotification { sessionId: string; update: SessionUpdate }

// ---- session/request_permission (agent -> client request) ----

export type PermissionOptionKind = 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
export interface PermissionOption { optionId: string; name: string; kind: PermissionOptionKind }
export interface RequestPermissionParams { sessionId: string; toolCall: ToolCallUpdate; options: PermissionOption[] }
export type RequestPermissionResult = { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } }

// ---- the file system and terminals the client may offer ----

export interface FsReadTextFileParams { sessionId: string; path: string; line?: number; limit?: number }
export interface FsReadTextFileResult { content: string }
export interface FsWriteTextFileParams { sessionId: string; path: string; content: string }
