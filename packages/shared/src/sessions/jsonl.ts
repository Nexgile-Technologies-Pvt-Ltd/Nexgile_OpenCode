/**
 * JSONL Session Storage
 *
 * Helpers for reading/writing sessions in JSONL format.
 * Format: Line 1 = SessionHeader, Lines 2+ = StoredMessage (one per line)
 */

import { openSync, readSync, closeSync, existsSync, statSync, renameSync, unlinkSync } from 'fs';
import type { Stats } from 'fs';
import { open, stat, rename, unlink } from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import { basename, dirname } from 'path';
import type { SessionHeader, StoredSession, StoredMessage, SessionTokenUsage } from './types.ts';
import type { PermissionMode } from '../agent/mode-types.ts';
import { parsePermissionMode } from '../agent/mode-types.ts';
import { toPortablePath, expandPath, normalizePath } from '../utils/paths.ts';
import { debug } from '../utils/debug.ts';
import { safeJsonParse } from '../utils/files.ts';
import { brokenName, fieldsBeforeCut, isNotedBroken, keepBrokenFile, noteBrokenFile, noteReplacedFile, noteWholeFile } from '../utils/broken-files.ts';
import { onDisk } from '../utils/on-disk.ts';
import { firstLineAsync, firstLineSync, type FirstLine } from '@nexgile/session-tools-core/first-line';
import { pickSessionFields } from './utils.ts';
import { endsStopped } from './turn-stopped.ts';
import { openNewOwnFile, ownFileFlags, readOwnText, writeOwnFile } from '../sandbox/own-files.ts';

/**
 * Per-file backstop timeout for an async session-header read. Resident 8 KiB
 * reads are sub-millisecond; this only fires for a pathologically slow read we
 * couldn't rule out from metadata (e.g. a non-macOS cloud file). Generous so a
 * healthy-but-slow disk is never dropped. Only time in which the program could take
 * an answer counts: see `inTime`.
 */
export const SESSION_HEADER_READ_TIMEOUT_MS = 2000;

/** Into how many waits a timeout is divided. */
const WAITS = 20;

/**
 * Whether `reading` ends within `ms`, counted in short waits. The app does much at once when it starts. A single clock of two seconds that ran out while the program
 * was busy with something else dropped every chat that was being read just then, although each had long been read (#2305). Between two waits the program takes what
 * has come, so being busy, however long, costs one wait.
 */
async function inTime(reading: Promise<unknown>, ms: number): Promise<boolean> {
  let isDone = false;
  const done = reading.then(() => { isDone = true; }, () => { isDone = true; });
  for (let wait = 0; wait < WAITS && !isDone; wait++) {
    let clock: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([done, new Promise((next) => { clock = setTimeout(next, ms / WAITS); })]);
    clearTimeout(clock);
  }
  return isDone;
}

/**
 * Heuristic for a cloud-evicted (dataless / File-Provider-offloaded) file on
 * macOS: it reports a logical size but zero allocated blocks, so its content is
 * not resident. Opening/reading it would block on hydration (iCloud / File
 * Provider) — potentially the Electron main thread — so callers skip these
 * instead of reading them. `stat` itself is metadata-only and does NOT trigger
 * materialization, which is what makes this check safe.
 *
 * Guarded to darwin: `blocks` isn't a reliable residency signal for Windows
 * cloud reparse points, and session.jsonl is never sparse, so on macOS
 * `size > 0 && blocks === 0` reliably means "not resident".
 *
 * Exported for unit testing the heuristic; not re-exported from the package barrel.
 */
export function isLikelyEvicted(stats: Pick<Stats, 'size' | 'blocks'>): boolean {
  return process.platform === 'darwin' && stats.size > 0 && stats.blocks === 0;
}

// ============================================================
// Session Path Portability
// ============================================================

const SESSION_PATH_TOKEN = '{{SESSION_PATH}}';

/**
 * Replace absolute session directory paths with a portable token.
 * Applied after JSON.stringify so paths embedded anywhere in message content
 * (datatable src, planPath, attachment storedPath, etc.) are made portable.
 */
