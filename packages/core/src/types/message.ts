/**
 * Message types for conversations
 */

import type { ContextUsageSnapshot } from './context-usage.ts';

/**
 * Message roles for display (runtime)
 */
export type MessageRole =
  | 'user'
  | 'assistant'
  | 'tool'
  | 'error'
  | 'status'
  | 'info'
  | 'warning'
  | 'plan'
  | 'auth-request';

/**
 * Credential input modes for different auth types
 */
export type CredentialInputMode =
  | 'bearer'       // Single token field (Bearer Token, API Key)
  | 'basic'        // Username + Password fields
  | 'header'       // API Key with custom header name
  | 'query'        // API Key for query parameter
  | 'multi-header'; // Multiple header fields

/**
 * Auth request types
 */
export type AuthRequestType =
  | 'credential'
  | 'oauth'
  | 'oauth-google'
  | 'oauth-slack'
  | 'oauth-microsoft';

/**
 * Auth request status
 */
export type AuthStatus = 'pending' | 'completed' | 'cancelled' | 'failed';

/**
 * Tool execution status
 */
export type ToolStatus = 'pending' | 'executing' | 'completed' | 'error' | 'backgrounded';

/**
 * Tool display metadata - embedded at storage time for viewer compatibility
 * Icons are base64-encoded to work in both Electron and web viewer
 */
export interface ToolDisplayMeta {
  /** Display name for the tool (e.g., "Commit", "Linear") */
  displayName: string;
  /** Base64-encoded icon as data URL (e.g., "data:image/png;base64,...") - 32x32px */
  iconDataUrl?: string;
  /** Description of what this tool does */
  description?: string;
  /** Category for grouping/styling */
  category?: 'skill' | 'source' | 'native' | 'mcp';
}

/**
 * Attachment type categories
 */
export type AttachmentType = 'image' | 'text' | 'pdf' | 'office' | 'audio' | 'unknown';

/**
 * Attachment preview for display in user messages (runtime, before storage)
 */
export interface MessageAttachment {
  type: AttachmentType;
  name: string;
  mimeType: string;
  size: number;
  base64?: string;  // For images - enables thumbnail rendering
}

/**
 * Content badge for inline display in user messages
 * Badges are self-contained with all display data (label, icon)
 */
export interface ContentBadge {
  /** Badge type - used for fallback icon if iconBase64 not available */
  type: 'source' | 'skill' | 'context' | 'command' | 'file' | 'folder' | 'spec' | 'steering';
  /** Display label (e.g., "Linear", "Commit") */
  label: string;
  /** Original text pattern (e.g., "@linear", "@commit") */
  rawText: string;
  /** Icon as data URL (e.g., "data:image/png;base64,...") - preserves mime type */
  iconDataUrl?: string;
  /** Start position in content string */
  start: number;
  /** End position in content string */
  end: number;
  /**
   * Collapsed label for context badges (e.g., "Edit: Permissions")
   * When set, the badge replaces the entire marked range with this label
   * and hides the original content
   */
  collapsedLabel?: string;
  /** Context badges: what its tooltip says after the label, such as why a context was not added */
  detail?: string;
  /**
   * File path for file badges - stores the full path for click handler
   * Used when the badge represents a clickable file reference
   */
  filePath?: string;
}

/**
 * Author metadata for annotations
 */
export interface AnnotationAuthor {
  id: string;
  name?: string;
  type?: 'user' | 'agent' | 'system';
}

/**
 * Annotation body payloads (extensible)
 */
export type AnnotationBody =
  | { type: 'highlight' }
  | { type: 'note'; text: string; format?: 'plain' | 'markdown' }
  | { type: 'tag'; value: string };

/**
 * Annotation intent (tight v1 semantics).
 */
export type AnnotationIntent = 'highlight' | 'comment' | 'question';

/**
 * Optional lifecycle status for annotation workflows.
 */
export type AnnotationStatus = 'pending' | 'acknowledged' | 'resolved' | 'dismissed';

/**
 * Block types for block selectors.
 */
export type AnnotationBlockType =
  | 'paragraph'
  | 'code'
  | 'latex'
  | 'mermaid'
  | 'datatable'
  | 'spreadsheet'
  | 'image-preview'
  | 'pdf-preview'
  | 'html-preview'
  | 'slides'
  | 'design'
  | 'dashboard'
  | 'data-answer';

/**
 * Selector union used to anchor an annotation target.
 * Multiple selectors can be stored for robust fallback resolution.
 */
export type AnnotationSelector =
  | {
      type: 'text-quote';
      exact: string;
      prefix?: string;
      suffix?: string;
    }
  | {
      type: 'text-position';
      start: number;
      end: number;
      textVersion?: string;
    }
  | {
      type: 'block';
      blockType: AnnotationBlockType;
      path: string;
      blockId?: string;
    }
  | {
      type: 'xywh';
      unit: 'pixel' | 'percent';
      x: number;
      y: number;
      w: number;
      h: number;
      page?: number;
      rotation?: number;
    }
  | {
      type: 'table-cell';
      rowKey: string | number;
      columnKey: string;
    };

/**
 * Annotation target definition.
 */
export interface AnnotationTarget {
  source: {
    sessionId: string;
    messageId: string;
  };
  selectors: AnnotationSelector[];
}

/**
 * Persisted annotation payload (schema-versioned for migration safety).
 */
export interface AnnotationV1 {
  id: string;
  schemaVersion: 1;
  createdAt: number;
  updatedAt?: number;
  createdBy?: AnnotationAuthor;
  deletedAt?: number;
  body: AnnotationBody[];
  target: AnnotationTarget;
  /** Optional workflow intent (tight v1 semantics). */
  intent?: AnnotationIntent;
  /** Optional lifecycle status. */
  status?: AnnotationStatus;
  /** Optional reference to the conversation/thread around this annotation. */
  threadRef?: {
    threadId?: string;
    sessionId?: string;
  };
  style?: {
    color?: 'yellow' | 'green' | 'blue' | 'pink' | string;
    opacity?: number;
  };
  meta?: Record<string, unknown>;
}

