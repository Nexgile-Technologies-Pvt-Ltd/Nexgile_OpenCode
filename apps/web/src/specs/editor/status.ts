/**
 * What the spec page says about the connection (SPC-03 step 6): one line per SPC-02 provider status, each an i18n
 * key under `specs.editor.status.*`, plus the reason a document is read-only. Also the label colours of other
 * people's carets and the paste limits. Pure, so it is tested without a browser.
 */
import { documentByteLimit, kindHasLanguageOnly, SPECS_MAX_DOCUMENT_BYTES, utf8Length, type CollabReadOnlyReason, type CollabStatus, type SpecDocumentKind } from '@nexgile/spec-editor'

export type StatusTone = 'neutral' | 'busy' | 'warning' | 'danger'

export interface StatusLine {
  /** `specs.editor.status.*` (`off` for OPS-16's kill switch). */
  key: string
  tone: StatusTone
  /** `data-collab-status` on the page: the provider's own status word (tests wait on it). */
  status: CollabStatus | 'saving'
}

/** True for the documents of a project's Product area (SPC-08): 256 KB, front matter, steering export. */
export function isProjectDocKind(kind: SpecDocumentKind | null | undefined): kind is 'product' | 'steering' {
  return kind === 'product' || kind === 'steering'
}

/**
 * The line for a provider status; `pending` is the number of local edits the server has not been sent yet. `kind`
 * names the size limit of `too-large` (256 KB for product and steering documents, SPC-08, and skills, SSK-1; 200 KB for a
 * knowledge note, KB-3; 2 MB for an API contract, DSI-1). `keepsCopy` is false when the browser refused to keep the offline copy.
 * `onlyReads`: this person changes nothing here, so nothing of theirs is kept or sent (#2231).
 * `noChanges`: the server answers, and takes no change at the moment (or has what was typed and cannot store it): nobody is offline then.
 */
export function statusLine(status: CollabStatus, reason: CollabReadOnlyReason | null, pending: number, kind?: SpecDocumentKind, keepsCopy = true, onlyReads = false, noChanges = false): StatusLine {
  switch (status) {
    case 'connecting':
    case 'connected':
      return { key: 'specs.editor.status.connecting', tone: 'busy', status }
    case 'synced':
      if (noChanges) return { key: keepsCopy ? 'specs.editor.status.noChanges' : 'specs.editor.status.noChangesNotKept', tone: 'warning', status }
      return pending > 0 ? { key: 'specs.editor.status.saving', tone: 'busy', status: 'saving' } : { key: 'specs.editor.status.saved', tone: 'neutral', status }
    case 'offline':
      if (noChanges) return { key: onlyReads && pending === 0 ? 'specs.editor.status.noChangesReading' : keepsCopy ? 'specs.editor.status.noChanges' : 'specs.editor.status.noChangesNotKept', tone: 'warning', status }
      return { key: onlyReads && pending === 0 ? 'specs.editor.status.offlineReading' : keepsCopy ? 'specs.editor.status.offline' : 'specs.editor.status.offlineNotKept', tone: 'warning', status }
    case 'read-only':
      return reason === 'feature_disabled'
        ? { key: 'specs.editor.status.off', tone: 'warning', status }
        : { key: 'specs.editor.status.readOnly', tone: 'neutral', status }
    case 'denied':
      return { key: 'specs.editor.status.noAccess', tone: 'danger', status }
    case 'too-large':
      // KB-3: a knowledge note stops at 200 KB, and says so
      if (kind === 'knowledge') return { key: 'specs.knowledge.editor.tooLarge', tone: 'danger', status }
      if (kind === 'contract') return { key: 'specs.contracts.source.tooLarge', tone: 'danger', status }
      return { key: kind && documentByteLimit(kind) < SPECS_MAX_DOCUMENT_BYTES ? 'specs.productDocs.status.tooLarge' : 'specs.editor.status.tooLarge', tone: 'danger', status }
    case 'signed-out':
      return { key: 'specs.editor.status.signedOut', tone: 'warning', status }
    case 'offline-stale':
      return { key: 'specs.editor.status.offlineStale', tone: 'warning', status }
    case 'unreadable':
      return { key: 'specs.editor.status.unreadable', tone: 'danger', status }
  }
}

/**
 * Why a document is read-only for this person, as a sentence key (null when it is not, or for the kill switch, which the
 * status line says). `maySuggest`: Suggesting is offered, so the sentence names what the role does let them do. `isOnlyRead`: the project can
 * only be read, whatever somebody's role is.
 */
