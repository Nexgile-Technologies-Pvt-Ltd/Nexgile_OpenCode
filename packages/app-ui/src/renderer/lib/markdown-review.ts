/**
 * Markdown Review mode (#25): comment on passages of a .md file and send all
 * comments to the agent in one message, or ask the agent to rewrite one
 * passage in place ("Edit with Claude", CW-12; KR-22).
 *
 * Pure helpers (no React, no DOM) so they can be unit-tested: comment storage,
 * the messages sent to the agent, and whitespace-normalized text search used to
 * find a quoted passage again in the rendered document.
 */
import { placed } from './local-storage'

export interface ReviewComment {
  id: string
  /** The selected passage, as the user saw it (rendered text, whitespace-normalized). */
  quote: string
  /** Which occurrence of `quote` in the document was selected (0-based). */
  occurrence: number
  note: string
  createdAt: number
  /** A page's comment: the tag of the element it is on (`p`, `h2`, …); `quote` is its text or the words selected in it. */
  element?: string
  /** A page's comment on an area dragged over (no element, no words): its size in pixels. */
  area?: { width: number; height: number }
}

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'mdown', 'mkd'])

/** True for files the review mode applies to (Markdown documents and specs). */
export function isMarkdownReviewPath(path: string | null | undefined): boolean {
  if (!path) return false
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  return MARKDOWN_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())
}

/** Collapse runs of whitespace to one space and trim. */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Prefix every line with "> " for a Markdown blockquote. */
export function blockquote(text: string): string {
  return text.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n')
}

/** The single message that sends all review comments to the agent. */
export function formatReviewCommentsMessage(filePath: string, comments: ReviewComment[]): string {
  const items = comments.map((comment, index) => [
    comment.area
      ? `${index + 1}. On an area of the page, ${comment.area.width} × ${comment.area.height} px:`
      : comment.element ? `${index + 1}. On the \`<${comment.element}>\` element with this text:` : `${index + 1}. On this passage:`,
    '',
    ...(comment.area ? [] : [blockquote(normalizeText(comment.quote)), '']),
    `   ${comment.note.trim().replace(/\n/g, '\n   ')}`,
  ].join('\n'))
  return [
    `Review comments on \`${filePath}\` (${comments.length} comment${comments.length === 1 ? '' : 's'}):`,
    '',
    items.join('\n\n'),
    '',
    'Please address these comments by editing the file.',
  ].join('\n')
}

/** The message that asks the agent to rewrite one passage in place. */
export function formatEditPassageMessage(filePath: string, passage: string, instruction: string): string {
  return [
    `Edit \`${filePath}\` in place. Change only this passage and keep the rest of the file as it is:`,
    '',
    blockquote(normalizeText(passage)),
    '',
    `Instruction: ${instruction.trim()}`,
  ].join('\n')
}

/**
 * Text built from several segments (the document's text nodes) with whitespace
 * collapsed, plus where each character of it came from.
 * `breaks[i]` true means a block boundary precedes segment i (counts as whitespace).
 */
export interface NormalizedIndex {
  text: string
  /** For each character of `text`: [segment index, offset in that segment]. */
  origins: Array<[number, number]>
}

export function buildNormalizedIndex(segments: string[], breaks: boolean[] = []): NormalizedIndex {
  let text = ''
  const origins: Array<[number, number]> = []
  let pendingSpace: [number, number] | null = null
  segments.forEach((segment, segmentIndex) => {
    if (breaks[segmentIndex] && text.length > 0 && !pendingSpace) pendingSpace = [segmentIndex, 0]
    for (let offset = 0; offset < segment.length; offset++) {
      const char = segment[offset]!
      if (/\s/.test(char)) {
        if (text.length > 0 && !pendingSpace) pendingSpace = [segmentIndex, offset]
        continue
      }
      if (pendingSpace) {
        text += ' '
        origins.push(pendingSpace)
        pendingSpace = null
      }
      text += char
      origins.push([segmentIndex, offset])
    }
  })
  return { text, origins }
}

/** Start indexes of every occurrence of `needle` in `haystack`. */
export function findAllOccurrences(haystack: string, needle: string): number[] {
  const result: number[] = []
  if (!needle) return result
  let from = 0
  for (;;) {
    const index = haystack.indexOf(needle, from)
    if (index < 0) return result
    result.push(index)
    from = index + 1
  }
}

// ── Comment storage (per file, kept in localStorage so drafts survive a restart) ──

const keyOf = (filePath: string) => `nexgile.markdownReview.comments:${placed(filePath)}`
const listeners = new Set<() => void>()
const cache = new Map<string, ReviewComment[]>()
const EMPTY: ReviewComment[] = []

function load(filePath: string): ReviewComment[] {
  const key = keyOf(filePath)
  const cached = cache.get(key)
  if (cached) return cached
  let comments: ReviewComment[] = EMPTY
  try {
    const raw = globalThis.localStorage?.getItem(key)
    const parsed = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed)) comments = parsed.filter(c => c && typeof c.quote === 'string' && typeof c.note === 'string')
  } catch {
    // unavailable or corrupt storage: start empty
  }
  cache.set(key, comments)
  return comments
}

export const reviewCommentStore = {
  get: load,
  set(filePath: string, comments: ReviewComment[]): void {
    const key = keyOf(filePath)
    cache.set(key, comments)
    try {
      if (comments.length === 0) globalThis.localStorage?.removeItem(key)
      else globalThis.localStorage?.setItem(key, JSON.stringify(comments))
    } catch {
      // keep the in-memory copy
    }
    for (const listener of listeners) listener()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}
