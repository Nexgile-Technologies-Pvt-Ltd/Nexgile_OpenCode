/**
 * A PostgreSQL that is not kept in UTF-8 has only the signs of its own alphabet, such as the 255 of Latin-1, and refuses a whole read when a value beside it has any other one. Older systems are
 * kept so. The key rules of the map say in such values what stands for what in all alphabets of the world, a condition can ask for "Łódź", and the keys of another system come along in a list.
 *
 * No row there has such a sign. So what a rule says about it can go, and where a query asks whether a row has a value with it, another sign stands for it that no row has either: nothing is equal to it, and it is no mistake.
 */
import { SIGN_LISTS } from './key-sql.ts'

/** Made for this: it stands for a sign that could not be written. */
const SUBSTITUTE = '\u001a'

/** What PostgreSQL calls them, and the name by which `TextDecoder` knows them. Each sign has one byte. */
const ONE_BYTE: Readonly<Record<string, string>> = {
  LATIN1: 'iso-8859-1', LATIN2: 'iso-8859-2', LATIN3: 'iso-8859-3', LATIN4: 'iso-8859-4', LATIN5: 'iso-8859-9', LATIN6: 'iso-8859-10', LATIN7: 'iso-8859-13', LATIN8: 'iso-8859-14', LATIN9: 'iso-8859-15',
  LATIN10: 'iso-8859-16', ISO_8859_5: 'iso-8859-5', ISO_8859_6: 'iso-8859-6', ISO_8859_7: 'iso-8859-7', ISO_8859_8: 'iso-8859-8', WIN866: 'ibm866', WIN874: 'windows-874', WIN1250: 'windows-1250',
  WIN1251: 'windows-1251', WIN1252: 'windows-1252', WIN1253: 'windows-1253', WIN1254: 'windows-1254', WIN1255: 'windows-1255', WIN1256: 'windows-1256', WIN1257: 'windows-1257', WIN1258: 'windows-1258',
  KOI8R: 'koi8-r', KOI8U: 'koi8-u',
}
const isControl = (sign: string): boolean => sign >= '\u0080' && sign <= '\u009f'

/** The signs behind those of the keyboard that an alphabet has. Null: not known to the last one. */
export function signsOf(alphabet: string): ReadonlySet<string> | null {
  const name = ONE_BYTE[alphabet]
  if (name === undefined) return null
  const decoder = new TextDecoder(name as ConstructorParameters<typeof TextDecoder>[0])
  const signs = new Set<string>()
  for (let byte = 0x80; byte <= 0xff; byte++) {
    // `TextDecoder` reads two of them as the alphabets of Windows that came after them, which have letters where these have signs that nobody sees
    const own = (alphabet === 'LATIN1' || alphabet === 'LATIN5') && byte < 0xa0 ? String.fromCharCode(byte) : decoder.decode(new Uint8Array([byte]))
    // what an alphabet of Windows leaves open comes out as such a sign, and PostgreSQL does not take it
    if (own !== '\ufffd' && !(name.startsWith('windows') && isControl(own) && !(alphabet === 'WIN1256'))) signs.add(own)
  }
  // it has the two signs of the lines there, as Ukraine's standard says, and `TextDecoder` two letters of Belarus
  if (alphabet === 'KOI8U') for (const [not, but] of [['\u045e', '\u255d'], ['\u040e', '\u256c']] as const) { signs.delete(not); signs.add(but) }
  // one of the Hebrew points, which PostgreSQL does not take
  if (alphabet === 'WIN1255') signs.delete('\u05ba')
  return signs
}

/** For a program whose driver does not tell what the server says of itself when it lets somebody in. */
export const ENCODING_OF_POSTGRES = "select current_setting('server_encoding') as encoding"

/** A query with the values beside it. */
export interface InAlphabet<Value = unknown> { text: string; values: Value[] }

/** How Cowork writes a value into the text of a query when it has signs that nobody sees (`data-connections/statement/values.ts`): the lists of a key rule do. The check of a statement writes it anew, with `TEXT` in capitals. */
const IN_DIGITS = /(?<=\bconvert_from\(decode\(')(?:[0-9a-f]{2})+(?=', 'hex'\), 'UTF8'::text\))/gi

