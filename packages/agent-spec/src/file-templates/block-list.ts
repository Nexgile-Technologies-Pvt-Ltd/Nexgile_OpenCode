/**
 * A document that somebody puts together from blocks (BLD-5): headings, texts, figures, tables and pictures. They become the Markdown that somebody could have
 * written instead (`content.ts`), so their places, their checks and every kind of file are the same as those of a text.
 */
import type { ExprType } from '../expr/index.ts'
import type { WrittenBlock } from '../schema/written-files.ts'
import { type Mark, marksIn } from './marks.ts'

export interface BlocksAsText {
  text: string
  /** The block in which these words stand, as `where` of a problem or a place has them. Null: nobody can say it. */
  blockWith(words: string): number | null
}

/** `data`: what the places are filled with. A column of amounts stands at the right side. */
export function textOfBlocks(blocks: readonly WrittenBlock[], data?: ExprType): BlocksAsText {
  const parts = blocks.map((block, at): string => {
    if ('heading' in block) return `${'#'.repeat(block.level ?? (at === 0 ? 1 : 2))} ${inOneLine(block.heading)}`
    if ('text' in block) return block.text.replace(/^\n+|\s+$/g, '')
    if ('figures' in block) return table(block.figures.map(({ label }) => inCell(label)), block.figures.map(() => '---'), [row(block.figures.map(({ value }) => inCell(value)))])
    if ('picture' in block) return `![${inOneLine(block.alt).replaceAll(/[[\]]/g, '\\$&')}]({{${block.picture}}})`
    const entry = data === undefined ? undefined : entryOf(data, block.table)
    const sides = block.columns.map(({ field }) => (['money', 'decimal', 'whole'].includes(entry?.[field]?.type.kind ?? '') ? '--:' : '---'))
    // a value that is missing leaves its cell empty
    const cells = block.columns.map(({ field }) => (entry?.[field]?.optional === true ? `{{#${field}}}{{${field}}}{{/${field}}}` : `{{${field}}}`))
    return table(block.columns.map(({ field, heading }) => inCell(heading ?? field)), sides, [`{{#${block.table}}}`, row(cells), `{{/${block.table}}}`])
  })
  return {
    text: `${parts.join('\n\n')}\n`,
    blockWith(words) {
      const found = parts.findIndex((part) => inOneLine(part).includes(inOneLine(words.replace(/^…|…$/g, ''))))
      return found < 0 ? null : found
    },
  }
}

const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`
const table = (head: readonly string[], sides: readonly string[], rows: readonly string[]): string => [row(head), row(sides), ...rows].join('\n')
const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
/** A "|" would begin the next cell. */
function inCell(text: string): string {
  const { marks } = marksIn(text)
  const isInMark = (at: number): boolean => marks.some(({ from, to }: Pick<Mark, 'from' | 'to'>) => at >= from && at < to)
  return inOneLine(text).replaceAll(/(?<!\\)\|/g, (sign, at: number) => (isInMark(at) ? sign : '\\|'))
}

function entryOf(data: ExprType, name: string): Extract<ExprType, { kind: 'object' }>['fields'] | undefined {
  let type: ExprType | undefined = data
  for (const one of name.split('.')) type = type?.kind === 'object' && Object.hasOwn(type.fields, one) ? type.fields[one]!.type : undefined
  return type?.kind === 'list' && type.of.kind === 'object' ? type.of.fields : undefined
}