/**
 * Stored attachment metadata (persisted to disk, no base64)
 * Created when user sends a message with attachments
 */
export interface StoredAttachment {
  id: string;                    // Unique identifier
  type: AttachmentType;
  name: string;                  // Original filename
  mimeType: string;
  size: number;                  // Final size (after any resize)
  originalSize?: number;         // Original size before resize (if applicable)
  storedPath: string;            // Full path to copied file on disk: what a model is shown, where that is not the file itself
  originalPath?: string;         // The file as it was given, where storedPath holds a smaller copy or a picture of it
  inside?: string[];             // What is in it beside what storedPath shows: pictures of the further pages of a scan, the files attached to an email
  thumbnailPath?: string;        // Path to OS-generated thumbnail (images/PDFs/Office)
  thumbnailBase64?: string;      // Base64-encoded thumbnail PNG (for renderer display)
  markdownPath?: string;         // For Office files: converted markdown for Claude
  wasResized?: boolean;          // True if image was auto-resized for Claude API limits
  resizedBase64?: string;        // Base64 of resized image (only when wasResized=true, for Claude API)
  /** From `storeAttachment` alone: the message need not bring the bytes again, they are read from `storedPath` (`toSend` of the protocol). */
  holdsContent?: true;
}

/** What the organisation's rules for what goes to a model did with a message or with what a tool answered (CTL-13). */
export interface MessageUnderRules {
  /** `asks`: somebody is asked when its turn begins. `hid`: something in it has a sign now. `refused`: no model got it. */
  did: 'hid' | 'asks' | 'let_through' | 'refused';
  /** The names of the rules; none: nobody could look at it. */
  rules: string[];
  /** Whom to ask. */
  contact?: string;
}

/** How the app read a user message: a question (answer it) or a request to act. */
export type MessageIntent = 'question' | 'action';
/** Model size class the "Auto" model choice routes a turn to. */
export type TurnModelTier = 'fast' | 'balanced' | 'strong';

/**
 * Which model the "Auto" model choice ran a turn on. Set on the turn's user message (persisted),
 * so the transcript can show it next to each request.
 */
export interface TurnModelRoute {
  /** Model id the turn was sent to. */
  model: string;
  tier: TurnModelTier;
  /** decision: rated by the decision model; heuristic: local rules; single: the connection has one model. */
  source: 'decision' | 'heuristic' | 'single';
  /** Short tags for why (e.g. 'small-talk', 'agentic-request'). */
  reasons?: string[];
}

/**
 * Runtime message type (includes transient fields like isStreaming)
 */
/** An option of a hook's confirm question. */
export interface HookConfirmChoice {
  label: string;
  value: string;
}

/**
 * The card an Agent Stop hook with `confirm` shows after the turn (E7-5, KR-90):
 * its question and options, then what happened once the user answered.
 */
export interface HookConfirmState {
  /** The hook file it asks for. */
  hookId: string;
  scope: 'project' | 'global';
  hookName: string;
  actionType: 'shell' | 'agent';
  message: string;
  options: HookConfirmChoice[];
  /** pending: waiting for the user; running: the hook runs; done / failed: it ran; skipped: the user said no. */
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  choice?: HookConfirmChoice;
  /** One line on the result (exit code, output, or why it could not run). */
  result?: string;
  answeredAt?: number;
}

/**
 * Commits and pull requests stand in the name of the person who works (PRQ-6), and that person has no account that works at a
 * Git server: an `info` message with `gitAccount`, shown as a card that leads there. The chat goes on by itself then.
 */
export interface GitAccountCard {
  provider: 'github' | 'gitlab' | 'azure_devops' | 'bitbucket';
  /** The server's name: `github.com`, `dev.azure.com/contoso`. */
  server: string;
  needs: 'not_linked' | 'ended' | 'sso';
  /** Who has to link it; the name is empty when nobody said it. */
  person: MessageAuthor;
  /** Where they do. */
  url: string;
  status: 'waiting' | 'linked';
  /** A push of our bot waits for it: it pushes only what this person may push themselves (CTL-5). */
  isBots?: boolean;
}

/**
 * People sign in to a source with their own account (CTL-7), and the person whom the work is for has not, or has to again: an `info` message with
 * `sourceSignIn`, shown as a card. The chat goes on by itself once they did, or when they say that it goes on without.
 */
export interface SourceSignInCard {
  source: { id: string; slug: string; name: string };
  /** They signed in once, and the source does not take it any more. */
  isAgain: boolean;
  /** They type a key; else a page of the source opens. */
  isKey: boolean;
  /** Who has to; the name is empty when nobody said it. */
  person: MessageAuthor;
  /** Where they do, too. */
  url: string;
  /** Work that nobody waited for asked for it: a schedule, a run in the cloud. */
  isUnattended?: boolean;
  /** `over`: nobody signs in to this source themselves any more. */
  status: 'waiting' | 'signed_in' | 'without' | 'over';
}

/**
 * A skill suggested from the session's work (SKL-08): after a task, a new skill or a
 * change to one the task loaded, as a draft SKILL.md. Shown as a card (an `info`
 * message with `skillProposal`); nothing is written before the person's Save.
 */
export interface SkillProposalCard {
  id: string;
  kind: 'new' | 'update';
  /** The skill's name (its folder). */
  name: string;
  description: string;
  /** The whole SKILL.md Save writes. */
  draft: string;
  /** Where Save may write: a folder's skills, the workspace's, or the person's own. */
  saveTo: Array<'project' | 'workspace' | 'global'>;
  /** The working folder of the session it came from: "this folder" for Save. */
  folder?: string;
  /** For an update: the SKILL.md it changes, and its sha256 when the update was drafted. */
  target?: { path: string; scope: 'project' | 'workspace' | 'global'; sha256: string };
  createdAt: number;
  /** pending: waiting for the person; saved / dismissed / turnedOff: answered; failed: Save did not work (it can be tried again). */
  status: 'pending' | 'saved' | 'dismissed' | 'turnedOff' | 'failed';
  /** The SKILL.md Save wrote. */
  savedPath?: string;
  /** Why the last Save did not work, in the person's words. */
  error?: string;
}

