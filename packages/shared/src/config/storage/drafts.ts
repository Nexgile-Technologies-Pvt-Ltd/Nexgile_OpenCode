/**
 * Session input drafts.
 *
 * Split out of storage.ts (issue #90); storage.ts re-exports the public names.
 */

import { existsSync } from 'fs';
import { saveFileSync } from '../../utils/files.ts';
import { join } from 'path';
import { readJsonFileSync } from '../../utils/files.ts';
import { CONFIG_DIR } from '../paths.ts';
import { ensureConfigDir } from './config-file.ts';

// ============================================
// Session Input Drafts
// Persists composer state (text + attachments) per session across app restarts.
// Two shapes for attachments:
//  - Track P: { path, name } — absolute path captured via webUtils.getPathForFile
//    (file-picker / OS drag). Re-read on hydrate via file:readUserAttachment RPC.
//  - Track C: { path, name, content } — inline content for paste / web-drag Files
//    that never existed on disk. Hydrate reconstructs directly from the stored bytes.
// ============================================

export const DRAFTS_FILE = join(CONFIG_DIR, 'drafts.json');

export interface DraftAttachmentContent {
  type: 'image' | 'pdf' | 'text' | 'office' | 'audio' | 'unknown';
  mimeType: string;
  size: number;
  base64?: string;
  text?: string;
  thumbnailBase64?: string;
}

export interface DraftAttachmentRef {
  path: string;
  name: string;
  /** Inline content for attachments without a real filesystem path (paste, web-drag).
   *  When present, hydrate reconstructs from these bytes and skips any disk read. */
  content?: DraftAttachmentContent;
}

export interface SessionDraft {
  text: string;
  attachments?: DraftAttachmentRef[];
}

export interface DraftsData {
  /** The person at the computer (the desktop). A cloud workspace has several people: theirs are in `members`. */
  drafts: Record<string, SessionDraft>;
  /** Each member's own drafts by the platform's id of the person: nobody reads what another one has not sent. */
  members?: Record<string, Record<string, SessionDraft>>;
  updatedAt: number;
}

export const ATTACHMENT_CONTENT_TYPES = new Set(['image', 'pdf', 'text', 'office', 'audio', 'unknown']);

export function isAbsoluteDraftPath(p: string): boolean {
  if (!p) return false;
  if (p.startsWith('/')) return true;
  if (/^[A-Za-z]:[\\/]/.test(p)) return true;
  return false;
}

export function isDraftAttachmentContent(value: unknown): value is DraftAttachmentContent {
  if (!value || typeof value !== 'object') return false;
  const c = value as DraftAttachmentContent;
  if (!ATTACHMENT_CONTENT_TYPES.has(c.type as string)) return false;
  if (typeof c.mimeType !== 'string') return false;
  if (typeof c.size !== 'number') return false;
  if (c.base64 !== undefined && typeof c.base64 !== 'string') return false;
  if (c.text !== undefined && typeof c.text !== 'string') return false;
  if (c.thumbnailBase64 !== undefined && typeof c.thumbnailBase64 !== 'string') return false;
  return true;
}

export function isDraftAttachmentRef(value: unknown): value is DraftAttachmentRef {
  if (!value || typeof value !== 'object') return false;
  const ref = value as DraftAttachmentRef;
  if (typeof ref.path !== 'string' || typeof ref.name !== 'string') return false;
  if (ref.content !== undefined && !isDraftAttachmentContent(ref.content)) return false;
  // Post-migration guard: refs without content MUST have an absolute path. This rejects
  // the broken 0.8.11 shape (synthetic path === filename, no content) on first load —
  // user sees empty drafts once instead of attachments silently disappearing forever.
  if (ref.content === undefined && !isAbsoluteDraftPath(ref.path)) return false;
  return true;
}

export function isSessionDraft(value: unknown): value is SessionDraft {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as SessionDraft;
  if (typeof candidate.text !== 'string') return false;
  if (candidate.attachments !== undefined) {
    if (!Array.isArray(candidate.attachments)) return false;
    if (!candidate.attachments.every(isDraftAttachmentRef)) return false;
  }
  return true;
}

export function isEmptyDraft(draft: SessionDraft): boolean {
  return !draft.text && (!draft.attachments || draft.attachments.length === 0);
}

function validDrafts(raw: Record<string, unknown> | undefined): Record<string, SessionDraft> {
  const drafts: Record<string, SessionDraft> = {};
  for (const [sessionId, value] of Object.entries(raw ?? {})) {
    if (isSessionDraft(value)) drafts[sessionId] = value;
  }
  return drafts;
}

