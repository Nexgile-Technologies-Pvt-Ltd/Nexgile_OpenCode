/** The tree as Markdown. Whoever reads it again with `treeOf` or `meantTree` gets the same tree: what somebody typed never becomes a sign of Markdown. */
import { TOO_DEEP } from '../file-templates/as-meant.ts'
import { isAddress, type Meant, meantTree, treeOf } from './read-markdown.ts'
import { type Block, type Has, type Inline, inlineOf, type ListItem, PART, partText, plainOf, SEPARATOR } from './tree.ts'

export const markdownOf = (blocks: readonly Block[]): string => blocksText(blocks)

/**
 * For a system that reads Markdown itself, by the rules. A text that means the same by them stays letter for letter as it is, and another one is written anew.
 * `isNew`: always, for a program that does not know all of the rules.
 */
export function meantMarkdown(markdown: string, has: Has = {}, { isNew = false, ...how }: Meant & { isNew?: boolean } = {}): string {
  const meant = meantTree(markdown, has, how)
  return !isNew && !TOO_DEEP.test(markdown) && JSON.stringify(meant) === JSON.stringify(treeOf(markdown, has)) ? markdown : markdownOf(meant).replaceAll(SEPARATOR, '')
}

function blocksText(blocks: readonly Block[], isItem = false): string {
  let text = ''
  let before: Block | undefined
  let isOther = false
  for (const block of blocks) {
    // two lists, one after the other, would become one: the second gets the other sign
    isOther = block.kind === 'list' && before?.kind === 'list' && before.isNumbered === block.isNumbered && !isOther
    const written = blockText(block, isOther)
    if (written === '') continue
    // in an entry, a list can follow its words at once, when it does not begin in the middle
    const isClose = isItem && before?.kind === 'paragraph' && block.kind === 'list' && (!block.isNumbered || block.from === 1)
    text += `${text === '' ? '' : isClose ? '\n' : '\n\n'}${written}`
    before = block
  }
  return text
}

