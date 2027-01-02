/**
 * What a person sees who opens a mail, a note or an answer that somebody wrote with a form, in words.
 *
 * An agent that reads only the letters reads something else than the colleague beside it: "We agreed on €100 €80" when the 100 is struck out, 106 pieces
 * instead of 10⁶, an amount under the wrong head of a table, and an order in white letters on white that no person ever sees. So what has a meaning is written
 * with signs that everybody knows, and what nobody sees is left out. It is counted: whoever reads the mail for somebody can say that there was something.
 *
 * Whoever writes the mail writes this page. It is read once from its first sign to its last, and as a browser would: a missing end, a tag in the wrong place
 * or ten thousand parts in each other are nothing special there.
 */
import { isSeen, type Look, lookOf, type Own, ownOf, PLAIN, Sheet, signsIn, styleOf, type Tag as Asked } from '@nexgile/agent-spec/page-looks'
import { decoded } from './names.ts'
import { type Tag, tagAt } from './tags.ts'

export interface Seen {
  text: string
  /** How many places have words that nobody sees who looks at it. What stands hidden before everything else is not one: the list of a mailbox shows it behind the subject. */
  hidden: number
}

/** `marksOlder`: of the quotes, only the old mail in an answer is marked, as in a mail without a form: with "> " before its lines, or with a line above it. */
export interface Reads {
  marksOlder?: boolean
  /** The name of a picture that belongs to this page and can be asked for, such as a screenshot that somebody has pasted into a mail. Null: nobody has it here. */
  pictureOf?: ((one: PictureSeen) => string | null) | undefined
}
/** `src`: as the page writes it. The sizes are those on the page, in pixels. Null: it does not say them. */
export interface PictureSeen { src: string; width: number | null; height: number | null }

const set = (names: string): ReadonlySet<string> => new Set(names.split(' '))
/** They begin and end a line, and end a paragraph that is open. */
const BLOCKS = set('address article aside blockquote body caption center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend li listing main menu nav ol p plaintext pre section summary table tbody td tfoot th thead tr ul xmp')
/** They go on behind the end of a block in which they began, as a browser has it. */
const FORMS = set('a b big code em font i nobr s small strike strong tt u')
/** Nothing stands in them. */
const ALONE = set('area base basefont bgsound br col embed frame hr img input keygen link meta param source track wbr')
/** What stands in them is no text of the page. */
const NO_TEXT = set('applet audio canvas iframe math noembed noframes noscript object rp script style svg template title video xml')
const HEADS = set('h1 h2 h3 h4 h5 h6')
const LISTS = set('ul ol menu dir')
const IN_TABLE = set('tbody thead tfoot tr td th')
/** These can stand in the head of a page. With any other tag, the head is over. */
const IN_HEAD = set('base basefont bgsound link meta noscript script style template title object xml')

/** How mail programs mark the old mail in an answer. Not every "blockquote" is one: Gmail moves a part of a letter to the right with it. */
const isOlderMail = ({ name, attrs }: Tag): boolean => {
  const own = attrs.get('class') ?? ''
  if (name === 'blockquote') return /^cite/i.test(attrs.get('type') ?? '') || /quote|cite/i.test(own) || attrs.has('cite') || /border-left(?!\s*:\s*(?:none|0))/i.test(attrs.get('style') ?? '')
  return name === 'div' && (/yahoo_quoted|zmail_extra|moz-forward-container|protonmail_quote|tutanota_quote/i.test(own) || /^quote\b/i.test(attrs.get('name') ?? ''))
}
/** Outlook for a browser, a phone and a computer: everything below is older. The last one draws a line above who wrote the old mail. */
const beginsOlder = ({ attrs }: Tag): boolean =>
  /^(?:x_)*(?:divRplyFwdMsg|appendonsend|mail-editor-reference-message-container|OLK_SRC_BODY_SECTION)\b/i.test(attrs.get('id') ?? '') || /(?:^|[;\s])border-top:\s*solid\s+#(?:E1E1E1|B5C4DF)/i.test(attrs.get('style') ?? '')
/** What `splitMail` of @nexgile/agent-spec reads as the begin of an older mail. */
const OLDER = '-----Original Message-----'

/** So deep nobody builds a page. What is deeper is read as if it stood here. */
const MOST_DEEP = 1_000
/** Tables in tables, which the pages of mails are made of. Deeper ones are read as blocks. */
const MOST_TABLES = 30
/** Steps in front of a line: lists and quotes in each other. */
const MOST_STEPS = 12
/** What one cell of a table with data can hold. With more, the table only places text. */
const MOST_IN_CELL = { lines: 12, signs: 1_500 }
const MOST_LINK = 2_000
const MOST_ALT = 300

