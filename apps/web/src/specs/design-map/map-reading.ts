/**
 * The text of a design, to read beside its map (MAP-2): what is written for the machine is said in words. The settings on top are left out, and a
 * `component` or `integration` block is an entry of a list with its name, its line and what it sends to, and a reference to code is its path. A
 * block that cannot be read, a data model and everything else stand as they are written.
 */
import { CODE_REFERENCE_PATTERN, codeReferenceTarget } from '@nexgile/spec-model/code-reference'
import { designBlockNameKey, designBlocksOfMarkdown, parseDesignBlock } from '@nexgile/spec-model/design-blocks'

export interface ReadingWords {
  /** What a name in a block is called on the map. */
  nameOf(name: string): string
  sendsTo(names: readonly string[]): string
}

const SETTINGS = /^\uFEFF?---[ \t]*\r?\n(?:[^\n]*\n)*?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/
/** A text of a block as text of a document: one line, in which no letter means something else. */
const plain = (text: string): string => text.trim().replace(/\s+/g, ' ').replace(/[\\`*_{}[\]<>()#+\-!|~&]/g, '\\$&')

/** A piece of code in a line, or a reference to a file or folder of the code. */
const CODE_OR_REFERENCE = new RegExp(`(\`+)(?:(?!\\1).)*\\1|${CODE_REFERENCE_PATTERN.source}`, 'g')
const FENCE = /^ {0,3}(`{3,}|~{3,})/
/** Each reference in the running text as its path: `src/pay.ts`, lines 10 to 20 as `src/pay.ts:10-20`. */
function withPaths(lines: readonly string[]): string[] {
  let fence: string | null = null
  return lines.map((line) => {
    const mark = FENCE.exec(line)?.[1]
    if (mark && (fence === null || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence === null ? mark : null
    if (fence !== null || mark || !line.includes('#[[')) return line
    return line.replace(CODE_OR_REFERENCE, (all: string, _ticks: string | undefined, kind: string | undefined, target: string | undefined) => {
      if (kind === undefined || target === undefined || target.includes('`')) return all
      const { repository, path, lineFrom, lineTo } = codeReferenceTarget(target)
      const at = lineFrom === null ? '' : `:${lineFrom}${lineTo === null ? '' : `-${lineTo}`}`
      return `\`${path || repository || target}${at}\`${path && repository ? ` (${repository})` : ''}`
    })
  })
}

export function readableDesign(markdown: string, words: ReadingWords): string {
  const lines = markdown.split(/\r?\n/)
  for (const { kind, source, line } of designBlocksOfMarkdown(markdown).toReversed()) {
    const read = parseDesignBlock(kind, source)
    if (!read.ok || read.block.kind === 'model') continue
    const { block } = read
    const said = block.kind === 'component' ? block.responsibility : block.purpose
    const to = block.kind === 'component' && block.dependsOn.length > 0 ? words.sendsTo(block.dependsOn.map(words.nameOf)) : null
    const entry = [said, to].filter((s) => s !== null).map((s) => plain(s).replace(/\.$/, '')).join('. ')
    // another sign than in the lists of the text itself: it is a list of its own
    lines.splice(line - 1, source.split('\n').length + 2, '', `* **${plain((block.kind === 'component' && block.title) || words.nameOf(block.name))}**${entry && `: ${entry}`}`, '')
  }
  return withPaths(lines).join('\n').replace(SETTINGS, '').replace(/^\s*\n/, '')
}

/** What the names in the blocks are called on a map. */
export function namesOf(boxes: ReadonlyArray<{ component: string | null; name: string }>): (name: string) => string {
  const names = new Map(boxes.flatMap((b) => (b.component === null ? [] : [[designBlockNameKey(b.component), b.name] as const])))
  return (name) => names.get(designBlockNameKey(name)) ?? name
}
