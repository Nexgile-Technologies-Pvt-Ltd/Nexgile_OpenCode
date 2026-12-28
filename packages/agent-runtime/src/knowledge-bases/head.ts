/** So much of a file is looked at for the end of its head. */
const MOST_OF_A_HEAD = 64 * 1024
const LONGEST_TITLE = 200
/** What a line of a head looks like: `title: Late orders`, a line that goes on below another one, an entry of a list, or a remark. */
const OF_A_HEAD = /^(?:\s.*|-(?:\s.*)?|#.*|[\w.-]+[ \t]*:.*|)$/

/**
 * Many Markdown files begin with what they say about themselves, between two lines of `---`. That is no text of the document: it answers no
 * question. Its `title` is the title of the document when nobody gave another one. Two lines that only divide a text are no head.
 */
export function splitHead(bytes: Uint8Array): { title: string | null; body: Uint8Array } {
  // each byte is one sign here, so a place in the text is a place in the file, whatever its letters are
  const start = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, MOST_OF_A_HEAD)).toString('latin1')
  const found = /^(?:\u00EF\u00BB\u00BF)?---[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?:\r?\n|$)/.exec(start)
  if (!found) return { title: null, body: bytes }
  const lines = Buffer.from(found[1]!, 'latin1').toString('utf8').split(/\r?\n/)
  if (!lines.every((line) => OF_A_HEAD.test(line)) || !lines.some((line) => /^[\w.-]+[ \t]*:/.test(line))) return { title: null, body: bytes }
  const said = lines.flatMap((line) => /^title[ \t]*:[ \t]*(.*?)[ \t]*$/.exec(line)?.[1] ?? [])[0] ?? ''
  const [, sign, inside = ''] = /^(["'])(.*)\1$/.exec(said) ?? []
  const plain = sign === "'" ? inside.replaceAll("''", "'") : sign === '"' ? inside.replace(/\\(["\\])/g, '$1') : said.replace(/[ \t]#.*$/, '')
  // a title over several lines, or one that is no text, is not worth a guess
  const title = /^[|>[{&*!]/.test(said) || /\p{Cc}|\uFFFD/u.test(plain) ? '' : plain.trim()
  return { title: title === '' ? null : [...title].slice(0, LONGEST_TITLE).join(''), body: bytes.subarray(found[0].length) }
}
