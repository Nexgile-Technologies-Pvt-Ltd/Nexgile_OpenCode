/**
 * Comment mode (ART-40, #273): what the viewer and the side panel draw from an artifact's comments.
 * Pure, so the numbering, the pins' places and the watch rule are unit tested.
 */

import type { ArtifactComment, ArtifactCommentRect, ArtifactConfig, ArtifactType } from '@nexgile/core/types'
import { artifactCommentStatus, artifactCommentsOf, type ArtifactCommentStatus } from '@nexgile/shared/artifacts/comments'

/**
 * Types drawn in their own frame, where the viewer cannot reach the page: the frame's pick script
 * (`page-pick.ts`, comment mode) boxes the part under the pointer and says what a click or a drag
 * picked. An app is drawn as its built page in the same frame as html (ART-65). Every other type is
 * drawn in the viewer, which reads the pointer itself.
 */
const FRAME_TYPES: ReadonlySet<ArtifactType> = new Set(['html', 'app'])

export function commentInFrame(type: ArtifactType): boolean {
  return FRAME_TYPES.has(type)
}

/** What the list says about where a comment goes: a person's own creation has no agent that made it. */
export function commentsHintKey(config: Pick<ArtifactConfig, 'owner'>): string {
  return config.owner.kind === 'user' ? 'artifacts.comments.hintOwn' : 'artifacts.comments.hint'
}

/** One comment as the list and the pins show it, numbered in the order it was made. */
export interface CommentRow {
  comment: ArtifactComment
  number: number
  /** Its status as of the version shown (a later version has not answered it yet). */
  status: ArtifactCommentStatus
}

/** The comments to show beside version `shown`: those made on it or an earlier one, numbered from 1. */
export function commentRows(config: Pick<ArtifactConfig, 'comments'>, shown: number): CommentRow[] {
  return artifactCommentsOf(config)
    .map((comment, index) => ({ comment, number: index + 1, status: artifactCommentStatus(comment, shown) }))
    .filter(row => row.comment.version <= shown)
}

/** How many wait to be sent. */
/** The comments still waiting on an answer for the version shown (the Comments button's count). */
export function openCommentCount(config: Pick<ArtifactConfig, 'comments'>, shown: number): number {
  return commentRows(config, shown).filter(row => row.status === 'held' || row.status === 'sent' || row.status === 'left-open').length
}

export function heldCount(rows: readonly CommentRow[]): number {
  return rows.filter(row => row.status === 'held').length
}

/** The i18n key and values of a row's status chip. */
export function commentStatusLabel(row: Pick<CommentRow, 'status' | 'comment'>): { key: string; values?: Record<string, number> } {
  switch (row.status) {
    case 'held': return { key: 'artifacts.comments.status.held' }
    case 'sent': return { key: 'artifacts.comments.status.sent' }
    case 'resolved': return { key: 'artifacts.comments.status.resolved', values: { n: row.comment.resolvedBy ?? 0 } }
    case 'left-open': return { key: 'artifacts.comments.status.leftOpen', values: { n: row.comment.leftOpenBy ?? 0 } }
  }
}

/** The side of a pin with one digit, in pixels: it stands on its corner, up and to the right. */
export const PIN_SIZE = 22

/**
 * Where a pin goes in the content now drawn `viewWidth` wide: its box's top right corner, the x
 * scaled when the view is wider or narrower than when it was made, and the whole pin inside the
 * content (a heading of a phone's width ends at the edge). Null without a place.
 */
export function pinPlace(at: (ArtifactCommentRect & { viewWidth: number }) | undefined, viewWidth: number): { left: number; top: number } | null {
  if (!at) return null
  const scale = viewWidth > 0 && at.viewWidth > 0 ? viewWidth / at.viewWidth : 1
  const right = viewWidth > 0 ? viewWidth - PIN_SIZE - 2 : Infinity
  return { left: Math.max(0, Math.min((at.x + at.width) * scale, right)), top: Math.max(PIN_SIZE, at.y) }
}

/** A box from two points of a drag, in content pixels. */
export function boxFrom(a: { x: number; y: number }, b: { x: number; y: number }): ArtifactCommentRect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
}

/** A drag shorter than this many pixels is a click. */
export const DRAG_THRESHOLD = 6

/**
 * A short CSS path to `element` under `root` (tag, then `:nth-of-type` where it has siblings of
 * its kind), for an element comment. At most 8 steps, nearest last.
 */
export function cssPath(element: Element, root: Element): string {
  const steps: string[] = []
  for (let node: Element | null = element; node && node !== root && steps.length < 8; node = node.parentElement) {
    const tag = node.tagName.toLowerCase()
    const id = node.getAttribute('id')
    if (id && /^[A-Za-z][\w-]{0,60}$/.test(id)) {
      steps.unshift(`${tag}#${id}`)
      break
    }
    const parent: Element | null = node.parentElement
    const same = parent ? Array.from(parent.children).filter(child => child.tagName === node!.tagName) : []
    steps.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag)
  }
  return steps.join(' > ')
}

/**
 * Whether a change of a watched artifact is one to tell the person about: a new version (not the
 * first) that someone else wrote: an agent, a thread, a schedule. A version the person wrote is
 * theirs to know about.
 */
export function isWatchedNewVersion(
  event: { change: string; version: number; artifact?: Pick<ArtifactConfig, 'watched' | 'currentVersion'> },
  versionAuthor: 'agent' | 'user' | undefined,
): boolean {
  return event.change === 'updated' && !!event.artifact?.watched && event.version > 1 && versionAuthor === 'agent'
}
