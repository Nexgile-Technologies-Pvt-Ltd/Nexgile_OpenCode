/**
 * Re-export all types from @nexgile/core
 */

// Workspace and config types
export type {
  WorkspaceInfo,
  Workspace,
  CloudWorkspaceTarget,
  McpAuthType,
  AuthType,
  OAuthCredentials,
  StoredConfig,
} from './workspace.ts';

export type { ContextUsageSnapshot } from './context-usage.ts';

// Session types
export type {
  Session,
  StoredSession,
  SessionMetadata,
  SessionStatus,
} from './session.ts';

// Message types
export type {
  MessageRole,
  ToolStatus,
  ToolDisplayMeta,
  AttachmentType,
  MessageAttachment,
  StoredAttachment,
  ContentBadge,
  AnnotationAuthor,
  AnnotationBody,
  AnnotationIntent,
  AnnotationStatus,
  AnnotationBlockType,
  AnnotationSelector,
  AnnotationTarget,
  AnnotationV1,
  Message,
  MessageIntent,
  MessageUnderRules,
  MessageReaction,
  MessageReactionAuthor,
  MessageAuthor,
  MessageOutside,
  MessageReplyRef,
  StoredMessage,
  StepRecord,
  TurnModelRoute,
  TurnModelTier,
  TokenUsage,
  AgentEventUsage,
  RecoveryAction,
  ErrorCode,
  TypedError,
  PermissionFileChange,
  PermissionRequest,
  PermissionArgument,
  PermissionRisk,
  AgentEvent,
  HookConfirmChoice,
  HookConfirmState,
  SkillProposalCard,
  GitAccountCard,
  SourceSignInCard,
  SkillCommandsRan,
  BudgetEndNotice,
  BudgetWait,
  ChatMoveMark,
  // Auth-related types
  CredentialInputMode,
  AuthRequestType,
  AuthStatus,
} from './message.ts';
export { generateMessageId, withoutRetractedMessages } from './message.ts';

// Message persistence mappers
export { messageToStored, senderNoticeText, storedToMessage } from './message-mapper.ts';

// Server types (headless operations)
export type {
  ServerStatus,
  ServerHealth,
  SessionProcessingStatus,
  ActiveSessionInfo,
} from './server.ts';

// Page types (workspace-scoped mini dashboards)
export type {
  PageKind,
  PageScriptRuntime,
  PageRefreshSpec,
  PageRefreshStatus,
  PageSeriesPoint,
  PageDataSnapshot,
  PageActionHttpMethod,
  PageActionDescriptor,
  PageActionGrant,
  PageRenderLease,
  PageActionInvocation,
  PageActionRequest,
  PageActionResult,
  PageShareInfo,
  PageClaudeArtifactInfo,
  PageThumbnailInfo,
  PageConfig,
} from './page.ts';


// Artifact types (ART-07: typed, versioned artifacts)
export type {
  ArtifactType,
  ArtifactPlace,
  ArtifactAuthor,
  ArtifactProvenance,
  ArtifactOwner,
  ArtifactVersion,
  ArtifactVersionCheck,
  ArtifactLintFinding,
  ArtifactRenderCheck,
  ArtifactRenderPicture,
  ArtifactConfig,
  ArtifactVersionContent,
  ArtifactChangeKind,
  ArtifactChangedEvent,
  ArtifactListFilters,
  ArtifactCreateRequest,
  ArtifactUpdateRequest,
  ArtifactVersionResult,
  ArtifactDraft,
  ArtifactDraftState,
  ArtifactDraftMerge,
  ArtifactToolRef,
  ArtifactSavedFrom,
  ArtifactSharedFrom,
  ArtifactClaudePublication,
  ArtifactImportResult,
  ArtifactShareRequest,
  ArtifactShareResult,
  ArtifactSaveFromChatRequest,
  ArtifactSaveFromChatResult,
  ArtifactCapability,
  ArtifactCapabilityGrant,
  ArtifactAiCall,
  ArtifactAiUsage,
  ArtifactComment,
  ArtifactCommentRect,
  ArtifactCommentSend,
  ArtifactCommentTarget,
  ArtifactShownPart,
} from './artifact.ts';
export { ARTIFACT_TYPES, ARTIFACT_LIMITS, ARTIFACT_DRAFT_INTERVAL_MS, ARTIFACT_TOOL_NAMES, ARTIFACT_CAPABILITIES, isArtifactType, isArtifactCapability } from './artifact.ts';
