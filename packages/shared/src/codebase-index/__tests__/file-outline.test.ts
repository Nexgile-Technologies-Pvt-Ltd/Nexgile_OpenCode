import { describe, expect, test } from 'bun:test'
import { fileOutline } from '../file-outline.ts'

const lines = (...l: string[]) => l.join('\n')

describe('what an outline of a file holds', () => {
  test('the first comment without its licence, the names with their notes, addresses and texts', () => {
    const text = lines(
      '/*',
      ' * Copyright 2026 Example. All rights reserved.',
      ' */',
      '/** Customers send an order back here. */',
      '',
      "import { router } from './router.ts'",
      '',
      '/** Whether the days are over. */',
      'export function isTooLate(order) {',
      '  // the words "never shown to people" in a comment',
      "  if (order.days > 30) throw new Error('A return is possible for 30 days only.')",
      '}',
      "router.post('/orders/:id/returns', isTooLate)",
      'const style = "flex items-center gap-2 text-sm"',
      "const sql = 'select id from orders where late'",
    )
    expect(fileOutline('src/returns.ts', text, 1_000)).toBe(
      lines('Customers send an order back here.', 'names: isTooLate (Whether the days are over.)', 'addresses: /orders/:id/returns', 'texts: A return is possible for 30 days only.'),
    )
  })

  test('the texts of a page, also single words with a capital', () => {
    const out = fileOutline('src/Cart.tsx', lines('export function Cart() {', '  return <main className="p-4 m-2">', '    <h1>Your cart</h1>', '    <button>Remove</button>', '    <b>{total}</b>', '  </main>', '}'), 1_000)
    expect(out).toContain('names: Cart')
    expect(out).toContain('texts: Your cart; Remove')
  })

  test('comments and texts in other scripts', () => {
    const out = fileOutline('src/order.py', lines('# 注文の取り消し', 'def cancel(order):', '    raise ValueError("注文は発送後に取り消せません")'), 1_000)
    expect(out).toContain('注文の取り消し')
    expect(out).toContain('注文は発送後に取り消せません')
  })

  test('two slashes are code in a job of a mainframe', () => {
    expect(fileOutline('jcl/NIGHT.jcl', lines('//NIGHT    JOB (A),CLASS=A', '//* Sends the reminders of the day', '//STEP1    EXEC PGM=REMIND'), 1_000)).toContain('NIGHT.STEP1')
    expect(fileOutline('jcl/NIGHT.jcl', lines('//* Sends the reminders of the day', '//NIGHT    JOB (A),CLASS=A'), 1_000)).toStartWith('Sends the reminders of the day')
  })
})

describe('its room', () => {
  const large = Array.from({ length: 5_000 }, (_, i) => `/** What number ${i} is for. */\nexport function doSomething${i}() { say('A message of number ${i}.') }`).join('\n')

  test.each([200, 500, 1_200])('never more than %d characters, and names leave room for texts', max => {
    const out = fileOutline('src/large.ts', large, max)
    expect(out.length).toBeLessThanOrEqual(max)
    expect(out).toContain('names: doSomething0')
    expect(out).toContain('texts: A message of number 0.')
  })

  test('nothing for an empty file and for one without any words', () => {
    expect(fileOutline('src/a.ts', '', 500)).toBe('')
    expect(fileOutline('src/a.ts', '\n\n  \n', 500)).toBe('')
  })

  test('one line of a megabyte takes no time', () => {
    const start = performance.now()
    fileOutline('dist/app.js', `var a='${'x '.repeat(500_000)}'`, 1_000)
    fileOutline('src/a.html', `<p>${'<'.repeat(200_000)}`, 1_000)
    expect(performance.now() - start).toBeLessThan(500)
  })
})
