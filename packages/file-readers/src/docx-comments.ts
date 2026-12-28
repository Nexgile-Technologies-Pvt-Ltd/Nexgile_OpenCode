/**
 * The comments of a Word file (DRD-2.2), written after the paragraph they belong to:
 * `[Comment 3: Operations says 5 days, not 2] [Reply to comment 3: Yes, 5] (resolved)`. The numbers follow the
 * document, because Word shows none. The names of the people who wrote them are left out: the text does not need them.
 */
import { commentMark } from './marks.ts'
import { allOf, isWord, runsOf, runText, textRun } from './word-xml.ts'
import { attribute, children, type XmlDocument, type XmlElement } from './xml.ts'

interface Comment {
  id: string
  text: string
  /** `w14:paraId` of its paragraphs; the last one names it in `commentsExtended.xml`. */
  paragraphs: string[]
  replies: Comment[]
  parent: Comment | null
  resolved: boolean
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The paragraphs of a part of the file as one line; deleted text is left out. */
export const plainText = (node: XmlElement): string =>
  allOf(node, 'p')
    .map((p) => oneLine(runsOf(p).filter((r) => (r.parentNode as XmlElement).localName !== 'del').map(runText).join('')))
    .filter((text) => text !== '')
    .join(' / ')

export class Comments {
  readonly #byId = new Map<string, Comment>()
  readonly #placed = new Set<Comment>()

  /** `texts` holds what the marks in the text stand for, by their index. */
  constructor(
    comments: XmlDocument | null,
    extended: XmlDocument | null,
    readonly texts: string[],
  ) {
    if (!comments) return
    const byParagraph = new Map<string, Comment>()
    for (const el of children(comments.documentElement).filter((c) => isWord(c, 'comment'))) {
      const comment: Comment = { id: attribute(el, 'id'), text: plainText(el) || '(no text)', paragraphs: allOf(el, 'p').map(paragraphId), replies: [], parent: null, resolved: false }
      this.#byId.set(comment.id, comment)
      for (const id of comment.paragraphs) if (id) byParagraph.set(id, comment)
    }
    for (const el of children(extended?.documentElement)) {
      const comment = byParagraph.get(attribute(el, 'paraId'))
      if (!comment) continue
      comment.resolved = ['1', 'true', 'on'].includes(attribute(el, 'done'))
      const parent = byParagraph.get(attribute(el, 'paraIdParent'))
      if (parent && parent !== comment && !comment.parent && rootOf(parent) !== comment) comment.parent = parent
    }
    for (const comment of this.#byId.values()) if (comment.parent) rootOf(comment).replies.push(comment)
  }

  /** Puts a mark at the end of each paragraph that a comment is about. */
  mark(document: XmlDocument): void {
    if (this.#byId.size === 0) return
    for (const paragraph of allOf(document, 'p')) {
      for (const run of runsOf(paragraph)) {
        for (const reference of children(run).filter((el) => isWord(el, 'commentReference'))) {
          const comment = this.#byId.get(attribute(reference, 'id'))
          if (comment) this.#place(rootOf(comment), (mark) => paragraph.appendChild(textRun(run, mark)))
        }
      }
    }
  }

  /** Counts the comments of a part of the text that is not converted now (`xml`), so that the numbers after it are the same. */
  pass(xml: string): void {
    for (const [, id] of xml.matchAll(/<(?:\w+:)?commentReference\b[^>]*?\bid=["']([^"']*)["']/g)) {
      const comment = this.#byId.get(id!)
      if (comment) this.#place(rootOf(comment), () => undefined)
    }
  }

  /** The comments that no place in the text refers to, for the end of the text. */
  rest(): string[] {
    const marks: string[] = []
    for (const comment of this.#byId.values()) this.#place(rootOf(comment), (mark) => marks.push(mark))
    return marks
  }

  /** How many stand in the text, without their replies. */
  get count(): number {
    return this.#placed.size
  }

  #place(comment: Comment, put: (mark: string) => void): void {
    if (this.#placed.has(comment)) return
    this.#placed.add(comment)
    const n = this.#placed.size
    const replies = comment.replies.map((reply) => ` [Reply to comment ${n}: ${reply.text}]`).join('')
    put(commentMark(this.texts.push(`[Comment ${n}: ${comment.text}]${replies}${comment.resolved ? ' (resolved)' : ''}`) - 1))
  }
}

function rootOf(comment: Comment): Comment {
  let at = comment
  for (const seen = new Set([at]); at.parent && !seen.has(at.parent); at = at.parent) seen.add(at.parent)
  return at
}

/** `w14:paraId`, whatever prefix the file gives it. */
const paragraphId = (paragraph: XmlElement): string => paragraph.getAttributeNS('http://schemas.microsoft.com/office/word/2010/wordml', 'paraId')