/** A budget in money that is at its end (CTL-1, docs/cloud/budgets.md): what a chat says about it. */
export interface BudgetEndNotice {
  /** `group`: what the people of a group share (CTL-2). `goal`: what the goal of a workstream may spend in a week (AUT-7), which the workspace counts itself. */
  scope: 'organization' | 'person' | 'group' | 'goal';
  /** The name of that group, for the person whose work counts in it. */
  group?: string;
  /** The kind of work that the budget is for, or `all`. */
  work: string;
  period: 'day' | 'week' | 'month';
  /** Null of a budget of the organisation: what it spends is for those who may see it. */
  amountUsd: number | null;
  /** When the next period begins. */
  resetsAt: string;
  /** The organisation's time zone (IANA). */
  timeZone: string;
  /** Whose budget it is, or whose work counts in the group's; absent when nobody known asked. */
  person?: string;
  /** The turn was under way: its last step was finished. */
  isCut?: boolean;
  /** A model that costs nothing and that this workspace has: with it the work goes on now. */
  freeModel?: { connection: string; model: string; name: string };
}

/** A chat waits because a budget in money is used up. */
export interface BudgetWait {
  /** When the next day, week or month of the budget begins. */
  until: string;
  /** A turn was under way and stopped. */
  isCut?: boolean;
  /** The messages that no turn has read, in their order. */
  messages?: string[];
  /** The person said that it does not go on by itself. */
  isLeft?: boolean;
  /** Its project goes on with it, as with all its threads. */
  isOfThread?: boolean;
  /** What the app adds to one of the messages for the agent (`turnNote`). */
  notes?: Record<string, string>;
}

/**
 * CLI-5: a chat went from one computer to another one and goes on there. Both sides keep a mark: the one that it left (`out`)
 * and the one that it came to (`in`). Up to `lastMessageId` both have the same messages, with the same ids.
 */
export interface ChatMoveMark {
  /** The number of the move, the same on both sides. */
  id: string;
  way: 'out' | 'in';
  at: number;
  /** The other side. */
  other: {
    side: 'computer' | 'cloud';
    chatId?: string;
    /** The workspace and its organisation, as a person reads them. */
    name?: string;
    organization?: string;
    /** Where a browser opens the chat there. */
    address?: string;
    workspaceId?: string;
    orgSlug?: string;
  };
  /** The last message that both sides have; null for a chat without one. */
  lastMessageId: string | null;
  /** The folder it goes on in, and its branch. */
  folder?: string;
  branch?: string;
  /** CLI-6: it goes on in the folder that the person had already, and not in a copy of its own beside it. */
  inPlace?: true;
  /** CLI-6: this chat came back as one of its own, because the one here (its number) had gone on as well. Both stay. */
  beside?: string;
  /** The same, on the chat that had gone on here: what came is the chat with this number. This one did not move. */
  cameAs?: string;
  /** What the agent is told once, before its next answer. */
  note?: string;
}

/**
 * What a skill's or command's `!` commands did (SKL-07): the "Ran 2 commands for git-context"
 * row in the chat (an `info` message with `skillCommandsRan`), which opens to each command, its
 * exit code and its output.
 */
export interface SkillCommandsRan {
  of: 'skill' | 'command';
  /** The skill's name, or the command's (without `/`). */
  name: string;
  entries: Array<{
    command: string;
    /** What took its place in the text (its output, cut as the model saw it). */
    output?: string;
    /** Its exit code; `timeout` when it was stopped at the limit. */
    exitCode?: number | 'timeout';
    /** Set when it did not run, with why. */
    notRun?: string;
  }>;
}

/** Who added an emoji reaction to a message: the person, or the agent the chat runs. */
export type MessageReactionAuthor = 'person' | 'agent';

/**
 * One emoji reaction on a message (shown under it, like a messaging app). One per emoji and
 * author: a person toggles their own; the agent may add one to the person's message.
 */
export interface MessageReaction {
  /** One emoji (RGI sequence), skin tone included. */
  emoji: string;
  by: MessageReactionAuthor;
  /** Which person, where several share the workspace (the cloud); absent on the desktop, and for the agent. */
  person?: MessageAuthor;
  /** When it was added (ms). */
  at: number;
}

