/**
 * SRC-13 (#916): a thread that somebody saved from a chat (Slack, Microsoft Teams) as one Markdown file.
 *
 *     # Which rounding do we use for VAT?
 *
 *     Thread in #payments (Slack), 3 December 2026 to 4 December 2026, 12 messages. Times are UTC. [Open it there](https://…)
 *
 *     **MM** (3 December 2026, 14:05): Which rounding do we use for VAT?
 *
 *     **AB** (3 December 2026, 14:07): Half up, for each line.
 *
 * - **One entry for each message**, in the order they were written. Whoever wrote it is named by their initials, and so is
 *   whoever a message mentions; two people with the same initials get a number. A program keeps its name.
 * - What a message says stays inside its entry: nothing in it can begin a heading, and so look like another part of the file.
 * - A quote that only repeats another message of the thread is left out (file-readers/quotes.ts).
 * - The same thread gives the same text, so its digest tells whether something changed.
 */
import { withoutRepeatedQuotes } from '@nexgile/file-readers/quotes'
import { speakerName } from '@nexgile/file-readers/transcript-text'

/** Whoever wrote a message, or is mentioned in one. `key`: the same for the same person, and nothing that is shown. */
export interface ThreadPerson {
  key: string
  name: string
  isProgram?: boolean
}

/** A part of a message: Markdown, or somebody who is mentioned there. */
export type MessagePart = string | { mention: ThreadPerson }

export interface ThreadMessage {
  at: Date
  by: ThreadPerson
  parts: readonly MessagePart[]
  /** The names of the files that are attached; the files themselves are not copied. */
  files?: readonly string[]
}

export interface Thread {
  /** `Slack`, `Microsoft Teams`. */
  app: string
  /** The channel, without the sign in front of it. */
  channel: string | null
  url: string | null
  /** The subject, where the chat has one. */
  subject?: string | null
  messages: readonly ThreadMessage[]
  /** There are more messages than are copied. */
  cut: boolean
}

export const THREAD_TITLE_MAX_CHARS = 100
const FILES_NAMED = 20

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const two = (n: number) => String(n).padStart(2, '0')
const day = (at: Date) => `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`
const minute = (at: Date) => `${day(at)}, ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`

/** The first letters of the first and the last word of a name: "Anna Maria Schmidt" is AS. `?` where there is no letter. */
export function initialsOf(name: string): string {
  const words = name.normalize('NFC').split(/[\s._-]+/u).map((w) => /[\p{L}\p{N}]\p{M}*/u.exec(w)?.[0]).filter((l) => l !== undefined)
  const [first, last] = [words[0], words.length > 1 ? words.at(-1) : undefined]
  return first === undefined ? '?' : `${first}${last ?? ''}`.toLocaleUpperCase('en')
}

/** Each person's sign in one thread, in the order they are asked for. */
class Signs {
  private readonly byKey = new Map<string, string>()
  private readonly taken = new Map<string, number>()

  of({ key, name, isProgram }: ThreadPerson): string {
    const known = this.byKey.get(key)
    if (known !== undefined) return known
    const plain = isProgram ? speakerName(name) || 'A program' : initialsOf(name)
    const n = (this.taken.get(plain) ?? 0) + 1
    this.taken.set(plain, n)
    const sign = n === 1 ? plain : `${plain}${n}`
    this.byKey.set(key, sign)
    return sign
  }
}

