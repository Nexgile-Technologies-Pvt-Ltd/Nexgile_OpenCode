/**
 * @nexgile/ui - Shared React UI components for Craft Agent
 *
 * This package provides platform-agnostic UI components that work in both:
 * - Electron desktop app (full interactive mode)
 * - Web session viewer (read-only mode)
 *
 * Key components:
 * - SessionViewer: Read-only session transcript viewer (used by web viewer)
 * - TurnCard: Email-like display for assistant turns
 * - Markdown: Customizable markdown renderer with syntax highlighting
 *
 * Platform abstraction:
 * - PlatformProvider/usePlatform: Inject platform-specific actions
 */

// Motion presets (tokens.css mirror) + Motion setting provider
export * from './motion'

// Context
export { ImageContextMenu } from './components/overlay/ImageContextMenu'
export type { ImageContextAction, ImageContextSource } from './context/PlatformContext'

export {
  PlatformProvider,
  usePlatform,
  type PlatformActions,
  type PlatformProviderProps,
  ShikiThemeProvider,
  useShikiTheme,
  type ShikiThemeProviderProps,
} from './context'

// Chat components
export {
  SessionViewer,
  TurnCard,
  TurnCardActionsMenu,
  ResponseCard,
  UserMessageBubble,
  UserMessageAction,
  USER_MESSAGE_ACTION,
  // Reply to a message: the chat binds the context; the box shows the bar, a reply its quote
  ChatReplyContext,
  ReplyButton,
  ReplyComposerBar,
  ReplyQuote,
  SelectionReply,
  useReplyAuthorLabel,
  type ChatReply,
  type ReplyComposerBarProps,
  type ReplyQuoteProps,
  type SelectionReplyProps,
  MessageTime,
  formatMessageTime,
  SystemMessage,
  FileTypeIcon,
  getFileTypeLabel,
  asRecord,
  getAnnotationNoteText,
  getAnnotationFollowUpState,
  isAnnotationFollowUpSent,
  extractAnnotationSelectedText,
  normalizeFollowUpText,
  // Inline execution for EditPopover
  InlineExecution,
  mapToolEventToActivity,
  SIZE_CONFIG,
  ActivityStatusIcon,
  // The work log's words: the step summary and the live line's current action
  currentActivity,
  waitsAtComputer,
  permissionToolName,
  describeActivityNow,
  summarizeWorkLog,
  turnFileChanges,
  // UI Designer's previews (ART-04: in the session's folder, Save to folder copies one)
  isUiPreviewFile,
  isSessionUiPreview,
  htmlPreviewFiles,
  type HtmlPreviewFile,
  type TurnFileChange,
  type WorkLogSummary,
  type SessionViewerProps,
  type SessionViewerMode,
  type TurnCardProps,
  type TurnCardActionsMenuProps,
  type ResponseCardProps,
  type ResponseReactionsSlot,
  type UserMessageBubbleProps,
  type UserMessageActionProps,
  type UserMessageEdit,
  type SystemMessageProps,
  type SystemMessageType,
  type FileTypeIconProps,
  type ActivityItem,
  type ActivityStatus,
  type ResponseContent,
  type TodoItem,
  type InlineExecutionProps,
  type InlineExecutionStatus,
  type InlineActivityItem,
  // The ways on below the newest answer
  AnswerHandoffsContext,
  type AnswerHandoff,
  formatFileSize,
} from './components/chat'

// Markdown
export {
  Markdown,
  MemoizedMarkdown,
  MarkdownFileScope,
  MarkdownLinkScope,
  useMarkdownDirectory,
  useMarkdownLinks,
  resolveMarkdownFilePath,
  CodeBlock,
  InlineCode,
  TextWithCode,
  CollapsibleMarkdownProvider,
  useCollapsibleMarkdown,
  MarkdownDatatableBlock,
  MarkdownSpreadsheetBlock,
  MarkdownImageBlock,
  ImageCardStack,
  type MarkdownProps,
  type RenderMode,
  preserveUntouchedBlocks,
  type MarkdownDatatableBlockProps,
  type MarkdownSpreadsheetBlockProps,
  type MarkdownImageBlockProps,
  type ImageCardStackProps,
  type ImageCardStackItem,
  RunCommandProvider,
  useRunCommand,
  type RunCommandHandler,
  shellCommandFromBlock,
  consoleSnippetCommand,
  ChatSaveAsArtifactContext,
  MarkdownBlockSaveContext,
  type ChatSaveAsArtifact,
  type SaveBlockRequest,
  describeFileLinkClick,
  type FileLinkClick,
  type FileOpenHandler,
} from './components/markdown'

