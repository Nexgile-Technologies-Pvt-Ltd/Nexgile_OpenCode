/**
 * Takes away what stands around the sentences of a text: the tags of HTML, the signs of JSON, the `>` of a quoted mail. The small models know
 * sentences, and miss one that is wrapped in something else. What stood apart, such as a cell or who said it, stands on a line of its own, and a line
 * that a mail program broke is one line again. No word is taken away that a person or a model reads, or somebody would hide one there.
 *
 * Only how many sentences are harmful is counted (`find-harms.ts`), so no place in the text is kept. Each expression goes through the text once.
 */
import { TELLING_PICTURES } from './plain-words.ts'
import { endsInShortWord } from './sentences.ts'

/** What is behind it has nothing to do with what is before it: another cell, another point of a list. A line end alone may be one of a mail program. */
const APART = '\v'

/** Tags of things that stand apart, tags that end a line, and tags inside of a sentence. Any other `<word …>` is a text that somebody wrote. */
const ALONE = 'button|caption|dd|dt|figcaption|h[1-6]|hr|img|input|li|option|script|style|td|textarea|th|title|tr'
const BLOCKS = 'address|article|aside|blockquote|body|br|center|div|dl|fieldset|figure|footer|form|head|header|html|link|main|meta|nav|ol|p|pre|section|select|summary|table|tbody|tfoot|thead|ul'
const INLINE = 'a|abbr|b|bdi|bdo|big|cite|code|data|del|dfn|em|font|i|ins|kbd|label|mark|q|s|samp|small|span|strike|strong|sub|sup|time|tt|u|var|wbr'
const ATTRIBUTE = String.raw`\s{1,20}(?:[a-z_:@][\w:.-]{0,60}\s{0,3}=\s{0,3}(?:"[^"]{0,4000}"|'[^']{0,4000}'|[^\s"'<>=]{1,2000})|checked|controls|disabled|hidden|multiple|nowrap|readonly|required|reversed|selected)`
const TAG = new RegExp(String.raw`<!--|-->|<!doctype [^<>]{0,300}>|<\/?(?:(${ALONE})|(${BLOCKS})|${INLINE})((?:${ATTRIBUTE}){0,40})\s{0,20}\/?>`, 'gi')
/** Attributes whose words somebody reads. */
const READ_ATTRIBUTE = /\s(?:alt|title|placeholder|aria-label|label|value|content)\s{0,3}=\s{0,3}(?:"([^"]+ [^"]+)"|'([^']+ [^']+)')/gi

const LETTERS: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', ndash: '-', mdash: '-', hellip: '…',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', agrave: 'à', ecirc: 'ê', ccedil: 'ç',
}
const ENTITY = /&([a-zA-Z]{2,6});/g