/** How a query is written for this database. Null: as it is, because every sign can stand there. `encoding`: what the server says of itself (`server_encoding`). */
export function alphabetOf(encoding: string | undefined): (<Value>(text: string, values: readonly Value[]) => InAlphabet<Value>) | null {
  if (encoding === undefined || encoding === 'UTF8' || encoding === 'UNICODE') return null
  const signs = signsOf(encoding)
  const has = (sign: string): boolean => sign <= '\u007f' || signs?.has(sign) === true
  const lists = new Map<string, string>()
  for (const { from, to } of SIGN_LISTS) {
    const kept = [...from].flatMap((sign, at) => (has(sign) && (to[at] === undefined || has(to[at])) ? [[sign, to[at] ?? ''] as const] : []))
    lists.set(from, kept.map(([sign]) => sign).join(''))
    if (to !== '') lists.set(to, kept.map(([, other]) => other).join(''))
  }
  // where an alphabet is not known to the last sign, the database itself says what it does not take
  const held = (said: string): string => (signs === null || KEYBOARD.test(said) ? said : said.replace(/[^\0-\u007f]/gu, (sign) => (signs.has(sign) ? sign : SUBSTITUTE)))
  return <Value>(text: string, values: readonly Value[]) => {
    const own = text.replace(IN_DIGITS, (digits) => { const list = lists.get(fromHex(digits)); return list === undefined ? digits : toHex(list) })
    const beside = values.map((value) => (typeof value === 'string' ? ((lists.get(value) ?? value) as Value) : value))
    const isOther = (value: unknown): boolean => typeof value === 'string' && held(value) !== value
    if (!beside.some(isOther) && !isOther(own) && !(own.match(IN_DIGITS) ?? []).some((digits) => isOther(fromHex(digits)))) return { text: own, values: beside }
    const { text: written, stays } = whereItIsCompared(own, isOther, held, (place) => isOther(beside[place]))
    return { text: written, values: beside.map((value, at) => (isOther(value) && !stays.has(at) ? (held(value as string) as Value) : value)) }
  }
}
const KEYBOARD = /^[\0-\u007f]*$/
const fromHex = (digits: string): string => new TextDecoder().decode(Uint8Array.from(digits.match(/../g)!, (pair) => Number.parseInt(pair, 16)))
const toHex = (text: string): string => Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The parts of a query of PostgreSQL. What is named is looked at, and everything else is one step further. */
const PART = new RegExp([
  String.raw`(?<digits>\bconvert_from\(decode\('(?:[0-9a-f]{2})+', 'hex'\), 'UTF8'::text\))`, String.raw`--[^\n]*|/\*[^]*?\*/|\s+`, String.raw`(?<odd>\b(?:e'(?:[^'\\]|\\[^]|'')*'|u&'(?:[^']|'')*')|\$(?<tag>[a-z_]*)\$[^]*?\$\k<tag>\$)`,
  String.raw`(?<text>'(?:[^']|'')*')`, String.raw`(?<name>"(?:[^"]|"")*")`, String.raw`\$(?<place>\d+)`, String.raw`(?<number>\d+)`, String.raw`(?<type>::\s*[a-z_]\w*(?:\[\])*)`, String.raw`(?<word>[\p{L}_][\p{L}\p{N}_$]*)`, String.raw`(?<sign><>|!=|<=|>=|=|\|\||[(),[\]])`, '[^]',
].join('|'), 'giu')
/** A value that no row has is as good as another one only where it is asked whether a row has it. */
const ASKS = new Set(['=', '<>', '!=', 'like', 'ilike', 'in', 'when'])
/** They look for their second value in the first one. */
const LOOKS = new Set(['replace', 'strpos', 'split_part'])
/** What the value goes through on the way, sign by sign. */
const THROUGH = new Set(['any', 'all', 'array', 'lower', 'upper', 'in', 'chr'])

/**
 * Writes the values of a query with signs that the database does not have as `held` does, where the query only asks whether something is equal to them, is like them or has them in it. Anywhere else, such as in
 * `name < 'Ł'` or in what comes out of the query, another sign would give another answer: there they stay, and the database refuses them. `stays`: the values beside the query for which that is so.
 */