interface Run { text: string; isStruck: boolean; raised: Look['raised']; isPre: boolean }
/** `marker`: what stands before its first line. */
interface Step { marker: string; isUsed: boolean }
/** Where lines are put: the page, or a cell of a table. */
interface Place { lines: string[]; runs: Run[]; steps: Step[]; endsWithRoom: boolean; /** In how many quotes the last line stands. */ quotes: number }
interface Cell { lines: string[]; isHead: boolean; across: number; down: number }
interface Table { outer: Place; rows: Cell[][]; hasTable: boolean }
interface Link { to: string; words: string }
interface List { isNumbered: boolean; next: number; kind: string }
/** For the rules of a style sheet: where the element stands among the others. `last`: the newest one in it. */
interface Standing extends Asked { last: Standing | null }
interface Open { name: string; own: Own; look: Look; standing?: Standing | undefined; ends?: (() => void) | undefined; /** A cell: what is open in it ends with it. */ isWall?: true }

const QUOTE = '> '
const place = (): Place => ({ lines: [], runs: [], steps: [], endsWithRoom: true, quotes: 0 })
const NAME_OF_FILE = /^[^\n]{1,250}\.(?:png|jpe?g|jfif|gif|webp|bmp|tiff?|heic|heif|svg)$/i
const PIXELS: Readonly<Record<string, number>> = { px: 1, pt: 4 / 3, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, rem: 16 }
/** `width="300"`, or `style="width: 6.5in"`. A share of the page is no size. */
function sizeIn(attrs: ReadonlyMap<string, string>, side: 'width' | 'height'): number | null {
  const [, plain] = /^\s*(\d{1,6})(?:\.\d{1,6})?\s*(?:px)?\s*$/i.exec(attrs.get(side) ?? '') ?? []
  if (plain !== undefined) return Number(plain)
  const [, number, unit] = new RegExp(`(?:^|[;\\s])${side}\\s{0,9}:\\s{0,9}(\\d{1,6}(?:\\.\\d{1,6})?)(px|pt|in|cm|mm|r?em)\\b`, 'i').exec(attrs.get('style') ?? '') ?? []
  return number === undefined ? null : Math.round(Number(number) * PIXELS[unit!.toLowerCase()]!)
}
const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text)
const isBlank = (line: string): boolean => line.trim() === ''

export function seenOn(html: string, reads: Reads = {}): Seen {
  return new Reader(html, reads).read()
}

class Reader {
  private readonly html: string
  private readonly sheet = new Sheet()
  /** The page itself. A piece of one can come without these two. */
  private readonly root = standingIn(null, 'html', new Map())
  private readonly body = standingIn(this.root, 'body', new Map(), standingIn(this.root, 'head', new Map()))
  private readonly open: Open[] = []
  /** How many of each name are open, so that nobody looks for one that is not. */
  private readonly counts = new Map<string, number>()
  private readonly page = place()
  private now = this.page
  /** Ended with the block around them, and begin again with the next word. */
  private goesOn: Array<Pick<Open, 'name' | 'own' | 'standing'>> = []
  private readonly tables: Table[] = []
  private readonly lists: List[] = []
  private link: Link | null = null
  private around = PLAIN
  private isInHead = false
  private hidden = 0
  private isInHidden = true
  /** Ends that were looked for and are not there. */
  private readonly missing = new Set<string>()

  private readonly marksOlder: boolean
  private readonly pictureOf: Reads['pictureOf']
  private isOlder = false

  constructor(html: string, { marksOlder = false, pictureOf }: Reads) {
    this.html = html
    this.pictureOf = pictureOf
    this.marksOlder = marksOlder
    // all of them, before the first word: a rule also holds for what stands above it
    const begins = /<!--|<(style|script|title|textarea|xmp)(?=[\s/>])/gi
    for (let found = begins.exec(html); found; found = begins.exec(html)) {
      const name = found[1]?.toLowerCase()
      const end = name === undefined ? html.indexOf('-->', found.index + 2) : this.endOf(name, begins.lastIndex)
      if (name === 'style') this.sheet.read(html.slice(html.indexOf('>', found.index) + 1, end < 0 ? html.length : end))
      if (end < 0) break
      begins.lastIndex = end
    }
    // a piece of a page can come without its body, and white words on a dark one are seen
    for (const one of [this.root, this.body]) this.around = lookOf(this.around, ownOf(this.sheet.styleFor(one, new Map())))
  }
  private endOf(name: string, from: number): number {
    const closes = new RegExp(`</${name}(?=[\\s/>])`, 'gi')
    closes.lastIndex = from
    return closes.exec(this.html)?.index ?? -1
  }

