/**
 * A key as somebody pastes it into a field that shows dots (`key-field.ts`). It comes out of an email, a chat, a terminal or a file with settings,
 * and brings along what is not part of it: `OPENAI_API_KEY=` and quotation marks out of a file, `Bearer` out of an example, a space, the line break of
 * a narrow window. Nobody sees that behind the dots, and the other side says only that the key is wrong.
 */
export interface PastedKey {
  text: string
  /** What was left out, for the person to read: `"…"`, `Bearer`, `OPENAI_API_KEY=`. `null`: a blank before or behind it. */
  left: Array<string | null>
}

const QUOTED = [['"', '"'], ["'", "'"], ['`', '`'], ['“', '”'], ['„', '“'], ['„', '”'], ['‘', '’'], ['‚', '‘'], ['«', '»'], ['»', '«']] as const
const BEARER = /^(?:authorization\s*:\s*)?bearer\s+(?=\S+$)/i
/** As a file with settings and a command write it. Two words at least, all in capitals: no key begins like that. */
const NAMED = /^(?:export\s+|set\s+|\$env:)?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*=\s*(?=\S)/

/** The text between quotation marks; what stands in a list or in JSON has a comma behind it. */
function unquoted(text: string): { text: string; marks: string } | null {
  const whole = text.replace(/[,;]$/, '')
  for (const [open, close] of QUOTED) {
    const inside = whole.slice(1, -1)
    if (whole.length > 2 && whole.startsWith(open) && whole.endsWith(close) && !/\s/.test(inside.replace(BEARER, '')) && !inside.includes(open)) return { text: inside, marks: `${open}…${close}` }
  }
  return null
}

/** Null: it is no key of one line, and goes in as it is. */
export function pastedKey(pasted: string): PastedKey | null {
  const left: PastedKey['left'] = []
  const pieces = pasted.split(/[\r\n]+/).map((piece) => piece.trim()).filter(Boolean)
  // a text of several lines that has blanks in them is a file, such as the key of a certificate
  if (pieces.length > 1 && pieces.some((piece) => /\s/.test(piece))) return null
  let text = pieces.join('')
  if (text === '') return { text, left }
  if (/^[^\S\r\n]|[^\S\r\n]$/.test(pasted)) left.push(null)
  // `"Bearer …"`, `KEY="…"`, `KEY='Bearer …'`
  for (let again = true; again; ) {
    again = false
    const named = NAMED.exec(text)
    const bearer = BEARER.exec(text)
    const quoted = unquoted(text)
    if (named) left.push(`${named[1]}=`)
    else if (bearer) left.push('Bearer')
    else if (quoted) left.push(quoted.marks)
    else continue
    text = quoted && !named && !bearer ? quoted.text : text.slice((named ?? bearer)![0].length)
    again = true
  }
  return { text, left }
}