/** Who sent a user-role message that is not the person's (see `Message.sender`). */
export type MessageSender = 'github' | 'coordinator' | 'thread' | 'app';

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: number;
  /**
   * Renderer only: the server's id of a user message that was shown optimistically. The renderer
   * keeps the optimistic `id` as the bubble's key; server-side references (checkpoints) use this.
   */
  serverId?: string;
  /**
   * Renderer only: when this page got the message, by the page's own clock. `timestamp` is the server's; the clocks of
   * two computers differ, so what counts seconds on the page (the working line, a reply that streams) counts from this.
   */
  seenAt?: number;
  /** CTL-13: what the person of this page typed, where the chat has signs in it. In the memory of the page alone, for the box that a Stop gives it back to. */
  typedHere?: string;
  // Tool-specific fields
  toolName?: string;
  toolUseId?: string;
  toolInput?: Record<string, unknown>;
  toolResult?: string;
  toolStatus?: ToolStatus;
  toolDuration?: number;
  toolIntent?: string;
  toolDisplayName?: string;
  /** Tool display metadata with base64 icon - embedded at storage time for viewer */
  toolDisplayMeta?: ToolDisplayMeta;
  // Parent tool ID for nested tool calls (e.g., child tools inside Task subagent)
  parentToolUseId?: string;
  // Background task fields
  taskId?: string;          // For Task with run_in_background
  shellId?: string;         // For Bash with run_in_background
  elapsedSeconds?: number;  // Live progress updates
  isBackground?: boolean;   // Flag for UI differentiation
  // Stored attachments for user messages (persistent, no base64)
  attachments?: StoredAttachment[];
  // Content badges for inline display (sources, skills)
  badges?: ContentBadge[];
  /** User messages on an "Auto" session: the model this turn ran on. */
  modelRoute?: TurnModelRoute;
  /** Annotation payloads for this message */
  annotations?: AnnotationV1[];
  /** Emoji reactions on this message, oldest first */
  reactions?: MessageReaction[];
  isError?: boolean;
  isStreaming?: boolean;
  // Pending: streaming text where we don't yet know if it's intermediate
  // Set to true when text_delta creates message, false when text_complete arrives
  // Also used for optimistic user messages before backend confirmation
  isPending?: boolean;
  // Queued: user message that is waiting to be processed (sent during ongoing response)
  isQueued?: boolean;
  /**
   * A message sent while a turn ran and steered into it (answered within that turn). It starts
   * no turn and has no checkpoint: the turn's Undo stays with the prompt that started it.
   */
  steered?: boolean;
  /**
   * Lines a Write / MultiEdit call really added and removed, from the file's baseline before the
   * call (a rewrite of an existing file sends only the new text, which counted every line as added)
   */
  toolDiffStats?: { additions: number; deletions: number };
  /** CTL-13: what the organisation's rules for messages did with it */
  underRules?: MessageUnderRules;
  /** ART-13: the artifact a create/update/delete_artifact call wrote (set by the server from the result) */
  artifact?: import('./artifact.ts').ArtifactToolRef;
  /** What the step took, for the look back at the chat (WIS-6) */
  took?: StepRecord;
  // Intermediate text (commentary between tool calls, not final response)
  isIntermediate?: boolean;
  // Hidden: a system-generated message that must reach the model (it drives a
  // turn) but must NOT render as a bubble in the transcript — e.g. the WS2
  // background-task-completion nudge that wakes an idle session to present a
  // finished background agent's result. Filtered out in groupMessagesByTurn so
  // it never appears as a user/assistant bubble (desktop + viewer).
  hidden?: boolean;
  /**
   * A user-role message the app sent on someone else's behalf, never the person's words. `github`:
   * GitHub's news about a thread's pull request (THR-16). The model reads all of it; the chat shows
   * its first paragraph as a notice instead of the person's bubble. `coordinator`, `thread` and
   * `app`: a project's coordinator, another thread or the app itself writing to a thread; the model
   * reads it, the chat does not show it (the thread's Steps list it).
   */
  sender?: MessageSender;
  /**
   * For a `hidden` message: what the chat shows in its place, as the person's bubble. A project's
   * first thread started for a message in the project chat shows that message (its brief, which the
   * model reads, stays hidden).
   */
  shownAs?: string;
  /** A user message that replies to an earlier message (or a part of it) */
  replyTo?: MessageReplyRef;
  /** A user message in a workspace that several people share: who wrote it (absent on the desktop). */
  author?: MessageAuthor;
  /** It came from outside the app. */
  outside?: MessageOutside;
  /** Its name where it was sent. The same one again is not taken again, so that who does not know whether it arrived can send it twice. */
  sentAs?: string;
  /**
   * Smart intent detection: set on a user message the app read as a question, which was then
   * answered without changes (any change in that turn asked first). Unset for everything else.
   */
  intent?: MessageIntent;
  // Turn ID: Correlation ID from the API's message.id, groups all messages in an assistant turn
  turnId?: string;
  // Status type for special status messages (retrying is transient renderer state)
  statusType?: 'compacting' | 'compaction_complete' | 'retrying' | 'computer_waits' | 'computer_answered';
  // Info level for info messages (determines icon/color)
  infoLevel?: 'info' | 'warning' | 'error' | 'success';
  // Error-specific fields (for typed errors with diagnostics)
  errorCode?: string;
  errorTitle?: string;
  errorDetails?: string[];
  errorOriginal?: string;
  errorCanRetry?: boolean;
  errorActions?: Array<{
    key: string;
    label: string;
    action?: 'retry' | 'settings' | 'reauth' | 'open_url' | 'reconnect_source';
    url?: string;
    sourceSlug?: string;
  }>;
  // Plan-specific fields (for role='plan')
  planPath?: string;  // Path to the plan markdown file
  /** The plan came from plan_exit (Plan mode, MSH-02): its card offers Proceed / Review / Start a new session */
  planExit?: boolean;
  /** The user's answer to a plan_exit card */
  planDecision?: 'implement' | 'refine' | 'fresh';
  /** What the user wrote with that answer: overall feedback and comments on plan text (Coding Agent plan review) */
  planReview?: { feedback: string; comments: Array<{ quote: string; comment: string }> };
  /** An Agent Stop hook asking the user before it runs (role 'info'; E7-5). */
  hookConfirm?: HookConfirmState;
  /** A skill suggested from the session's work (role 'info'; SKL-08). */
  skillProposal?: SkillProposalCard;
  /** An account at a Git server that something waits for (role 'info'; PRQ-6). */
  gitAccount?: GitAccountCard;
  sourceSignIn?: SourceSignInCard;
  /** What a skill's or command's `!` commands did (role 'info'; SKL-07). */
  skillCommandsRan?: SkillCommandsRan;
  /** A budget in money was used up, and the turn stopped or did not begin (role 'info'; CTL-1). */
  budgetEnd?: BudgetEndNotice;
  // Auth-request-specific fields (for role='auth-request')
  authRequestId?: string;         // Unique ID for the auth request
  authRequestType?: AuthRequestType;
  authSourceSlug?: string;
  authSourceName?: string;
  authStatus?: AuthStatus;
  authCredentialMode?: CredentialInputMode;  // For credential requests
  authHeaderName?: string;        // For header auth - the header name
  authHeaderNames?: string[];     // For multi-header auth (e.g., ["DD-API-KEY", "DD-APPLICATION-KEY"])
  authLabels?: {                  // Custom field labels
    credential?: string;
    username?: string;
    password?: string;
  };
  authDescription?: string;       // Description/instructions
  authHint?: string;              // Hint about where to find credentials
  authSourceUrl?: string;         // Source URL for password manager domain matching (1Password)
  authPasswordRequired?: boolean; // For basic auth: whether password is required (default true)
  authError?: string;             // Error message if auth failed
  authEmail?: string;             // Authenticated email (for OAuth)
  authWorkspace?: string;         // Authenticated workspace (for Slack)
}

