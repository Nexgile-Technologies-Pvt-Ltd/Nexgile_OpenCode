/**
 * The knowledge base's limits (SAG-02 step 4), as pure checks the routes and the ingest job share:
 * - file names: 1 to 255 characters, no `/`, `\` or control characters (422 `validation_failed` otherwise);
 * - accepted content types: the `knowledge` object class's list (anything else is PLT-17's 415);
 * - files per project (and organisation files per organisation) and bytes per organisation: 409 `limit_reached`;
 * - kept versions: the oldest go first, never version 1 or the current one.
 */
import type { KnowledgeConfig } from './config.ts'

/** The content types a knowledge file may have (the `knowledge` object class's `contentTypes`). */
export const KNOWLEDGE_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/markdown',
  'text/plain',
  'text/html',
] as const
export type KnowledgeContentType = (typeof KNOWLEDGE_CONTENT_TYPES)[number]

export function isKnowledgeContentType(value: string): value is KnowledgeContentType {
  return (KNOWLEDGE_CONTENT_TYPES as readonly string[]).includes(value)
}

/** The file extension the converter needs for each type (markitdown-js picks its converter by extension). */
export const EXTENSION_OF: Readonly<Record<KnowledgeContentType, string>> = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/csv': '.csv',
  'text/markdown': '.md',
  'text/plain': '.txt',
  'text/html': '.html',
}

export const NAME_MAX_CHARS = 255
/** Notes are at most 200 KB of Markdown (UTF-8). */
export const NOTE_MAX_BYTES = 200 * 1024
/** Files of one upload request. */
export const FILES_PER_REQUEST = 20

/** Why a name is refused, or null when it is fine. */
export function nameProblem(name: string): string | null {
  if (name.length < 1 || name.length > NAME_MAX_CHARS) return `must be 1 to ${NAME_MAX_CHARS} characters`
  if (name.trim() !== name || name.trim().length === 0) return 'must not start or end with spaces'
  if (/[/\\]/.test(name)) return 'must not contain / or \\'
  // C0 and C1 control characters, and the line and paragraph separators
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(name)) return 'must not contain control characters'
  if (name === '.' || name === '..') return 'must not be . or ..'
  return null
}

export interface LimitUsage {
  /** Files (not deleted) where the new ones go: the project, or the organisation's own files. */
  files: number
  /** Bytes of every knowledge version of the organisation. */
  orgBytes: number
}

export type LimitBreach = { limit: 'project_files'; max: number } | { limit: 'org_bytes'; max: number }

/** Whether `newFiles` more files (`addBytes` more bytes) still fit; the breach otherwise (409 `limit_reached`). */
export function limitBreach(usage: LimitUsage, add: { newFiles: number; addBytes: number }, config: Pick<KnowledgeConfig, 'projectMaxFiles' | 'orgMaxBytes'>): LimitBreach | null {
  if (usage.files + add.newFiles > config.projectMaxFiles) return { limit: 'project_files', max: config.projectMaxFiles }
  if (usage.orgBytes + add.addBytes > config.orgMaxBytes) return { limit: 'org_bytes', max: config.orgMaxBytes }
  return null
}

/**
 * The versions to remove so that at most `kept` remain: the oldest first, never version 1 or `current` (so a file
 * always keeps where it started and what it is now). `versions` need not be sorted.
 */
export function versionsToPrune(versions: readonly number[], current: number, kept: number): number[] {
  const sorted = [...new Set(versions)].sort((a, b) => a - b)
  const excess = sorted.length - kept
  if (excess <= 0) return []
  return sorted.filter((v) => v !== 1 && v !== current).slice(0, excess)
}