export function makeSessionPathPortable(jsonLine: string, sessionDir: string): string {
  if (!sessionDir) return jsonLine;
  const normalized = normalizePath(sessionDir);
  let result = jsonLine.replaceAll(normalized, SESSION_PATH_TOKEN);
  // On Windows, also replace JSON-escaped backslash paths
  // (JSON.stringify escapes \ to \\, so C:\foo becomes C:\\foo in JSON strings)
  if (sessionDir !== normalized) {
    const jsonEscaped = sessionDir.replaceAll('\\', '\\\\');
    result = result.replaceAll(jsonEscaped, SESSION_PATH_TOKEN);
  }
  return result;
}

/**
 * Expand the portable session path token back to an absolute path.
 * Applied before JSON.parse so all path references resolve correctly at runtime.
 */
export function expandSessionPath(jsonLine: string, sessionDir: string): string {
  if (!jsonLine.includes(SESSION_PATH_TOKEN)) return jsonLine;
  return jsonLine.replaceAll(SESSION_PATH_TOKEN, normalizePath(sessionDir));
}

function normalizePermissionMode(value: unknown): PermissionMode | undefined {
  if (typeof value !== 'string') return undefined;
  return parsePermissionMode(value) ?? undefined;
}

function normalizeHeaderPermissionModes<T extends SessionHeader>(header: T): T {
  const permissionMode = normalizePermissionMode(header.permissionMode);
  const previousPermissionMode = normalizePermissionMode(header.previousPermissionMode);

  if (permissionMode) {
    header.permissionMode = permissionMode;
  } else {
    delete (header as Partial<SessionHeader>).permissionMode;
  }

  if (previousPermissionMode) {
    header.previousPermissionMode = previousPermissionMode;
  } else {
    delete (header as Partial<SessionHeader>).previousPermissionMode;
  }

  return header;
}

/** Whether a first line that could be read is the header of a chat: not a message, and not something that only happens to be JSON. */
const isHeader = (value: unknown): value is SessionHeader => {
  const header = value as Partial<SessionHeader> | null;
  return !!header && typeof header === 'object' && typeof header.id === 'string' && typeof header.workspaceRootPath === 'string';
};

/** A stored header line as the header readers return it: session paths expanded, permission modes normalized. Throws for a line that is no header. */
function parseHeaderLine(line: string, sessionFile: string): SessionHeader {
  const header = safeJsonParse(expandSessionPath(line, dirname(sessionFile)));
  if (!isHeader(header)) throw new Error('The first line is not the header of a chat');
  return normalizeHeaderPermissionModes(header);
}

/**
 * Read only the header (first line) from a session.jsonl file.
 * Uses low-level fs to read minimal bytes for fast list loading.
 */
export function readSessionHeader(sessionFile: string): SessionHeader | null {
  let fd: number | undefined;
  try {
    // Skip cloud-evicted files: reading one would block this (often the Electron
    // main) thread on hydration. statSync is metadata-only and never materializes.
    if (isLikelyEvicted(statSync(sessionFile))) {
      debug('[jsonl] Skipping cloud-evicted session header (sync):', sessionFile);
      return null;
    }

    const file = fd = openSync(sessionFile, ownFileFlags());
    const { line } = firstLineSync((into, at) => readSync(file, into, 0, into.length, at));
    return parseHeaderLine(line.toString('utf-8'), sessionFile);
  } catch (error) {
    debug('[jsonl] Failed to read session header:', sessionFile, error);
    return null;
  } finally {
    // Always release the descriptor — a throw between openSync and the old
    // closeSync (e.g. readSync EINTR on a dataless file) used to leak it.
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* already closed / gone */ }
    }
  }
}

/**
 * Read full session from JSONL file.
 * Parses header and all message lines.
 */