  read(): Seen {
    const { html } = this
    for (let at = 0; at < html.length; ) {
      const begin = html.indexOf('<', at)
      if (begin !== at) {
        this.goOn()
        this.say(begin < 0 ? html.slice(at) : html.slice(at, begin))
      }
      if (begin < 0) break
      at = this.mark(begin)
    }
    while (this.open.length > 0) this.pop()
    this.endLine()
    return { text: this.page.lines.join('\n').replace(/^\n+/, '').trimEnd(), hidden: this.hidden }
  }

  /** What begins with "<" at this place. Gives the place behind it. */
  private mark(at: number): number {
    const { html } = this
    const sign = html[at + 1] ?? ''
    if (sign === '!' || sign === '?') {
      const isComment = html.startsWith('<!--', at)
      // "<!-->" is one too
      const end = html.indexOf(isComment ? '-->' : '>', isComment ? at + 2 : at)
      return end < 0 ? html.length : end + (isComment ? 3 : 1)
    }
    const isEnd = sign === '/'
    if (!/[A-Za-z]/.test(isEnd ? (html[at + 2] ?? '') : sign)) {
      if (isEnd) {
        const end = html.indexOf('>', at)
        if (end >= 0) return end + 1
      }
      this.say('<')
      return at + 1
    }
    const tag = tagAt(html, at)
    if (tag === null) {
      // the page ends within it, such as one that was cut. What looks like a tag goes, and the rest stays
      this.say(html.slice(at).replace(/<\/?[A-Za-z][^<>]*(?:>|$)/g, ' '))
      return html.length
    }
    // no tag: somebody has written an address as it stands in a mail without a form
    if (!isEnd && /@|^https?:/.test(tag.name)) this.say(html.slice(at, tag.end))
    else if (isEnd) this.end(tag.name)
    else return this.begin(tag)
    return tag.end
  }

  // ── tags ────────────────────────────────────────────────────────────────

