/**
 * The comments on a slide (DRD-7), without the names of the people who wrote them:
 * `[Comment 3: Legal agreed to 5 days] [Reply to comment 3: Yes] (resolved)`. PowerPoint has two kinds of comment parts:
 * the older one lists replies beside the comments and names what they answer (`p15:parentCm`), the newer one holds them
 * inside the comment and says whether it is resolved.
 */
import { bodyLine } from './pptx-text.ts'
import { attribute, child, children, descendants, type XmlElement } from './xml.ts'

export interface SlideComment {
  text: string
  replies: string[]
  resolved: boolean
}

const textOf = (comment: XmlElement) => bodyLine(child(comment, 'txBody')) || (child(comment, 'text')?.textContent ?? '').replace(/\s+/g, ' ').trim() || '(no text)'
const keyOf = (el: XmlElement) => `${attribute(el, 'authorId')} ${attribute(el, 'idx')}`

export function commentsOf(list: XmlElement): SlideComment[] {
  const comments: SlideComment[] = []
  const byKey = new Map<string, SlideComment>()
  for (const el of children(list).filter((c) => c.localName === 'cm')) {
    const text = textOf(el)
    const answered = descendants(el).find((d) => d.localName === 'parentCm')
    const parent = answered && byKey.get(keyOf(answered))
    if (parent) {
      parent.replies.push(text)
      byKey.set(keyOf(el), parent)
      continue
    }
    const replies = children(child(el, 'replyLst')).filter((r) => r.localName === 'reply').map(textOf)
    const comment = { text, replies, resolved: ['resolved', 'closed'].includes(attribute(el, 'status')) }
    comments.push(comment)
    byKey.set(keyOf(el), comment)
  }
  return comments
}
