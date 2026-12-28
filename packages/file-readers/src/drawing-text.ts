/**
 * The pages of a drawing (Visio, draw.io) as Markdown (DRD-8), one section a page: the words of its shapes as a list in
 * the order a person reads them, what stands in a lane or a group below it, and then where the arrows lead (`flow.ts`).
 */
import { flowMarkdown, type Flow } from './flow.ts'
import { inReadingOrder, type Box } from './pptx-order.ts'

export interface DrawnShape {
  /** On one line; '' for a shape without words, which is a mere holder of what stands in it. */
  words: string
  /** In inches from the page's upper left corner. */
  box: Box | null
  inside: DrawnShape[]
}
export interface DrawnPage {
  name: string
  shapes: DrawnShape[]
  flow: Flow
}

const LEVELS_MAX = 8

function listed(shapes: DrawnShape[], level: number): string[] {
  const shown = shapes.flatMap(function holding(shape): DrawnShape[] {
    return shape.words === '' ? shape.inside.flatMap(holding) : [shape]
  })
  // `inReadingOrder` counts in the units of Office
  const placed = shown.flatMap((shape) => (shape.box ? [{ shape, box: inUnits(shape.box) }] : []))
  const ordered = [...inReadingOrder(placed).map(({ shape }) => shape), ...shown.filter((shape) => !shape.box)]
  return ordered.flatMap((shape) => [`${'    '.repeat(level)}*   ${shape.words}`, ...listed(shape.inside, Math.min(LEVELS_MAX, level + 1))])
}

const inUnits = (box: Box): Box => ({ x: box.x * 914_400, y: box.y * 914_400, width: box.width * 914_400, height: box.height * 914_400 })

/** The words of shapes as a list, those in a shape below it. */
export const drawnList = (shapes: DrawnShape[]): string => listed(shapes, 0).join('\n')

/** The remarks of a page, such as its comments, stand at its end. */
export function drawingMarkdown(pages: ReadonlyArray<{ page: DrawnPage; remarks?: readonly string[] }>): string {
  return pages
    .map(({ page: { name, shapes, flow }, remarks = [] }, i) => [`## ${name || `Page ${i + 1}`}`, drawnList(shapes), flowMarkdown('Arrows on this page:', flow), ...remarks].filter((part) => part !== '').join('\n\n'))
    .join('\n\n')
}