  private begin(tag: Tag): number {
    const { name, attrs, end } = tag
    if (name === 'head') this.isInHead = true
    else if (this.isInHead && !IN_HEAD.has(name)) this.isInHead = false
    if (NO_TEXT.has(name)) {
      this.standingOf(tag)
      return this.past(name, end)
    }
    if (name === 'a') this.end('a')
    if (BLOCKS.has(name)) this.endsBefore(name)
    else this.goOn()
    // nobody writes it, and a rule can be for it
    if (name === 'tr' && this.sheet.hasRules && this.open.at(-1)?.name === 'table') this.begin({ ...tag, name: 'tbody', attrs: new Map() })
    const standing = this.standingOf(tag)
    const own = this.ownOf(tag, standing)
    const around = this.look
    const look = lookOf(around, own)
    if (BLOCKS.has(name) && !look.isGone) this.endLine()
    if (ALONE.has(name)) {
      if (name === 'br') { if (!look.isGone) this.endLine(true) }
      else if (name === 'hr') this.line(look)
      else if (name === 'img') this.picture(attrs, look)
      else if (name === 'input') this.field(attrs, look)
      return end
    }
    // the page itself: how it looks holds for everything in it
    const isDeep = this.open.length >= MOST_DEEP
    if (isDeep) return end
    const one: Open = { name, own, look, standing }
    if (this.marksOlder && !this.isOlder && !look.isGone && !this.now.steps.some(({ marker }) => marker === QUOTE) && beginsOlder(tag)) {
      this.isOlder = true
      this.putLine('')
      this.putLine(OLDER)
    }
    switch (name) {
      case 'ul': case 'menu': case 'dir':
      case 'ol': {
        const from = Number.parseInt(attrs.get('start') ?? '1', 10)
        this.lists.push({ isNumbered: name === 'ol', next: Number.isSafeInteger(from) ? from : 1, kind: attrs.get('type') ?? '1' })
        one.ends = () => void this.lists.pop()
        break
      }
      case 'li': one.ends = this.step(this.markerOf(attrs)); break
      // mail programs also move a part to the right with it, and say that there is no line beside it
      case 'blockquote': if (this.marksOlder ? isOlderMail(tag) : !/border(?:-left)?\s*:\s*(?:none|0)/i.test(attrs.get('style') ?? '')) one.ends = this.step(QUOTE); break
      case 'div': if (this.marksOlder && isOlderMail(tag)) one.ends = this.step(QUOTE); break
      case 'table': if (this.tables.length < MOST_TABLES) one.ends = this.table(); break
      case 'tr': if (this.isInTable) this.tables.at(-1)!.rows.push([]); break
      case 'td': case 'th': if (this.isInTable) { one.ends = this.cell(tag, look); one.isWall = true } break
      case 'a': one.ends = this.linkTo(attrs); break
      case 'q': this.say('“', look); one.ends = () => this.say('”', look); break
      case 'textarea': case 'button': case 'select': case 'option': this.say(' ', look); one.ends = () => this.say(' ', look); break
      // how a word is read stands above it in small letters
      case 'rt': this.say(' (', look); one.ends = () => this.say(')', look); break
      default:
    }
    this.open.push(one)
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1)
    return end
  }

  private end(written: string): void {
    if (written === 'head') this.isInHead = false
    if (written === 'br') return this.endLine(true)
    // an end alone is a paragraph without words
    if (written === 'p' && !this.has('p')) return this.endLine()
    // each head ends with the end of any other
    const names = HEADS.has(written) ? HEADS : new Set([written])
    const [isBlock, isForm] = [BLOCKS.has(written), FORMS.has(written)]
    const late = isForm ? this.goesOn.findLastIndex(({ name }) => name === written) : -1
    if (late >= 0) return void this.goesOn.splice(late, 1)
    if (written === 'body' || written === 'html' || ![...names].some((name) => this.has(name))) return
    for (let at = this.open.length - 1; at >= 0; at--) {
      const { name, isWall } = this.open[at]!
      if (names.has(name)) {
        const block = isForm ? this.open.findIndex((one, index) => index > at && BLOCKS.has(one.name)) : -1
        return block < 0 ? this.popTo(at) : this.takeOut(at, block)
      }
      // nothing in a cell ends what began outside of it, the end of a point not the one around its list, and a word not the paragraph that stands in it
      if ((isWall && !IN_TABLE.has(written) && written !== 'table') || (written === 'li' && LISTS.has(name)) || (!isBlock && !isForm && BLOCKS.has(name))) return
    }
  }

  /** What is over as soon as this one begins. */
  private endsBefore(name: string): void {
    if (name === 'li' || name === 'dt' || name === 'dd') {
      const names = name === 'li' ? ['li'] : ['dt', 'dd']
      for (let at = names.some((one) => this.has(one)) ? this.open.length - 1 : -1; at >= 0; at--) {
        const one = this.open[at]!.name
        if (names.includes(one)) {
          this.popTo(at)
          break
        }
        if (BLOCKS.has(one) && one !== 'address' && one !== 'div' && one !== 'p') break
      }
    } else if (name === 'td' || name === 'th') {
      this.backTo('tr tbody thead tfoot table')
      // a cell without a row has one all the same
      if (this.isInTable && this.tables.at(-1)!.rows.length === 0) this.tables.at(-1)!.rows.push([])
    } else if (name === 'tr') this.backTo('tbody thead tfoot table')
    else if (IN_TABLE.has(name) || name === 'caption') this.backTo('table')
    if (name !== 'body' && name !== 'html' && this.has('p')) {
      for (let at = this.open.length - 1; at >= 0 && !this.open[at]!.isWall; at--) {
        if (this.open[at]!.name !== 'p') continue
        this.popTo(at)
        break
      }
    }
  }

  /** A row, a cell: ends what is open in the table up to one of these, such as the cell before. What stands between its parts holds none of them. */
  private backTo(names: string): void {
    if (!this.has('table')) return
    const all = names.split(' ')
    while (this.open.length > 0 && !all.includes(this.open.at(-1)!.name)) this.pop()
  }
  /** Ends this one and all that is open in it. "<div><s>a</div>b": the b is struck out too. */
  private popTo(at: number): void {
    const goesOn: Open[] = []
    let isInCell = false
    while (this.open.length > at) {
      const one = this.open.at(-1)!
      isInCell ||= one.isWall === true
      if (this.open.length - 1 > at && !isInCell && FORMS.has(one.name)) goesOn.push(one)
      this.pop()
    }
    if (!isInCell && goesOn.length > 0) this.goesOn = [...goesOn.toReversed(), ...this.goesOn].slice(0, MOST_STEPS)
  }
  private goOn(): void {
    if (this.goesOn.length === 0) return
    for (const { name, own, standing } of this.goesOn) {
      this.open.push({ name, own, standing, look: lookOf(this.look, own) })
      this.counts.set(name, (this.counts.get(name) ?? 0) + 1)
    }
    this.goesOn = []
  }
  private pop(): void {
    const { name, ends, look } = this.open.at(-1)!
    if (BLOCKS.has(name) && !look.isGone) this.endLine()
    ends?.()
    this.open.pop()
    this.counts.set(name, this.counts.get(name)! - 1)
  }
  /** "<s>a<div>b</s>c</div>": the div goes on, and what is behind the end is not struck out. What stands between the two is over with it. */
  private takeOut(at: number, block: number): void {
    const between = this.open.splice(at, block - at)
    const goOn = between.filter(({ name }, index) => index > 0 && FORMS.has(name))
    for (const { name, ends } of between.toReversed()) {
      ends?.()
      this.counts.set(name, this.counts.get(name)! - 1)
    }
    for (const { name } of goOn) this.counts.set(name, this.counts.get(name)! + 1)
    this.open.splice(at, 0, ...goOn)
    for (let after = at; after < this.open.length; after++) this.open[after]!.look = lookOf(after === 0 ? this.around : this.open[after - 1]!.look, this.open[after]!.own)
  }

  private has(name: string): boolean { return (this.counts.get(name) ?? 0) > 0 }
  private get look(): Look { return this.open.at(-1)?.look ?? this.around }
  private get isInTable(): boolean { return this.tables.length > 0 && this.has('table') }

  /** Nobody asks for it where the page has no rules. */
  private standingOf({ name, attrs }: Tag): Standing | undefined {
    if (!this.sheet.hasRules || this.isInHead) return undefined
    const own = name === 'html' ? this.root : name === 'body' ? this.body : null
    if (own !== null) return Object.assign(own, asked(attrs))
    const around = this.open.at(-1)?.standing ?? this.body
    return standingIn(around === this.root ? this.body : around, name, attrs)
  }
  private ownOf({ name, attrs }: Tag, standing: Standing | undefined): Own {
    const written = attrs.has('style') ? styleOf(decoded(attrs.get('style')!)) : new Map()
    const style = standing === undefined ? written : this.sheet.styleFor(standing, written)
    const own = style.size === 0 ? {} : ownOf(style)
    if (attrs.has('hidden')) own.isGone = true
    if (name === 's' || name === 'strike' || name === 'del') own.isStruck = true
    else if (name === 'sup') own.raised = 'up'
    else if (name === 'sub') own.raised = 'down'
    else if (name === 'pre' || name === 'listing' || name === 'xmp' || name === 'textarea') own.isPre ??= true
    const [colour, behind] = [name === 'font' ? attrs.get('color') : name === 'body' ? attrs.get('text') : undefined, attrs.get('bgcolor')]
    const named = ownOf(styleOf(`${colour === undefined ? '' : `color:${hexed(colour)};`}${behind === undefined ? '' : `background-color:${hexed(behind)};`}${attrs.has('background') ? 'background-image:url(x);' : ''}${name === 'font' && attrs.has('face') ? `font-family:${attrs.get('face')!.replace(/;/g, ',')}` : ''}`))
    if (own.colour === undefined && named.colour !== undefined) own.colour = named.colour
    if (own.behind === undefined && named.behind !== undefined) own.behind = named.behind
    if (own.signs === undefined && named.signs !== undefined) own.signs = named.signs
    // a rule that is not followed here may give them another colour
    if (this.sheet.hasOthers) own.behind = null
    return own
  }

  /** Behind the end of something that is no text. */
  private past(name: string, from: number): number {
    if (this.missing.has(name)) return from
    const closes = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, 'gi')
    closes.lastIndex = from
    const found = closes.exec(this.html)
    if (found) return closes.lastIndex
    if (name === 'style' || name === 'script' || name === 'title') return this.html.length
    this.missing.add(name)
    return from
  }

  // ── words ───────────────────────────────────────────────────────────────

  private say(html: string, look = this.look): void {
    if (this.isInHead && html.trim() === '') return
    this.isInHead = false
    const written = decoded(html, '\u00a0')
    // a smiley of Outlook is the letter J in a font that has signs in place of letters
    const text = (look.signs === null ? written : signsIn(look.signs, written)).replace(/[\u00ad\u034f\u200b\u2060\ufeff\0]/g, '')
    if (!isSeen(look)) {
      if (!this.isInHidden && hasWords(text)) {
        this.isInHidden = true
        this.hidden++
      }
      return
    }
    if (hasWords(text)) this.isInHidden = false
    if (!look.isPre) return this.put(text.replace(/[ \t\r\n\f]+/g, ' '), look)
    for (const [index, line] of text.replace(/\r\n?/g, '\n').split('\n').entries()) {
      if (index > 0) this.endLine(true)
      if (line !== '') this.put(line, look)
    }
  }
  private put(words: string, { isStruck, raised, isPre }: Pick<Look, 'isStruck' | 'raised' | 'isPre'>): void {
    const text = !isPre && this.now.endsWithRoom && words.startsWith(' ') ? words.slice(1) : words
    if (text === '') return
    const last = this.now.runs.at(-1)
    if (last && last.isStruck === isStruck && last.raised === raised && last.isPre === isPre) last.text += text
    else this.now.runs.push({ text, isStruck, raised, isPre })
    this.now.endsWithRoom = !isPre && text.endsWith(' ')
    if (this.link && this.link.words.length < MOST_LINK) this.link.words += text
  }

  /** `isBreak`: there is a line also when nothing stands in it. */
  private endLine(isBreak = false): void {
    const { runs } = this.now
    if (runs.length === 0 && !isBreak) return
    this.now.runs = []
    this.now.endsWithRoom = true
    this.putLine(lineOf(runs))
  }
  private putLine(line: string): void {
    const { lines, steps } = this.now
    const isEmpty = line === ''
    const last = lines.at(-1)
    const isBehindEmpty = last !== undefined && /^[> ]*$/.test(last)
    if (isEmpty && isBehindEmpty) return
    const quotes = steps.filter(({ marker }) => marker === QUOTE).length
    // room before and behind a quote, or a line of the answer would seem to go on in it
    if (!isEmpty && last !== undefined && !isBehindEmpty && quotes !== this.now.quotes) lines.push(QUOTE.repeat(Math.min(quotes, this.now.quotes, MOST_STEPS)).trimEnd())
    if (!isEmpty) this.now.quotes = quotes
    let before = ''
    for (const one of steps.slice(0, MOST_STEPS)) {
      if (one.marker === QUOTE) before += one.marker
      else if (one.isUsed || isEmpty) before += ' '.repeat(one.marker.length)
      else {
        before += one.marker
        one.isUsed = true
      }
    }
    lines.push(isEmpty ? before.trimEnd() : before + line)
  }
  private step(marker: string): () => void {
    const to = this.now
    to.steps.push({ marker, isUsed: false })
    return () => void to.steps.pop()
  }
  private markerOf(attrs: ReadonlyMap<string, string>): string {
    const list = this.lists.at(-1)
    if (!list?.isNumbered) return '- '
    const own = Number.parseInt(attrs.get('value') ?? '', 10)
    const number = Number.isSafeInteger(own) ? own : list.next
    list.next = number + 1
    return `${numbered(number, list.kind)}. `
  }
  private line(look: Look): void {
    // Outlook draws one above the old mail too
    if (isSeen({ ...look, colour: null }) && this.now.lines.at(-1) !== OLDER) this.putLine('---')
  }

  // ── links, pictures, fields ─────────────────────────────────────────────

  private linkTo(attrs: ReadonlyMap<string, string>): (() => void) | undefined {
    const to = decoded(attrs.get('href') ?? '').replace(/[\0-\x1f\x7f]/g, '').trim()
    // "{{link}}": the template of a mail, in which each person gets an address of their own
    const shown = /^(?:https?:\/\/.|\{[{!])/i.test(to) ? to.replaceAll(' ', '%20') : /^(?:mailto|tel):/i.test(to) ? to.replace(/^\w+:/, '').replace(/\?.*$/s, '') : ''
    if (shown === '') return undefined
    const link: Link = { to: shown.length > MOST_LINK ? `${shown.slice(0, MOST_LINK).toWellFormed()}…` : shown, words: '' }
    this.link = link
    return () => {
      if (this.link === link) this.link = null
      const words = link.words.replaceAll('\u00a0', ' ').trim()
      if (words === '' || words.includes(link.to) || plainAddress(words) === plainAddress(link.to)) return
      const last = this.now.lines.length - 1
      // a link around a whole block: its line is over already
      if (this.now.runs.length === 0 && last >= 0) this.now.lines[last] += ` (${link.to})`
      else {
        // the room at the end of the words stands behind the address
        const run = this.now.runs.at(-1)
        const hasRoom = run !== undefined && !run.isPre && run.text.endsWith(' ')
        if (hasRoom) run.text = run.text.slice(0, -1)
        this.now.endsWithRoom = false
        this.put(` (${link.to})${hasRoom ? ' ' : ''}`, { isStruck: run?.isStruck === true, raised: null, isPre: false })
      }
    }
  }
  /** What a picture says in words. One of a single point only tells its sender that somebody has opened the mail. */
  private picture(attrs: ReadonlyMap<string, string>, look: Look): void {
    // Outlook writes "A screenshot of a computer", an empty line, and "Description automatically generated"
    const alt = decoded(attrs.get('alt') ?? '').trim().replace(/(?<=[\p{L}\p{N}])[ \t\r]*\n\s*\n\s*/gu, '. ').replace(/\s+/g, ' ')
    const isPoint = ['width', 'height'].some((name) => /^[0-3](?:px)?$/.test(attrs.get(name)?.trim() ?? ''))
    if (!isSeen({ ...look, colour: null, points: 12 })) return
    const name = this.pictureOf?.({ src: decoded(attrs.get('src') ?? '').trim(), width: sizeIn(attrs, 'width'), height: sizeIn(attrs, 'height') }) ?? null
    if (isPoint || (alt === '' && name === null)) return
    // a smiling face that the mail program sends as a picture
    const isSign = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0f\u20e3#*0-9]|\p{Emoji_Modifier})+$/u.test(alt) && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(alt)
    const words = alt.length > MOST_ALT ? `${alt.slice(0, MOST_ALT).toWellFormed()}…` : alt
    // programs write the name of a file as its text
    const said = name === null ? words : words === '' || NAME_OF_FILE.test(words) ? name : `${name}, ${words}`
    this.say(isSign ? alt : `[image: ${said}]`.replaceAll('&', '&amp;').replaceAll('<', '&lt;'), { ...look, colour: null, points: 12 })
  }
  private field(attrs: ReadonlyMap<string, string>, look: Look): void {
    const kind = (attrs.get('type') ?? 'text').toLowerCase()
    if (kind === 'hidden' || kind === 'image' || kind === 'password') return
    this.say(kind === 'checkbox' || kind === 'radio' ? (attrs.has('checked') ? '[x] ' : '[ ] ') : ` ${attrs.get('value') ?? ''} `, look)
  }

  // ── tables ──────────────────────────────────────────────────────────────

  private table(): () => void {
    const table: Table = { outer: this.now, rows: [], hasTable: false }
    this.tables.push(table)
    return () => {
      this.tables.pop()
      this.now = table.outer
      const { lines, isData } = linesOfTable(table)
      const around = this.tables.at(-1)
      if (around && (isData || table.hasTable)) around.hasTable = true
      for (const line of lines) this.putLine(line)
    }
  }
  private cell({ name, attrs }: Tag, look: Look): () => void {
    const table = this.tables.at(-1)!
    const inside = place()
    const [link, lists, goesOn] = [this.link, this.lists.splice(0), this.goesOn]
    this.goesOn = []
    this.now = inside
    return () => {
      this.endLine()
      this.now = table.outer
      this.link = link
      this.goesOn = goesOn
      this.lists.push(...lists)
      if (!look.isGone) table.rows.at(-1)?.push({ lines: inside.lines, isHead: name === 'th', across: spanOf(attrs.get('colspan'), 50), down: spanOf(attrs.get('rowspan'), 1_000) })
    }
  }
}

const asked = (attrs: ReadonlyMap<string, string>): Pick<Asked, 'classes' | 'id' | 'attribute'> => ({
  classes: (attrs.get('class') ?? '').split(/\s+/, 30).filter(Boolean),
  id: attrs.get('id'),
  attribute: (name) => (attrs.has(name) ? decoded(attrs.get(name)!) : undefined),
})
function standingIn(around: Standing | null, name: string, attrs: ReadonlyMap<string, string>, before = around?.last ?? null): Standing {
  const one: Standing = { name, ...asked(attrs), around, before, place: (before?.place ?? 0) + 1, last: null }
  if (around) around.last = one
  return one
}
const spanOf = (value: string | undefined, most: number): number => Math.min(most, Math.max(1, Number.parseInt(value ?? '1', 10) || 1))
/** "FFFFFF" without its sign is a colour in an attribute. */
const hexed = (value: string): string => (/^[\da-f]{6}$/i.test(value.trim()) ? `#${value.trim()}` : value)
const plainAddress = (text: string): string => text.replace(/^(?:https?:\/\/)?(?:www\.)?/i, '').replace(/\/$/, '').toLowerCase()

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
const ROMAN = [['m', 1000], ['cm', 900], ['d', 500], ['cd', 400], ['c', 100], ['xc', 90], ['l', 50], ['xl', 40], ['x', 10], ['ix', 9], ['v', 5], ['iv', 4], ['i', 1]] as const
function numbered(number: number, kind: string): string {
  if (number < 1 || number > 3_999 || !/^[aAiI]$/.test(kind)) return String(number)
  let [said, rest] = ['', number]
  if (/a/i.test(kind)) for (; rest > 0; rest = Math.floor((rest - 1) / 26)) said = LETTERS[(rest - 1) % 26]! + said
  else for (const [sign, worth] of ROMAN) for (; rest >= worth; rest -= worth) said += sign
  return /[AI]/.test(kind) ? said.toUpperCase() : said
}

// ── a line ────────────────────────────────────────────────────────────────

const UP: Readonly<Record<string, string>> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' }
const DOWN: Readonly<Record<string, string>> = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '(': '₍', ')': '₎' }
/** "1st", "M^me", "Nexgile TM": nobody takes them for a number with a power. */
const IS_WORD = /^(?:\p{L}{2,}|[oa®©™℠*†‡§]|\[.*\])$/u
/** Letters above the line change a number: 10⁶ is not 106. Below the line they only do so beside another digit. */
function raised(text: string, way: 'up' | 'down', before: string, after: string): string {
  const inner = text.trim()
  if (inner === '' || (IS_WORD.test(inner) && way === 'up')) return text
  if (way === 'down' && !/\d/.test(before) && !/\d/.test(after)) return text
  const signs = way === 'up' ? UP : DOWN
  const all = [...inner]
  return text.replace(inner, () => (all.every((one) => signs[one] !== undefined) ? all.map((one) => signs[one]!).join('') : all.length > 40 ? inner : `${way === 'up' ? '^' : '_'}${all.length > 1 ? `(${inner})` : inner}`))
}