export function readSessionJsonl(sessionFile: string): StoredSession | null {
  try {
    const content = readOwnText(sessionFile);
    const lines = content.split('\n').filter(Boolean);

    const firstLine = lines[0];
    if (!firstLine) return null;

    const sessionDir = dirname(sessionFile);
    const header = parseHeaderLine(firstLine, sessionFile);
    // Parse messages resiliently: skip lines that fail to parse (e.g. truncated by crash)
    // rather than losing the entire session's messages.
    // Expand session path tokens before parsing so embedded paths resolve correctly.
    const expandedMessageLines = lines.slice(1).map(line => expandSessionPath(line, sessionDir));
    const messages = parseMessagesResilient(expandedMessageLines, sessionFile);

    // Migration: For sessions created before sdkCwd was added, use workingDirectory as fallback.
    // This is correct because the old code used workingDirectory for SDK's cwd parameter.
    const workingDir = header.workingDirectory ? expandPath(header.workingDirectory) : undefined;
    const sdkCwd = header.sdkCwd ? expandPath(header.sdkCwd) : workingDir;

    return {
      ...pickSessionFields(header),
      // Path expansion for portable paths
      workspaceRootPath: expandPath(header.workspaceRootPath),
      workingDirectory: workingDir,
      additionalDirectories: header.additionalDirectories?.length ? header.additionalDirectories.map(dir => expandPath(dir)) : undefined,
      sdkCwd,
      // Runtime fields
      messages,
      tokenUsage: header.tokenUsage,
    } as StoredSession;
  } catch (error) {
    debug('[jsonl] Failed to read session:', sessionFile, error);
    return null;
  }
}

/**
 * Write session to JSONL format using atomic write (write-to-temp-then-rename).
 * Prevents file corruption if the process crashes mid-write: either the old
 * file remains intact or the new file is fully written. Never a partial file.
 *
 * Line 1: Header with pre-computed metadata
 * Lines 2+: Messages (one per line)
 */
export function writeSessionJsonl(sessionFile: string, session: StoredSession): void {
  const header = createSessionHeader(session);
  const sessionDir = dirname(sessionFile);

  const lines = [
    makeSessionPathPortable(JSON.stringify(header), sessionDir),
    ...session.messages.map(m => makeSessionPathPortable(JSON.stringify(m), sessionDir)),
  ];

  const tmpFile = sessionFile + '.tmp';
  writeOwnFile(tmpFile, lines.join('\n') + '\n');
  replaceSessionFileSync(tmpFile, sessionFile);
}

/**
 * Moves a session's new copy (`session.jsonl.tmp`) over its file. A rename replaces the file in one step, so a
 * process killed meanwhile leaves the old copy or the new one. Only where the rename is refused for another reason
 * than a missing copy (Windows, while another process holds the file open) is the file removed first. Removing it
 * first everywhere lost the chat of a process killed between the two steps: only the `.tmp` was left, and the next
 * start deleted it (DSK-13).
 */
export function replaceSessionFileSync(tmpFile: string, sessionFile: string): void {
  keepBrokenFile(sessionFile);
  try {
    renameSync(tmpFile, sessionFile);
    return;
  } catch (error) {
    // No copy to move in: keep the file
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw error;
  }
  try { unlinkSync(sessionFile); } catch { /* ignore if doesn't exist */ }
  renameSync(tmpFile, sessionFile);
}

/** Errors with which Windows refuses to rename over a file another process holds open, or a read-only one. */
const REPLACE_REFUSED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'EEXIST']);

/**
 * The waits before Windows is asked again to rename over a file it refused, about 0.6 s in all. A
 * refusal is mostly brief: a reader or a virus scanner that has just opened the file.
 */
const REPLACE_RETRY_MS = [10, 20, 40, 80, 160, 320];

/**
 * Move a finished temp file over `target` in one step, so a reader finds the old file or the new
 * one, never none: a chat whose messages load while its file is missing loads empty, and its next
 * save drops the transcript. Node and Bun replace an existing file on every platform. Windows can
 * refuse while another process holds the file open, or when it's read-only: it is asked again a few
 * times (`REPLACE_RETRY_MS`), and only when it still refuses is the file deleted first.
 */
