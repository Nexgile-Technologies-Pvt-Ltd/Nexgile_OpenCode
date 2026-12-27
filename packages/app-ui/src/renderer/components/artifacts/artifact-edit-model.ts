/**
 * Editing an artifact in place (ART-39, #272): which types the viewer edits, with what, and what
 * the edit bar shows. Pure.
 *
 * - `doc`: the rich Markdown editor; untouched blocks are written back byte for byte.
 * - `code`, `html`, `svg`, `mermaid`: a source editor with syntax highlighting, and beside it the
 *   type's own renderer drawing the text as it is typed (not for `code`, whose renderer is the
 *   source itself).
 * - `app`: the source editor on its TSX, with no preview beside it: the page is built when the
 *   version is saved (ART-65, ART-67), not as it is typed.
 * - `sheet` and `whiteboard` edit in their own renderers (`onEdit`), not here.
 */

export type ArtifactEditorKind = 'doc' | 'source'

const EDITORS: Record<string, ArtifactEditorKind> = {
  doc: 'doc',
  code: 'source',
  html: 'source',
  svg: 'source',
  mermaid: 'source',
  app: 'source',
}

export function artifactEditorKind(type: string): ArtifactEditorKind | null {
  return EDITORS[type] ?? null
}

/**
 * Whether **Edit** opens the editor instead of asking for words to select: a text that is still
 * empty has none.
 */
export function editStartsByHand(type: string, content: string | null): boolean {
  return artifactEditorKind(type) !== null && content !== null && content.trim() === ''
}

/** Whether the source editor shows the type's renderer beside it. */
export function sourceEditorHasPreview(type: string): boolean {
  return type === 'html' || type === 'svg' || type === 'mermaid'
}

/** Monaco's language for an artifact's source; `known` lists the languages Monaco has. */
export function sourceEditorLanguage(type: string, language: string | undefined, known: readonly string[]): string {
  if (type === 'html') return 'html'
  if (type === 'svg') return 'xml'
  if (type === 'mermaid') return 'plaintext'
  // An app is one TSX module: Monaco's typescript reads JSX in it
  if (type === 'app') return known.includes('typescript') ? 'typescript' : 'plaintext'
  const wanted = (language ?? '').trim().toLowerCase()
  const aliases: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', py: 'python', sh: 'shell', bash: 'shell', zsh: 'shell', yml: 'yaml', md: 'markdown', 'c#': 'csharp', cs: 'csharp', 'c++': 'cpp', rb: 'ruby', rs: 'rust', kt: 'kotlin' }
  const id = aliases[wanted] ?? wanted
  return id && known.includes(id) ? id : 'plaintext'
}

/** The person's edit in progress. */
export interface ArtifactEdit {
  /** The version the edit builds on */
  base: number
  /** The base version's text */
  baseText: string
  /** Its digest: a save is refused as stale when the agent's fix pass replaced that text meanwhile */
  baseDigest?: string
  /** The text the editor was given: the base's, a draft's or a merge's */
  start: string
  /** The text now */
  text: string
  /** Changes when `start` is replaced, so the editor starts again from it */
  stamp: number
  /**
   * The person opened the editor, so it takes the keyboard. Not when it starts again by itself, on the agent's new
   * version or a restored draft: they may be writing in the chat beside it.
   */
  takesKeyboard?: boolean
}

export function editIsDirty(edit: ArtifactEdit): boolean {
  return edit.text !== edit.baseText
}

/**
 * What a new current version means for the edit: nothing (`none`), the agent saved over unsaved
 * edits (`conflict`: keep the draft, show the banner), or the person had changed nothing yet
 * (`follow`: the editor moves to the new version).
 */
export function editAfterNewVersion(edit: ArtifactEdit | null, current: number): 'none' | 'conflict' | 'follow' {
  if (!edit || current <= edit.base) return 'none'
  return editIsDirty(edit) ? 'conflict' : 'follow'
}

/**
 * What the autosave does with the text now: nothing (already written), write the draft, or remove
 * it (the text is back to the base's and nothing was saved since).
 */
export function draftAction(edit: ArtifactEdit, lastWritten: string | null, current: number): 'none' | 'save' | 'discard' {
  if (edit.text === lastWritten) return 'none'
  if (!editIsDirty(edit) && current <= edit.base) return lastWritten === null ? 'none' : 'discard'
  return 'save'
}
