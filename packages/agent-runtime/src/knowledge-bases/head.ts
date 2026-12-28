import { fieldsOfHead } from '@nexgile/agent-spec/document-head'

/** So much of a file is looked at for the end of its head. */
const MOST_OF_A_HEAD = 64 * 1024
const LONGEST_TITLE = 200
/** What a line of a head looks like: `title: Late orders`, `valid from: 2027-01-31`, a line that goes on below another one, an entry of a list, or a remark. */
const OF_A_HEAD = /^(?:\s.*|-(?:\s.*)?|#.*|[\p{L}\p{M}\w.-]+[ \t]*:.*|\p{L}[\p{L}\p{M}\w.-]*(?: [\p{L}\p{M}\w.-]+){1,3}[ \t]*:(?:\s.*)?|)$/u
/** One of them has to say it is a head: a name of one word, or a day or a number behind a longer one. "Please note: we are closed" is a sentence. */
const SURELY = /^(?:[\p{L}\p{M}\w.-]+[ \t]*:|\p{L}[\p{L}\p{M}\w .-]*:[ \t]+(?:\d{4}-\d{2}-\d{2}|-?\d+(?:\.\d+)?)[ \t]*$)/u

/**
 * Many Markdown files begin with what they say about themselves, between two lines of `---`. That is no text of the document: it answers no
 * question. Its `title` is the title of the document when nobody gave another one, and the rest are its fields, such as its country. Two lines that
 * only divide a text are no head.
 */
export function splitHead(bytes: Uint8Array): { title: string | null; fields: Record<string, string[]>; body: Uint8Array } {
  // each byte is one sign here, so a place in the text is a place in the file, whatever its letters are
  const start = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, MOST_OF_A_HEAD)).toString('latin1')
  const found = /^(?:\u00EF\u00BB\u00BF)?---[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?:\r?\n|$)/.exec(start)
  if (!found) return { title: null, fields: {}, body: bytes }
  const head = Buffer.from(found[1]!, 'latin1').toString('utf8')
  const lines = head.split(/\r?\n/)
  if (!lines.every((line) => OF_A_HEAD.test(line)) || !lines.some((line) => SURELY.test(line))) return { title: null, fields: {}, body: bytes }
  const said = lines.flatMap((line) => /^title[ \t]*:[ \t]*(.*?)[ \t]*$/.exec(line)?.[1] ?? [])[0] ?? ''
  const [, sign, inside = ''] = /^(["'])(.*)\1$/.exec(said) ?? []
  const plain = sign === "'" ? inside.replaceAll("''", "'") : sign === '"' ? inside.replace(/\\(["\\])/g, '$1') : said.replace(/[ \t]#.*$/, '')
  // a title over several lines, or one that is no text, is not worth a guess
  const title = /^[|>[{&*!]/.test(said) || /\p{Cc}|\uFFFD/u.test(plain) ? '' : plain.trim()
  return { title: title === '' ? null : [...title].slice(0, LONGEST_TITLE).join(''), fields: fieldsOfHead(head), body: bytes.subarray(found[0].length) }
}
