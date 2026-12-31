/**
 * SHW-2: the address at which others open a thread's app (docs/cloud/previews.md), as the thread keeps it, as its pull request says it, and what a visitor
 * wrote there as the thread reads it.
 *
 * The address is the platform's (`previews:link`). The runner writes it into the pull request's text, in a section of its own between two marks, with the
 * commit that the app shows: after a new commit the same address shows the new state, and the section is written again.
 *
 * Pure and browser-safe.
 */

/** Ids of comments that a thread remembers having taken. */
export const PREVIEW_COMMENTS_KEPT = 200

/** What a comment from a preview is called in the chat (`MessageOutside.door`). */
export const PREVIEW_DOOR = 'preview'

export interface ThreadPreview {
  url: string
  /** When the address ends. */
  until: string
}

const START = '<!-- nexgile-preview -->'
const END = '<!-- /nexgile-preview -->'

const shortCommit = (commit: string | undefined): string | undefined => (commit && /^[0-9a-f]{7,64}$/i.test(commit) ? commit.slice(0, 7) : undefined)

/** Only what an address of ours can look like: it goes into text that a Git server shows as Markdown. */
export const isPreviewUrl = (url: string): boolean => /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?\/$/.test(url) && url.length <= 400

/** `body` with the section about the address, in place of the one that was there; without it when there is none (any more). */
export function withPreviewLink(body: string, preview: ThreadPreview | undefined, commit?: string): string {
  const start = body.indexOf(START)
  const end = body.indexOf(END)
  const without = start >= 0 && end > start ? `${body.slice(0, start).trimEnd()}\n\n${body.slice(end + END.length).trimStart()}`.trim() : body.trimEnd()
  if (!preview || !isPreviewUrl(preview.url)) return without
  const at = shortCommit(commit)
  const section = [START, `**See it running:** ${preview.url}${at ? ` (shows ${at})` : ''}`, '', `It opens for the people it was shared with, until ${preview.until.slice(0, 10)}.`, END].join('\n')
  return without ? `${without}\n\n${section}` : section
}

/** Where on the page a comment stands, as the page itself says it. */
export interface CommentPlace {
  path: string
  title: string
  selector: string
  tag: string
  text: string
  window: { width: number; height: number }
}

const line = (text: string, most: number): string => {
  const flat = text.replace(/[\s\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat
}

/**
 * What a visitor wrote, for the chat of the app. The words come first, as they were typed; the place follows as data in one line each, quoted, because the
 * page says it and a page can say anything.
 */
export function previewCommentText(comment: { text: string; place: CommentPlace | null; hasPicture: boolean }): string {
  const { text, place, hasPicture } = comment
  const facts = place && [
    `- Page: ${JSON.stringify(line(place.path, 500))}${place.title ? `, title ${JSON.stringify(line(place.title, 200))}` : ''}`,
    ...(place.selector ? [`- Element: ${JSON.stringify(line(place.selector, 500))}${place.text ? `, with the text ${JSON.stringify(line(place.text, 300))}` : ''}`] : ['- Element: none, it is about the whole page']),
    `- Window: ${Math.round(place.window.width)} × ${Math.round(place.window.height)} pixels`,
  ]
  return [text.trim(), facts ? `Where it is, as the page says it:\n${facts.join('\n')}` : '', hasPicture ? 'The picture shows what the visitor saw.' : ''].filter(Boolean).join('\n\n')
}