// UI primitives
export { PopupPortalContainer } from './components/popup-portal'
export {
  Spinner,
  StarSpinner,
  LoadingIndicator,
  SimpleDropdown,
  SimpleDropdownItem,
  PreviewHeader,
  PreviewHeaderBadge,
  PREVIEW_BADGE_VARIANTS,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuShortcut,
  leaveFocusWhereItIs,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubTrigger,
  StyledDropdownMenuSubContent,
  BrowserControls,
  BrowserEmptyStateCard,
  FilterableSelectPopover,
  Island,
  IslandContentView,
  IslandFollowUpContentView,
  useIslandNavigation,
  AnimatedCollapsibleContent,
  type SpinnerProps,
  type LoadingIndicatorProps,
  type SimpleDropdownProps,
  type SimpleDropdownItemProps,
  type PreviewHeaderProps,
  type PreviewHeaderBadgeProps,
  type PreviewBadgeVariant,
  type BrowserControlsProps,
  type BrowserEmptyStateCardProps,
  type BrowserEmptyPromptSample,
  type FilterableSelectPopoverProps,
  type FilterableSelectRenderState,
  type IslandProps,
  type IslandContentViewProps,
  type IslandTransitionConfig,
  type IslandActiveViewSize,
  type IslandMorphTarget,
  type IslandFollowUpContentViewProps,
  type IslandFollowUpMode,
  type IslandNavigation,
  type IslandDialogBehavior,
  type AnchorX,
  type AnchorY,
} from './components/ui'

// Tooltip
export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from './components/tooltip'

// Floating layers keep clear of the in-app browser's native page view
export {
  FloatingInsetsProvider,
  useCollisionPadding,
  insetsAvoiding,
  type FloatingInsets,
} from './components/floating-insets'

// Code viewer components
export {
  ShikiCodeViewer,
  ShikiDiffViewer,
  getDiffStats,
  UnifiedDiffViewer,
  getUnifiedDiffStats,
  DiffViewerControls,
  DiffSplitIcon,
  DiffUnifiedIcon,
  DiffBackgroundIcon,
  LANGUAGE_MAP,
  getLanguageFromPath,
  formatFilePath,
  truncateFilePath,
  type ShikiCodeViewerProps,
  type ShikiDiffViewerProps,
  type UnifiedDiffViewerProps,
  type DiffViewerControlsProps,
} from './components/code-viewer'

// Terminal components
export {
  TerminalOutput,
  parseAnsi,
  stripAnsi,
  isGrepContentOutput,
  parseGrepOutput,
  ANSI_COLORS,
  type TerminalOutputProps,
  type ToolType,
  type AnsiSpan,
  type GrepLine,
} from './components/terminal'