/**
 * The person who wrote a message in a workspace that several people share, as the server knows them
 * from their connection: never from what a client says about itself.
 */
export interface MessageAuthor {
  /** The person's user id. */
  id: string;
  /** The name other members see. */
  name: string;
}

/**
 * DOR-1: a message of a person that did not come from the app: through which door (`api`, `slack`, `comment`, …) and from
 * where there (the token, the channel). The words say what to do. They are no approval: where the app looks for a person's
 * own yes, such a message is not one.
 */
export interface MessageOutside {
  door: string;
  from?: string;
  /** The message's id at the platform; the brief of a thread has none. */
  id?: string;
  /** An integration sent it for the person, with a token of the organisation. */
  service?: true;
  /** SHW-4, of the door `shared_chat`: the person may have files changed that this chat changed already. */
  mayChange?: true;
}

/**
 * The earlier message a user message replies to: a snapshot of the quoted words, kept with the
 * reply so it still reads the same if that message is edited or deleted (shared
 * `sessions/reply-to.ts` builds, checks and words it for the model).
 */
export interface MessageReplyRef {
  /** The message replied to */
  messageId: string;
  /** Who wrote it */
  role: 'user' | 'assistant';
  /** The quoted words: the part the person selected, or the message (its start when long) */
  text: string;
  /** `text` is only the part of the message the person selected */
  partial?: boolean;
}

/**
 * Stored message format (persistence)
 * Excludes transient runtime-only fields (isStreaming, isPending)
 */
export interface StoredMessage {
  id: string;
  type: MessageRole;
  content: string;
  timestamp?: number;
  /** Persisted copy of `Message.hidden`: reaches the model, never shown (nor used as the session's preview) */
  hidden?: boolean;
  /** Persisted copy of `Message.sender`: who wrote it when it was not the person */
  sender?: MessageSender;
  // Tool-specific fields
  toolName?: string;
  toolUseId?: string;
  toolInput?: Record<string, unknown>;
  toolResult?: string;
  toolStatus?: ToolStatus;
  toolDuration?: number;
  toolIntent?: string;
  toolDisplayName?: string;
  /** Tool display metadata with base64 icon - embedded at storage time for viewer */
  toolDisplayMeta?: ToolDisplayMeta;
  // Parent tool ID for nested tool calls (persisted for session restore)
  parentToolUseId?: string;
  // Background task fields (persisted)
  taskId?: string;
  shellId?: string;
  elapsedSeconds?: number;
  isBackground?: boolean;
  isError?: boolean;
  /** Stored attachments for user messages (persisted to disk) */
  attachments?: StoredAttachment[];
  /** Content badges for inline display (sources, skills) */
  badges?: ContentBadge[];
  /** User messages on an "Auto" session: the model this turn ran on. */
  modelRoute?: TurnModelRoute;
  /** Annotations persisted at message level */
  annotations?: AnnotationV1[];
  /** Emoji reactions persisted at message level (see Message.reactions) */
  reactions?: MessageReaction[];
  /** Smart intent detection: the user message was read as a question (see Message.intent). */
  intent?: MessageIntent;
  /** Persisted copy of `Message.replyTo` */
  replyTo?: MessageReplyRef;
  /** Persisted copy of `Message.author` */
  author?: MessageAuthor;
  /** Persisted copy of `Message.outside` */
  outside?: MessageOutside;
  /** Persisted copy of `Message.sentAs` */
  sentAs?: string;
  // Turn grouping - critical for TurnCard rendering after reload
  isIntermediate?: boolean;
  turnId?: string;
  // Status type (retry progress is not persisted by the session manager)
  statusType?: 'compacting' | 'compaction_complete' | 'retrying' | 'computer_waits' | 'computer_answered';
  // Info level for info messages (persisted for reload)
  infoLevel?: 'info' | 'warning' | 'error' | 'success';
  // Error display fields
  errorCode?: string;
  errorTitle?: string;
  errorDetails?: string[];
  errorOriginal?: string;
  errorCanRetry?: boolean;
  errorActions?: Array<{
    key: string;
    label: string;
    action?: 'retry' | 'settings' | 'reauth' | 'open_url' | 'reconnect_source';
    url?: string;
    sourceSlug?: string;
  }>;
  // Plan-specific fields (for role='plan')
  planPath?: string;
  planExit?: boolean;
  planDecision?: 'implement' | 'refine' | 'fresh';
  planReview?: { feedback: string; comments: Array<{ quote: string; comment: string }> };
  hookConfirm?: HookConfirmState;
  /** A skill suggested from the session's work (role 'info'; SKL-08). */
  skillProposal?: SkillProposalCard;
  /** An account at a Git server that something waits for (role 'info'; PRQ-6). */
  gitAccount?: GitAccountCard;
  sourceSignIn?: SourceSignInCard;
  /** What a skill's or command's `!` commands did (role 'info'; SKL-07). */
  skillCommandsRan?: SkillCommandsRan;
  /** A budget in money was used up, and the turn stopped or did not begin (role 'info'; CTL-1). */
  budgetEnd?: BudgetEndNotice;
  // Auth-request-specific fields (for role='auth-request')
  authRequestId?: string;
  authRequestType?: AuthRequestType;
  authSourceSlug?: string;
  authSourceName?: string;
  authStatus?: AuthStatus;
  authCredentialMode?: CredentialInputMode;
  authHeaderName?: string;
  authHeaderNames?: string[];
  authLabels?: {
    credential?: string;
    username?: string;
    password?: string;
  };
  authDescription?: string;
  authHint?: string;
  authSourceUrl?: string;
  authPasswordRequired?: boolean;
  authError?: string;
  authEmail?: string;
  authWorkspace?: string;
  // Queued: user message that is waiting to be processed (persisted for recovery)
  isQueued?: boolean;
  /** Sent while a turn ran and steered into it: part of that turn, not a prompt of its own */
  steered?: boolean;
  /** Lines a Write / MultiEdit call really added and removed (from its baseline) */
  toolDiffStats?: { additions: number; deletions: number };
  /** CTL-13: what the organisation's rules for messages did with it */
  underRules?: MessageUnderRules;
  /** ART-13: the artifact a create/update/delete_artifact call wrote (set by the server from the result) */
  artifact?: import('./artifact.ts').ArtifactToolRef;
  /** Persisted copy of `Message.took` */
  took?: StepRecord;
}

