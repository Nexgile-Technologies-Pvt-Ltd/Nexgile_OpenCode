/** The tags of a page, one after the other, as a browser finds them: https://html.spec.whatwg.org/multipage/parsing.html#tokenization. Each sign is looked at once. */

export interface Tag {
  name: string
  isEnd: boolean
  attrs: ReadonlyMap<string, string>
  /** Behind it. */
  end: number
}

const NO_ATTRS: ReadonlyMap<string, string> = new Map()
/** More than this nobody writes at one element. They are read, and not kept. */
const MOST_ATTRS = 100
const isRoom = (code: number): boolean => code === 32 || (code >= 9 && code <= 13 && code !== 11)
const [SLASH, ENDS, EQUALS, DOUBLE, SINGLE] = [47, 62, 61, 34, 39]

/** The tag that begins at `at` with "<" and a letter, or "</" and a letter. Null: the text ends within it. */
export function tagAt(html: string, at: number): Tag | null {
  const isEnd = html.charCodeAt(at + 1) === SLASH
  let now = at + (isEnd ? 2 : 1)
  const from = now
  const size = html.length
  const code = (): number => html.charCodeAt(now)
  while (now < size && !isRoom(code()) && code() !== SLASH && code() !== ENDS) now++
  const name = html.slice(from, now).toLowerCase()
  let attrs: Map<string, string> | null = null
  for (;;) {
    while (now < size && (isRoom(code()) || code() === SLASH)) now++
    if (now >= size) return null
    if (code() === ENDS) return { name, isEnd, attrs: attrs ?? NO_ATTRS, end: now + 1 }
    const begins = now++
    while (now < size && !isRoom(code()) && code() !== SLASH && code() !== ENDS && code() !== EQUALS) now++
    const attr = html.slice(begins, now).toLowerCase()
    while (now < size && isRoom(code())) now++
    let value = ''
    if (code() === EQUALS) {
      now++
      while (now < size && isRoom(code())) now++
      const mark = code()
      if (mark === DOUBLE || mark === SINGLE) {
        const closes = html.indexOf(mark === DOUBLE ? '"' : "'", now + 1)
        if (closes < 0) return null
        value = html.slice(now + 1, closes)
        now = closes + 1
      } else {
        const begun = now
        while (now < size && !isRoom(code()) && code() !== ENDS) now++
        value = html.slice(begun, now)
      }
    }
    attrs ??= new Map()
    // the first one counts
    if (attrs.size < MOST_ATTRS && !attrs.has(attr)) attrs.set(attr, value)
  }
}