async function replaceFile(tmpFile: string, target: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmpFile, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !code || !REPLACE_REFUSED_CODES.has(code)) throw error;
      if (attempt >= REPLACE_RETRY_MS.length) break;
      await new Promise((resolve) => setTimeout(resolve, REPLACE_RETRY_MS[attempt]));
    }
  }
  await unlink(target).catch(() => { /* missing, or locked: the rename reports it */ });
  await rename(tmpFile, target);
}

/**
 * Change fields of a session.jsonl header (line 1) and copy the message lines over byte for byte,
 * streamed: a metadata change on a session whose messages aren't loaded then neither parses nor
 * holds its transcript. A key set to `undefined` is removed. The header is patched as stored
 * (portable paths stay as they are), so patch only fields that hold no paths. Atomic: the new file is
 * written to a temp file, which then replaces it (`replaceFile`); `beforeReplace` gets the new header,
 * as the header readers will return it, just before that. Returns false when the file or its header
 * can't be read; throws when writing fails.
 *
 * Callers inside the app go through `sessionPersistenceQueue.patchHeader`, which orders this after
 * the session's queued writes.
 */
export async function rewriteSessionHeader(
  sessionFile: string,
  patch: Partial<Record<keyof SessionHeader, unknown>>,
  beforeReplace?: (header: SessionHeader) => void,
): Promise<boolean> {
  let handle: FileHandle;
  try {
    handle = await open(sessionFile, ownFileFlags());
  } catch (error) {
    debug('[jsonl] Failed to open session file for header rewrite:', sessionFile, error);
    return false;
  }

  const tmpFile = sessionFile + '.header.tmp';
  let headerLine: string;
  try {
    const stored = await readStoredHeader(handle, sessionFile);
    if (!stored) return false;
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete stored.header[key];
      else stored.header[key] = value;
    }
    headerLine = JSON.stringify(stored.header);
    // The lines come from the handle the header was read from, so they belong to that header even
    // if the file is replaced meanwhile
    await writeHeaderPatchedCopy(tmpFile, headerLine, handle, stored.messagesStart);
  } catch (error) {
    await unlink(tmpFile).catch(() => { /* never written */ });
    throw error;
  } finally {
    await handle.close().catch(() => { /* already closed */ });
  }

  try {
    beforeReplace?.(parseHeaderLine(headerLine, sessionFile));
    const isBroken = isNotedBroken(sessionFile);
    await replaceFile(tmpFile, sessionFile);
    // The new file holds the same lines, also the one that cannot be read
    if (isBroken) noteBrokenFile(sessionFile);
  } catch (error) {
    // When Windows deleted the file before a rename that still failed, the temp is the only copy left
    if (existsSync(sessionFile)) await unlink(tmpFile).catch(() => { /* already gone */ });
    throw error;
  }
  return true;
}

/** How much of the message lines `writeHeaderPatchedCopy` reads at a time. */
const COPY_CHUNK_BYTES = 256 * 1024;

/**
 * Write `headerLine` and then the bytes of `source` from `messagesStart` on (-1: none) into `tmpFile`,
 * a chunk at a time. Plain reads of the handle, not `handle.createReadStream`: under Bun 1.3.10 on
 * Windows that stream kept the session file open after `handle.close()`, so Windows refused every
 * rename over it and each header patch fell back to deleting the file first (DSK-06).
 */
async function writeHeaderPatchedCopy(
  tmpFile: string,
  headerLine: string,
  source: FileHandle,
  messagesStart: number,
): Promise<void> {
  const out = await openNewOwnFile(tmpFile);
  try {
    await writeAll(out, Buffer.from(headerLine + '\n', 'utf-8'));
    const chunk = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
    for (let position = messagesStart; position !== -1;) {
      const { bytesRead } = await source.read(chunk, 0, chunk.length, position);
      await writeAll(out, chunk.subarray(0, bytesRead));
      position = bytesRead === 0 ? -1 : position + bytesRead;
    }
    await onDisk(out);
  } finally {
    await out.close();
  }
}

/** Write all of `data` at the handle's current position (a write may take only part of it). */
async function writeAll(handle: FileHandle, data: Buffer): Promise<void> {
  for (let offset = 0; offset < data.length;) {
    const { bytesWritten } = await handle.write(data, offset, data.length - offset);
    offset += bytesWritten;
  }
}