/**
 * What one step of a chat took, for the look back at the chat (WIS-6, docs/cloud/look-back.md). Written while the look back is on. It is saved in the same
 * write as the session's `tokenUsage`, so the two never tell different sums.
 */
export interface StepRecord {
  /** A tool: from its start to its result (ms). */
  ms?: number;
  /** Of that it waited for a person (ms). */
  waitedMs?: number;
  /** A person said no to it. */
  refused?: true;
  /** What the requests of the running turn had cost when this step ended (US dollars, as `usage_update` tells it). */
  spentUsd?: number;
  /** On the last message of a turn: what the turn added to `tokenUsage`, and the last sum that `spentUsd` had, which may be an estimate. */
  turn?: { costUsd: number; toldUsd: number; endedAt: number };
  /** The step was not done here: `chat`, in the chat that this one was branched from; `place`, at another place, where the chat was for a while. */
  elsewhere?: 'chat' | 'place';
}

/**
 * Token usage tracking
 */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  contextTokens: number;
  costUsd: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  contextWindow?: number;
  /** Current occupancy, separate from cumulative/billable counters. */
  contextUsage?: ContextUsageSnapshot;
}

/**
 * Recovery action for typed errors
 */
export interface RecoveryAction {
  /** Keyboard shortcut (single letter) */
  key: string;
  /** Description of the action */
  label: string;
  /** Slash command to execute (e.g., '/settings') */
  command?: string;
  /** Custom action type for special handling */
  action?: 'retry' | 'settings' | 'reauth' | 'open_url' | 'reconnect_source';
  /** URL to open (for open_url action) */
  url?: string;
  /** Source slug (for reconnect_source action) */
  sourceSlug?: string;
}

/**
 * Error codes for typed errors - must match AgentError.code in shared/agent/errors.ts
 */
export type ErrorCode =
  | 'invalid_api_key'
  | 'invalid_credentials'
  | 'response_too_large'
  | 'expired_oauth_token'
  | 'token_expired'
  | 'rate_limited'
  | 'service_error'
  | 'service_unavailable'
  | 'network_error'
  | 'proxy_error'           // Proxy/firewall/captive portal intercepted the request
  | 'mcp_auth_required'
  | 'mcp_unreachable'
  | 'billing_error'
  | 'model_no_tool_support'  // Model doesn't support tool/function calling
  | 'invalid_model'          // Model ID not found
  | 'data_policy_error'      // OpenRouter data policy restriction
  | 'invalid_request'        // API rejected the request (e.g., bad image, invalid content)
  | 'message_rules'          // The organisation's rules for messages held the request back in the workspace (CTL-13)
  | 'model_refusal'          // The model's safeguards stopped its reply, and no other model answered
  | 'image_too_large'        // Image exceeds API dimension/size limits
  | 'provider_error'         // AI provider experiencing issues (overloaded, unavailable)
  | 'empty_response'         // The model ended the turn with no text and no tool call (ART-62)
  | 'output_limit'           // The model reached the longest answer it may give before it was finished
  | 'context_full'           // The request fills the model's context window: no room is left for an answer
  | 'disk_full'              // The disk that the agent works on has no room left
  | 'queued_message_replay_failed'  // A message queued during an active turn could not be auto-replayed (#616)
  | 'sdk_binary_missing'     // SDK subprocess binary not present on disk (incomplete bundle)
  | 'sdk_cwd_missing'        // SDK subprocess cwd not present on disk (stale cross-machine import)
  | 'unknown_error';

/**
 * Typed error from agent
 */
export interface TypedError {
  /** Error code for programmatic handling */
  code: ErrorCode;
  /** User-friendly title */
  title: string;
  /** Detailed message explaining what went wrong */
  message: string;
  /** Suggested recovery actions */
  actions: RecoveryAction[];
  /** Whether auto-retry is possible */
  canRetry: boolean;
  /** Retry delay in ms (if canRetry is true) */
  retryDelayMs?: number;
  /** Diagnostic check results for debugging */
  details?: string[];
  /** Original error message for debugging */
  originalError?: string;
}

/**
 * Permission request type categories
 */
export type PermissionRequestType = 'bash' | 'file_write' | 'mcp_mutation' | 'api_mutation' | 'admin_approval' | 'computer_use' | 'supervised_review' | 'skill_commands' | 'message_rule';

/**
 * What a permission prompt's action does, as judged by the decision model
 * (opt-in, `riskBadges`). Informational badges only: they never change the
 * prompt or its outcome.
 */
export type PermissionRisk = 'deletes' | 'sends' | 'publishes' | 'credentials' | 'system' | 'spends';

/** What a file edit that waits for permission would change (Write, Edit, NotebookEdit). */
export interface PermissionFileChange {
  /** The changed lines with a little around them; `gap` stands for unchanged lines left out */
  lines: Array<{ kind: 'same' | 'added' | 'removed' | 'gap'; text: string }>;
  added: number;
  removed: number;
  /** Lines beyond the ones listed */
  more?: number;
  /** The whole file is written again: how many lines it has now */
  replaces?: number;
}

/**
 * Permission request from agent (e.g., bash command approval)
 */
