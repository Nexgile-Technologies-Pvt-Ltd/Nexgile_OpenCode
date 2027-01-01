/**
 * #2509: a name in Arabic or Hebrew inside a sentence of ours, in what people read outside of the app: an email, a message on a phone, a Word file, a PDF, an
 * Excel file. Nobody tells the program that shows it where the name ends. So a number behind it goes to its other side ("<name>, 30 December" is read as
 * "30 ,<name> December"), and a line that begins with it is set from the right as a whole.
 *
 * One sign of Unicode that nobody sees holds both: U+200E counts as a letter that runs from the left. It stands behind the name, and before a line that begins
 * with one. The app itself holds its names with two other signs (`@nexgile/ui/from-right`), which not every mail program and not every version of Word knows.
 *
 * It is for the eyes only. What is stored, goes into a CSV, into Markdown or a repository, to an agent or to another system has the text as it was written.
 */
const MARK = '\u200e'
const RIGHT = String.raw`[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]`
const FROM_RIGHT = new RegExp(RIGHT, 'u')
const FIRST = /\p{L}/u
/** The last letter and what follows it. */
const LAST = /\p{L}(?=[^\p{L}]*$)/u
/** Of ours, or from the left anyhow: what such a line has beside its names. */
const OTHER = new RegExp(String.raw`(?!${RIGHT})[\p{L}\p{N}]`, 'u')
/** What changes places with a name that stands before it: after signs alone a number, or another name from the right. */
const CROWDS = new RegExp(String.raw`[^\p{L}\p{N}]*(?:\p{N}|${RIGHT})`, 'uy')
const ADDRESS = /^[a-z][a-z0-9+.-]*:\/\//i

const isFromRight = (letter: RegExpExecArray | null): boolean => letter !== null && FROM_RIGHT.test(letter[0])

/** A name, or another text of somebody, with the sign behind it where a number that follows would change places with it. An address is there to be copied, and stays. */
export const held = (text: string): string => (FROM_RIGHT.test(text) && !text.endsWith(MARK) && !ADDRESS.test(text) && isFromRight(LAST.exec(text)) ? `${text}${MARK}` : text)

/** The values of a sentence, each held. */
export const heldValues = (values: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? held(value) : value]))

/** Without the signs that hold nothing. `isWhole`: nothing will follow the text either. */
function withoutNeedless(text: string, all: string, from: number, isWhole: boolean): string {
  return text.replaceAll(MARK, (_, at: number) => {
    CROWDS.lastIndex = from + at + 1
    if (CROWDS.test(all)) return MARK
    return isWhole || FIRST.test(all.slice(from + at + 1)) ? '' : MARK
  })
}

const beginsFromRight = (line: string): boolean => isFromRight(FIRST.exec(line)) && OTHER.test(line)

/** The text without the sign, for what has to be the same with it and without. */
export const unmarked = (text: string): string => text.replaceAll(MARK, '')

/** A whole line of ours with its held names: it runs from the left also where it begins with one. */
export function ourLine(line: string): string {
  if (!FROM_RIGHT.test(line)) return line
  const plain = withoutNeedless(line, line, 0, true)
  return beginsFromRight(plain) ? `${MARK}${plain}` : plain
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The texts of a file that people read. What follows one of them on its line is not known here, so a name at its end stays held. */
export const inPlace = (t: Translate): Translate => (key, values) => {
  const said = t(key, values && heldValues(values))
  if (!FROM_RIGHT.test(said)) return said
  const plain = withoutNeedless(said, said, 0, false)
  return beginsFromRight(plain) ? `${MARK}${plain}` : plain
}

interface Node { type?: unknown; text?: unknown; content?: unknown }
const isText = (node: Node | null): node is { text: string } => node?.type === 'text' && typeof node.text === 'string'

/**
 * Makes something to read out of `data`, with every name of it in its place: `make` gets the data with each text held, so it may put its lines together as it likes.
 * A text that stands alone is its writer's own, and comes out as it was written. Data without such letters is given to `make` as it is.
 */
export function onPaper<Data, Made>(data: Data, make: (data: Data) => Made): Made {
  const own = new Map<string, string>()
  const heldData = eachText(data, (text) => {
    if (!FROM_RIGHT.test(text)) return text
    const one = held(text)
    own.set(one, text)
    return one
  })
  if (own.size === 0) return make(data)
  const line = (text: string): string => own.get(text) ?? ourLine(text)
  return eachText(make(heldData), (text) => own.get(text) ?? text.split('\n').map(line).join('\n'), (nodes) => inLines(nodes, own))
}

/** The same value with each of its texts, also in what it holds. `inBlock`: the pieces of one paragraph, which are read together. */
function eachText<T>(value: T, write: (text: string) => string, inBlock?: (nodes: readonly Node[]) => Node[]): T {
  const visit = (one: unknown): unknown => {
    if (typeof one === 'string') return write(one)
    if (Array.isArray(one)) return inBlock && one.some(isText) ? inBlock(one as Node[]) : one.map(visit)
    if (one instanceof Map) return new Map([...one].map(([key, inside]) => [visit(key), visit(inside)]))
    if (one instanceof Set) return new Set([...one].map(visit))
    if (typeof one !== 'object' || one === null || ![Object.prototype, null].includes(Object.getPrototypeOf(one))) return one
    return Object.fromEntries(Object.entries(one).map(([key, inside]) => [key, visit(inside)]))
  }
  return visit(value) as T
}

/** The pieces of a paragraph, such as a bold name with the day behind it, line by line. */
function inLines(nodes: readonly Node[], own: ReadonlyMap<string, string>): Node[] {
  const out: Node[] = []
  let line: Node[] = []
  const end = (): void => {
    const texts = line.filter(isText)
    const all = texts.map((node) => node.text).join('')
    if (texts.length === 1 && own.has(all)) out.push(...line.map((node) => (isText(node) ? { ...node, text: own.get(all)! } : node)))
    else if (!FROM_RIGHT.test(all)) out.push(...line)
    else {
      let from = 0
      let isFirst = beginsFromRight(all)
      for (const node of line) {
        if (!isText(node)) { out.push(node); continue }
        const text = withoutNeedless(node.text, all, from, true)
        from += node.text.length
        out.push({ ...node, text: isFirst ? `${MARK}${text}` : text })
        isFirst = false
      }
    }
    line = []
  }
  for (const node of nodes) {
    if (node.type !== 'hardBreak') line.push(node)
    else {
      end()
      out.push(node)
    }
  }
  end()
  return out
}
