import type { PermissionRequest, CredentialRequest, CredentialResponse } from '../../../../../shared/types'
import type { AdminApprovalRequestData } from './AdminApprovalRequest'
import type { McpElicitationAnswer, McpElicitationRequest, UserQuestionAnswer, UserQuestionRequest } from '@nexgile/shared/protocol'

/**
 * Input mode determines which component is rendered in InputContainer
 */
export type InputMode = 'freeform' | 'structured'

/**
 * Types of structured input UIs
 */
export type StructuredInputType = 'permission' | 'credential' | 'admin_approval' | 'elicitation' | 'user_question'

/**
 * Union type for structured input data
 */
export type StructuredInputData =
  | { type: 'permission'; data: PermissionRequest }
  | { type: 'credential'; data: CredentialRequest }
  | { type: 'admin_approval'; data: AdminApprovalRequestData }
  | { type: 'elicitation'; data: McpElicitationRequest }
  | { type: 'user_question'; data: UserQuestionRequest }

/**
 * State for structured input
 */
export interface StructuredInputState {
  type: StructuredInputType
  data: PermissionRequest | CredentialRequest | AdminApprovalRequestData | McpElicitationRequest | UserQuestionRequest
}

/**
 * Response from permission request
 */
export interface PermissionResponse {
  type: 'permission'
  allowed: boolean
  alwaysAllow: boolean
  /** "Always Deny": deny and save the request's deny rule (issue #13) */
  alwaysDeny?: boolean
  /** "Yes, allow all edits during this session" / "Yes, and switch to auto mode" (Claude Code) */
  switchToMode?: 'accept-edits' | 'guarded'
}

/**
 * Response from admin approval request
 */
export interface AdminApprovalResponse {
  type: 'admin_approval'
  approved: boolean
  rememberForMinutes?: number
}

/**
 * Answer to an MCP server's request for input (MCP-07)
 */
export interface ElicitationResponse extends McpElicitationAnswer {
  type: 'elicitation'
}

/**
 * Answer to the agent's question (ask_followup_question / ask_questions)
 */
export type UserQuestionResponse = UserQuestionAnswer & { type: 'user_question' }

/**
 * Union type for all structured responses
 */
export type StructuredResponse = PermissionResponse | CredentialResponse | AdminApprovalResponse | ElicitationResponse | UserQuestionResponse

// Re-export CredentialResponse for convenience
export type { CredentialResponse }