export interface PermissionRequest {
  requestId: string;
  toolName: string;
  /** A file edit: what it would change, so that nobody approves an edit unseen */
  change?: PermissionFileChange;
  command?: string;  // Optional: bash commands have it, MCP tools may not
  description: string;
  /** What a connector's or an API's tool is called with; its name alone does not say what is approved */
  arguments?: PermissionArgument[];
  type?: PermissionRequestType;  // Type of permission request
  /** `type: 'message_rule'` (CTL-13): the rules that ask before something goes to a model, where it comes from, and what it is about. */
  messageRules?: { names: string[]; place: string; about?: string };
  /** Friendly app/package label for admin approval prompts */
  appName?: string;
  /** Plain-language reason shown in admin approval prompt */
  reason?: string;
  /** Plain-language impact shown in admin approval prompt */
  impact?: string;
  /** Whether native OS auth prompt is expected */
  requiresSystemPrompt?: boolean;
  /** Optional remember window for this exact command */
  rememberForMinutes?: number;
  /** Hash binding for approval integrity checks */
  commandHash?: string;
  /** Approval validity window */
  approvalTtlSeconds?: number;
  /** Decision-model risk badges (opt-in); absent when the feature is off or unsure */
  risks?: PermissionRisk[];
  /** `false` when "Always Allow" would remember nothing (e.g. Guarded-mode prompts): the button is hidden */
  canRemember?: boolean;
  /**
   * Set when the call is in the always-ask class (issue #12): it permanently deletes files
   * (`deletion`) or writes to a protected path such as `.git` or agent/hook configuration
   * (`protected_path`). These ask in every permission mode and are never remembered.
   */
  alwaysAsk?: 'deletion' | 'protected_path' | 'own_rights' | 'rules';
  /**
   * The permission rule "Always Deny" saves to the workspace permissions.json (issue #13),
   * e.g. `{ capability: 'shell', match: 'git push *', effect: 'deny' }`. Absent: no "Always Deny".
   */
  denyRule?: PermissionDenyRule;
  /**
   * Claude Code's permission prompt options. `allowRule`: "Yes, and don't ask again for: <rule>"
   * saves this rule (a command's prefix such as `npm test *`, a web fetch's domain, a connector tool).
   */
  allowRule?: PermissionDenyRule;
  /** "Yes, allow all edits during this session": switches the chat to Edit automatically. */
  offerAcceptEdits?: boolean;
  /** "Yes, and switch to auto mode". */
  offerAutoMode?: boolean;
  /** Auto mode left this call with the person, and why (`unchecked`: the reviewer gave no verdict or auto mode is paused). */
  autoModeRisk?: 'irreversible' | 'outside_workspace' | 'external' | 'unchecked';
  /**
   * Supervised-mode review (`type: 'supervised_review'`, issue #35): the run's Write/Edit tool
   * call ids (the review's scope) and the files with changes waiting for review.
   */
  reviewToolCallIds?: string[];
  reviewFiles?: string[];
  /**
   * A folder's skill or command asks to run its `!` commands (`type: 'skill_commands'`, SKL-07):
   * the exact list, whose it is, and its name. Only the person answers this card.
   */
  skillCommands?: string[];
  skillCommandsOf?: 'skill' | 'command';
  skillName?: string;
}

/** One argument of the call a permission prompt asks about. */
export interface PermissionArgument {
  name: string;
  value: string;
  /** Characters of the value that were left out; absent when `value` is whole */
  more?: number;
}

/** A deny rule suggested by a permission prompt (see `PermissionRequest.denyRule`). */
export interface PermissionDenyRule {
  capability: 'shell' | 'file_write' | 'mcp' | 'api' | 'web' | 'tool';
  match: string;
  source?: string;
  effect: 'allow' | 'ask' | 'deny';
  comment?: string;
}

/**
 * Usage data emitted by CraftAgent in 'complete' events
 * Note: This is a subset of TokenUsage - totalTokens/contextTokens are computed by consumers
 */
export interface AgentEventUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  costUsd?: number;
  /** Model's context window size in tokens (from SDK modelUsage) */
  contextWindow?: number;
  /**
   * Totals for the backend's whole session so far (Claude SDK `total_cost_usd` and `modelUsage`,
   * subagents included). They grow across turns and resumes and restart at /clear or a new SDK
   * session, so consumers add the change since the last totals instead of summing; when present
   * they replace `costUsd`/`outputTokens` for cumulative accounting.
   */
  runningTotals?: { costUsd: number; outputTokens: number };
  /**
   * Tokens the turn was billed for, summed over its requests (main agent): what a profile's
   * custom prices (PRV-04) are applied to. `inputTokens` above is the last request's context.
   */
  billedTokens?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /**
   * The part of `billedTokens` whose requests sent more than `inputTokensAbove`: some providers ask other prices for the
   * whole of such a request, and a contract's prices follow them.
   */
  billedLong?: Array<{ inputTokensAbove: number; input: number; output: number; cacheRead: number; cacheWrite: number }>;
  /**
   * Of a turn that goes on: counted from its requests at list prices, by a backend that reports `runningTotals` at the end of a
   * turn. The next totals correct it.
   */
  isEstimate?: boolean;
}

/**
 * Events emitted by CraftAgent during chat
 * turnId: Correlation ID from the API's message.id, groups all events in an assistant turn
 */