export function readOnlyReasonKey(reason: CollabReadOnlyReason | null, { maySuggest = false, isOnlyRead = false } = {}): string | null {
  switch (reason) {
    case 'role': return isOnlyRead ? 'specs.closing.note.onlyRead' : maySuggest ? 'specs.editor.readOnly.roleSuggests' : 'specs.editor.readOnly.role'
    case 'locked': return 'specs.editor.readOnly.locked'
    case 'rights_changed': return 'specs.editor.readOnly.rightsChanged'
    default: return null
  }
}

// ── Caret labels ────────────────────────────────────────────────────────────────────────────────────────────────

function channel(value: number): number {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return 0
  return 0.2126 * channel(parseInt(m[1]!, 16)) + 0.7152 * channel(parseInt(m[2]!, 16)) + 0.0722 * channel(parseInt(m[3]!, 16))
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

const DARK_TEXT = '#111827'
const LIGHT_TEXT = '#ffffff'

function darken(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return '#374151'
  return `#${[m[1], m[2], m[3]].map(part => Math.round(parseInt(part!, 16) * (1 - amount)).toString(16).padStart(2, '0')).join('')}`
}

/**
 * The colours of a caret's name label: the person's colour (the server picks it) behind dark or white text, whichever
 * contrasts more; a colour where neither reaches 4.5:1 is darkened until white does. A colour that is not `#rrggbb`
 * becomes grey (the label never takes CSS from someone else's awareness state).
 */
export function caretLabelColours(color: string): { background: string; text: string } {
  let background = /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : '#4b5563'
  for (let step = 0; step < 10; step++) {
    const dark = contrastRatio(background, DARK_TEXT)
    const light = contrastRatio(background, LIGHT_TEXT)
    if (Math.max(dark, light) >= 4.5) return { background, text: dark >= light ? DARK_TEXT : LIGHT_TEXT }
    background = darken(background, 0.12)
  }
  return { background: '#374151', text: LIGHT_TEXT }
}

// ── Paste limits ────────────────────────────────────────────────────────────────────────────────────────────────

/** The most one paste may add (256 KB). */
export const PASTE_MAX_BYTES = 256 * 1024

/**
 * The most one paste may add to an API contract (DSI-1), a file people paste whole: what one message of the document
 * socket holds. A larger file replaces the contract's text through the API (Replace with a file).
 */
export const CONTRACT_PASTE_MAX_BYTES = 900 * 1024

export function pasteByteLimit(kind: SpecDocumentKind): number {
  return kind === 'contract' ? CONTRACT_PASTE_MAX_BYTES : PASTE_MAX_BYTES
}

/**
 * Why a paste is refused (`pasteTooLarge`), or null: over `pasteMaxBytes` (256 KB; `pasteByteLimit(kind)`), or the document would pass its limit (`maxBytes`:
 * 512 KB, or `documentByteLimit(kind)`, 256 KB for product and steering documents).
 */
export function pasteRefusal(pastedText: string, documentBytes: number, maxBytes: number = SPECS_MAX_DOCUMENT_BYTES, pasteMaxBytes: number = PASTE_MAX_BYTES): 'pasteTooLarge' | null {
  const bytes = utf8Length(pastedText)
  if (bytes > pasteMaxBytes) return 'pasteTooLarge'
  if (documentBytes + bytes > maxBytes) return 'pasteTooLarge'
  return null
}

/** Where the front matter of a document of `kind` is changed, said when somebody types into it. */
export function frontMatterRefusalKey(kind: SpecDocumentKind): string {
  if (kind === 'skill') return 'specs.skills.usePanel'
  return kindHasLanguageOnly(kind) ? 'specs.productDocs.checks.language.usePanel' : 'specs.productDocs.frontMatter.usePanel'
}

/** The sentence of a refused paste in a document of `kind` (it names that document's limit). */
export function pasteRefusalKey(kind: SpecDocumentKind): string {
  if (kind === 'skill') return 'specs.skills.pasteTooLarge'
  if (kind === 'contract') return 'specs.contracts.source.pasteTooLarge'
  if (kind === 'knowledge') return 'specs.knowledge.editor.pasteTooLarge'
  return documentByteLimit(kind) < SPECS_MAX_DOCUMENT_BYTES ? 'specs.productDocs.pasteTooLarge' : 'specs.editor.pasteTooLarge'
}
