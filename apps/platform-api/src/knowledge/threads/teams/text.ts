/**
 * SRC-13 (#916): what somebody wrote in Microsoft Teams as Markdown, from what Graph says of a message
 * (https://learn.microsoft.com/en-us/graph/api/resources/chatmessage).
 *
 * A message is HTML, with a few elements of Teams' own: `<at id="0">` for who is mentioned, `<attachment id="…">` for where something
 * attached stands, `<emoji alt="👍">` and `<codeblock>`. Any other is read as in every web page (file-readers/html.ts).
 *
 * - **Who is mentioned** is named by their initials, like whoever writes. The two parts of a name that Teams keeps as two mentions
 *   are one.
 * - **What is quoted or forwarded is not copied.** A quote is of this thread, or of a conversation that this file is not about, which may
 *   be private.
 * - A heading is bold, because nothing in an entry begins a part of the file (render.ts).
 * - Files and pictures are named and not copied. Of the card of a program its words are.
 */
import { convertHtml } from '@nexgile/file-readers/html'
import { childrenOf, element, elementsOf, parseHtml, remove, replace, textNode, type HtmlElement } from '@nexgile/file-readers/html-dom'
import { withoutUnseenMarks } from '@nexgile/file-readers/unseen-words'
import { UNSEEN_END, UNSEEN_START } from '@nexgile/file-readers/marks'
import { listOf, momentOf, recordOf, textOf, type Json } from '../../connectors/connection-reader.ts'
import { holdsAnswer } from '../../../cowork/chat/data/words.ts'
import type { MessagePart, Thread, ThreadMessage, ThreadPerson } from '../render.ts'

/** Around the place of a mention while the HTML becomes Markdown: characters for private use that no font shows. */
const [FROM, TO] = ['\uE0F0', '\uE0F1']
const MENTION = new RegExp(`${FROM}(\\d{1,6})${TO}`, 'g')
const UNSEEN = new RegExp(`${UNSEEN_START}[^${UNSEEN_END}]*${UNSEEN_END}`, 'g')
const CARD_TEXT_MAX = 10_000
const CARD_DEPTH = 20

