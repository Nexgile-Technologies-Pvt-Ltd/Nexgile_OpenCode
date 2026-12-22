/**
 * The lists of a Word file (SGN-3): `word/numbering.xml`. Bullets share one list; every numbered list has one of its own
 * that starts at its first number, so two lists never count on. A template's lists stay as they are and keep their ids,
 * because its headings may be numbered by them; the file's own come after.
 */
const WORD_XML = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
/** Word's lists have nine levels; deeper ones stay on the last. */
export const LIST_LEVELS = 9
/** One level's indent and the room for its number, in twentieths of a point. */
export const LIST_INDENT = 440
export const LIST_HANGING = 400

const BULLETS = ['•', '◦', '▪'] as const

const levels = (text: (level: number) => { format: string; text: string }) =>
  Array.from({ length: LIST_LEVELS }, (_, level) => {
    const own = text(level)
    return (
      `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${own.format}"/><w:lvlText w:val="${own.text}"/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${LIST_INDENT * (level + 1)}" w:hanging="${LIST_HANGING}"/></w:pPr></w:lvl>`
    )
  }).join('')

const abstractList = (id: number, content: string) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${content}</w:abstractNum>`

export interface TemplateLists {
  /** The template's `word/numbering.xml`, or null when it has none. */
  xml: string | null
  highestAbstract: number
  highest: number
}

export class WordLists {
  private readonly firstAbstract: number
  private readonly bullets: number
  private readonly numbered: string[] = []

  constructor(private readonly template: TemplateLists = { xml: null, highestAbstract: -1, highest: 0 }) {
    this.firstAbstract = template.highestAbstract + 1
    this.bullets = template.highest + 1
  }

  /** The id of the list all bullets are in. */
  bulletList(): number {
    return this.bullets
  }

  /** The id of a new numbered list that starts at `start` on `level`. */
  numberedList(level: number, start: number, delimiter: '.' | ')'): number {
    const id = this.bullets + 1 + this.numbered.length
    this.numbered.push(
      `<w:num w:numId="${id}"><w:abstractNumId w:val="${this.firstAbstract + (delimiter === '.' ? 1 : 2)}"/><w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`,
    )
    return id
  }

  xml(): string {
    const [a, b, c] = [this.firstAbstract, this.firstAbstract + 1, this.firstAbstract + 2]
    const abstracts =
      abstractList(a, levels((level) => ({ format: 'bullet', text: BULLETS[level % BULLETS.length]! }))) +
      abstractList(b, levels((level) => ({ format: 'decimal', text: `%${level + 1}.` }))) +
      abstractList(c, levels((level) => ({ format: 'decimal', text: `%${level + 1})` })))
    const lists = `<w:num w:numId="${this.bullets}"><w:abstractNumId w:val="${a}"/></w:num>${this.numbered.join('')}`
    const base = this.template.xml
    if (base === null) return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${WORD_XML}">${abstracts}${lists}</w:numbering>`
    // the order of the parts is fixed: every abstract list, every list, then what Word cleans up with
    const end = /<w:numIdMacAtCleanup|<\/w:numbering>/.exec(base)?.index
    if (end === undefined) throw new Error('the template writes its lists in another way')
    const first = /<w:num[\s>]/.exec(base)?.index ?? end
    return base.slice(0, first) + abstracts + base.slice(first, end) + lists + base.slice(end)
  }
}