function whereItIsCompared(text: string, isOther: (value: string) => boolean, held: (value: string) => string, isOtherBeside: (place: number) => boolean): { text: string; stays: ReadonlySet<number> } {
  const stays = new Set<number>()
  // of each bracket that is open: whether what stands in it is compared, whether the next thing in it is, and whether what stands behind it is
  const open: Array<{ inside: boolean; next: boolean; behind: boolean }> = []
  let [isAsked, last] = [false, '']
  const all: string[] = []
  // those of the comparison that is read now: what comes behind them can still make something else of it
  let waiting: Array<{ at: number; place?: number; was: string }> = []
  const takeBack = (): void => { for (const { at, place, was } of waiting) { if (place !== undefined) stays.add(place); all[at] = was } waiting = [] }
  for (const { 0: part, groups } of text.matchAll(PART)) {
    const { digits, odd, text: said, name, place, number, type, word, sign } = groups!
    const at = all.push(part) - 1
    if (/^(?:\s|--|\/\*)/.test(part)) continue
    const key = (word ?? sign ?? '').toLowerCase()
    if (digits !== undefined || said !== undefined) {
      const value = digits === undefined ? said! : fromHex(/'([0-9a-f]+)'/i.exec(digits)![1]!)
      if (isAsked && isOther(value)) { waiting.push({ at, was: part }); all[at] = digits === undefined ? held(value) : part.replace(/'[0-9a-f]+'/i, `'${toHex(held(value))}'`) }
    } else if (place !== undefined) {
      const its = Number(place) - 1
      if (isOtherBeside(its)) { if (isAsked) waiting.push({ at, place: its, was: part }); else stays.add(its) }
    } else if (key === '(' || key === '[') {
      const inside = isAsked && (THROUGH.has(last) || ASKS.has(last) || last === '(' || last === '||' || last === 'from')
      open.push({ inside, next: inside || LOOKS.has(last), behind: isAsked })
      isAsked = inside
    } else if (key === ')' || key === ']') {
      const closed = open.pop()
      isAsked = closed?.behind ?? false
      // what was asked in there has its answer
      if (!closed?.inside) waiting = []
    }
    else if (key === ',') {
      const around = open.at(-1)
      ;[isAsked, waiting] = [around?.next ?? false, []]
      if (around) around.next = around.inside
    }
    else if (ASKS.has(key) || (key === 'from' && last === 'distinct')) isAsked = true
    else if (key === '||' || number !== undefined || type !== undefined || THROUGH.has(key) || (key === 'collate' && isAsked) || (name !== undefined && isAsked)) { /* it is still the same value */ }
    else {
      // another sign than a letter: the value is part of a calculation, or its place in an order is asked
      if (word === undefined && odd === undefined) takeBack()
      waiting = []
      isAsked = false
    }
    last = key
  }
  return { text: all.join(''), stays }
}

/** What an Oracle makes of these signs beside a query. `:1` is a text as the driver sends each one. */
export const KEPT_IN_ORACLE = 'select to_nchar(:1) as "kept" from dual'
/** So many of them, each with up to 4 bytes and a sign between two, are no more than a text may have there. */
const SIGNS_AT_ONCE = 800

/**
 * An Oracle that is not kept in Unicode takes a text beside a query in its own alphabet. For a letter that it does not have it writes "¿", or a letter that looks like it, and says nothing. So nobody was found by a name that
 * stands in an `NVARCHAR2`, which has all letters in each Oracle, and somebody else by one whose letters were lost in the same way. A text with such a letter has to go there as an `NVARCHAR2` itself: a text in the alphabet of
 * the database is then compared as what it is. All others stay as they are, because only they find a row by an index.
 *
 * `ask` gives what comes back for `KEPT_IN_ORACLE`, so this holds for every alphabet, and only a text with a sign behind those of the keyboard is a question more, the first time. Says which of the values are such texts.
 */
export function lostInOracle(ask: (signs: string) => Promise<string>): (values: readonly unknown[]) => Promise<(value: unknown) => boolean> {
  const known = new Map<string, boolean>()
  const isLost = (value: unknown): boolean => typeof value === 'string' && !KEYBOARD.test(value) && [...value].some((sign) => known.get(sign) === true)
  return async (values) => {
    const open = [...new Set(values.flatMap((value) => (typeof value === 'string' && !KEYBOARD.test(value) ? [...value] : [])))].filter((sign) => !KEYBOARD.test(sign) && !known.has(sign))
    for (let at = 0; at < open.length; at += SIGNS_AT_ONCE) {
      const signs = open.slice(at, at + SIGNS_AT_ONCE)
      const kept = (await ask(signs.join('|'))).split('|')
      signs.forEach((sign, index) => known.set(sign, kept[index] !== sign))
    }
    return isLost
  }
}
