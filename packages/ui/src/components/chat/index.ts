/**
 * Chat component exports for @nexgile/ui
 */

// Turn utilities (pure functions, no React)
export * from './turn-utils'
export * from './follow-up-helpers'
export { permissionToolName } from './turn/tool-display'
export { currentActivity, describeActivityNow, summarizeWorkLog, turnFileChanges, type TurnFileChange, type WorkLogSummary } from './turn/work-log-summary'

// Components
export { TurnCard, ResponseCard, SIZE_CONFIG, ActivityStatusIcon, type TurnCardProps, type ResponseCardProps, type ResponseReactionsSlot, type ActivityItem, type ActivityStatus, type ResponseContent, type TodoItem } from './TurnCard'
export { InlineExecution, mapToolEventToActivity, type InlineExecutionProps, type InlineExecutionStatus, type InlineActivityItem } from './InlineExecution'
export { TurnCardActionsMenu, type TurnCardActionsMenuProps } from './TurnCardActionsMenu'
export { SessionViewer, type SessionViewerProps, type SessionViewerMode } from './SessionViewer'
export { UserMessageBubble, UserMessageAction, USER_MESSAGE_ACTION, type UserMessageBubbleProps, type UserMessageActionProps, type UserMessageEdit } from './UserMessageBubble'
export { ChatReplyContext, ReplyButton, ReplyComposerBar, ReplyQuote, SelectionReply, useReplyAuthorLabel, type ChatReply, type ReplyComposerBarProps, type ReplyQuoteProps, type SelectionReplyProps } from './reply'
export { AnswerHandoffsContext, HANDOFF_CHARS, NextSteps, type AnswerHandoff } from './next-steps'
export { MessageTime, formatMessageTime, type MessageTimeProps } from './MessageTime'
export { SystemMessage, type SystemMessageProps, type SystemMessageType } from './SystemMessage'

// Attachment helpers
export { FileTypeIcon, getFileTypeLabel, type FileTypeIconProps } from './attachment-helpers'

// Accept plan dropdown (for plan cards)
export { AcceptPlanDropdown } from './AcceptPlanDropdown'
export { PlanExitChoices, type PlanExitChoice } from './PlanExitChoices'
export {
  uiPreviewFiles,
  uiPreviewName,
  isUiPreviewFile,
  isSessionUiPreview,
  SESSION_UI_PREVIEW_FILE_PATTERN,
  PROJECT_UI_PREVIEW_FILE_PATTERN,
  htmlPreviewFiles,
  HTML_FILE_PATTERN,
  HTML_PREVIEW_BUTTONS,
} from './ui-preview-files'
export type { HtmlPreviewFile } from './ui-preview-files'
export { turnOfficeFiles, officeFileKind, formatFileSize, OFFICE_FILE_PATTERN } from './office-files'
export { OfficeFileCards } from './OfficeFileCards'
