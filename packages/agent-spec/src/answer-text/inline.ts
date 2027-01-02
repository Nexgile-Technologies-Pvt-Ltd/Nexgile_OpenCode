/** The words of one paragraph, with what stands around them: bold ones, code, the signs of the sources, formulas, and links with the address to which they lead. */
import { attributeOfTag, saysTag, withoutEntities } from '../file-templates/html-words.ts'
import { littleSigns } from '../file-templates/little-signs.ts'
import { mathAt, wordsOfMath } from '../file-templates/math.ts'

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong' | 'emphasis' | 'struck' | 'underlined' | 'raised' | 'lowered'; inside: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'source'; number: number }

/** What draws each of them in a page. */
export const TAGS = { strong: 'strong', emphasis: 'em', struck: 's', underlined: 'u', raised: 'sup', lowered: 'sub' } as const

/** What the words of a paragraph need from the rest of the text. */
export interface About {
  /** The number of a footnote, or null. */
  noteOf(name: string): number | null
  /** Where `[words][name]` leads, as a line `[name]: address` says. */
  addressOf(name: string): string | undefined
}
const ALONE: About = { noteOf: () => null, addressOf: () => undefined }

/** Longer than that, two stars belong to nothing. It also bounds how far a reading looks ahead. */
export const FAR = 1500
/** So many letters may be looked at for the end of a formula. After that, `$` is a sign of money. */
const MOST_LOOKED = 1_000_000
const DEEPEST = 6

const ADDRESS = `<(?<inAngles>[^<>\\n]{1,${FAR}})>|(?<address>(?:[^\\s()<>]|\\([^\\s()<>]{0,${FAR}}\\)){1,${FAR}})`
const TITLE = `(?:\\s+(?:"[^"\\n]{0,200}"|'[^'\\n]{0,200}'))?`
/** The words of a link can hold a picture, which has such brackets too. */
const LABEL = `(?:[^[\\]\\n]|!?\\[[^[\\]\\n]{0,200}\\](?:\\([^\\s()]{0,${FAR}}\\))?){0,${FAR}}`