/** Whose drafts a call reads or writes: the member's own, or the one person's of the desktop. */
function draftsOf(data: DraftsData, member: string | undefined): Record<string, SessionDraft> {
  if (member === undefined) return data.drafts;
  const members = (data.members ??= {});
  return (members[member] ??= {});
}

/**
 * Load all drafts from disk. Entries that don't parse as SessionDraft
 * (e.g. pre-upgrade string drafts) are discarded silently.
 */
export function loadDraftsData(): DraftsData {
  try {
    if (!existsSync(DRAFTS_FILE)) {
      return { drafts: {}, updatedAt: 0 };
    }
    const raw = readJsonFileSync<{ drafts?: Record<string, unknown>; members?: Record<string, Record<string, unknown>>; updatedAt?: number }>(DRAFTS_FILE);
    const members = Object.entries(raw.members ?? {}).map(([member, drafts]) => [member, validDrafts(drafts)] as const);
    return { drafts: validDrafts(raw.drafts), ...(members.length > 0 ? { members: Object.fromEntries(members) } : {}), updatedAt: raw.updatedAt ?? 0 };
  } catch {
    return { drafts: {}, updatedAt: 0 };
  }
}

export function saveDraftsData(data: DraftsData): void {
  ensureConfigDir();
  data.updatedAt = Date.now();
  saveFileSync(DRAFTS_FILE, JSON.stringify(data, null, 2));
}

/**
 * Get the persisted draft for a session (text + attachment refs). In a cloud workspace `member` is
 * whose: without it, one member read (and could send) what another had written and not sent.
 */
export function getSessionDraft(sessionId: string, member?: string): SessionDraft | null {
  return draftsOf(loadDraftsData(), member)[sessionId] ?? null;
}

/**
 * Set the draft for a session. Empty drafts (no text and no attachments)
 * are removed from disk.
 */
export function setSessionDraft(sessionId: string, draft: SessionDraft, member?: string): void {
  const data = loadDraftsData();
  const drafts = draftsOf(data, member);
  if (isEmptyDraft(draft)) {
    delete drafts[sessionId];
  } else {
    drafts[sessionId] = {
      text: draft.text,
      ...(draft.attachments && draft.attachments.length > 0
        ? { attachments: draft.attachments.map(normalizeDraftAttachment) }
        : {}),
    };
  }
  saveDraftsData(data);
}

export function normalizeDraftAttachment(ref: DraftAttachmentRef): DraftAttachmentRef {
  const base: DraftAttachmentRef = { path: ref.path, name: ref.name };
  if (ref.content && isDraftAttachmentContent(ref.content)) {
    const c = ref.content;
    base.content = {
      type: c.type,
      mimeType: c.mimeType,
      size: c.size,
      ...(c.base64 !== undefined ? { base64: c.base64 } : {}),
      ...(c.text !== undefined ? { text: c.text } : {}),
      ...(c.thumbnailBase64 !== undefined ? { thumbnailBase64: c.thumbnailBase64 } : {}),
    };
  }
  return base;
}

/**
 * Put text that a Stop took back into a member's draft, after what they have there: they find it when
 * they open the chat again, also if they were not connected.
 */
export function appendToSessionDraft(sessionId: string, text: string, member?: string): void {
  if (!text) return;
  const draft = getSessionDraft(sessionId, member);
  setSessionDraft(sessionId, { ...draft, text: draft?.text ? `${draft.text}\n\n${text}` : text }, member);
}

export function deleteSessionDraft(sessionId: string, member?: string): void {
  const data = loadDraftsData();
  delete draftsOf(data, member)[sessionId];
  saveDraftsData(data);
}

/**
 * Whether somebody has words or files in the box of this chat that were not sent: the person at the computer or any
 * member. Says only that, not who or what.
 */
export function anyoneDrafts(sessionId: string): boolean {
  const data = loadDraftsData();
  return [data.drafts, ...Object.values(data.members ?? {})].some((drafts) => {
    const draft = drafts[sessionId];
    return draft !== undefined && !isEmptyDraft({ ...draft, text: draft.text.trim() });
  });
}

/**
 * Get all drafts as a record keyed by sessionId.
 */
export function getAllSessionDrafts(member?: string): Record<string, SessionDraft> {
  return draftsOf(loadDraftsData(), member);
}
