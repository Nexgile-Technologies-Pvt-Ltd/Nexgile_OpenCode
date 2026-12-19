/**
 * The knowledge base's limits (SAG-02 step 4), as pure checks the routes and the ingest job share:
 * - file names: 1 to 255 characters, no `/`, `\` or control characters (400 `validation_failed` otherwise);
 * - accepted content types: the `knowledge` object class's list (anything else is PLT-17's 415);
 * - files per project (and organisation files per organisation) and bytes per organisation: 422 `limit_reached`
 *   (the API's existing code, SPC-01);
 * - kept versions: the oldest go first, never version 1 or the current one.
 */
import {
  isKnowledgeImageType,
  KNOWLEDGE_CONTENT_TYPES,
  KNOWLEDGE_FILES_PER_REQUEST,
  KNOWLEDGE_IMAGE_MAX_BYTES,
  KNOWLEDGE_NAME_MAX_CHARS,
  KNOWLEDGE_NOTE_MAX_BYTES,
  knowledgeNameProblem,
  type KnowledgeContentType,
} from '@nexgile/platform-client/schemas/specs-knowledge'
import type { KnowledgeConfig } from './config.ts'

/** The content types a knowledge file may have (the `knowledge` object class's `contentTypes`; the API's list). */
export { KNOWLEDGE_CONTENT_TYPES, type KnowledgeContentType }

/** KB-1: images are kept as they are, never converted (their text is their name and description). */
export { isKnowledgeImageType }
/** KB-1: an image's size limit (413 above it), below KNOWLEDGE_FILE_MAX_BYTES's default. */
export const IMAGE_MAX_BYTES = KNOWLEDGE_IMAGE_MAX_BYTES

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
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
}

export const NAME_MAX_CHARS = KNOWLEDGE_NAME_MAX_CHARS
/** Notes are at most 200 KB of Markdown (UTF-8). */
export const NOTE_MAX_BYTES = KNOWLEDGE_NOTE_MAX_BYTES
/** Files of one upload request. */
export const FILES_PER_REQUEST = KNOWLEDGE_FILES_PER_REQUEST

/** Why a name is refused, or null when it is fine (the API's rule, `knowledgeNameProblem`). */
export const nameProblem = knowledgeNameProblem

export interface LimitUsage {
  /** Files (not deleted) where the new ones go: the project, or the organisation's own files. */
  files: number
  /** Bytes of every knowledge version of the organisation. */
  orgBytes: number
}

export type LimitBreach = { limit: 'project_files'; max: number } | { limit: 'org_bytes'; max: number }

/** Whether `newFiles` more files (`addBytes` more bytes) still fit; the breach otherwise (`limit_reached`). */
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
