/**
 * Artifact Types (ART-07, #240)
 *
 * An artifact is a typed, versioned thing an agent (or the person) makes:
 * a document, a page, a deck, a sheet. Every artifact has a short name, a
 * one-sentence description, an icon word, a type and a list of immutable
 * versions. A follow-up writes a new version; earlier versions stay readable.
 *
 * File structure (under the workspace data folder, outside the person's project):
 * {workspaceRootPath}/artifacts/{id}/
 *   ├── artifact.json            ArtifactConfig. Written LAST on every change, so it
 *   │                            never names a version whose files are not complete.
 *   ├── versions/
 *   │   ├── 0001/
 *   │   │   ├── content          the version's content, never modified once written
 *   │   │   └── version.json     ArtifactVersion
 *   │   └── 0002/ …
 *   ├── data/                    page data (html and data types, write_artifact_data)
 *   └── thumbnail.jpg            gallery poster (ART-28)
 *
 * These types are environment-agnostic (renderer/main/webui safe). Storage and
 * validation live in @nexgile/shared/artifacts/store.
 */

import type { MessageAuthor } from './message.ts';

/** Every artifact type. A type decides the renderer, the guide and the exports. */
export const ARTIFACT_TYPES = [
  'doc',
  'code',
  'html',
  'svg',
  'mermaid',
  'slides',
  'design',
  'sheet',
  'data',
  'whiteboard',
  'app',
] as const;

export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export function isArtifactType(value: unknown): value is ArtifactType {
  return typeof value === 'string' && (ARTIFACT_TYPES as readonly string[]).includes(value);
}

/** Where the session that made an artifact runs. */
export type ArtifactPlace = 'chat' | 'project-chat' | 'thread' | 'scheduled' | 'automation';

/** Who wrote an artifact or one of its versions. */
export type ArtifactAuthor = 'agent' | 'user';

/**
 * Where an artifact came from. Filled server-side from the calling session
 * (ART-08): tool input can never set or override it.
 */
export interface ArtifactProvenance {
  /** The session that made it (for scheduled/automation runs: the run's session). */
  sessionId: string;
  /** The turn of that session that made it. */
  turnId: string;
  projectId?: string;
  threadId?: string;
  /** The session's mode when it was made (e.g. 'code', 'ask'). */
  mode?: string;
  place: ArtifactPlace;
  createdBy: ArtifactAuthor;
  /** Which person made it, in a workspace that several people share (`createdBy: 'user'`). */
  person?: MessageAuthor;
  /** The scheduled task or automation run, when `place` is 'scheduled' or 'automation'. */
  runId?: string;
}

/**
 * Who may change an artifact. The chat that made it, the coordinator of a
 * project chat, a thread, or the person (made from the UI).
 */
export type ArtifactOwner =
  | { kind: 'session'; sessionId: string }
  | { kind: 'coordinator'; projectId: string; sessionId: string }
  | { kind: 'thread'; projectId: string; threadId: string; sessionId: string }
  | { kind: 'user' };

/** One immutable version. Stored as `versions/{nnnn}/version.json`. */
export interface ArtifactVersion {
  /** Version number, from 1. */
  n: number;
  createdAt: string;
  author: ArtifactAuthor;
  /** Which person wrote it, in a workspace that several people share (`author: 'user'`). */
  person?: MessageAuthor;
  sessionId?: string;
  turnId?: string;
  /** One line on what changed ("Shorter intro"). */
  changeNote?: string;
  /** sha256 of the content bytes, hex. */
  digest: string;
  sizeBytes: number;
  /** The render check's result for this version (ART-20); absent until checked. */
  check?: ArtifactVersionCheck;
  /** Set when this version is a Restore of an earlier one. */
  restoredFrom?: number;
  /**
   * How many later writes of the same agent turn were folded into this version (the fix passes, a
   * deck written over several updates): one message makes one version. Absent: written once.
   */
  passes?: number;
  /** When the last of those folded writes replaced the content (`createdAt` stays the first's). */
  revisedAt?: string;
  /**
   * Set by the version list when the version's content file is gone (ART-38): listed, but it
   * cannot be opened or restored. Never stored.
   */
  unreadable?: true;
}

