/**
 * The spec editor's target for the agent drawer (AGT-1): the document open, the passage selected (the chip quotes it)
 * and, read when the question is sent, the heading the caret is under.
 *
 * - The passage goes as `selectionQuote` reads it for Ask agent (its text with a little before and after). A passage
 *   over 2,000 characters does not go: the chip says so and the question carries the document only.
 * - The heading is the last heading before the caret whose slug is not empty (`agentChatHeadingSlug`, the prompt's ids).
 * - A citation of this document's heading moves the editor there instead of leaving the page.
 */
import { useMemo, useRef } from 'react'
import type { Editor } from '@tiptap/core'
import type { AgentChatCitation, AgentChatMessageContext } from '@nexgile/platform-client'
import { agentChatHeadingSlug } from '@nexgile/shared/specs/agent-chat-prompt'
import { firstChars, selectionQuote } from '../model'
import { scrollToCitedHeading } from './AskAgentPanel'
import { useAgentContext, type AgentTarget } from './drawer-state'
import { documentSkillCategories } from './skill-menu'

/** How much of the passage the chip shows. */
export const CHIP_QUOTE_CHARS = 80

/** What `headingSlugBefore` reads: a ProseMirror document (only what is used here). */
export interface HeadingDoc {
  descendants(f: (node: { type: { name: string }; textContent: string }, pos: number) => boolean | void): void
}

/**
 * The slug of the last heading that starts at or before `pos` and that a citation leads to, or null (none, or none with
 * a slug). A citation's `#<slug>` goes to the first heading with that slug (`cited-heading.ts`), so under a heading whose
 * slug an earlier one has (each requirement's "Acceptance Criteria" after the first) it is the nearest heading above
 * that is the first with its slug, such as the requirement's own (AGT-1: the answer cites the passage selected).
 */
export function headingSlugBefore(doc: HeadingDoc, pos: number): string | null {
  const seen = new Set<string>()
  let slug: string | null = null
  doc.descendants((node, at) => {
    if (at > pos) return false
    if (node.type.name !== 'heading') return true
    const s = agentChatHeadingSlug(node.textContent)
    if (s && !seen.has(s)) {
      seen.add(s)
      slug = s
    }
    return false
  })
  return slug
}

/** The chip's words for a passage: one line, at most 80 characters. */
export function chipQuote(exact: string): string {
  const line = exact.replace(/\s+/g, ' ').trim()
  const cut = firstChars(line, CHIP_QUOTE_CHARS)
  return cut.length < line.length ? `${cut.trimEnd()}…` : cut
}

export interface EditorTargetInput {
  documentId: string
  title: string
  /** AGT-3.2: the document's kind, whose skills the drawer suggests (a requirements document's, a design's…). */
  kind?: string
  editor: Editor | null
  selection: { from: number; to: number; text: string } | null
}

/** The editor's target as the drawer reads it (null-free: the document is always there). */
export function editorAgentTarget(input: EditorTargetInput, live: { current: Editor | null }): AgentTarget {
  const { documentId, title, editor, selection, kind } = input
  const quoted = editor && !editor.isDestroyed && selection && selection.from !== selection.to ? selectionQuote(editor.state.doc, selection) : null
  const context: AgentChatMessageContext = { kind: 'document', documentId, ...(quoted?.ok ? { selection: quoted.selection } : {}) }
  return {
    context,
    label: title,
    ...(kind !== undefined ? { skills: documentSkillCategories(kind) } : {}),
    ...(quoted?.ok ? { quote: chipQuote(quoted.selection.exact) } : {}),
    ...(quoted && !quoted.ok && quoted.reason === 'tooLong' ? { quoteTooLong: true } : {}),
    contextNow: () => {
      const now = live.current
      if (!now || now.isDestroyed) return context
      const headingId = headingSlugBefore(now.state.doc, now.state.selection.from)
      return headingId ? { ...context, headingId } : context
    },
    onCiteHere: (citation: Extract<AgentChatCitation, { kind: 'doc' }>) => scrollToCitedHeading({ documentId, editor: live.current }, citation),
  }
}

/** The editor names its document, passage and heading to the agent drawer. */
export function useEditorAgentContext(input: EditorTargetInput): void {
  const live = useRef<Editor | null>(input.editor)
  live.current = input.editor
  const { documentId, title, editor, kind } = input
  // the passage is read again when the selection moves or its text changes
  const from = input.selection?.from ?? null
  const to = input.selection?.to ?? null
  const text = input.selection?.text ?? ''
  const target = useMemo(
    () => editorAgentTarget({ documentId, title, editor, selection: from === null || to === null ? null : { from, to, text }, ...(kind !== undefined ? { kind } : {}) }, live),
    [documentId, title, editor, from, to, text, kind],
  )
  useAgentContext(target)
}