/** Words as they are, also when they hold what means something in Markdown or HTML. */
const literal = (text: string) => text.replace(/[\\[\]<*_`~]/g, '\\$&')

/** Who wrote a message, or is mentioned in one. `named`: the names of people whom Graph gives without one. */
function personIn(identity: Json, words: string | null, named: ReadonlyMap<string, string>): ThreadPerson | null {
  const [user, app] = [recordOf(identity.user), recordOf(identity.application)]
  const id = textOf(user.id)
  if (id) return { key: id.toLowerCase(), name: textOf(user.displayName) ?? named.get(id.toLowerCase()) ?? words ?? '' }
  const program = textOf(app.id)
  return program || textOf(app.displayName) ? { key: `app:${program ?? textOf(app.displayName)}`, name: textOf(app.displayName) ?? words ?? '', isProgram: true } : null
}

/** People without a name in these messages. */
export const namelessIn = (messages: readonly Json[]): boolean => messages.some((m) => [recordOf(m.from), ...listOf(m.mentions).map((x) => recordOf(x.mentioned))].some((i) => textOf(recordOf(i.user).id) !== null && textOf(recordOf(i.user).displayName) === null))

interface Body {
  text: string
  /** Pictures that stand in the text. */
  pictures: string[]
}

/** The elements of Teams' own as ones that every page has. */
function readBody(html: string): Body {
  const page = parseHtml(html, { isQuick: true })
  const pictures: string[] = []
  const preformatted = (el: HtmlElement) => {
    for (const line of elementsOf(el)) if (line.localName === 'br') replace(line, element(line, 'span', ['\n']))
    replace(el, element(el, 'pre', [el.textContent]))
  }
  for (const el of elementsOf(page)) {
    if (!el.parentNode) continue
    if (el.localName === 'at') {
      const id = el.getAttribute('id') ?? ''
      el.parentNode.insertBefore(textNode(el, /^\d{1,6}$/.test(id) ? `${FROM}${id}${TO}` : ''), el)
      remove(el)
    } else if (el.localName === 'emoji') {
      el.parentNode.insertBefore(textNode(el, el.getAttribute('alt') ?? ''), el)
      remove(el)
    } else if (el.localName === 'img') {
      const alt = el.getAttribute('alt')?.trim()
      // a picture from the keyboard's list stands for a sign
      if (/emoji/i.test(el.getAttribute('itemtype') ?? '')) el.parentNode.insertBefore(textNode(el, alt ?? ''), el)
      else pictures.push(alt && !/^(?:image|picture)$/i.test(alt) ? alt : 'a picture')
      remove(el)
    } else if (/^h[1-6]$/.test(el.localName)) {
      const line = element(el, 'p', [element(el, 'strong', childrenOf(el))])
      // what hides it, too
      const { attributes } = el as unknown as { attributes: ArrayLike<{ name: string; value: string }> }
      for (const { name, value } of Array.from(attributes)) line.setAttribute(name, value)
      replace(el, line)
    } else if (el.localName === 'codeblock') preformatted(el)
    else if (el.localName === 'attachment' || (el.localName === 'blockquote' && /schema\.skype\.com\/(?:Reply|Forward)/i.test(el.getAttribute('itemtype') ?? ''))) remove(el)
  }
  return { text: withoutUnseenMarks(convertHtml(page.innerHTML, { isQuick: true }).markdown.replace(UNSEEN, '')), pictures }
}

/** The words of a program's card: of the fields that hold some, in their order. */
function wordsOfCard(content: unknown): string {
  let card: unknown = content
  if (typeof content === 'string') {
    try {
      card = JSON.parse(content)
    } catch {
      return ''
    }
  }
  const words: string[] = []
  const read = (value: unknown, depth: number): void => {
    if (depth > CARD_DEPTH) return
    if (Array.isArray(value)) return value.forEach((v) => read(v, depth + 1))
    const at = recordOf(value)
    // what a card hides until somebody presses a button
    if (at.isVisible === false) return
    if (textOf(at.name) && textOf(at.value)) words.push(`${textOf(at.name)}: ${textOf(at.value)}`)
    else if (textOf(at.title) && textOf(at.value)) words.push(`${textOf(at.title)}: ${textOf(at.value)}`)
    else for (const key of ['title', 'activityTitle', 'subtitle', 'activitySubtitle', 'text', 'activityText']) if (textOf(at[key])) words.push(textOf(at[key])!)
    for (const key of ['body', 'items', 'columns', 'rows', 'cells', 'sections', 'facts', 'inlines']) if (Array.isArray(at[key])) read(at[key], depth + 1)
  }
  read(card, 0)
  return literal([...new Set(words.map((w) => w.replace(/<[^>]*>/g, ' ').trim()))].filter(Boolean).join('\n\n').slice(0, CARD_TEXT_MAX))
}

const FORWARDED = '_(A message from another conversation, which is not copied.)_'

/** What is attached: words that are said with it, and the names of files. */
function readAttachments(attachments: readonly Json[]): { said: string[]; files: string[] } {
  const said: string[] = []
  const files: string[] = []
  for (const a of attachments) {
    const type = textOf(a.contentType)?.toLowerCase() ?? ''
    if (type === 'messagereference') continue
    if (type === 'forwardedmessagereference') said.push(FORWARDED)
    else if (type === 'application/vnd.microsoft.card.codesnippet') files.push(textOf(a.name) ?? 'a piece of code')
    else if (type.startsWith('application/vnd.microsoft.') && type.includes('card')) said.push(wordsOfCard(a.content))
    else files.push(textOf(a.name) ?? 'a file')
  }
  return { said: said.filter(Boolean), files }
}

/** The text in parts, with whom it mentions. */
function withMentions(text: string, mentions: readonly Json[], named: ReadonlyMap<string, string>): MessagePart[] {
  const byId = new Map(mentions.map((m) => [Number(m.id), m]))
  const parts: MessagePart[] = []
  let at = 0
  for (const found of text.matchAll(MENTION)) {
    const before = text.slice(at, found.index)
    at = found.index + found[0].length
    const mention = byId.get(Number(found[1]))
    const words = textOf(mention?.mentionText)
    const person = mention ? personIn(recordOf(mention.mentioned), words, named) : null
    const last = parts.at(-1)
    // "Robin" and "Kline" are two mentions of one person
    if (person && typeof last === 'object' && last.mention.key === person.key && /^[\s\u00a0]*$/.test(before)) continue
    if (before) parts.push(before)
    // a team, a channel or a tag
    parts.push(person ? { mention: person } : words ? `@${literal(words)}` : '')
  }
  parts.push(text.slice(at))
  return parts.filter((p) => p !== '')
}

function readMessage(message: Json, named: ReadonlyMap<string, string>): ThreadMessage {
  const { contentType, content } = recordOf(message.body)
  const words = typeof content === 'string' ? content : ''
  const body: Body = contentType === 'html' ? readBody(words) : { text: literal(words), pictures: [] }
  const { said, files } = readAttachments(listOf(message.attachments))
  const parts = withMentions([body.text, ...said].filter(Boolean).join('\n\n'), listOf(message.mentions), named)
  const all = [...files, ...body.pictures]
  return { at: momentOf(message.createdDateTime)!, by: personIn(recordOf(message.from), null, named) ?? { key: 'nobody', name: '' }, parts, ...(all.length > 0 ? { files: all } : {}) }
}

/** Without what our bot counted (USE-4): a number is for who read it there, and is kept nowhere. */
export function asThread(of: { url: string | null; channel: string | null }, read: { messages: readonly Json[]; cut: boolean; subject: string | null }, named: ReadonlyMap<string, string>): Thread {
  return { app: 'Microsoft Teams', channel: of.channel, url: of.url, subject: read.subject, cut: read.cut, messages: read.messages.filter((m) => textOf(recordOf(recordOf(m.from).application).id) === null || !holdsAnswer(m)).map((m) => readMessage(m, named)) }
}