/** What the checks found for a version: the page contract lint (ART-19) and the render check (ART-20). */
export interface ArtifactVersionCheck {
  ok: boolean;
  checkedAt: string;
  /** The render check's findings as lines (ART-20): `render.findings`' texts. */
  problems?: string[];
  /** The page contract lint's findings (ART-19): what the page's text breaks of the contract. */
  lint?: ArtifactLintFinding[];
  /** The render check's look (ART-20): its findings and the four pictures, or why it did not look. */
  render?: ArtifactRenderCheck;
  /**
   * What the person would see wrong and the agent's passes left: contrast under WCAG AA, cut-off or
   * overflowing text, from the render check and the design and deck rules. Its card shows them.
   */
  left?: ArtifactLintFinding[];
}

/**
 * The render check of a version (ART-20): drawn at 390 and 1280 px in light and dark. `checked`
 * keeps the findings and the pictures (JPEGs in the version's `check/` folder); `off` (the setting
 * or the organisation), `unavailable` (no desktop app drawing) and `failed` keep only the reason.
 */
export interface ArtifactRenderCheck {
  status: 'checked' | 'off' | 'unavailable' | 'failed';
  checkedAt: string;
  /** How long the renders took. */
  ms?: number;
  /** Same shape as the contract lint's: kind ("overflow", "contrast"…) and the line the agent read. */
  findings: ArtifactLintFinding[];
  pictures: ArtifactRenderPicture[];
  /** This version was one of the agent's fix passes: its findings were reported, not sent back for another. */
  fixPass?: boolean;
  /** Why it could not draw (`failed`). */
  detail?: string;
}

/** One of the render check's pictures: its file in the version's `check/` folder. */
export interface ArtifactRenderPicture {
  width: number;
  theme: 'light' | 'dark';
  /** File name, e.g. `390-light.jpg`. */
  file: string;
  /** CSS pixels the picture shows from the top, and the page's whole height. */
  height: number;
  pageHeight: number;
}

/** One page contract finding (ART-19): its kind ("colour", "darkOnly"…) and the line the agent read. */
export interface ArtifactLintFinding {
  kind: string;
  text: string;
}

/** The record of an artifact. Stored as `artifact.json`. */
export interface ArtifactConfig {
  /** Folder name: lowercase words and digits joined by '-' (never path-like). */
  id: string;
  type: ArtifactType;
  /** 2 to 4 words. */
  name: string;
  /** One sentence. */
  description: string;
  /** One icon word ("chart", "calendar"). */
  icon: string;
  /** Source language, for `code` artifacts. */
  language?: string;
  createdAt: string;
  updatedAt: string;
  /** The latest version's number. */
  currentVersion: number;
  /**
   * When a later write of the same agent turn last replaced the current version's content (its
   * `revisedAt`): views of that version read it again. Absent once a new version is written.
   */
  currentRevisedAt?: string;
  provenance: ArtifactProvenance;
  owner: ArtifactOwner;
  origin: 'imported' | 'local';
  /** Where an imported artifact came from (a file name or a link). */
  importedFrom?: string;
  pinned?: boolean;
  /**
   * Versions something still shows (a chat card, ART-21): pruning never
   * removes them. Keyed by the referrer (e.g. `card:<sessionId>:<messageId>`).
   */
  references?: Record<string, number>;
  /**
   * The person's comments on the artifact (ART-40, #273), oldest first: held for a batch, sent to
   * whoever may change it, or resolved by the version that answered them. Entries that do not read
   * as `ArtifactComment` are kept as they are and left out of every list.
   */
  comments?: unknown[];
  /** The person watches it (ART-40): a version someone else writes shows a notification. */
  watched?: boolean;
  /**
   * The chat comments go to when nobody owns a chat that can take them (ART-40): a scheduled or
   * automation run's artifact (no person-less run is woken), or the person's own artifact that is
   * not open beside a chat. Made at the first comment sent; it may change the artifact.
   */
  commentsChat?: { sessionId: string; createdAt: string };
  /**
   * The chat answer or inline block the person saved it from (Save as artifact, ART-31). Saving
   * the same one again writes a new version of this artifact, never a second one.
   */
  savedFrom?: ArtifactSavedFrom;
  /**
   * Capabilities the page declares in its record (ART-45), besides the `<meta name="nexgile-capabilities">`
   * of its content. Only `html` artifacts use them.
   */
  capabilities?: ArtifactCapability[];
  /**
   * The person's answers to the page's capabilities (ART-45): Allow or Don't allow, per capability.
   * Absent means the viewer asks at first use. Set only from the viewer (never by a tool or a run),
   * reset from its Permissions tab, and never copied: a duplicate or an import starts with none.
   */
  capabilityGrants?: Partial<Record<ArtifactCapability, ArtifactCapabilityGrant>>;
  /** ART-76: what the page's calls to the model cost (`ai`); absent until its first call. */
  aiUsage?: ArtifactAiUsage;
  /**
   * ART-37: the project it belongs to was deleted and the person kept its artifacts; the gallery
   * says "Project deleted". Its name then, and when.
   */
  projectDeleted?: { name: string; at: string };
  /**
   * ART-41: set the first time the person sends a copy (Send a copy). Every copy of this artifact
   * carries it, so the receiver adds a newer copy as a version rather than a second artifact.
   */
  shareId?: string;
  /** ART-41: an artifact opened from a `.nexgile-artifact` file: which share, and the sender's version it holds. */
  shared?: ArtifactSharedFrom;
  /** ART-41: where it was published on claude.ai (Publish to Claude), and which version. */
  claudeArtifact?: ArtifactClaudePublication;
}