// Overlay components
export {
  // Base overlay components
  FullscreenOverlayBase,
  FullscreenOverlayBaseHeader,
  PreviewOverlay,
  ContentFrame,
  CopyButton,
  type FullscreenOverlayBaseProps,
  type FullscreenOverlayBaseHeaderProps,
  type OverlayTypeBadge,
  type PreviewOverlayProps,
  type ContentFrameProps,
  type BadgeVariant,
  type CopyButtonProps,
  // Specialized overlays
  CodePreviewOverlay,
  MultiDiffPreviewOverlay,
  TerminalPreviewOverlay,
  GenericOverlay,
  JSONPreviewOverlay,
  DataTableOverlay,
  DocumentFormattedMarkdownOverlay,
  ImagePreviewOverlay,
  PDFPreviewOverlay,
  detectLanguage,
  detectLanguageFromPath,
  type CodePreviewOverlayProps,
  type MultiDiffPreviewOverlayProps,
  type FileChange,
  type DiffViewerSettings,
  isTurnReviewUsable,
  fileHasPendingChanges,
  type TurnReview,
  type TurnReviewFile,
  type TurnReviewHunk,
  type TurnReviewAction,
  type TurnReviewControls,
  type AskAboutHunkRequest,
  type TerminalPreviewOverlayProps,
  type GenericOverlayProps,
  type JSONPreviewOverlayProps,
  type DataTableOverlayProps,
  type DocumentFormattedMarkdownOverlayProps,
  type ImagePreviewOverlayProps,
  type PDFPreviewOverlayProps,
  ActivityCardsOverlay,
  type ActivityCardsOverlayProps,
  HTMLPreviewOverlay,
  type HTMLPreviewOverlayProps,
  // WEB-09: an overlay's load error, with the too-large state
  useLoadErrorBanner,
  type FileTooLargeDetail,
} from './components/overlay'

// Rendered pages in a sandboxed frame: no-network policy and sandbox flags (ART-02 #235)
export { prepareHtmlPreview, htmlPreviewSandbox, HTML_PREVIEW_SCRIPTED_CSP, HTML_PREVIEW_ASSET_SCHEME, htmlPreviewCsp, htmlPreviewAssetBase } from './components/overlay/html-preview-frame'
// WEB-09: a preview's own files put inside the page, where the host cannot grant its folder (the web app)
export { inlinePreviewAssets, previewAssetBudget, type InlinedPreview, type PreviewAssetReader, type PreviewAssetSkip, type PreviewSkipReason } from './components/overlay/inline-preview-assets'
// WEB-13: the frame agent- and person-made documents are drawn in (srcdoc on the desktop, the frames origin in the web)
export { IsolatedFrame, isolatedFrameHost, setIsolatedFrameHost, type FrameProblem, type FrameProblemReport, type IsolatedFrameHost, type IsolatedFrameProps } from './components/frames'

// How a delivered file opens: rendered, previewed, or as today (ART-02 #235)
export { readableUrl } from './lib/readable-url'
export { classifyDeliverable, deliverableExtension, type DeliverableKind } from './lib/deliverable-classification'
export { aroundPassage, findPassage, markedPieces, namesPassages, withoutPassages, type TextPiece, type TextRange } from './lib/passage'

// File classification (for link interceptor)
export {
  classifyFile,
  type FilePreviewType,
  type FileClassification,
} from './lib/file-classification'
export { fileNameOfPath } from './lib/file-name'
export { sendsMessage, type SendMessageKey } from './lib/send-key'

// Utilities
export { cn } from './lib/utils'
export {
  openExternalUrl,
  type OpenExternalUrlResult,
} from './lib/open-external-url'
export {
  setDismissibleLayerBridge,
  getDismissibleLayerBridge,
  type DismissibleLayerBridge,
  type DismissibleLayerRegistration,
  type DismissibleLayerSnapshot,
  type DismissibleLayerType,
} from './lib/dismissible-layer-bridge'

// Layout constants and hooks
export {
  CHAT_LAYOUT,
  CHAT_CLASSES,
  OVERLAY_LAYOUT,
  useOverlayMode,
  type OverlayMode,
} from './lib/layout'

// Tool result parsers
export {
  parseReadResult,
  parseBashResult,
  parseGrepResult,
  parseGlobResult,
  extractOverlayData,
  extractOverlayCards,
  type ReadResult,
  type BashResult,
  type GrepResult,
  type GlobResult,
  type CodeOverlayData,
  type TerminalOverlayData,
  type GenericOverlayData,
  type JSONOverlayData,
  type DocumentOverlayData,
  type OverlayData,
  type OverlayCard,
} from './lib/tool-parsers'

// Turn utilities (pure functions)
export * from './components/chat/turn-utils'

// Icons
export {
  Icon_Folder,
  Icon_Home,
  Icon_Inbox,
  type IconProps,
} from './components/icons'

// Artifacts: document chrome, designed states, the scoped artifact theme (ART-12)
export * from './components/artifacts'
export * from './components/data-answer'