export type AgentEvent =
  // Failed assistant output is discarded before a retry can produce more text.
  | { type: 'text_discard'; turnId: string }
  // The backend took back output it had sent (Claude: a reply its safeguards stopped, which a
  // fallback model answers instead): remove the assistant text of these turns and these tool calls.
  | { type: 'messages_retracted'; turnIds: string[]; toolUseIds: string[] }
  // The model's safeguards stopped a reply. fallbackModel: the session goes on with that model.
  | { type: 'model_refusal'; message: string; fallbackModel?: string }
  | { type: 'retry'; phase: 'backoff'; message: string }
  | { type: 'retry'; phase: 'active' | 'end' }
  /** `model_at_work`: the model sends what the chat cannot show yet (`thinking` or `writing`); an empty message ends it */
  | { type: 'status'; message: string; statusType?: 'model_at_work' }
  /** `goal`: a `/goal` line (set, verdict, paused, cleared), saved with the chat at this level */
  /**
   * `hookLevel`: a message from hooks.json hooks (a broken hook's warning, a hook's refusal of
   * the message or of a condense): shown at that level and saved with the chat (hooks findings 13, 15).
   * `compactSummary`: on a "Compacted" line, the summary the condense produced (PostCompact hooks read it).
   * `isSaidAgain`: what the agent is told only once stands behind that summary already (`contextAfterSummary`).
   */
  | { type: 'info'; message: string; compactionTrigger?: 'manual' | 'auto'; isSaidAgain?: boolean; goal?: 'info' | 'success' | 'warning'; hookLevel?: 'info' | 'warning'; compactSummary?: string }
  | { type: 'text_delta'; text: string; turnId?: string; parentToolUseId?: string }
  /** `sdkMessageUuid`: where the Claude program's transcript has it (its own id, not the model's `msg_…`). */
  | { type: 'text_complete'; text: string; isIntermediate?: boolean; turnId?: string; parentToolUseId?: string; sdkMessageId?: string; sdkMessageUuid?: string }
  | { type: 'pi_turn_anchor'; sdkMessageId: string; sdkTurnAnchor: string }
  | { type: 'tool_start'; toolName: string; toolUseId: string; input: Record<string, unknown>; intent?: string; displayName?: string; turnId?: string; parentToolUseId?: string; toolDisplayMeta?: ToolDisplayMeta }
  | { type: 'tool_result'; toolUseId: string; toolName?: string; result: string; isError: boolean; input?: Record<string, unknown>; turnId?: string; parentToolUseId?: string }
  | {
      type: 'permission_request';
      requestId: string;
      toolName: string;
      command?: string;
      description: string;
      permissionType?: PermissionRequestType;
      appName?: string;
      reason?: string;
      impact?: string;
      requiresSystemPrompt?: boolean;
      rememberForMinutes?: number;
      commandHash?: string;
      approvalTtlSeconds?: number;
    }
  | { type: 'error'; message: string }
  | { type: 'typed_error'; error: TypedError }
  | { type: 'complete'; usage?: AgentEventUsage }
  /** A guess at the person's next message, after a reply (Claude engine `prompt_suggestion`; Settings → Input → Suggest next message) */
  | { type: 'prompt_suggestion'; suggestion: string }
  | { type: 'working_directory_changed'; workingDirectory: string }
  | { type: 'task_backgrounded'; toolUseId: string; taskId: string; intent?: string; turnId?: string; kind?: 'workflow' | 'task'; workflowId?: string }
  | { type: 'shell_backgrounded'; toolUseId: string; shellId: string; intent?: string; command?: string; turnId?: string }
  | { type: 'task_progress'; toolUseId: string; elapsedSeconds: number; turnId?: string }
  /** What a running background task of the session's own agent is doing (SDK `task_progress`). */
  | { type: 'task_activity'; taskId: string; toolUseId?: string; /** One-line, model-generated status ("Analyzing the auth module") when the SDK has one */ summary?: string; lastToolName?: string; toolUses?: number; turnId?: string }
  | { type: 'task_completed'; taskId: string; status: 'completed' | 'failed' | 'stopped'; outputFile?: string; summary?: string; turnId?: string; toolUseId?: string; /** The session's own agent started it (a top-level tool call), not a subagent. */ launchedHere?: boolean; /** Its tool call waited for it until the end, so that call's result told how it went. */ inForeground?: true }
  | { type: 'workflow_agent_completed'; workflowId: string; agentId: string; turnId?: string }
  | { type: 'shell_killed'; shellId: string; turnId?: string }
  | { type: 'source_activated'; sourceSlug: string; originalMessage: string }
  /**
   * `turn`: what the turn's requests that ended used so far, for a turn that is ended before it can say so (`complete`). `requestId`: the
   * request that it was counted for, where one is told more than once; `parentToolUseId`: it was a sub-agent's.
   */
  | { type: 'usage_update'; usage: Pick<AgentEventUsage, 'inputTokens' | 'contextWindow'>; turn?: AgentEventUsage; requestId?: string; parentToolUseId?: string }
  | { type: 'context_usage'; contextUsage: ContextUsageSnapshot }
  | { type: 'compaction_failed' }
  | { type: 'steer_undelivered'; message: string; messageId?: string }
  /** An Agent Stop hook asks the user before it runs (E7-5): shown as a card after the turn. */
  | { type: 'hook_confirm'; request: Omit<HookConfirmState, 'status' | 'choice' | 'result' | 'answeredAt'> };

/**
 * Generate a unique message ID
 */
export function generateMessageId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The messages without what a `messages_retracted` event took back: the assistant text of its
 * turns, its tool calls, and everything a subagent one of those calls started posted.
 */
export function withoutRetractedMessages<M extends Pick<Message, 'role' | 'turnId' | 'toolUseId' | 'parentToolUseId'>>(
  messages: M[],
  retracted: { turnIds: readonly string[]; toolUseIds: readonly string[] },
): M[] {
  const turnIds = new Set(retracted.turnIds);
  const toolUseIds = new Set(retracted.toolUseIds);
  // A subagent's own calls go with the call that started it, at any depth
  for (let grew = toolUseIds.size > 0; grew;) {
    grew = false;
    for (const message of messages) {
      if (message.toolUseId && message.parentToolUseId && toolUseIds.has(message.parentToolUseId) && !toolUseIds.has(message.toolUseId)) {
        toolUseIds.add(message.toolUseId);
        grew = true;
      }
    }
  }
  return messages.filter(message => !(
    (message.role === 'assistant' && message.turnId !== undefined && turnIds.has(message.turnId))
    || (message.toolUseId !== undefined && toolUseIds.has(message.toolUseId))
    || (message.parentToolUseId !== undefined && toolUseIds.has(message.parentToolUseId))
  ));
}