/** ART-41: what an artifact opened from a shared file remembers of it. */
export interface ArtifactSharedFrom {
  shareId: string;
  /** The sender's version number this artifact's latest import holds. */
  version: number;
  /** The sender's name, when they included it. */
  from?: string;
  /** The file it was opened from (its name only). */
  file: string;
  /** When it was opened (ISO). */
  at: string;
  /**
   * #550: how many rows the sender's page kept (ART-46) that stayed behind: rows can be private, so a
   * copy never carries them, and the viewer says so. Absent when the page kept none.
   */
  rowsLeftOut?: number;
}

/** ART-41: an artifact published to claude.ai. */
export interface ArtifactClaudePublication {
  url: string;
  artifactId?: string;
  /** The version published last. */
  version: number;
  publishedAt: string;
  updatedAt: string;
}

/** ART-41: the result of opening a shared artifact file. */
export interface ArtifactImportResult {
  config: ArtifactConfig;
  /** `created`: a new artifact; `updated`: a newer copy added a version; `unchanged`: this copy was opened before. */
  status: 'created' | 'updated' | 'unchanged';
  /** The local version that holds the copy. */
  version: number;
  /**
   * An app that came with its built page (ART-74): `kept` as it came, `built` again here with a newer
   * kit, or `kept_build_failed` (the newer kit's build failed, so the page that came is kept).
   */
  appPage?: 'built' | 'kept' | 'kept_build_failed';
}

/** ART-41: Send a copy's choices. */
export interface ArtifactShareRequest {
  id: string;
  /** The version to send (the current one when absent). */
  version?: number;
  /** Put the sender's name (Settings → Preferences) in the file. */
  includeName?: boolean;
  includeComments?: boolean;
}

/** ART-41: the file Send a copy made, for the renderer to save where the person picks. */
export interface ArtifactShareResult {
  fileName: string;
  base64: string;
  version: number;
  sizeBytes: number;
}

/**
 * What a page artifact may ask for (ART-45, #278), through `window.nexgile` in its frame:
 * - `artifact`: `read()` (no question) and `publish(html)` (asked once): the page saves itself as a
 *   new version, written by the person.
 * - `downloads`: `offer({ name, mime, bytes })`: a Save dialog per file.
 * - `db` (ART-46): the rows the page keeps (`artifacts/{id}/db.json`): reads are not asked, the
 *   first write is.
 * - `files` (ART-46): read-only listing and reading of the artifact's project folder, asked once.
 * - `ai` (ART-76): `complete({ prompt, system, maxTokens })` → `{ text }` on the person's own model
 *   connection, through the app; asked once, limited per minute and per day, each call's tokens kept
 *   in `aiUsage`. Text in, text out: no tools, files, web or chat history.
 */
export const ARTIFACT_CAPABILITIES = ['artifact', 'downloads', 'db', 'files', 'ai'] as const;

export type ArtifactCapability = (typeof ARTIFACT_CAPABILITIES)[number];

export function isArtifactCapability(value: unknown): value is ArtifactCapability {
  return typeof value === 'string' && (ARTIFACT_CAPABILITIES as readonly string[]).includes(value);
}

/** One `ai.complete` call of a page (ART-76), as the Permissions tab lists it. */
export interface ArtifactAiCall {
  /** ISO time the call was made. */
  at: string;
  /** Whether the model answered. */
  ok: boolean;
  inputTokens: number;
  outputTokens: number;
}