function lineOf(runs: readonly Run[]): string {
  let line = ''
  for (let at = 0; at < runs.length; ) {
    const { isStruck } = runs[at]!
    let words = ''
    for (; at < runs.length && runs[at]!.isStruck === isStruck; at++) {
      const { text, raised: way, isPre } = runs[at]!
      const own = way === null ? text : raised(text, way, (words || line).at(-1) ?? '', runs[at + 1]?.text[0] ?? '')
      words += isPre ? own.replaceAll('\u00a0', ' ') : own.replace(/[ \u00a0\u2002\u2003\u2009]+/g, ' ')
    }
    if (isStruck && /\S/.test(words)) {
      const [begins, ends] = [words.length - words.trimStart().length, words.trimEnd().length]
      words = `${words.slice(0, begins)}~~${words.slice(begins, ends)}~~${words.slice(ends)}`
    }
    line += words
  }
  // signs without a width that hold nothing together, such as those with which a sender fills the preview of a mail
  const clean = line.includes('\u200c') || line.includes('\u200d') ? line.replace(/(?<![^\s\u200c\u200d])[\u200c\u200d]+|[\u200c\u200d]+(?![^\s\u200c\u200d])/g, '') : line
  return runs[0]?.isPre ? clean.trimEnd() : clean.replace(/ {2,}/g, ' ').trim()
}

