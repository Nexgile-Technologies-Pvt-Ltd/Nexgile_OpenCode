/** RPO-15 step 2: who changed the lines of a file that a base and its fork both changed (changers.ts). */
import { describe, expect, test } from 'bun:test'
import { differencesWith } from '../../feature-rechecks/differences.ts'
import { causeOfLines, changersOf } from '../changers.ts'

const WAS = `import { db } from './db'

export function refund(order, amount, clerk) {
  if (amount > order.total) {
    throw new Error('A refund is never more than the order')
  }
  if (amount > 500 && !clerk.isManager) {
    return { state: 'waits' }
  }
  return db.save({ order, amount })
}

export function deadline(order) {
  const days = 14
  return order.day + days
}`
/** Another way to write the same: a brace on a line of its own, four spaces, double quotes, semicolons. */
const formatted = (text: string) => text.replace(/^( +)/gm, '$1$1').replaceAll("'", '"').replace(/([)\w"])$/gm, '$1;').replace(/ \{$/gm, '\n{')

/** The lines that differ, each with who changed it: `base - text` for a line of the base. */
function told(base: string, fork: string, was = WAS, paths = { was: 'src/refund.ts', base: 'src/refund.ts', fork: 'src/refund.ts' }): string[] {
  const pair = { previousPath: paths.base, path: paths.fork, before: base.split('\n'), after: fork.split('\n') }
  const { hunks } = differencesWith([pair]).changed[0]!.difference
  const changers = changersOf(pair, { path: paths.was, lines: was.split('\n') }, hunks)
  return hunks.flatMap((h, i) => h.lines.flatMap((line, j) => (line[0] === ' ' ? [] : [`${changers[i]![j] ?? 'nobody'} ${line[0]} ${line.slice(1).trim()}`])))
}

describe('changersOf', () => {
  test('a fork that only formats its files anew has changed no line of what the base went on with', () => {
    const base = WAS.replace('> 500', '> 300').replace("  return db.save", "  if (order.isBlocked) throw new Error('No refund for a blocked customer')\n  return db.save")
    expect(told(base, formatted(WAS))).toEqual([
      'base - if (amount > 300 && !clerk.isManager) {',
      'base + if (amount > 500 && !clerk.isManager)',
      "base - if (order.isBlocked) throw new Error('No refund for a blocked customer')",
    ])
  })

  test('the other way round: a base that was formatted anew has changed nothing of what the fork did', () => {
    const fork = WAS.replace('> 500', '> 200').replace("    throw new Error('A refund is never more than the order')\n", '')
    expect(told(formatted(WAS), fork)).toEqual([
      'nobody - export function refund(order, amount, clerk)',
      'nobody - if (amount > order.total)',
      'fork - throw new Error("A refund is never more than the order");',
      'nobody + export function refund(order, amount, clerk) {',
      'nobody + if (amount > order.total) {',
      'fork - if (amount > 500 && !clerk.isManager)',
      'fork + if (amount > 200 && !clerk.isManager) {',
    ])
  })

  test('each side its own lines, and a line that both changed is changed by both', () => {
    expect(told(WAS.replace('= 14', '= 30'), WAS.replace('> 500', '> 200')).sort()).toEqual([
      'base + const days = 14',
      'base - const days = 30',
      'fork + if (amount > 200 && !clerk.isManager) {',
      'fork - if (amount > 500 && !clerk.isManager) {',
    ])
    expect(told(WAS.replace('= 14', '= 30'), WAS.replace('= 14', '= 7'))).toEqual(['base - const days = 30', 'fork + const days = 7'])
  })

  test('what both changed in the same way is no difference, and does not hide who changed the line beside it', () => {
    const both = WAS.replace('= 14', '= 30')
    expect(told(both.replace('order.day + days', 'order.day + days + 1'), both)).toEqual(['base - return order.day + days + 1', 'base + return order.day + days'])
  })

  test('a block that is put in beside one that ends in the same way is all of one side', () => {
    const block = (name: string, days: number) => `\nexport function ${name}(order) {\n  if (order.isOld) {\n    return null\n  }\n  return order.day + ${days}\n}`
    const was = `${WAS}\n${block('first', 1)}\n${block('last', 9)}`
    for (const more of [block('second', 2), block('first', 1), `${block('second', 2)}\n${block('third', 2)}`]) {
      const longer = was.replace(`\n${block('last', 9)}`, `\n${more}\n${block('last', 9)}`)
      expect(new Set(told(longer, was, was).map((l) => l.split(' ')[0]))).toEqual(new Set(['base']))
      expect(new Set(told(was, longer, was).map((l) => l.split(' ')[0]))).toEqual(new Set(['fork']))
    }
  })

  test('a copied block that the two comparisons find in different lines is still its own side\'s', () => {
    // found by changing real files at random: the shortest way from one to the other takes other lines of two equal blocks
    const LINES: Record<string, string> = { '}': '}', r: 'return LIMIT', s: 'export function save(order) {', c: 'check(order)', f: 'function check(order) {', i: 'if (!order.isOpen) {', t: "throw new Error('This order is closed')", x: 'audit(order)' }
    const file = (letters: string) => [...letters].map((l) => LINES[l]!).join('\n')
    const [head, end] = ['}r}sc}fit}}}', `c}}}c${'}'.repeat(21)}`]
    const base = file(`${head}${end}}}`)
    const fork = file(`x${head}fit}}}${end}`)
    expect(told(base, fork, file(`${head}${end}`)).filter((l) => l.startsWith('base'))).toEqual([])
  })

  test('the file had another path before, and another one on each side', () => {
    expect(told(WAS.replace('= 14', '= 30'), WAS, WAS, { was: 'lib/refund.js', base: 'src/refund.ts', fork: 'app/money/refund.tsx' })).toEqual(['base - const days = 30', 'base + const days = 14'])
  })
})

test('causeOfLines: one side, both, or nobody', () => {
  expect([causeOfLines(['base', null, 'base']), causeOfLines(['fork']), causeOfLines(['fork', null, 'base']), causeOfLines([null]), causeOfLines([])]).toEqual(['base', 'fork', 'both', null, null])
})