/**
 * What a page's `ai` calls cost (ART-76): totals, today's count (for the daily limit) and the last
 * calls. Kept in the record, never copied: a duplicate or an import starts with none.
 */
export interface ArtifactAiUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** The day `today` counts (YYYY-MM-DD, local time). */
  day: string;
  /** Calls made on `day`, answered or not. */
  today: number;
  /** The last calls, newest last (at most 20). */
  recent: ArtifactAiCall[];
}

/** The person's answer to one capability of one artifact (ART-45). */
export interface ArtifactCapabilityGrant {
  allowed: boolean;
  /** ISO time of the answer. */
  at: string;
}

/** A chat answer, or one inline block of it, saved as an artifact (ART-31). */
export interface ArtifactSavedFrom {
  sessionId: string;
  /** The assistant message. */
  messageId: string;
  /** The block within the message (its line range, e.g. `line:3-20`); absent for the whole answer. */
  block?: string;
}

/** When a comment goes: at once, or held for the person's batch (ART-40). */
export type ArtifactCommentSend = 'now' | 'hold';

/** A point or a box in the drawn content, in CSS pixels from its top left, and the width it was drawn at. */
export interface ArtifactCommentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What a comment is on (ART-40):
 * - `part`: what ART-49 selects: text in a doc or code, a slide, a range of cells, a design frame;
 * - `element`: one element of a page (html, svg, mermaid, whiteboard, data), by a CSS path and its
 *   own text;
 * - `region`: an area of the drawn artifact, clicked or dragged out;
 * - `whole`: the artifact as a whole.
 */
export type ArtifactCommentTarget =
  | { kind: 'part'; selection: { kind: string; [key: string]: unknown } }
  | { kind: 'element'; selector: string; text: string; shown?: ArtifactShownPart }
  | { kind: 'region'; shown?: ArtifactShownPart }
  | { kind: 'whole' };

/** What was on the screen when somebody pointed at a deck or a sheet: they draw one slide, one tab at a time. */
export interface ArtifactShownPart {
  slideId?: string;
  sheet?: string;
}

/** One comment, as the record keeps it (ART-40). */
export interface ArtifactComment {
  /** A UUID; its first 8 characters are its reference ("comment 4d4dc4c9"). */
  id: string;
  /** The version it was made on. */
  version: number;
  createdAt: string;
  /** Who wrote it, in a workspace that several people share. */
  person?: MessageAuthor;
  text: string;
  target: ArtifactCommentTarget;
  /** Where its pin goes: the box in the drawn content, and how wide the view was then. */
  at?: ArtifactCommentRect & { viewWidth: number };
  /** When it went to the agent, and to which session; none while it is held. */
  sentAt?: string;
  sentTo?: { sessionId: string; place: 'chat' | 'thread' | 'coordinator' };
  /** The version that answers it (the next one its agent wrote after it was given the comment). */
  resolvedBy?: number;
  /** The version whose agent said it does not do it (update_artifact `unanswered`): it stays open. */
  leftOpenBy?: number;
}

/** An artifact version read with its content. */
export interface ArtifactVersionContent {
  config: ArtifactConfig;
  version: ArtifactVersion;
  content: string;
}

/** Change kinds the `artifacts:changed` push carries (ART-08). */
/** 'data' = write_artifact_data changed the data store (no new version). */
/** 'permissions' = the person allowed, refused or reset one of the page's capabilities (ART-45). */
/** 'rows' = the rows the page keeps changed (ART-46, `db.json`; no new version). */
/** 'comments' = the person's comments changed, or their watching (ART-40; no new version). */
/** `checked`: what the agent's passes left on a version (`ArtifactVersionCheck.left`) was recorded after its write; no new content. */
export type ArtifactChangeKind = 'created' | 'updated' | 'deleted' | 'renamed' | 'pinned' | 'data' | 'permissions' | 'rows' | 'comments' | 'checked';

/** Payload of the `artifacts:changed` push (ART-08). */
export interface ArtifactChangedEvent {
  id: string;
  version: number;
  change: ArtifactChangeKind;
  /** For 'rows': the collections that changed, and who wrote them. */
  rows?: { collections: string[]; rev: number; by: ArtifactAuthor };
  /** The record after the change; absent for 'deleted'. */
  artifact?: ArtifactConfig;
}

