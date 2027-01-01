/**
 * What of an answer is said aloud (EVR-4). The answer comes as Markdown, a few letters at a time. Code, tables and addresses are named and not read out, and
 * each sentence can be spoken as soon as it is whole, so nobody waits for the end of the answer.
 */

/** How the things are called that are not read out, in the language of the talk. */
export interface SpokenNames {
  /** In the middle of a sentence: "a piece of code". */
  code: string
  /** A sentence of its own: "The code is in the chat." */
  codeBlock: string
  /** A sentence of its own. */
  table: string
  /** In the middle of a sentence, as the picture. */
  address: string
  picture: string
}

/** A line of only these parts the short answer from the long one, which stands in the chat. */
export const REST_LINE = '---'
/** Longer than this is nothing for the ear: what comes after stands in the chat. */
export const MOST_SPOKEN = 700
/** A sentence is spoken once it is this long, or the answer is over. */
const LEAST = 12
const FENCE = /^\s*(`{3,}|~{3,})/
const isTableLine = (line: string): boolean => /^\s*\|.*\|\s*$/.test(line) || /^\s*:?-{3,}:?(\s*\|\s*:?-{3,}:?)+\s*$/.test(line)
/** An ordinary word or a name out of the code that can be said: `main`, `export.ts`, `dry-run`. */
const SAYABLE_CODE = /^[\p{L}\p{N}]+(?:[ ._-][\p{L}\p{N}]+){0,3}$/u
const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>()[\]]*[^\s<>()[\].,;:!?'"]|[^\s@<>()[\]]+@[^\s@<>()[\]]+\.[a-z]{2,}/giu
/** A path of two parts or more, a long number of a commit or a key: letters that nobody can follow. */
const UNSAYABLE = /(?:^|(?<=\s))[~.]?\/?(?:[\w.@-]+\/){2,}[\w.@-]*|\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{10,}\b|\b(?=\S*\d)(?=\S*[A-Za-z])[\w-]{24,}/g

const lastPart = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? ''

/** One line of Markdown as it is said; empty when nothing of it is. */
export function spokenLine(line: string, names: SpokenNames): string {
  const isHeading = /^\s{0,3}#{1,6}\s/.test(line)
  const isItem = /^\s*(?:[-*+]|\d{1,3}[.)])\s+/.test(line)
  if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) return ''
  const named = (name: string): string => ` ${name} `
  const text = line
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^(?:\s*>)+\s?/, '')
    .replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_all, alt: string) => alt.trim() || named(names.picture))
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/(`+)(.+?)\1/g, (_all, _ticks: string, code: string) => {
      const inside = code.trim()
      return inside.length <= 40 && SAYABLE_CODE.test(inside) ? inside : /^[\w.@~/-]+$/.test(inside) && inside.includes('/') && SAYABLE_CODE.test(lastPart(inside)) ? lastPart(inside) : named(names.code)
    })
    .replace(ADDRESS, () => named(names.address))
    .replace(UNSAYABLE, (all) => (all.includes('/') && SAYABLE_CODE.test(lastPart(all)) ? lastPart(all) : named(names.code)))
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/(\*\*\*|\*\*|\*|___|__|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(^|[\s(])_(?=\S)(.*?\S)_(?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/[*`#|<>\\^~{}[\]]+/g, ' ')
    .replace(/[\p{Extended_Pictographic}\u200D\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')
    .trim()
  if (!/[\p{L}\p{N}]/u.test(text)) return ''
  // A heading and an item of a list end like a sentence: a voice pauses there
  return (isHeading || isItem) && !/[.!?:;。！？]$/.test(text) ? `${text}.` : text
}

const SHORT_FORMS = /(?:^|[\s(])(?:e\.g|i\.e|z\. ?B|d\. ?h|u\. ?a|bzw|ca|vs|etc|usw|Dr|Mr|Mrs|Ms|Prof|Nr|No|St|Art|Abs|S|p|approx|min|max|resp|M|Mme|Sr|Sra|Sig|núm|pág)\.$/iu

/** Where the first sentence of the text ends, or -1 while it goes on. `isOver`: nothing comes after the text. */
export function sentenceEnd(text: string): number {
  for (const match of text.matchAll(/[.!?…]+["'”’»)\]]*(?=\s)|[。！？]+["'”’」』)\]]*/gu)) {
    const end = match.index + match[0].length
    const before = text.slice(0, end)
    // "3. Januar", "J. Smith", "e.g. this"
    if (match[0] === '.' && (/(?:^|\s)(?:\d{1,3}|\p{L})\.$/u.test(before) || SHORT_FORMS.test(before))) continue
    return end
  }
  return -1
}

/** Gives the sentences of a streamed answer to the voice, one after the other. */
export class Speaker {
  private line = ''
  /** What can be said and is no whole sentence yet. */
  private open = ''
  private fence: string | null = null
  private isInTable = false
  private isResting = false
  private spoken = 0

  constructor(private readonly names: SpokenNames) {}

  /** The short part is over: what comes now stands in the chat only. */
  get isAtRest(): boolean {
    return this.isResting
  }

  push(text: string): string[] {
    this.line += text
    const said: string[] = []
    for (let at = this.line.indexOf('\n'); at >= 0; at = this.line.indexOf('\n')) {
      const line = this.line.slice(0, at)
      this.line = this.line.slice(at + 1)
      this.whole(line, said)
    }
    if (!this.isResting && this.isPlain(this.line)) {
      // The sentences of a paragraph that is still being written, when nothing opened in them is still open
      for (let end = sentenceEnd(this.line); end >= 0 && isClosed(this.line.slice(0, end)); end = sentenceEnd(this.line)) {
        this.say(spokenLine(this.line.slice(0, end), this.names), said)
        this.line = this.line.slice(end).trimStart()
        this.flush(said, LEAST)
      }
    }
    return said
  }

  /** The answer is over. */
  end(): string[] {
    const said: string[] = []
    if (this.line) this.whole(this.line, said)
    this.line = ''
    this.flush(said, 1)
    return said
  }

  private isPlain(line: string): boolean {
    return this.fence === null && !FENCE.test(line) && !/^\s*(?:[|#>~`]|[-*+_=]|\d{1,3}[.)])/.test(line)
  }

  private whole(line: string, said: string[]): void {
    if (this.isResting) return
    const fence = FENCE.exec(line)?.[1] ?? null
    if (this.fence !== null) {
      if (fence?.startsWith(this.fence)) this.fence = null
      return
    }
    if (fence !== null) {
      this.fence = fence
      this.flush(said, 1)
      this.say(this.names.codeBlock, said)
      this.flush(said, 1)
      return
    }
    if (line.trim() === REST_LINE) {
      this.flush(said, 1)
      this.isResting = true
      return
    }
    if (isTableLine(line)) {
      if (!this.isInTable) {
        this.flush(said, 1)
        this.say(this.names.table, said)
        this.flush(said, 1)
      }
      this.isInTable = true
      return
    }
    this.isInTable = false
    if (!line.trim()) {
      this.flush(said, 1)
      return
    }
    this.say(spokenLine(line, this.names), said)
    if (/[.!?:。！？]$/.test(this.open)) this.flush(said, LEAST)
  }

  private say(text: string, said: string[]): void {
    if (!text) return
    this.open = this.open ? `${this.open} ${text}` : text
    for (let end = sentenceEnd(`${this.open} `); end >= LEAST && end < this.open.length; end = sentenceEnd(`${this.open} `)) {
      this.give(this.open.slice(0, end), said)
      this.open = this.open.slice(end).trimStart()
    }
  }

  private flush(said: string[], least: number): void {
    if (this.open.length < least) return
    this.give(this.open, said)
    this.open = ''
  }

  private give(sentence: string, said: string[]): void {
    if (this.isResting) return
    said.push(sentence)
    this.spoken += sentence.length
    if (this.spoken >= MOST_SPOKEN) this.isResting = true
  }
}

/** Nothing that was opened in the text is still open: a sign of code, a link, bold letters. */
function isClosed(text: string): boolean {
  const count = (part: RegExp): number => text.match(part)?.length ?? 0
  return count(/`/g) % 2 === 0 && count(/\*\*/g) % 2 === 0 && count(/\[/g) === count(/\]/g) && count(/\(/g) === count(/\)/g)
}

/** The short part of a whole answer, and the long one behind it. */
export function partsOf(answer: string): { short: string; long: string } {
  const lines = answer.split('\n')
  let fence: string | null = null
  for (const [index, line] of lines.entries()) {
    const own = FENCE.exec(line)?.[1] ?? null
    if (fence !== null) {
      if (own?.startsWith(fence)) fence = null
    } else if (own !== null) fence = own
    else if (line.trim() === REST_LINE) return { short: lines.slice(0, index).join('\n').trim(), long: lines.slice(index + 1).join('\n').trim() }
  }
  return { short: answer.trim(), long: '' }
}