/** The header of an open session file, as stored, and the offset of its first message line (-1: none). */
async function readStoredHeader(
  handle: FileHandle,
  sessionFile: string,
): Promise<{ header: Record<string, unknown>; messagesStart: number } | null> {
  let first: FirstLine;
  try {
    first = await firstLineAsync(async (into, at) => (await handle.read(into, 0, into.length, at)).bytesRead);
  } catch (error) {
    debug('[jsonl] Failed to read session header for rewrite:', sessionFile, error);
    return null;
  }

  let header: unknown;
  try {
    header = safeJsonParse(first.line.toString('utf-8'));
  } catch (error) {
    debug('[jsonl] Unreadable session header, not rewritten:', sessionFile, error);
    return null;
  }
  if (!header || typeof header !== 'object' || Array.isArray(header)) return null;
  return { header: header as Record<string, unknown>, messagesStart: first.next };
}

/** `replaceSessionFileSync`, without blocking. */
export async function replaceSessionFile(tmpFile: string, sessionFile: string): Promise<void> {
  keepBrokenFile(sessionFile);
  try {
    await rename(tmpFile, sessionFile);
    return;
  } catch (error) {
    // No copy to move in: keep the file
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw error;
  }
  try { await unlink(sessionFile); } catch { /* ignore if doesn't exist */ }
  await rename(tmpFile, sessionFile);
}

/**
 * What a write cut off left beside a session's file, settled before the file is read. A `.tmp` next to the file is
 * a copy that never landed and goes. A `.tmp` without the file is the chat's only copy (a write stopped between
 * removing the file and moving the copy in, where the rename was refused, or a first write): it becomes the file
 * when its header line is whole, and goes otherwise.
 */
export function settleSessionTmpSync(sessionFile: string): void {
  const tmpFile = sessionFile + '.tmp';
  if (!existsSync(tmpFile)) return;
  try {
    if (!existsSync(sessionFile) && readSessionHeader(tmpFile)) renameSync(tmpFile, sessionFile);
    else unlinkSync(tmpFile);
  } catch { /* best effort */ }
}

/**
 * Create a SessionHeader from a StoredSession.
 * Pre-computes messageCount, preview, and lastMessageRole for fast list loading.
 * Uses pickSessionFields() to ensure all persistent fields are included.
 */
export function createSessionHeader(session: StoredSession): SessionHeader {
  return {
    ...pickSessionFields(session),
    // Path conversion for portability
    workspaceRootPath: toPortablePath(session.workspaceRootPath),
    // Override lastUsedAt with current timestamp (save time, not original)
    lastUsedAt: Date.now(),
    // Pre-computed fields
    messageCount: session.messages.length,
    lastMessageRole: extractLastMessageRole(session.messages),
    preview: extractPreview(session.messages),
    tokenUsage: session.tokenUsage,
    lastFinalMessageId: extractLastFinalMessageId(session.messages),
    lastTurnStopped: endsStopped(session.messages) || undefined,
  } as SessionHeader;
}

/**
 * Extract the role of the last message for badge display.
 * Only returns roles that are meaningful for UI display (user, assistant, plan, tool, error).
 */
function extractLastMessageRole(messages: StoredMessage[]): SessionHeader['lastMessageRole'] {
  const lastMessage = messages[messages.length - 1];
  if (!lastMessage) return undefined;
  // Map message types to the subset we care about for display
  const role = lastMessage.type;
  if (role === 'user' || role === 'assistant' || role === 'plan' || role === 'tool' || role === 'error') {
    return role;
  }
  return undefined;
}

/**
 * Extract the ID of the last final (non-intermediate) assistant message.
 * Used for unread detection in session list without loading all messages.
 */
function extractLastFinalMessageId(messages: StoredMessage[]): string | undefined {
  // Walk backwards to find the last assistant message that isn't intermediate
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.type === 'assistant' && !msg.isIntermediate) {
      return msg.id;
    }
  }
  return undefined;
}

/**
 * Extract preview from the first user message the person can see.
 * Sanitizes by stripping special blocks and normalizing whitespace.
 * Returns first 150 chars.
 */