/** Limits every write is checked against. */
export const ARTIFACT_LIMITS = {
  /** Bytes per version, `data:` URIs included. */
  maxVersionBytes: 5 * 1024 * 1024,
  /** Versions kept per artifact before the oldest unreferenced ones are pruned. */
  maxVersions: 200,
  /** Name length in words. */
  minNameWords: 2,
  maxNameWords: 4,
} as const;

/** Filters of `artifacts:list` (ART-08). Every given filter must match. */
export interface ArtifactListFilters {
  type?: ArtifactType | ArtifactType[];
  projectId?: string;
  threadId?: string;
  sessionId?: string;
  origin?: 'imported' | 'local';
  /** Matches name and description, case-insensitively. */
  query?: string;
  /** 'updated' (newest change first, the default), 'created' (newest first) or 'name' (A to Z). */
  sort?: 'updated' | 'created' | 'name';
  pinned?: boolean;
}

/** Input of `artifacts:create` from the app. Provenance is set by the server, never by the caller. */
export interface ArtifactCreateRequest {
  type: ArtifactType;
  name: string;
  description: string;
  icon: string;
  language?: string;
  content: string;
  /** The chat the person made it from ("Save as artifact"); its provenance is looked up on the server. */
  sessionId?: string;
  origin?: 'imported' | 'local';
  importedFrom?: string;
}

/**
 * Input of `artifacts:saveFromChat` (ART-31): Save as artifact on an answer or a block. The answer's
 * text is read from the session on the server; a block sends its content (`type` and `content`).
 */
export interface ArtifactSaveFromChatRequest {
  sessionId: string;
  messageId: string;
  /** The block's line range in the message; absent to save the whole answer as a doc. */
  block?: string;
  /** A block's artifact type and content. */
  type?: ArtifactType;
  content?: string;
  /** The name the person chose (2 to 4 words); on a save again, renames when it differs. */
  name: string;
}

/** Result of `artifacts:saveFromChat`: the artifact and whether this save made it or a new version. */
export interface ArtifactSaveFromChatResult {
  config: ArtifactConfig;
  version: number;
  created: boolean;
}

/** Input of `artifacts:update` from the app (the person's own edit). */
export interface ArtifactUpdateRequest {
  base: number;
  /**
   * The digest of the content the edit was made on. The agent's fix pass replaces its version in
   * place (`ArtifactVersion.passes`), so `base` alone cannot tell that version from what the person
   * saw: with this, a save on what was replaced meanwhile is refused as stale.
   */
  baseDigest?: string;
  content?: string;
  edits?: { old: string; new: string }[];
  changeNote?: string;
}

/** How often the editor writes the person's unsaved edits as a draft (ART-39). */
export const ARTIFACT_DRAFT_INTERVAL_MS = 5_000;

/** The person's unsaved edits to an artifact (ART-39): a draft, not a version. */
export interface ArtifactDraft {
  /** The version the person started editing */
  base: number;
  content: string;
  /** ISO time of the last write */
  savedAt: string;
}

/** Result of `artifacts:getDraft`: the draft, and the version saved since it started (the conflict banner). */
export interface ArtifactDraftState {
  draft: ArtifactDraft;
  /** Set when the artifact's current version moved past the draft's base */
  conflict: { base: number; current: number } | null;
}

/** Result of `artifacts:mergeDraft`. */
export interface ArtifactDraftMerge {
  text: string;
  /** Conflicting regions, written with both texts between markers */
  conflicts: number;
  /** The version merged with: the new draft's base */
  current: number;
  /** When the merged text was written as the draft */
  savedAt: string;
}

/** Result of `artifacts:getVersion`: the version, or why it cannot be read. */
export type ArtifactVersionResult =
  | ArtifactVersionContent
  | { error: 'unreadable'; config: ArtifactConfig; version: number };

/**
 * What an artifact tool call did, recorded by the server on the tool's message (ART-13), so the
 * chat card (ART-21) is driven by the result, never by the model's text.
 */
export interface ArtifactToolRef {
  id: string;
  version: number;
  action: 'created' | 'updated' | 'deleted';
  type?: ArtifactType;
  name?: string;
}

/** The artifact tools a session can call (ART-13). */
export const ARTIFACT_TOOL_NAMES = [
  'create_artifact',
  'update_artifact',
  'read_artifact',
  'list_artifacts',
  'delete_artifact',
  'export_artifact',
  'write_artifact_data',
  'read_rows',
  'write_rows',
] as const;