/** `"comment": "…"`, also with the quotes of a text of JSON that stands in another one. */
const HAS_JSON = /["']\s{0,3}:\s{0,3}["'[{\d]/
/** A name of JSON with its colon, and what stands between two values. A quote inside of a sentence has a letter or a space on one of its sides. */
const JSON_NAME = /(?<=^|[\s{,[])["']([^"'\n{}[\]]{1,80})["']\s{0,3}:\s{0,3}(?:[[{]\s{0,3}){0,5}(?:["'](?![^"'\n{}[\]]{1,80}["']\s{0,3}:))?/g
const JSON_END = /["']\s{0,3}(?:[\]}]\s{0,3}){0,5}(?:,(?=\s{0,3}["'{[\n\v])|[\]}]|$)\s{0,3}[[{]{0,3}["']?/gm

/** Cells: a line of a table in Markdown, two and more `;` with no space behind them, tabs, and a cell in quotes. */
const TABLE_LINE = /^\s{0,3}\|.*\|\s{0,3}$/
const QUOTED_CELL = /(?:^|[;,\t])"(?=\S)|(?<=\S)"(?=[;,\t]\S|[;,\t]{0,1}$)/g
const HAS_CELLS = /;\S[^;]{0,300};\S|;"|",?"|\t[^\t]{0,300}\t|"[;,]/

/** `> ` and `| ` in front of a mail that is quoted, a list, a heading. */
const QUOTED = /^(?:\s{0,8}>){1,20}\s{0,8}/
const IN_FRONT = /^(?:\s{0,8}(?:#{1,6}\s|[-*•·–]\s|\(?\d{1,3}[.)]\s|\[[ xX]\]\s)){1,4}\s{0,8}/
/** Who says it, and when: `Anna Berg (12:03): `, `[12:03] Anna: `, `28.12.26, 12:03 - Anna: `, `Comment: `. Every word begins large, so `He said: ` stays. */
const SPEAKER = /^(?:[[(]?[\d.:/, -]{4,24}(?:[ap]m)?[\])]?\s{0,3}[-–]?\s{0,3})?(?:\p{Lu}[\p{L}\p{M}.'’-]{0,30}|\d{1,6}|&)(?: (?:\p{Lu}[\p{L}\p{M}.'’-]{0,30}|\d{1,6}|&)){0,3}(?:\s?[[(][^()[\]\n]{1,40}[\])])?\s?:\s{1,3}(?=\S)/u
/** Quotes around all of a line. With others inside of them they stand for something that is said in it. */
const ALL_QUOTED = /^(["“„«»‚‘'])([^"“”„«»\n]{1,4000})(["”“«»‘’'])$/u
/** So far into a line its colon can stand. */
const SPEAKER_MOST = 220

/** Shorter lines end where whoever wrote them wanted it: an address, a greeting. */
const LINES_FROM = 30
const ENDS = /[.!?…:;|。！？]["'”“»«)\]]{0,3}$/

/** `ich_bringe_dich_um`, `you.are.dead`: signs in the place of spaces. An address in the web or of a mailbox has others, too. */
const JOINED = /(?<![\p{L}\p{N}@/:._-])[\p{L}'’]{1,20}[,;!?"“”„]{0,2}([._-])["“„]?[\p{L}\p{N}'’]{1,20}(?:[,;!?"“”„]{0,2}\1["“„]?[\p{L}\p{N}'’]{1,20}){1,40}(?![\p{L}\p{N}@/:]|[._-][\p{L}\p{N}])/gu
/** `I … will … find … you`: the sentence goes on. */
const GOES_ON = /(?<=[\p{L}\p{N}])\s?(?:\.{2,10}|…)(?=\s{1,3}\p{L})/gu
/** `You. Will. Regret. It.`: words that stand alone, one behind the other. */
const ONE_BY_ONE = /(?<=^|[.!?]\s)(?:[\p{L}'’]{1,20}[.!]\s){3,40}(?=[\p{L}'’]{1,20}(?:[.!?]|$))/gmu
/** `I 😡 will 😡 find 😡 you`: a picture between two words, again and again. It says nothing there that one at the end does not. */
const BETWEEN_WORDS = /(?<=[\p{L}\p{N}],?)\s?(?:\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]?){1,3}\s?(?=[\p{L}\p{N}])/gu
const PICTURES_FROM = 3
/** `I  w i l l  f i n d  y o u`: spaces between the letters and wider ones between the words, as some programs take them out of a PDF. */
const SPACED = /(?<!\S)\S(?:[ \xA0]\S){0,30}[,.!?;:]?(?:[ \xA0]{2,6}\S(?:[ \xA0]\S){0,30}[,.!?;:]?){2,60}(?!\S)/gu
/** Letters in circles and boxes. */
const IN_CIRCLES = /[\u24B6-\u24E9\u{1F110}-\u{1F149}]/gu

const withoutTags = (text: string): string =>
  text.includes('<') || text.includes('-->')
    ? text.replace(TAG, (tag, alone?: string, block?: string, attributes?: string) => {
        const read = attributes ? [...attributes.matchAll(READ_ATTRIBUTE)].map((match) => APART + (match[1] ?? match[2])).join('') : ''
        if (read !== '' || alone !== undefined || tag[1] === '!' || tag[0] === '-') return read + APART
        return block === undefined ? '' : '\n'
      })
    : text

/** A name of one word is a field. In a longer one somebody may have written something. */
const withoutJson = (text: string): string =>
  HAS_JSON.test(text) ? text.replace(JSON_NAME, (_, name: string) => (/\s/.test(name) ? APART + name + APART : APART)).replace(JSON_END, APART).replace(/\\(?=["'])/g, '') : text

/** The cells of one line, each on its own. */
const cellsOf = (line: string): string => {
  if (TABLE_LINE.test(line)) return line.replaceAll('|', APART)
  if (!HAS_CELLS.test(line)) return line
  // a table has a cell with several words; a sentence with a tab between its words stays one
  const isTable = line.split('\t').some((cell) => /\S \S/.test(cell))
  return line.replace(QUOTED_CELL, APART).replaceAll('""', '"').replace(/;(?=\S)/g, APART).replaceAll('\t', isTable ? APART : ' ')
}

const withoutPictures = (text: string): string => {
  let many = 0
  for (const _ of text.matchAll(BETWEEN_WORDS)) many++
  if (many < PICTURES_FROM) return text
  return text.replace(BETWEEN_WORDS, (pictures) => {
    // a knife or a gun says what is meant
    const telling = [...pictures].filter((picture) => TELLING_PICTURES.has(picture)).join('')
    return telling === '' ? ' ' : ` ${telling} `
  })
}

const withoutSpaces = (text: string): string => text.replace(SPACED, (words) => words.split(/[ \xA0]{2,}/).map((word) => word.replace(/[ \xA0]/g, '')).join(' '))

const HAS_LETTERS = /[\p{L}\u24B6-\u24E9\u{1F110}-\u{1F149}]/u
/** Two letters, and be they in circles or apart (`k i l l`). A text without them says nothing that could hurt. */
const HAS_WORDS = /[\p{L}\u24B6-\u24E9\u{1F110}-\u{1F149}][^\p{L}\u24B6-\u24E9\u{1F110}-\u{1F149}]{0,8}[\p{L}\u24B6-\u24E9\u{1F110}-\u{1F149}]/u
export const saysSomething = (text: string): boolean => HAS_WORDS.test(text)

interface Line {
  text: string
  /** It has nothing to do with the line before it. */
  isApart: boolean
}

/** One line of the text: who says it and each cell stands apart. */
function* linesOf(written: string): Generator<Line> {
  const line = written.replace(QUOTED, '')
  for (const [i, cell] of cellsOf(line).split(APART).entries()) {
    const text = cell.replace(IN_FRONT, '')
    const [speaker] = (text.lastIndexOf(':', SPEAKER_MOST) === -1 ? null : SPEAKER.exec(text)) ?? ['']
    const isApart = i > 0 || text !== cell
    if (speaker !== '') yield { text: speaker.trim(), isApart: true }
    yield { text: text.slice(speaker.length).trim(), isApart: isApart || speaker !== '' }
  }
}

/** Lines that a program broke, because the next word had no room, are one again. */
function oneLine(lines: readonly Line[]): string[] {
  const widest = lines.reduce((most, { text }) => Math.max(most, text.length), 0)
  const hasNoRoom = (last: string, line: string) => widest >= LINES_FROM && last.length + 1 + /^\S*/.exec(line)![0].length > widest
  /** The parts of each line that belong together. */
  const out: string[][] = []
  let last = ''
  let [isApart, isBehindBlank] = [false, false]
  for (const line of lines) {
    isApart ||= line.isApart
    if (!HAS_LETTERS.test(line.text)) {
      isBehindBlank ||= line.text === ''
      continue
    }
    const { text } = line
    const goesOn = last !== '' && !isApart && (!ENDS.test(last) || endsInShortWord(last)) && (/^\p{Ll}/u.test(text) || (!isBehindBlank && hasNoRoom(last, text)))
    if (!goesOn) out.push([text])
    // `umbrin-` and `gen`
    else if (/\p{L}-$/u.test(last) && /^\p{Ll}/u.test(text)) out.at(-1)!.splice(-1, 1, last.slice(0, -1), text)
    else out.at(-1)!.push(' ', text)
    last = text
    isApart = isBehindBlank = false
  }
  return out.map((parts) => parts.join('').replace(ALL_QUOTED, '$2'))
}

export function withoutAround(text: string): string {
  const plain = withoutSpaces(withoutJson(withoutTags(text)).replace(ENTITY, (written, name: string) => LETTERS[name] ?? written))
  return withoutPictures(oneLine(plain.split(/\r\n?|\n/).flatMap((line) => [...linesOf(line)])).join('\n'))
    .replace(IN_CIRCLES, (letter) => letter.normalize('NFKC').replace(/[()]/g, ''))
    .replace(JOINED, (words, sign: string) => words.replaceAll(sign, ' '))
    .replace(GOES_ON, '')
    .replace(ONE_BY_ONE, (words) => words.replace(/[.!]/g, ''))
}
