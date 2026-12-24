import type { PermissionRequest as PermissionRequestType, CredentialRequest as CredentialRequestType } from '../../../../shared/types'
import { PermissionRequest } from './structured/PermissionRequest'
import { SupervisedReviewRequest } from './structured/SupervisedReviewRequest'
import { SkillCommandsRequest } from './structured/SkillCommandsRequest'
import { CredentialRequest } from './structured/CredentialRequest'
import { AdminApprovalRequest } from './structured/AdminApprovalRequest'
import { ElicitationRequest } from './structured/ElicitationRequest'
import { UserQuestionRequest } from './structured/UserQuestionRequest'
import type { McpElicitationRequest, UserQuestionRequest as UserQuestionRequestData } from '@nexgile/shared/protocol'
import type { AnswerSent } from '@/lib/request-answer'
import type { StructuredInputState, StructuredResponse } from './structured/types'

interface StructuredInputProps {
  state: StructuredInputState
  /** Answers false when the answer was not sent (`sendRequestAnswer`) */
  onResponse: (response: StructuredResponse) => AnswerSent
  /** When true, removes container styling (shadow, bg, rounded) - used when wrapped by InputContainer */
  unstyled?: boolean
  /** Stop the agent's turn (a computer-use prompt offers it, as the composer does). */
  onStop?: () => void
  /** False for a copy that is only measured, or a panel that is not focused: no keyboard shortcuts. */
  keyboardActive?: boolean
}

/**
 * StructuredInput - Router component for structured input UIs
 *
 * Routes to the appropriate component based on the input type:
 * - permission: PermissionRequest (bash command approval)
 * - credential: CredentialRequest (secure auth input)
 * - elicitation: ElicitationRequest (an MCP server asks for input, MCP-07)
 * - user_question: UserQuestionRequest (the agent asks: ask_followup_question / ask_questions)
 */
export function StructuredInput({ state, onResponse, unstyled = false, onStop, keyboardActive = true }: StructuredInputProps) {
  switch (state.type) {
    case 'permission':
      // Supervised mode (#35): the agent paused for a review of its file edits.
      if ((state.data as PermissionRequestType).type === 'supervised_review') {
        return (
          <SupervisedReviewRequest
            request={state.data as PermissionRequestType}
            onResponse={onResponse}
            unstyled={unstyled}
          />
        )
      }
      // A folder's skill or command asks to run its `!` commands (SKL-07)
      if ((state.data as PermissionRequestType).type === 'skill_commands') {
        return (
          <SkillCommandsRequest
            request={state.data as PermissionRequestType}
            onResponse={onResponse}
            unstyled={unstyled}
          />
        )
      }
      return (
        <PermissionRequest
          request={state.data as PermissionRequestType}
          onResponse={onResponse}
          unstyled={unstyled}
          onStop={onStop}
          keyboardActive={keyboardActive}
        />
      )
    case 'credential':
      return (
        <CredentialRequest
          request={state.data as CredentialRequestType}
          onResponse={onResponse}
          unstyled={unstyled}
        />
      )
    case 'admin_approval':
      return (
        <AdminApprovalRequest
          request={state.data as import('./structured/AdminApprovalRequest').AdminApprovalRequestData}
          onApprove={({ rememberForMinutes }) => onResponse({ type: 'admin_approval', approved: true, rememberForMinutes })}
          onCancel={() => onResponse({ type: 'admin_approval', approved: false })}
          unstyled={unstyled}
        />
      )
    case 'elicitation':
      return (
        <ElicitationRequest
          key={(state.data as McpElicitationRequest).requestId}
          request={state.data as McpElicitationRequest}
          onResponse={(answer) => onResponse({ type: 'elicitation', ...answer })}
          unstyled={unstyled}
        />
      )
    case 'user_question':
      return (
        <UserQuestionRequest
          key={(state.data as UserQuestionRequestData).requestId}
          request={state.data as UserQuestionRequestData}
          onResponse={(answer) => onResponse({ type: 'user_question', ...answer })}
          unstyled={unstyled}
        />
      )
    default:
      return null
  }
}