/** What would make a line of a message a heading, a line across or a table's or a heading's underline, outside of code. */
const BEGINS_A_PART = /^( {0,3})(#{1,6}(?=\s|$)|(?:[-=*_] *){3,}$|\|)/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** The text of a message, which can be read as nothing but its own entry. A piece of code that nobody closed is closed here. */
function insideItsEntry(text: string): string {
  let code: string | null = null
  const lines = text.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').split('\n').map((line) => {
    const fence = FENCE.exec(line)?.[1]
    if (code !== null) {
      if (fence?.startsWith(code) && line.trim() === fence) code = null
      return line
    }
    if (fence) {
      code = fence
      return line
    }
    return line.replace(BEGINS_A_PART, '$1\\$2')
  })
  if (code !== null) lines.push(code)
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Begins with something that has to stand in a line of its own: a list, a quote or code. */
const OF_ITS_OWN = /^(?:[-*+] |\d{1,9}[.)] |>|`{3}|~{3})/

/** The words of a message without the signs of Markdown, for a title. */
const plainWords = (text: string) =>
  text
    .replace(/^ {0,3}(?:`{3,}|~{3,}).*$/gm, ' ')
    .replace(/!?\[([^[\]]*)\]\((?:(?!\]\()[^)])*\)/g, '$1')
    .replace(/<?https?:\/\/\S+/g, ' ')
    .replace(/^[ \t]*(?:> ?)+/gm, '')
    .replace(/[*_`~\\#|<>[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

function titleOf(thread: Thread, texts: readonly string[]): string {
  for (const text of [thread.subject ?? '', ...texts]) {
    const words = plainWords(text)
    if (!/[\p{L}\p{N}]/u.test(words)) continue
    const letters = Array.from(words)
    if (letters.length <= THREAD_TITLE_MAX_CHARS) return words
    const cut = letters.slice(0, THREAD_TITLE_MAX_CHARS - 1).join('')
    // whole words, unless one is as long as the title
    return `${cut.replace(/(?<!\s)\s+\S*$/u, '') || cut}…`
  }
  return 'Thread'
}

/** A name in one line, letter for letter. */
const literal = (name: string) => name.replace(/[\p{Cc}\s]+/gu, ' ').trim().replace(/[\\[\]<*_`~]/g, '\\$&')

const attached = (files: readonly string[]) => {
  const names = files.map(literal).filter(Boolean)
  if (names.length === 0) return null
  return `_Attached, not copied: ${names.slice(0, FILES_NAMED).join(', ')}${names.length > FILES_NAMED ? `, and ${names.length - FILES_NAMED} more` : ''}_`
}

export interface WrittenThread {
  title: string
  markdown: string
  /** When the last message was written. */
  lastAt: Date
}

/** Null when there is no message in it (any more). */
export function writeThread(thread: Thread): WrittenThread | null {
  const messages = [...thread.messages].sort((a, b) => a.at.getTime() - b.at.getTime())
  const [first, last] = [messages[0], messages.at(-1)]
  if (!first || !last) return null
  const signs = new Signs()
  // who writes is named first, so that somebody who is only mentioned does not change the others' signs
  for (const m of messages) signs.of(m.by)
  const texts = withoutRepeatedQuotes(messages.map((m) => insideItsEntry(m.parts.map((p) => (typeof p === 'string' ? p : `@${signs.of(p.mention)}`)).join(''))))
  const title = titleOf(thread, texts)
  const entries = messages.map((m, i) => {
    const text = texts[i]!
    const files = attached(m.files ?? [])
    const said = [text, files].filter(Boolean).join('\n\n') || '_(no text)_'
    return `**${signs.of(m.by)}** (${minute(m.at)}):${OF_ITS_OWN.test(said) ? '\n\n' : ' '}${said}`
  })
  const days = day(first.at) === day(last.at) ? day(first.at) : `${day(first.at)} to ${day(last.at)}`
  const where = `Thread in ${thread.channel ? `#${literal(thread.channel)} (${thread.app})` : thread.app}`
  const about = `${where}, ${days}, ${messages.length === 1 ? '1 message' : `${messages.length} messages`}. Times are UTC.${thread.url ? ` [Open it there](${thread.url})` : ''}`
  const more = thread.cut ? [`_There are more messages. Only the first ${messages.length} are copied._`] : []
  return { title, markdown: `${[`# ${title}`, about, ...entries, ...more].join('\n\n')}\n`, lastAt: last.at }
}
