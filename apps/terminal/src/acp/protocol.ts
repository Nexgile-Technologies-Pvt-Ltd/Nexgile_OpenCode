/**
 * What of the Agent Client Protocol, version 1, we say and hear, as types. The published schema is the truth; the tests check every message
 * against it (`test/support/acp/schema.json`). https://agentclientprotocol.com/protocol/v1/schema
 */
export const ACP_VERSION = 1

// ---- what a message holds ----

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string; uri?: string | null }
  | { type: 'audio'; data: string; mimeType: string }
  | { type: 'resource_link'; uri: string; name: string; title?: string | null; description?: string | null; mimeType?: string | null }
  | { type: 'resource'; resource: { uri: string; mimeType?: string | null; text?: string; blob?: string } }

// ---- the beginning ----

export interface ClientCapabilities {
  fs?: { readTextFile?: boolean; writeTextFile?: boolean } | null
  terminal?: boolean
  auth?: { terminal?: boolean } | null
  elicitation?: { form?: object | null; url?: object | null } | null
  session?: { notices?: object | null } | null
}

export interface AuthMethod { type?: 'terminal'; id: string; name: string; description?: string; args?: string[] }

export interface InitializeResult {
  protocolVersion: number
  agentCapabilities: {
    loadSession: boolean
    promptCapabilities: { image: boolean; audio: boolean; embeddedContext: boolean }
    mcpCapabilities: { http: boolean; sse: boolean }
    sessionCapabilities: { list: object; resume: object; close: object; title: object }
  }
  agentInfo: { name: string; title: string; version: string }
  authMethods: AuthMethod[]
}

// ---- a session and what can be chosen for it ----

export interface ModeState { currentModeId: string; availableModes: Array<{ id: string; name: string; description?: string }> }

export interface Choice { value: string; name: string; description?: string }
export interface ConfigOption {
  type: 'select'
  id: string
  name: string
  description?: string
  category: 'mode' | 'model' | 'thought_level'
  currentValue: string
  options: Choice[] | Array<{ group: string; name: string; options: Choice[] }>
}

export interface SessionState { modes: ModeState; configOptions: ConfigOption[] }

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'

// ---- a step of the agent ----

export type ToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other'
export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'
export type ToolContent =
  | { type: 'content'; content: ContentBlock }
  | { type: 'diff'; path: string; oldText: string | null; newText: string }
  | { type: 'terminal'; terminalId: string }

export interface ToolCallUpdate {
  toolCallId: string
  title?: string
  name?: string
  kind?: ToolKind
  status?: ToolStatus
  content?: ToolContent[]
  locations?: Array<{ path: string; line?: number }>
  rawInput?: unknown
}

// ---- what we tell on the way ----

export interface PlanEntry { content: string; priority: 'high' | 'medium' | 'low'; status: 'pending' | 'in_progress' | 'completed' }

export type TextUpdate = 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk'

export type SessionUpdate =
  | { sessionUpdate: TextUpdate; messageId: string; content: ContentBlock }
  | ({ sessionUpdate: 'tool_call'; title: string } & ToolCallUpdate)
  | ({ sessionUpdate: 'tool_call_update' } & ToolCallUpdate)
  | { sessionUpdate: 'plan'; entries: PlanEntry[] }
  | { sessionUpdate: 'available_commands_update'; availableCommands: Array<{ name: string; description: string; input?: { hint: string } }> }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: 'config_option_update'; configOptions: ConfigOption[] }
  | { sessionUpdate: 'session_info_update'; title: string; updatedAt?: string }
  | { sessionUpdate: 'usage_update'; used: number; size: number; cost?: { amount: number; currency: string } }
  | { sessionUpdate: 'notice'; severity: 'info' | 'warning' | 'error'; title: string }

// ---- what we ask the editor ----

export interface PermissionOption { optionId: string; name: string; kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' }
export interface PermissionAnswer { outcome?: { outcome?: string; optionId?: string } }
export interface ElicitationAnswer { action?: string; content?: Record<string, unknown> | null }
