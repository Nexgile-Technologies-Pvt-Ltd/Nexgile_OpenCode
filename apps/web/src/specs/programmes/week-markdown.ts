/**
 * The page of a week (SGN-4.2) as blocks to draw: Markdown as the agent's answers are read (`agent/chat/answer.ts`), with
 * what such a page needs besides:
 *
 * - `\*` is the character itself. The server escapes a project's name that way, so that a name never becomes markup.
 * - An address written out (`https://…`) as a link.
 * - A link of the page itself (`../../programme#project-…`) is an address of this app, read from the page's own.
 */
import { WIDE_MARKS } from '@nexgile/shared/utils/written-address'
import { answerBlocks, type AnswerBlock, type AnswerInline, type AnswerList } from '../agent/chat/answer'

export type WeekBlock = AnswerBlock

/** An escaped character while the text is read: a private one, which the reader takes for a letter. */
const ESCAPED = 0xe100
/**
 * Before the address of a link of the page itself (`../../programme`). The reader takes such an address for a file beside a
 * document, which a comment or an answer is not in, and draws no link (#1728); this page has an address to read it from.
 */
const OWN = '/\ue180'
const hide = (text: string) =>
  text
    .replace(/[\ue100-\ue180]/g, '')
    .replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => String.fromCharCode(ESCAPED + c.charCodeAt(0)))
    .replace(/\]\((?=\.\.?\/)/g, `](${OWN}`)
const show = (text: string) => text.replaceAll(OWN, '').replace(/[\ue100-\ue17f]/g, c => String.fromCharCode(c.charCodeAt(0) - ESCAPED))

/** In code a backslash is a backslash. */
const showCode = (text: string) => text.replaceAll(OWN, '').replace(/[\ue100-\ue17f]/g, c => `\\${show(c)}`)

const ADDRESS = new RegExp(`(https?:\\/\\/[^\\s<>${WIDE_MARKS}]*[^\\s<>.,;:!?'")\\]${WIDE_MARKS}])`)

/** The addresses written out in a text as links, without the dot or bracket that ends the sentence. */
function withAddresses(text: string): AnswerInline[] {
  return text.split(ADDRESS).flatMap((part, i): AnswerInline[] => (part === '' ? [] : i % 2 === 1 ? [{ type: 'link', text: show(part), href: show(part) }] : [{ type: 'text', text: show(part) }]))
}

const inline = (parts: readonly AnswerInline[]): AnswerInline[] =>
  parts.flatMap((p): AnswerInline[] => {
    switch (p.type) {
      case 'text':
        return withAddresses(p.text)
      case 'link':
        return [{ ...p, text: show(p.text), href: p.href === null ? null : show(p.href) }]
      case 'strong':
      case 'em':
        return [{ ...p, text: show(p.text) }]
      case 'code':
        return [{ ...p, text: showCode(p.text) }]
      default:
        return [p]
    }
  })

const list = (l: AnswerList): AnswerList => ({ ...l, items: l.items.map(i => ({ ...i, content: inline(i.content), list: i.list && list(i.list) })) })

function block(b: AnswerBlock): WeekBlock {
  if (b.type === 'list') return list(b)
  if (b.type === 'code') return { ...b, text: showCode(b.text) }
  if (b.type === 'table') return { ...b, head: b.head.map(inline), rows: b.rows.map(row => row.map(inline)) }
  return { ...b, content: inline(b.content) }
}

export function weekBlocks(markdown: string): WeekBlock[] {
  return answerBlocks(hide(markdown.replace(/\r\n?/g, '\n'))).map(block)
}

/** An address of this app a link leads to, read from `base` (the page's own path); null when it leaves the app. */
export function innerHref(href: string, base: string): string | null {
  const here = 'https://app.invalid'
  try {
    const url = new URL(href, `${here}${base}`)
    return url.origin === here && !/^[a-z][a-z0-9+.-]*:/i.test(href) ? `${url.pathname}${url.search}${url.hash}` : null
  } catch {
    return null
  }
}