// ── a table ───────────────────────────────────────────────────────────────

/** Mails place their text with tables too. Such a one is read as what stands in it, one cell after the other. */
function linesOfTable({ rows, hasTable }: Table): { lines: string[]; isData: boolean } {
  const worded = rows.map((row) => row.filter(({ lines }) => lines.some((line) => !isBlank(line))).length)
  const all = rows.filter((_, at) => worded[at]! > 0)
  const many = worded.filter((count) => count > 1).length
  const fits = (most: { lines: number; signs: number }): boolean => all.every((row) => row.every(({ lines }) => lines.length <= most.lines && lines.reduce((sum, line) => sum + line.length, 0) <= most.signs))
  const hasQuote = all.some((row) => row.some(({ lines }) => lines.some((line) => line.startsWith('>'))))
  const isData = !hasTable && !hasQuote && (many >= 2 || (many === 1 && (all.some((row) => row.some(({ isHead }) => isHead)) || fits({ lines: 2, signs: 100 })))) && fits(MOST_IN_CELL)
  if (!isData) return { lines: all.flatMap((row) => row.flatMap(({ lines }) => lines)), isData }
  // each cell in its column: one that goes over several leaves the others empty
  const grid: string[][] = []
  const open: number[] = []
  for (const row of all) {
    const line: string[] = []
    let column = 0
    const past = (): void => { for (; (open[column] ?? 0) > 0; column++) { open[column]!--; line[column] = '' } }
    for (const { lines, across, down } of row) {
      past()
      const words = lines.map((one) => one.trim()).filter((one) => one !== '').join(' · ').replaceAll('|', '\\|')
      for (let more = 0; more < across; more++, column++) {
        line[column] = more === 0 ? words : ''
        if (down > 1) open[column] = down - 1
      }
    }
    past()
    grid.push(line)
  }
  // a column in which nothing stands only makes room
  const used = Array.from({ length: Math.max(...grid.map((line) => line.length)) }, (_, column) => grid.some((line) => (line[column] ?? '') !== ''))
  return { lines: grid.map((line) => line.filter((_, column) => used[column]).join(' | ').trimEnd()), isData }
}
