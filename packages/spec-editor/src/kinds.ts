/**
 * Spec document kinds, the size limits and the error the codec throws for an oversized document.
 */
import { MAX_CONTRACT_BYTES } from '@nexgile/spec-model/contracts/files'
import { MAX_PROJECT_DOC_BYTES } from '@nexgile/spec-model/project-docs'

/**
 * Every document the Specs product edits: the three spec documents (requirements or bugfix, design, tasks), steering
 * and product documents, system design, project skills (SSK-1), a knowledge note's text (KB-3, `knowledge`),
 * feature documents (DOC-1) and API contracts (DSI-1, `contract`), whose text is YAML or JSON and not Markdown.
 */
export type SpecDocumentKind = 'requirements' | 'bugfix' | 'design' | 'tasks' | 'steering' | 'product' | 'system_design' | 'skill' | 'knowledge' | 'feature' | 'contract'

export const SPEC_DOCUMENT_KINDS: readonly SpecDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill', 'knowledge', 'feature', 'contract']

export function isSpecDocumentKind(value: unknown): value is SpecDocumentKind {
  return typeof value === 'string' && (SPEC_DOCUMENT_KINDS as readonly string[]).includes(value)
}

/** Whether a document of the kind is source text (an API contract's YAML or JSON), kept as one block of code and never read as Markdown. */
export function kindIsSource(kind: SpecDocumentKind): boolean {
  return kind === 'contract'
}

/** The kinds whose text is Markdown: every kind but the source kinds ({@link kindIsSource}). */
export const MARKDOWN_DOCUMENT_KINDS: readonly SpecDocumentKind[] = SPEC_DOCUMENT_KINDS.filter((kind) => !kindIsSource(kind))

/**
 * Kinds whose first node may be YAML front matter (`---` … `---`), as steering files have (system design documents too,
 * SPC-09, and skills, SSK-1). LNG-3: a requirements document and a bug report too, for their language
 * ({@link kindHasLanguageOnly}).
 */
export function kindHasFrontMatter(kind: SpecDocumentKind): boolean {
  return kind === 'steering' || kind === 'product' || kind === 'system_design' || kind === 'skill' || kindHasLanguageOnly(kind)
}

/**
 * LNG-3: kinds whose front matter says the document's language (`language: de`) and nothing else is read from it. In
 * them only front matter with a `language` is front matter: a document that starts with a line of dashes for another
 * reason stays the rule and the text it always was.
 */
export function kindHasLanguageOnly(kind: SpecDocumentKind): boolean {
  return kind === 'requirements' || kind === 'bugfix'
}

/**
 * Kinds in which tests, tasks and people name an item of a list by its number or its ID (criterion 4.2 of the
 * requirements, REQ-PAY-003 of a feature): it stays when an item comes or goes.
 */
export function kindNamesItems(kind: SpecDocumentKind): boolean {
  return kind === 'requirements' || kind === 'bugfix' || kind === 'feature'
}

/** The largest spec document the Specs product stores, in UTF-8 bytes (512 KB, SPC-01). */
export const SPECS_MAX_DOCUMENT_BYTES = 512 * 1024

/** The largest knowledge note (KB-3), in UTF-8 bytes: what New note takes (`KNOWLEDGE_NOTE_MAX_BYTES`, 200 KB). */
export const KNOWLEDGE_DOCUMENT_MAX_BYTES = 200 * 1024

/**
 * The largest document of a kind, in UTF-8 bytes (SPC-08 step 4): product and steering documents are exported as
 * steering files, which the desktop cuts at 256 KB (`MAX_STEERING_FILE_BYTES`), so they hold at most that, and so do
 * system design documents (SPC-09), exported into the steering folder by default, skills (SSK-1), exported as the
 * `SKILL.md` files the desktop reads, and feature documents (DOC-1), project documents like them; a knowledge note
 * {@link KNOWLEDGE_DOCUMENT_MAX_BYTES} (KB-3); an API contract 2 MB (DSI-1); every other kind {@link SPECS_MAX_DOCUMENT_BYTES}.
 */
export function documentByteLimit(kind: SpecDocumentKind): number {
  if (kind === 'knowledge') return KNOWLEDGE_DOCUMENT_MAX_BYTES
  if (kind === 'contract') return MAX_CONTRACT_BYTES
  return kind === 'steering' || kind === 'product' || kind === 'system_design' || kind === 'skill' || kind === 'feature' ? MAX_PROJECT_DOC_BYTES : SPECS_MAX_DOCUMENT_BYTES
}

/**
 * The largest document of a kind where the service has a configured limit for its Markdown documents
 * (`SPECS_MAX_DOCUMENT_BYTES` of platform-api): the smaller of the two. An API contract is a file of its own size
 * (DSI-1), so the configured limit does not count for it.
 */
export function documentMaxBytes(kind: SpecDocumentKind, configured: number): number {
  return kind === 'contract' ? documentByteLimit(kind) : Math.min(configured, documentByteLimit(kind))
}

/** A document larger than {@link SPECS_MAX_DOCUMENT_BYTES}. The message carries sizes only, never document text. */
export class SpecDocTooLarge extends Error {
  readonly code = 'spec_doc_too_large'
  constructor(readonly bytes: number, readonly limit: number = SPECS_MAX_DOCUMENT_BYTES) {
    super(`The document is ${bytes} bytes; the limit is ${limit} bytes.`)
    this.name = 'SpecDocTooLarge'
  }
}

/** UTF-8 length of a string without allocating its bytes. */
export function utf8Length(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

/** Throws {@link SpecDocTooLarge} when the text is over the limit. */
export function assertSpecDocSize(markdown: string, limit: number = SPECS_MAX_DOCUMENT_BYTES): void {
  // A string of n UTF-16 units is at most 3n bytes: skip the count for short texts.
  if (markdown.length * 3 <= limit) return
  const bytes = utf8Length(markdown)
  if (bytes > limit) throw new SpecDocTooLarge(bytes, limit)
}
