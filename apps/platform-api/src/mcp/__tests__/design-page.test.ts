/** DGN-2: the lines that a page of the design names, and which of them do not open what the page says. */
import { describe, expect, test } from 'bun:test'
import { linesNamed, lineProblem } from '../tools/design-page.ts'

const FILE = ['import { db } from "./db"', '', '/** Takes an order. */', 'export async function placeOrder(cart) {', '  return db.insert(cart)', '}', '', 'const RETRY_AFTER_MS = 500', ''].join('\n')

describe('the lines that a page names', () => {
  test('with their repository and the name of the code before each', () => {
    expect(linesNamed('`placeOrder()` writes it #[[file:acme/shop//src/orders.ts#L4-L6]] and `Queue.publish` tells it #[[file:src/queue.ts#L9]].')).toEqual([
      { repository: 'acme/shop', path: 'src/orders.ts', from: 4, to: 6, name: 'placeOrder' },
      { repository: null, path: 'src/queue.ts', from: 9, to: 9, name: 'Queue.publish' },
    ])
  })
  test('a folder, a file without lines and prose name none', () => {
    expect(linesNamed('See #[[folder:src/]] and #[[file:src/a.ts]] and `src/a.ts`.')).toEqual([])
  })
  test('a name of the sentence before, or of another cell, belongs to another link', () => {
    const names = (text: string) => linesNamed(text).map((n) => n.name)
    expect(names('It calls `placeOrder`. It waits #[[file:src/a.ts#L1]]')).toEqual([null])
    expect(names('| `placeOrder` | waits #[[file:src/a.ts#L1]] |')).toEqual([null])
    expect(names('| `placeOrder` #[[file:src/a.ts#L1]] | `cancelOrder` #[[file:src/a.ts#L9]] |')).toEqual(['placeOrder', 'cancelOrder'])
    // a path and a command are no name of the code
    expect(names('`bun run start` #[[file:package.json#L3]]')).toEqual([null])
  })
})

describe('what is wrong with one', () => {
  const at = (from: number, to: number, name: string | null) => lineProblem({ path: 'src/orders.ts', from, to, name }, FILE)

  test('nothing, when the name stands there or next to it', () => {
    expect([at(4, 6, 'placeOrder'), at(3, 3, 'placeOrder'), at(7, 7, 'placeOrder'), at(8, 8, 'RETRY_AFTER_MS'), at(4, 4, null)]).toEqual([null, null, null, null, null])
  })
  test('a line behind the end; the line break at the end of a file is no line', () => {
    expect(at(4, 8, null)).toBeNull()
    expect(at(9, 9, null)).toBe('`src/orders.ts` has 8 lines, so there is no line 9')
    expect(at(2, 90, 'placeOrder')).toContain('no line 90')
  })
  test('a name that stands elsewhere, with where', () => {
    expect(at(8, 8, 'placeOrder')).toBe('`placeOrder` is not at src/orders.ts#L8 but at line 4')
    expect(at(1, 2, 'Orders.placeOrder')).toBeNull()
    expect(at(1, 1, 'config.RETRY_AFTER_MS')).toBe('`config.RETRY_AFTER_MS` is not at src/orders.ts#L1 but at line 8')
  })
  test('what the file does not have cannot be told, and a short word is no proof', () => {
    expect(at(8, 8, 'cancelOrder')).toBeNull()
    expect(at(8, 8, 'db')).toBeNull()
    // a part of a longer name is not the name
    expect(at(1, 1, 'place')).toBeNull()
  })
  test('signs of a name are no pattern', () => {
    expect(lineProblem({ path: 'a.js', from: 1, to: 1, name: '$store' }, `${'\n'.repeat(9)}const $store = 1\n`)).toContain('but at line 10')
  })
})
