/**
 * A file that has to fit on one page (PGE-7): narrow margins, headings close to their text, and type that gets smaller step by step until
 * everything is on the page. What does not fit in the smallest type is refused, because nobody could read it.
 */
import { headingsOfTree, inlineText, type TreeBlock } from '@nexgile/spec-editor'
import type { DocFileHead } from './content.ts'
import { hasTitle } from './items.ts'
import { A4, LETTER, type PageSetup } from './page-layout.ts'

export class NotOnePage extends Error {
  constructor() {
    super('the document does not fit on one page')
    this.name = 'NotOnePage'
  }
}

/** How large the type is beside that of a compact page: 1 is 10 points for the text, the first is 11 and the last 7. */
export const ONE_PAGE_SCALES = [1.1, 1.05, 1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7] as const

/** The file with the largest type that is one page. `make` answers how many pages it has at a scale. */
export async function onOnePage<T>(make: (scale: number) => Promise<{ pages: number; file: T }>): Promise<T> {
  const last = ONE_PAGE_SCALES.length - 1
  const first = await make(ONE_PAGE_SCALES[0])
  if (first.pages <= 1) return first.file
  // a long text is refused at once, and not tried in every size
  let best = await make(ONE_PAGE_SCALES[last]!)
  if (best.pages > 1) throw new NotOnePage()
  let [tooLarge, fits] = [0, last]
  while (fits - tooLarge > 1) {
    const middle = Math.floor((tooLarge + fits) / 2)
    const tried = await make(ONE_PAGE_SCALES[middle]!)
    if (tried.pages > 1) tooLarge = middle
    else [fits, best] = [middle, tried]
  }
  return best.file
}

/** Up to this size type is that of the text, in points; what is larger, a title or a heading, comes closer to it. */
const TEXT_POINTS = 11
const TEXT_SCALE = 0.95
const ABOVE_TEXT = 0.4

/** A type size of the usual look on such a page, in points. */
export const compactType = (points: number, scale: number): number => (Math.min(points, TEXT_POINTS) * TEXT_SCALE + Math.max(0, points - TEXT_POINTS) * ABOVE_TEXT) * scale
/** The room above or below a paragraph on such a page. */
export const compactRoom = (length: number, scale: number): number => length * 0.6 * scale

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
/** The text under the title of such a page, which does not say the title again. */
export const underTitle = (head: Pick<DocFileHead, 'title'>, blocks: readonly TreeBlock[]): readonly TreeBlock[] =>
  hasTitle(blocks) && blocks[0]!.type === 'heading' && flat(inlineText(blocks[0]!.inline)) === flat(head.title) ? blocks.slice(1) : blocks
/** How many levels its headings move, so that the highest are the first below the title. */
export const levelUnderTitle = (blocks: readonly TreeBlock[]): number => {
  const levels = headingsOfTree(blocks).map((h) => h.level)
  return levels.length === 0 ? 0 : 1 - Math.min(...levels)
}

const NARROW = { top: 1077, right: 1077, bottom: 964, left: 1077, header: 454, footer: 397, gutter: 0 } as const satisfies PageSetup['margins']

/** The paper that was asked for, with the margins of `page` where they are narrower. */
export function onePageOf(page: PageSetup, paper: DocFileHead['paper']): PageSetup {
  const { width, height } = paper === 'letter' ? LETTER : A4
  const margins = Object.fromEntries(Object.entries(NARROW).map(([side, most]) => [side, Math.min(page.margins[side as keyof typeof NARROW], most)])) as unknown as PageSetup['margins']
  return { width, height, margins }
}

/** The styles of a Word file in the type and with the room of such a page. */
export function compactStyles(xml: string, scale: number): string {
  return xml
    .replace(/(<w:szC?s? w:val=")(\d+)(")/g, (_, before: string, size: string, after: string) => `${before}${Math.max(12, Math.round(compactType(Number(size) / 2, scale) * 2))}${after}`)
    .replace(/(<w:spacing\b)([^>]*)/g, (_, tag: string, values: string) => `${tag}${values.replace(/( w:(?:before|after)=")(\d+)/g, (__: string, name: string, length: string) => `${name}${Math.round(compactRoom(Number(length), scale))}`)}`)
}
