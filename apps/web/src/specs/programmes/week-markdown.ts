/**
 * The page of a week (SGN-4.2) as blocks to draw: Markdown as the agent's answers are read (`agent/chat/answer.ts`), with
 * what such a page needs besides:
 *
 * - `\*` is the character itself. The server escapes a project's name that way, so that a name never becomes markup.
 * - A table, and an address written out (`https://…`) as a link.
 * - A link of the page itself (`../../programme#project-…`) is an address of this app, read from the page's own.
 */
import { answerBlocks, type AnswerBlock, type AnswerInline, type AnswerList } from '../agent/chat/answer'

export type WeekBlock = AnswerBlock | { type: 'table'; head: AnswerInline[][]; rows: AnswerInline[][][] }

/** An escaped character while the text is read: a private one, which the reader takes for a letter. */
const ESCAPED = 0xe100
const hide = (text: string) => text.replace(/[\ue100-\ue17f]/g, '').replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => String.fromCharCode(ESCAPED + c.charCodeAt(0)))
const show = (text: string) => text.replace(/[\ue100-\ue17f]/g, c => String.fromCharCode(c.charCodeAt(0) - ESCAPED))

/** In code a backslash is a backslash. */
const showCode = (text: string) => text.replace(/[\ue100-\ue17f]/g, c => `\\${show(c)}`)

/** The addresses written out in a text as links, without the dot or bracket that ends the sentence. */
function withAddresses(text: string): AnswerInline[] {
  return text.split(/(https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]])/).flatMap((part, i): AnswerInline[] => (part === '' ? [] : i % 2 === 1 ? [{ type: 'link', text: show(part), href: show(part) }] : [{ type: 'text', text: show(part) }]))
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

const list = (l: AnswerList): AnswerList => ({ ...l, items: l.items.map(i => ({ content: inline(i.content), list: i.list && list(i.list) })) })

function block(b: AnswerBlock): AnswerBlock {
  if (b.type === 'list') return list(b)
  if (b.type === 'code') return { ...b, text: showCode(b.text) }
  return { ...b, content: inline(b.content) }
}

const RULE = /^\s{0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/
const cells = (line: string): AnswerInline[][] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map(cell => {
      const [first] = answerBlocks(cell.trim())
      return first && 'content' in first ? inline(first.content) : []
    })

export function weekBlocks(markdown: string): WeekBlock[] {
  const lines = hide(markdown.replace(/\r\n?/g, '\n')).split('\n')
  const out: WeekBlock[] = []
  let text: string[] = []
  let code = false
  const flush = () => {
    out.push(...answerBlocks(text.join('\n')).map(block))
    text = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (/^\s{0,3}```/.test(line)) code = !code
    if (!code && line.includes('|') && lines[i + 1]?.includes('|') && RULE.test(lines[i + 1]!)) {
      flush()
      const head = cells(line)
      const rows: AnswerInline[][][] = []
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) {
        const row = cells(lines[i]!)
        rows.push(head.map((_, c) => row[c] ?? []))
      }
      i--
      out.push({ type: 'table', head, rows })
    } else text.push(line)
  }
  flush()
  return out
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
