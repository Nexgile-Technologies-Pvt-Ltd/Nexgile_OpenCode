/**
 * How an agent names a block of a document: `b14-k3f2aq7x1`. The number says where it stood, the letters say what stood there. When somebody was faster
 * and it stands elsewhere now, it is found by its words. When its words are others now, it is found nowhere, and nothing is written into another one.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere } from '../../../calls/fill.ts'
import type { Json } from '../../../json.ts'
import { isText } from '../../common.ts'
import { type Block, type Doc, type Paragraph, type Part, partsIn, type Row, type Tab, type Table, wordsInCell, wordsOf } from './model.ts'

/** One block or one row, with everything that is around it. */
export interface Spot {
  mark: string
  /** `b14`, `b7r2`, `t3fa.h1.b2`: what a person can count. */
  name: string
  tab: Tab
  part: Part
  /** The blocks beside it: those of the part, or of a cell. */
  beside: readonly Block[]
  block: Block
  /** Only for a row. Its table is `block`. */
  row: Row | null
}
interface Found extends Spot { group: string; own: string; near: [string, string] }

/** FNV-1a, in 36 letters and digits. It tells the blocks of one document apart, and protects nothing. */
export function shortOf(words: string, length: number): string {
  let sum = 0x811c9dc5
  for (let i = 0; i < words.length; i++) sum = Math.imul(sum ^ words.charCodeAt(i), 0x01000193)
  // the last bits of this sum are weak
  sum = Math.imul(sum ^ (sum >>> 15), 0x2c1b3c6d)
  return ((sum ^ (sum >>> 13)) >>> 0).toString(36).padStart(7, '0').slice(-length)
}
const rowWords = ({ cells }: Pick<Row, 'cells'>): string => cells.map(wordsInCell).join('\u0001')
/** Of a table the words of its first row and how many columns it has. So its mark stays when a cell below changes. */
const keyOf = (block: Block): string => (block.kind === 'paragraph' ? `p${thingsIn(block)}${wordsOf(block)}` : block.kind === 'table' ? `t${block.columns.length}${block.rows[0] ? rowWords(block.rows[0]) : ''}` : 'c')
/** What is no text counts too. The number of a picture does not: Google gives it out when the picture is put in, and nobody knows it before. */
const thingsIn = ({ pieces }: Paragraph): string => pieces.filter(({ kind, isNew }) => kind !== 'text' && !isNew).map(({ kind, id, text }) => `${kind}:${kind === 'note' || kind === 'picture' ? '' : id || text}`).join()

const tabName = ({ id }: Tab): string => (id === 't.0' ? '' : `t${shortOf(id, 3)}.`)
const KINDS = { header: 'h', footer: 'f', note: 'n', body: '' } as const

/** All blocks and rows of the document, in their order. */
function everything({ tabs }: Doc): Found[] {
  const found: Found[] = []
  for (const tab of tabs) {
    const counted = { header: 0, footer: 0, note: 0, body: 0 }
    for (const part of partsIn(tab)) {
      const nth = ++counted[part.kind]
      const letter = KINDS[part.kind]
      const add = (name: string, unit: string, own: string, near: [string, string], spot: Pick<Spot, 'beside' | 'block' | 'row'>) => {
        const whole = `${tabName(tab)}${letter && `${letter}${nth}.`}${name}`
        found.push({ mark: '', name: whole, tab, part, ...spot, group: `${tab.id} ${part.kind} ${unit}`, own: shortOf(own, 5), near })
      }
      const inTable = (table: Table, name: string, beside: readonly Block[]) => {
        const keys = table.rows.map(rowWords)
        let inner = 0
        table.rows.forEach((row, index) => {
          add(`${name}r${index + 1}`, 'row', keys[index]!, [shortOf(keys[index - 1] ?? '^', 2), shortOf(keys[index + 1] ?? '$', 2)], { beside, block: table, row })
          for (const cell of row.cells) for (const block of cell.blocks) if (block.kind === 'table') {
            const below = `${name}i${++inner}`
            add(below, 'inner', keyOf(block), [shortOf(name, 2), shortOf(String(inner), 2)], { beside: cell.blocks, block, row: null })
            inTable(block, below, cell.blocks)
          }
        })
      }
      const keys = part.blocks.map(keyOf)
      part.blocks.forEach((block, index) => {
        const name = `b${index + 1}`
        add(name, 'block', keys[index]!, [shortOf(keys[index - 1] ?? '^', 2), shortOf(keys[index + 1] ?? '$', 2)], { beside: part.blocks, block, row: null })
        if (block.kind === 'table') inTable(block, name, part.blocks)
      })
    }
  }
  // where several have the same words, the mark says which one of them it is
  for (const same of Map.groupBy(found, ({ group, own }) => `${group} ${own}`).values()) same.forEach((one, index) => (one.mark = `${one.name}-${one.own}${one.near.join('')}${same.length > 1 ? `.${index + 1}of${same.length}` : ''}`))
  return found
}

