/** Whether somebody has signed: ink over a line that asks for it. Whose signature it is, nobody says, and what a model reads there is thrown away. */
import type { Line } from './lines.ts'
import { type Box, dotsIn, heightOf, type Ink, type Shape, widthOf } from './shapes.ts'

const ASKS = /\b(signature|signed(?: by)?|sign here|autograph|unterschrift(?:en)?|unterzeichne(?:t|r|rin)|gezeichnet|signature du|firma|podpis|handtekening|assinatura)\b/i

export interface Signature {
  box: Box
  isThere: boolean
  certainty: number
}

export function signaturesIn(ink: Ink, shapes: readonly Shape[], lines: readonly Line[], size: number): Signature[] {
  const rules = shapes.filter((shape) => shape.dots > 0 && widthOf(shape) > 5 * size && (heightOf(shape) < size * 0.6 || isRule(ink, shape, size)))
  const found: Signature[] = []
  for (const line of lines) {
    if (!ASKS.test(line.text) || line.words.length > 6) continue
    const near = rules.filter((rule) => {
      const y = ruleAt(ink, rule)
      return rule.left < line.right + 3 * size && rule.right > line.left - size && y > line.top - 2.6 * size && y < line.bottom + 3.5 * size
    }).sort((a, b) => Math.abs(ruleAt(ink, a) - line.top) - Math.abs(ruleAt(ink, b) - line.top))[0]
    const y = near ? ruleAt(ink, near) : null
    // over the rule; without one, right of the words
    const box: Box = near && y !== null
      ? { left: Math.max(near.left, y > line.top && y < line.bottom + size * 0.4 ? line.right + size * 0.3 : near.left), right: near.right, top: y - 3.4 * size, bottom: y - size * 0.12 }
      : { left: line.right + size * 0.4, right: Math.min(ink.width, line.right + 16 * size), top: line.top - 1.6 * size, bottom: line.bottom + 0.6 * size }
    if (widthOf(box) < 2 * size) continue
    // print that stands there, such as the line before, is no signature
    const print = lines.filter((other) => other !== line && other.isPrint && other.bottom > box.top && other.top < box.bottom && other.right > box.left && other.left < box.right)
    const own = print.reduce((sum, other) => sum + dotsIn(ink.mask, ink.width, ink.height, { left: Math.max(box.left, other.left), right: Math.min(box.right, other.right), top: Math.max(box.top, other.top), bottom: Math.min(box.bottom, other.bottom) }), 0)
    const dots = dotsIn(ink.mask, ink.width, ink.height, box) - own
    const needed = size * size * 0.5
    found.push({ box, isThere: dots > needed, certainty: dots > needed * 2.5 || dots < needed * 0.3 ? 95 : 65 })
  }
  return found
}

/** A signature that touches its rule makes one shape with it: most of its columns have ink in the same few rows. */
function isRule({ mask, width }: Ink, shape: Shape, size: number): boolean {
  if (heightOf(shape) > 7 * size) return false
  return rowOf(mask, width, shape).share > 0.85
}
function rowOf(mask: Uint8Array, width: number, shape: Box): { y: number; share: number } {
  let [best, y] = [0, shape.top]
  for (let row = shape.top; row < shape.bottom; row++) {
    let count = 0
    // a rule that is not quite level goes through a few rows
    for (let x = shape.left; x < shape.right; x++) if (mask[row * width + x] === 1 || (row > shape.top && mask[(row - 1) * width + x] === 1) || (row + 1 < shape.bottom && mask[(row + 1) * width + x] === 1)) count++
    if (count > best) [best, y] = [count, row]
  }
  return { y, share: best / Math.max(1, widthOf(shape)) }
}
const ruleAt = ({ mask, width }: Ink, rule: Box): number => rowOf(mask, width, rule).y