function extractPreview(messages: StoredMessage[]): string | undefined {
  // A hidden message (a thread's brief, a background nudge) reaches the model only, and one with a sender (the app's
  // reminder to a thread, its coordinator, GitHub's news) is nobody's own words: never the preview
  const firstUserMessage = messages.find(m => m.type === 'user' && !m.hidden && !m.sender);
  if (!firstUserMessage?.content) return undefined;

  // Sanitize: strip special blocks, tags, and bracket mentions, normalize whitespace
  const sanitized = firstUserMessage.content
    .replace(/<edit_request>[\s\S]*?<\/edit_request>/g, '') // Strip entire edit_request blocks
    .replace(/<[^>]+>/g, '')     // Strip remaining XML/HTML tags
    .replace(/\[skill:(?:[\w-]+:)?[\w-]+\]/g, '')   // Strip [skill:...] mentions
    .replace(/\[source:[\w-]+\]/g, '')              // Strip [source:...] mentions
    .replace(/\[file:[^\]]+\]/g, '')                // Strip [file:...] mentions
    .replace(/\[folder:[^\]]+\]/g, '')              // Strip [folder:...] mentions
    .replace(/\s+/g, ' ')        // Collapse whitespace (including newlines)
    .trim();

  return sanitized.substring(0, 150) || undefined;
}

/** Why there is no header: `broken`, the file is here and its first line is none; `late`, it was not read in time; `away`, there is no file to read (gone, closed, offloaded). */
export type NoSessionHeader = 'broken' | 'late' | 'away';

/**
 * Async version of readSessionHeader for parallel I/O off the main thread, which also says why there is none.
 * Uses fs/promises so reads run on the libuv threadpool.
 *
 * Resilience (see #1113): a `stat` pre-check skips cloud-evicted files without
 * opening them, and the whole operation is wrapped in a per-file timeout
 * backstop. The inner read never rejects; if the backstop fires, the abandoned
 * read still settles and closes its own handle in the background, so there is no
 * descriptor leak and no unhandled rejection.
 */
export async function lookAtSessionHeader(sessionFile: string, timeoutMs = SESSION_HEADER_READ_TIMEOUT_MS): Promise<SessionHeader | NoSessionHeader> {
  const read: Promise<SessionHeader | NoSessionHeader> = (async () => {
    let line: string;
    try {
      // Skip cloud-evicted files without opening them (see isLikelyEvicted).
      if (isLikelyEvicted(await stat(sessionFile))) {
        debug('[jsonl] Skipping cloud-evicted session header (async):', sessionFile);
        return 'away';
      }

      const handle = await open(sessionFile, ownFileFlags());
      try {
        line = (await firstLineAsync(async (into, at) => (await handle.read(into, 0, into.length, at)).bytesRead)).line.toString('utf-8');
      } finally {
        await handle.close().catch(() => { /* already closed / gone */ });
      }
    } catch (error) {
      debug('[jsonl] Failed to read session header async:', sessionFile, error);
      return 'away';
    }
    try {
      return parseHeaderLine(line, sessionFile);
    } catch (error) {
      debug('[jsonl] The first line of a session is no header:', sessionFile, error);
      return 'broken';
    }
  })();

  if (await inTime(read, timeoutMs)) return read;
  // Backstop fired. `read` keeps running and closes its handle: nothing to clean up here beyond logging.
  debug(`[jsonl] Session header read timed out after ${timeoutMs}ms:`, sessionFile);
  return 'late';
}

/** `lookAtSessionHeader` for whoever only wants the header. */
export async function readSessionHeaderAsync(sessionFile: string, opts?: { timeoutMs?: number }): Promise<SessionHeader | null> {
  const header = await lookAtSessionHeader(sessionFile, opts?.timeoutMs);
  return typeof header === 'string' ? null : header;
}

/**
 * A chat whose first line cannot be read has all its messages, and was in no list any more (#2305). Here the first line is written again: from what the broken one
 * still tells and from the messages. The file as it was stays beside the new one. Null when no message can be read either: then the file is left as it is.
 */