const MARK = /^((?:t([a-z0-9]{3})\.)?(?:([hfn])\d+\.)?b\d+((?:i\d+)*)(r\d+)?)(?:-([a-z0-9]{5})([a-z0-9]{2})([a-z0-9]{2})(?:\.(\d+)of(\d+))?)?$/

export class Marks {
  private readonly all: Found[]
  private readonly byBlock: Map<Block | Row, Found>
  constructor(private readonly doc: Doc) {
    this.all = everything(doc)
    this.byBlock = new Map(this.all.map((one) => [one.row ?? one.block, one]))
  }

  of(block: Block | Row): string {
    return this.byBlock.get(block)?.mark ?? ''
  }
  spot(block: Block | Row): Spot | null {
    return this.byBlock.get(block) ?? null
  }

  /**
   * Where this block stands now. `state`: the one in which the agent has read the document. Only with it, and only while nobody has changed anything,
   * the number alone is enough. `moved`: called with both names when it stands elsewhere now.
   */
  find(value: Json | undefined, { state, moved }: { state?: Json; moved?: (from: string, to: string) => void } = {}): Spot {
    const given = isText(value) ? value.trim().replace(/^\[|\]$/g, '') : ''
    const read = MARK.exec(given)
    if (!read) throw new BadInput(`"${startOf(given, 60)}" is no mark of a block. "read-document" and "find-in-document" give them, such as "b14-k3f2aq7x1".`)
    const [, name, tab, letter, inner, row, own, before, after, nth, count] = read as unknown as [string, string, string?, string?, string?, string?, string?, string?, string?, string?, string?]
    if (own === undefined) {
      const same = this.all.find((one) => one.name === name)
      if (this.doc.revision !== null && state === this.doc.revision && same) return same
      throw new BadInput(`Give the whole mark, as it was read: "${name}" says only where the block stood, and somebody may have changed the document since.`)
    }
    const unit = row !== undefined ? 'row' : inner ? 'inner' : 'block'
    const kind = letter === undefined ? 'body' : ({ h: 'header', f: 'footer', n: 'note' } as Record<string, string>)[letter]!
    // the first tab of a document has no name in its marks
    const holder = tab === undefined ? (this.doc.tabs.find(({ id }) => id === 't.0') ?? this.doc.tabs[0]) : this.doc.tabs.find(({ id }) => shortOf(id, 3) === tab)
    const same = this.all.filter((one) => one.group === `${holder?.id} ${kind} ${unit}` && one.own === own)
    const found = chosen(same, [before!, after!], nth === undefined ? null : { nth: Number(nth), count: Number(count) })
    if (found === null) throw new ChangedThere(same.length === 0 ? `What stood in block ${name} was changed or taken away since you have read it, and nothing was written. Read the document again.` : `Several places have the words of block ${name}, and somebody has changed the document since you have read it. So nobody can say which one is meant, and nothing was written. Read the document again.`)
    if (found.name !== name) moved?.(name, found.name)
    return found
  }
}

/** One of several with the same words. Null: nobody can say it. */
function chosen(same: readonly Found[], [before, after]: [string, string], was: { nth: number; count: number } | null): Found | null {
  if (same.length === 1 && was === null) return same[0]!
  const both = same.filter(({ near }) => near[0] === before && near[1] === after)
  if (both.length === 1) return both[0]!
  // as many as before: nobody has put one in or taken one away
  if (was !== null && was.count === same.length && (both.length === 0 || both.includes(same[was.nth - 1]!))) return same[was.nth - 1]!
  const one = same.filter(({ near }) => near[0] === before || near[1] === after)
  return one.length === 1 ? one[0]! : null
}