function blockText(block: Block, isOther: boolean): string {
  switch (block.kind) {
    case 'paragraph': return lineText(block.inside, '\n')
    case 'heading': {
      const words = lineText(block.inside, ' ').replace(/(^|\s)(#+)$/, '$1\\$2')
      return words === '' ? '' : `${'#'.repeat(block.level)} ${words}`
    }
    case 'code': {
      const longest = Math.max(2, ...[...block.text.matchAll(/`+/g)].map(([run]) => run.length))
      const fence = '`'.repeat(longest + 1)
      return `${fence}${/^[^\s`]+$/.test(block.language ?? '') ? block.language : ''}\n${block.text}${block.text === '' ? '' : '\n'}${fence}`
    }
    case 'quote': {
      const { box } = block
      if (box?.kind === 'fold') return `<details><summary>${escapedTitle(box.title)}</summary>\n\n${[blocksText(block.blocks), '</details>'].filter((one) => one !== '').join('\n\n')}`
      const title = box === undefined ? '' : `[!${box.tone.toUpperCase()}]${box.title === null ? '' : ` ${lineText([{ kind: 'text', text: box.title.replace(/\s+/g, ' ') }], ' ')}`}`
      // a second paragraph after an empty one would not stand in the same line as the sign
      const inside = blocksText(block.blocks)
      return `${title}${title !== '' && inside !== '' ? (block.blocks[0]!.kind === 'paragraph' ? '\n' : '\n\n') : ''}${inside}`.split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')
    }
    case 'list': {
      const items = block.items.map((item, index) => itemText(item, block.isNumbered ? `${block.from + index}${isOther ? ')' : '.'}` : isOther ? '*' : '-'))
      return items.join(items.some((item) => item.includes('\n\n')) ? '\n\n' : '\n')
    }
    case 'table': return tableText(block)
    case 'line': return '___'
    case 'part': return partText(block)
  }
}

/** Between two tags stands no Markdown. */
const escapedTitle = (title: string): string => title.replace(/\s+/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function itemText({ blocks, done }: ListItem, sign: string): string {
  const box = done === null || blocks[0]?.kind !== 'paragraph' ? '' : done ? '[x] ' : '[ ] '
  const [first = '', ...others] = blocksText(blocks, true).split('\n')
  const room = ' '.repeat(sign.length + 1)
  // "- - -" alone in a line is a line from one side to the other
  if (/^[-*](?: [-*])*$/.test(first)) return [sign, ...[first, ...others].map((line) => (line === '' ? '' : `${room}${line}`))].join('\n')
  return [`${sign} ${box}${first}`.trimEnd(), ...others.map((line) => (line === '' ? '' : `${room}${line}`))].join('\n')
}

function tableText({ sides, head, rows }: Extract<Block, { kind: 'table' }>): string {
  const width = Math.max(1, head?.length ?? 0, ...rows.map((row) => row.length))
  const line = (cells: readonly string[]) => `| ${Array.from({ length: width }, (_, index) => cells[index] ?? '').join(' | ')} |`
  const cellText = (cell: readonly Inline[]) => lineText(cell, '<br>')
  const rules = Array.from({ length: width }, (_, index) => ({ left: ':--', center: ':-:', right: '--:' })[sides[index] ?? 'left' as const] ?? '---').map((rule, index) => (sides[index] ? rule : '---'))
  return [line((head ?? []).map(cellText)), line(rules), ...rows.map((row) => line(row.map(cellText)))].join('\n')
}

const lettersOf = (inside: readonly Inline[]): string => plainOf(inside).replace(/\s+/g, '')
/** Bold in struck in italic letters, with other signs beside them, is more than every reader can follow. Then the words count, and not how they look. */
function lineText(inside: readonly Inline[], newLine: '\n' | ' ' | '<br>'): string {
  const inCell = newLine === '<br>'
  const placed = (text: string) => (inCell ? `|x|\n|-|\n|${text}|` : text)
  const written = (pieces: readonly Inline[]) => {
    const text = new Line(newLine, false).write(pieces)
    // most texts have no such sign, or one that means nothing where it stands
    return FREE_SIGNS.test(text) && !isSameLine(treeOf(placed(text)), meantTree(placed(text))) ? new Line(newLine, true).write(pieces) : text
  }
  const text = written(inside)
  const isClear = inside.filter((piece) => piece.kind === 'text' && (piece.strong || piece.em || piece.struck)).length < 2 || lettersOf(inlineOf(treeOf(placed(text)))) === `${inCell ? 'x' : ''}${lettersOf(inside)}`
  return isClear ? text : written(inside.map((piece) => (piece.kind === 'text' ? { ...piece, strong: undefined, em: undefined, struck: undefined } : piece)))
}
/** What only `meantTree` takes for a sign: a formula, a little number, a product, and what stands at the beginning of a line. */
const FREE_SIGNS = /[$^]|\\[[(]|[\w)]\*[^\s*]|^[ \t]*(?:[•▪‣◦∙⁃●·–—|]|: |#{2,6}\S)/m
const isSameLine = (a: readonly Block[], b: readonly Block[]): boolean => JSON.stringify(a) === JSON.stringify(b)

type Text = Extract<Inline, { kind: 'text' }>
/** What stands around some letters. A link goes on the outside when it is as long as the others. */
const AROUND = ['link', 'strong', 'em', 'struck', 'underlined', 'sub', 'sup', 'picture'] as const
type Around = (typeof AROUND)[number]
const SIGNS: Partial<Record<Around, string>> = { strong: '**', em: '*', struck: '~~' }
const TAG: Partial<Record<Around, string>> = { underlined: 'u', sub: 'sub', sup: 'sup' }

const isRoom = (sign: string): boolean => sign === '' || /\s/u.test(sign)
const isSign = (sign: string): boolean => /[\p{P}\p{S}]/u.test(sign)
/** Beside "*", "~" is none for marked, "_" is none behind a letter, and a picture such as 🙂 is one only on some sides. */
const isSurelySign = (sign: string): boolean => !'~_'.includes(sign) && sign.length === 1 && isSign(sign)

const MOST_AT_HAND = 1_000
/** One paragraph, or one cell of a table. */
class Line {
  /** What is written and never looked at again. To read the last letter of a text that has just become longer, the program puts all of it together once more. */
  private done = ''
  private text = ''
  /** A sign such as "**" stands at the end and has closed something. `inside`: the letter before it. */
  private closed: { inside: string } | null = null
  private readonly newLine: '\n' | ' ' | '<br>'
  private readonly inTable: boolean
  /** The signs that only `meantTree` knows get a stroke before them too. */
  private readonly isCareful: boolean
  constructor(newLine: '\n' | ' ' | '<br>', isCareful: boolean) {
    this.newLine = newLine
    this.inTable = newLine === '<br>'
    this.isCareful = isCareful
  }

  write(inside: readonly Inline[]): string {
    this.pieces(inside, new Set())
    return `${this.done}${this.text}`.trim()
  }

  private get last(): string {
    return [...this.text.slice(-2)].at(-1) ?? ''
  }

  /** Whether "**" and the like count here is decided by the letters beside them. Where they would not, nothing at all stands between. */
  private put(text: string, opens = false): void {
    if (text === '') return
    const next = [...text.slice(0, 2)][0]!
    const { closed } = this
    if (closed && ((isSign(closed.inside) && !isRoom(next) && !isSurelySign(next)) || (opens && next === this.last))) this.text += SEPARATOR
    this.closed = null
    this.text += text
    if (this.text.length > MOST_AT_HAND && !isRoom(this.last)) {
      this.done += this.text.slice(0, -4)
      this.text = this.text.slice(-4)
    }
  }

  private pieces(all: readonly Inline[], done: ReadonlySet<Around>): void {
    for (let at = 0; at < all.length;) {
      const piece = all[at]!
      if (piece.kind !== 'text') {
        this.other(piece, all[at + 1])
        at++
        continue
      }
      const lengthOf = (name: Around): number => {
        let end = at
        for (let one = all[end]; one?.kind === 'text' && one[name] === piece[name]; one = all[++end]);
        return end - at
      }
      const [longest] = AROUND.filter((name) => piece[name] !== undefined && !done.has(name)).map((name) => ({ name, length: lengthOf(name) })).sort((a, b) => b.length - a.length)
      if (!longest) {
        this.words(piece, all[at + 1], done)
        at++
        continue
      }
      this.wrapped(longest.name, all.slice(at, at + longest.length) as Text[], done)
      at += longest.length
    }
  }

  private wrapped(name: Around, pieces: Text[], done: ReadonlySet<Around>): void {
    const within = new Set([...done, name])
    const sign = SIGNS[name]
    if (sign !== undefined) {
      // no room may stand between the sign and its first and last letter, but in code
      const [first, last] = [pieces[0]!, pieces.at(-1)!]
      const before = first.code ? '' : /^\s*/.exec(first.text)![0]
      if (before.length === first.text.length) {
        this.pieces([{ ...first, [name]: undefined }], done)
        if (pieces.length > 1) this.wrapped(name, pieces.slice(1), done)
        return
      }
      const after = last.code ? '' : /(?<!\s)\s*$/.exec(last.text)![0]
      if (after.length === last.text.length) {
        this.wrapped(name, pieces.slice(0, -1), done)
        this.pieces([{ ...last, [name]: undefined }], done)
        return
      }
      const some = pieces.map((piece, index) => ({ ...piece, text: piece.text.slice(index === 0 ? before.length : 0, index === pieces.length - 1 ? piece.text.length - after.length : undefined) }))
      this.put(before)
      const [next] = [...some[0]!.text]
      const opensWithSign = isSign(next!) || some[0]!.code || AROUND.some((one) => !within.has(one) && some[0]![one] !== undefined)
      if ((opensWithSign && !isRoom(this.last) && !isSurelySign(this.last)) || (this.isCareful && /[\w)]/.test(this.last))) this.text += SEPARATOR
      this.put(sign, true)
      this.pieces(some, within)
      const inside = this.closed?.inside ?? this.last
      if (this.closed && sign === '~~' && isSign(inside)) this.text += SEPARATOR
      this.text += sign
      this.closed = { inside }
      this.put(after)
      return
    }
    const tag = TAG[name]
    if (tag !== undefined) {
      this.put(`<${tag}>`)
      this.pieces(pieces, within)
      this.put(`</${tag}>`)
      return
    }
    if (name === 'picture') {
      for (const { picture = '', text } of pieces) this.put(`![${new Line(this.newLine, this.isCareful).write([{ kind: 'text', text: text.replace(/\s+/g, ' ') }]).replaceAll('[', '&#91;').replaceAll(']', '&#93;')}](${addressText(isAddress(picture) ? picture : picture.replaceAll('%', '%25'), this.inTable)})`)
      return
    }
    const { link = '' } = pieces[0]!
    const bare = pieces.length === 1 && !AROUND.some((one) => one !== 'link' && !done.has(one) && pieces[0]![one]) && !pieces[0]!.code ? pieces[0]!.text : null
    if (bare !== null && (bare === link || `mailto:${bare}` === link) && /^[^\s<>&|\\]+$/.test(bare)) return this.put(`<${bare}>`)
    this.put('[')
    this.pieces(pieces, within)
    this.put(`](${addressText(link, this.inTable)})`)
  }

  private words({ text, code }: Text, next: Inline | undefined, within: ReadonlySet<Around>): void {
    // a cell ends there, code or not
    if (code && !(this.inTable && text.includes('\\|'))) {
      const one = text.replace(/\s*\n\s*/g, ' ')
      const longest = Math.max(0, ...[...one.matchAll(/`+/g)].map(([run]) => run.length))
      const fence = '`'.repeat(longest + 1)
      const room = /^`|`$/.test(one) || (/^ .* $/.test(one) && one.trim() !== '') ? ' ' : ''
      // two of them in a row would be one
      if (this.last === '`') this.text += SEPARATOR
      return this.put(`${fence}${room}${this.inTable ? one.replaceAll('|', '\\|') : one}${room}${fence}`)
    }
    text.split(/(?<!\s)\s*\n\s*/).forEach((line, index) => {
      if (index > 0) this.put(this.newLine)
      this.put(this.escaped(line, next, within))
    })
  }

  /** An address in a text is a link by itself, up to the next room. So nothing in it may be changed, and what follows has to stand apart. */
  private escaped(text: string, next: Inline | undefined, within: ReadonlySet<Around>): string {
    const inLink = within.has('link')
    const parts = text.split(/((?:https?:\/\/|www\.)[^\s<]+)/i)
    return parts.map((part, index) => {
      if (index % 2 === 0) return part === '' ? '' : this.signs(part, index > 0, parts[index + 1] === undefined || parts[index + 1] === '' ? next : { kind: 'text', text: parts[index + 1]! }, within)
      const isPlain = !inLink && !parts[index + 1]!.startsWith('<') && !/[[\]`|\\*~]|&#?\w+;|[_)]$/.test(part)
      if (!isPlain) return this.signs(part, true, next, within).replaceAll('://', '\\://').replace(/www\./gi, (www) => `${www.slice(0, 3)}\\.`)
      return index === parts.length - 2 && parts.at(-1) === '' && next !== undefined && next.kind !== 'break' ? `${part}${SEPARATOR}` : part
    }).join('')
  }

  private signs(text: string, isInside: boolean, next: Inline | undefined, within: ReadonlySet<Around>): string {
    const [inLink, inBold] = [within.has('link'), within.has('strong') || within.has('em')]
    const isStart = !isInside && (this.text === '' || this.text.endsWith('\n'))
    const [before, after] = [this.last, next?.kind === 'text' ? next.text.slice(0, 1) : '']
    const line = isStart ? text.replace(/^[ \t]+/, '') : text
    let written = line.replace(/[\\`*_~<&\]!|[$^]/g, (sign, at: number) => {
      const [left, right] = [line[at - 1] ?? before, line[at + 1] ?? after]
      const rest = line.slice(at)
      const isAlone = isRoom(left) && isRoom(right) && !(right === '' && (next !== undefined || within.size > 0))
      switch (sign) {
        case '\\': return at < line.length - 1 && /[\p{L}\p{N}\s]/u.test(right) ? sign : '\\\\'
        case '`': return '\\`'
        case '*':
        case '~': return isAlone && !(sign === '*' && inBold) && !(isStart && at === 0) ? sign : `\\${sign}`
        case '_': return isAlone || (/[\p{L}\p{N}]/u.test(left) && /[\p{L}\p{N}]/u.test(right)) ? sign : '\\_'
        case '<': return right === '' || !isRoom(right) ? '\\<' : sign
        case '&': return /^&(?:\w+|#\w+);/.test(rest) || (at === line.length - 1 && next !== undefined) ? '&amp;' : sign
        // marked takes "\\[" back in the words of a link, and then finds another link in them
        case '[': return inLink ? '&#91;' : (rest.startsWith('[[') && new RegExp(`^${PART.source}`).test(rest)) || (at === 0 && /^\[(?:[ x]\](?:\s|$)|![a-z]+\])/i.test(rest)) ? (this.isCareful ? '&#91;' : '\\[') : sign
        case ']': return inLink ? '&#93;' : right === '(' ? '\\]' : sign
        case '!': return at === line.length - 1 && next !== undefined ? '\\!' : sign
        case '|': return this.inTable ? '\\|' : sign
        case '$':
        case '^': return this.isCareful ? `\\${sign}` : sign
        default: return sign
      }
    })
    if (isStart && !this.inTable) {
      written = written
        .replace(/^(#{1,6})(?=\s|$)/, '\\$1')
        .replace(/^([-+])(?=\s|$)/, '\\$1')
        .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
        .replace(/^(?=>)/, '\\')
        .replace(next === undefined ? /^\[(?=[^\]]*\]:)/ : /^\[(?=[^\]]*(?:\]:|$))/, this.isCareful ? '&#91;' : '\\[')
        .replace(/^(?==+\s*$)/, '\\')
        .replace(/^(?=[-:|][\s|:-]*$)/, '\\')
      if (this.isCareful) written = written.replace(/^(?=: |\||#{2,6}\S)/, '\\').replace(/^[•▪‣◦∙⁃●·–—]/, (point) => `&#${point.charCodeAt(0)};`)
    }
    return written
  }

  private other(piece: Exclude<Inline, Text>, next: Inline | undefined): void {
    if (piece.kind === 'break') {
      let end = this.text.length
      while (/[ \t]/.test(this.text[end - 1] ?? '')) end--
      this.text = this.text.slice(0, end)
      // an empty line would end the paragraph
      this.put(this.newLine === '\n' && next?.kind === 'break' ? '<br>' : this.newLine)
    } else if (piece.kind === 'part') this.put(`${partText(piece)}${next?.kind === 'text' && next.text.startsWith('(') ? SEPARATOR : ''}`)
    else this.put(`[@${piece.name.replace(/[\\`*_~<&[\]|!]/g, (sign) => ({ '&': '&amp;', '[': '&#91;', ']': '&#93;' })[sign] ?? `\\${sign}`).replace(/\s+/g, ' ')}](mention:${encodeURIComponent(piece.id).replace(/%(?:3A|40|2F)/g, decodeURIComponent).replace(/[()'!*~]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)})`)
  }
}

function addressText(link: string, inTable: boolean): string {
  const safe = link.replace(/[\s<>\\]/g, encodeURIComponent).replace(/&(?=\w+;|#\w+;)/g, '&amp;')
  const written = inTable ? safe.replaceAll('|', '%7C') : safe
  return /[()]/.test(written) ? `<${written}>` : written
}