export function mendSessionFile(sessionFile: string): SessionHeader | null {
  const newFile = `${sessionFile}.tmp`;
  try {
    const sessionDir = dirname(sessionFile);
    const stats = statSync(sessionFile);
    if (isLikelyEvicted(stats)) return null;
    const lines = readOwnText(sessionFile).split('\n').filter(Boolean).map(line => expandSessionPath(line, sessionDir));
    try { return parseHeaderLine(lines[0] ?? '', sessionFile); } catch { /* it is broken indeed */ }
    // The line of the header may be the one that went, so that the first one is a message
    const messages = parseMessagesResilient(lines);
    const [first, last] = [messages[0], messages.at(-1)];
    if (!first || !last) { noteBrokenFile(sessionFile); return null; }
    const told = fieldsBeforeCut(lines[0]!);
    const session = {
      ...pickSessionFields(told),
      id: basename(sessionDir),
      workspaceRootPath: dirname(dirname(sessionDir)),
      createdAt: typeof told.createdAt === 'number' ? told.createdAt : first.timestamp ?? stats.mtimeMs,
      lastUsedAt: last.timestamp ?? stats.mtimeMs,
      lastMessageAt: last.timestamp ?? stats.mtimeMs,
      messages,
      tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0, ...(told.tokenUsage as object | undefined) },
    } as StoredSession;
    const text = [createSessionHeader(session), ...messages].map(line => `${makeSessionPathPortable(JSON.stringify(line), sessionDir)}\n`).join('');
    writeOwnFile(newFile, text);
    // The new one stands before the old one goes: whoever is stopped between the two leaves a copy that the next start takes (settleSessionTmpSync)
    const copy = brokenName(sessionFile);
    renameSync(sessionFile, copy);
    renameSync(newFile, sessionFile);
    noteReplacedFile(sessionFile, copy);
    debug(`[jsonl] Wrote the first line of a session again from its ${messages.length} message(s):`, sessionFile);
    return readSessionHeader(sessionFile);
  } catch (error) {
    debug('[jsonl] A session with a broken first line could not be mended:', sessionFile, error);
    if (existsSync(sessionFile)) try { unlinkSync(newFile); } catch { /* not written */ }
    return null;
  }
}

/**
 * Read only messages from a JSONL file (skips header).
 * Used for lazy loading when session is selected.
 * Resilient to corrupted/truncated lines (skips them instead of failing entirely).
 */
export function readSessionMessages(sessionFile: string): StoredMessage[] {
  try {
    const content = readOwnText(sessionFile);
    const lines = content.split('\n').filter(Boolean);
    // Skip first line (header), expand session path tokens, parse rest as messages resiliently
    const sessionDir = dirname(sessionFile);
    const expandedLines = lines.slice(1).map(line => expandSessionPath(line, sessionDir));
    return parseMessagesResilient(expandedLines, sessionFile);
  } catch (error) {
    debug('[jsonl] Failed to read session messages:', sessionFile, error);
    return [];
  }
}

/**
 * Parse message lines resiliently: skip lines that fail JSON.parse
 * (e.g. truncated by a crash mid-write) rather than losing all messages.
 * `sessionFile`, where they stand, is noted when one was left out: the person is told, and the next save keeps the file as it was (#2305).
 */
function parseMessagesResilient(lines: string[], sessionFile?: string): StoredMessage[] {
  const messages: StoredMessage[] = [];
  for (const line of lines) {
    try {
      const message = JSON.parse(line) as StoredMessage | null;
      // `null`, a number, a list, the header of a chat: JSON, and no message. One of them kept the whole chat from opening (#2305)
      if (typeof message?.type === 'string') messages.push(message);
    } catch {
      // Corrupted/truncated line (likely from a crash during write).
      // Skip it and continue — losing one message is better than losing all.
      debug('[jsonl] Skipping corrupted message line (truncated?):', line.substring(0, 100));
    }
  }
  if (sessionFile) (messages.length < lines.length ? noteBrokenFile : noteWholeFile)(sessionFile);
  return messages;
}