const PIECE = new RegExp(
  [
    /(?<formula>\$|\\[([])/,
    /\\(?<itself>[\\`*_~[\]()#|>$!.+{}<^&="'-])/,
    /\\(?=\n)/,
    `(?<!(?<!\\\\)\`)(?<marks>\`+)(?!\`)(?<code>[^\\n]{1,${FAR}}?)(?<!\`)\\k<marks>(?!\`)`,
    /\[source (?<source>\d{1,6})\]/,
    /\[\^(?<note>[^\]\s]{1,60})\]/,
    `!?\\[(?<label>${LABEL})\\]\\(\\s*(?:${ADDRESS})${TITLE}\\s*\\)`,
    `!?\\[(?<words>${LABEL})\\]\\[(?<name>[^\\]\\n]{0,60})\\]`,
    `<(?<open>(?:https?://|mailto:)[^\\s<>]{1,${FAR}})>`,
    `\\*\\*\\*(?=[^\\s*])(?<both>[^\\n]{1,${FAR}}?)(?<=[^\\s*])\\*\\*\\*(?!\\*)`,
    `\\*\\*(?=\\S)(?<strong>[^\\n]{1,${FAR}}?)(?<=\\S)\\*\\*(?!\\*(?!\\*))`,
    // `__init__.py` is a file, and `a__b__c` a name
    `(?<![\\p{L}\\p{N}_])__(?=\\S)(?<under>[^\\n]{1,${FAR}}?)(?<=\\S)__(?![\\p{L}\\p{N}_(]|\\.\\w)`,
    `~~(?=\\S)(?<struck>[^\\n]{1,${FAR}}?)(?<=\\S)~~`,
    /(?<=\p{L})~(?<lowered>[\p{L}\p{N}+−-]{1,4})~(?!~)/u,
    `\\*(?=[^\\s*])(?<starred>(?:[^*\\n]|\\*\\*[^*\\n]{1,${FAR}}\\*\\*){1,${FAR}}?)(?<=\\S)\\*(?!\\*)`,
    `(?<![\\p{L}\\p{N}_])_(?=[^\\s_])(?<underscored>[^_\\n]{1,${FAR}}?)(?<=[^\\s_])_(?![\\p{L}\\p{N}_])`,
    /(?<=[\p{L}\p{N})\]])\^(?:(?<above>[\p{L}\p{N}+−-]{1,8})\^|[{(](?<inBrackets>[\p{L}\p{N}+−-]{1,8})[})]|(?<power>[-+−]?\d{1,3})(?![\p{L}\p{N}^]|[.,]\d))/u,
    /<!--(?:(?!-->)[\s\S]){0,1500}-->/,
    `<(?<tag>[a-zA-Z][a-zA-Z0-9]{0,9})(?<says>\\s[^<>]{0,${FAR}}|/)?>`,
  ].map((piece) => (typeof piece === 'string' ? piece : piece.source)).join('|'),
  'gu',
)

/** Little signs that every letter has as signs of its own stay right when somebody copies them: "10²", and never "102". */
const HAS_LITTLE = { up: /^[\dni+\-−=()]+$/, down: /^[\d+\-−=()]+$/ }

/** The end of a tag, which can hold others of its kind. */
function endOf(text: string, name: string): RegExpExecArray | null {
  let open = 1
  for (const tag of text.matchAll(new RegExp(`<(/?)${name}(?:\\s[^<>]*)?>`, 'gi'))) {
    open += tag[1] === '/' ? -1 : 1
    if (open === 0) return tag
  }
  return null
}

export function inlineOf(text: string, depth = 0, about: About = ALONE): Inline[] {
  const found: Inline[] = []
  let looked = 0
  const say = (words: string): void => {
    const last = found.at(-1)
    if (words === '') return
    if (last?.kind === 'text') last.text += words
    else found.push({ kind: 'text', text: words })
  }
  const within = (kind: keyof typeof TAGS, words: string): void => void found.push({ kind, inside: inlineOf(words, depth + 1, about) })
  const little = (words: string, where: 'up' | 'down'): void => {
    if (HAS_LITTLE[where].test(words)) say(littleSigns(words, where))
    else found.push({ kind: where === 'up' ? 'raised' : 'lowered', inside: [{ kind: 'text', text: words }] })
  }
  /** The words of a link, and beside them where it leads, so that no word can hide that. */
  const link = (words: string, address: string): void => {
    const picture = /^!\[([^\]\n]*)\]\([^()\s]*\)$/.exec(words.trim())?.[1]
    for (const one of inlineOf(picture ?? words, depth + 1, about)) one.kind === 'text' ? say(one.text) : found.push(one)
    const said = (picture ?? words).trim()
    if (said !== address && `mailto:${said}` !== address) say(said === '' ? address : ` (${address})`)
  }
  let at = 0
  PIECE.lastIndex = 0
  while (depth <= DEEPEST) {
    PIECE.lastIndex = at
    const piece = PIECE.exec(text)
    if (!piece) break
    const [raw] = piece
    const is = piece.groups!
    say(withoutEntities(text.slice(at, piece.index)))
    at = piece.index + raw.length
    if (is.formula !== undefined) {
      const some = looked < MOST_LOOKED ? text.slice(piece.index, piece.index + 2_000) : ''
      looked += some.length
      const formula = mathAt(some)
      if (formula) {
        at = piece.index + formula.raw.length
        for (const { text: words, up, down } of wordsOfMath(formula.latex) ?? [{ text: formula.raw }]) up ? little(words, 'up') : down ? little(words, 'down') : say(words)
      } else say(raw.at(-1)!)
    } else if (is.itself !== undefined) say(is.itself)
    else if (is.code !== undefined) found.push({ kind: 'code', text: is.code.trim() || is.code })
    else if (is.source !== undefined) found.push({ kind: 'source', number: Number(is.source) })
    else if (is.note !== undefined) {
      const number = about.noteOf(is.note)
      // two of them beside each other are not the number 12
      say(number === null ? raw : `${/[⁰¹²³⁴-⁹]$/.test(text.slice(0, piece.index)) || text[piece.index - 1] === ']' ? '\u202f' : ''}${littleSigns(String(number), 'up')}`)
    } else if (is.label !== undefined) link(is.label, (is.inAngles ?? is.address)!)
    else if (is.words !== undefined) {
      const address = about.addressOf(is.name || is.words)
      if (address === undefined) {
        // they are brackets like all others, and what stands in them can be the sign of a source
        at = piece.index + raw.indexOf('[') + 1
        say(text.slice(piece.index, at))
      } else link(is.words, address)
    } else if (is.open !== undefined) say(is.open.replace(/^mailto:/, ''))
    else if (is.both !== undefined) found.push({ kind: 'strong', inside: [{ kind: 'emphasis', inside: inlineOf(is.both, depth + 1, about) }] })
    else if (is.strong !== undefined || is.under !== undefined) within('strong', is.strong ?? is.under!)
    else if (is.struck !== undefined) within('struck', is.struck)
    else if (is.starred !== undefined && /[\w)]$/.test(text.slice(Math.max(0, piece.index - 1), piece.index)) && /^[\w(]/.test(text.slice(at, at + 1))) {
      // `2*3*4` is a product
      say('*')
      at = piece.index + 1
    } else if (is.starred !== undefined || is.underscored !== undefined) within('emphasis', is.starred ?? is.underscored!)
    else if (is.lowered !== undefined) little(is.lowered, 'down')
    else if (raw.startsWith('^')) little((is.above ?? is.inBrackets ?? is.power)!, 'up')
    else if (is.tag !== undefined) at = tag(raw, is.tag.toLowerCase(), at)
  }
  say(withoutEntities(text.slice(at)))
  return found

  /** Of HTML only the words come out. A tag that means nothing for them stays there, letter by letter. Gives the place behind what it has read. */
  function tag(raw: string, name: string, behind: number): number {
    const says = saysTag(raw)
    if (says === null) say(raw)
    else if (says.is === 'break') say('\n')
    else if (says.is === 'picture') {
      const [alt, address] = [attributeOfTag(raw, 'alt') ?? '', attributeOfTag(raw, 'src') ?? '']
      // neither words nor an address: whoever reads it should see what it is
      if (alt.trim() === '' && !/^https?:\/\//i.test(address)) say(raw)
      else link(alt, address)
    }
    else if (says.is === 'begin') {
      const end = endOf(text.slice(behind, behind + FAR), name)
      if (!end) say(raw)
      else {
        const words = text.slice(behind, behind + end.index)
        const { bold, italic, struck, underlined, code, up, down } = says.letters
        const kind = bold ? 'strong' : italic ? 'emphasis' : struck ? 'struck' : underlined ? 'underlined' : null
        if (code) found.push({ kind: 'code', text: withoutEntities(words) })
        else if (up || down) little(withoutEntities(words.trim()), up ? 'up' : 'down')
        else if (kind) within(kind, words)
        else if (name === 'a') link(words, attributeOfTag(raw, 'href') ?? words.trim())
        else for (const one of inlineOf(words, depth + 1, about)) one.kind === 'text' ? say(one.text) : found.push(one)
        return behind + end.index + end[0].length
      }
    }
    return behind
  }
}
