import { describe, expect, it } from 'bun:test'
import { changedLines, partsOf } from '../src/screen/diff'
import { markdown, shares } from '../src/screen/markdown'
import { lineWidth, plain } from '../src/screen/text'

const lines = (source: string, cells = 40) => markdown(source, cells).map(plain)

describe('an answer of the agent', () => {
  it('stands as text: no signs of the markup, what it means as a style', () => {
    const [first] = markdown('The **voucher** takes `10` off, _not_ 10 %.', 60)
    expect(plain(first!)).toBe('The voucher takes 10 off, not 10 %.')
    expect(first!.find((piece) => piece.text === 'voucher')?.style?.bold).toBe(true)
    expect(lines('# Notes\n\n1. one\n2. two\n   - deep\n\n> said\n\n---')).toEqual(['Notes', '', '1. one', '2. two', '   ◦ deep', '', '│ said', '', '─'.repeat(40)])
    expect(lines('- [x] done\n- [ ] open')).toEqual(['✓ done', '○ open'])
  })

  it('names where a link leads, and a file only once', () => {
    expect(lines('See [the guide](https://example.test/g).', 80)).toEqual(['See the guide (https://example.test/g).'])
    expect(lines('See [src/cart.ts:12](/work/shop/src/cart.ts) and https://example.test.', 80)).toEqual(['See src/cart.ts:12 and https://example.test.'])
    // A name that hides another address is not trusted
    expect(lines('[https://bank.test](https://evil.test)', 80)).toEqual(['https://bank.test (https://evil.test)'])
  })

  it('keeps tables readable at every width', () => {
    const table = '| Test | Result | Reason |\n|---|:-:|---|\n| voucher with tax | red | it takes the number and not the part of the sum |\n| basket | green | |'
    for (const cells of [20, 30, 60, 120]) for (const line of markdown(table, cells)) expect(lineWidth(line)).toBeLessThanOrEqual(cells)
    expect(lines(table, 120)[1]).toMatch(/^─+─┼─+─┼─+$/)
    expect(shares([10, 50, 5], 40)).toEqual([10, 25, 5])
    expect(shares([10, 50, 50], 12)).toBeNull()
  })

  it('stays inside any width, whatever the model writes, and obeys no sequence in it', () => {
    const odd = '\x1b[2J# مرحبا 👨‍👩‍👧‍👦\n\n```ts\nconst long = "' + 'x'.repeat(200) + '"\n```\n\n<!-- hidden --><b>bold</b>\n\n* 漢字漢字漢字漢字漢字漢字\n\n[open\n\n```\nnever closed'
    for (const cells of [12, 20, 60]) for (const line of markdown(odd, cells)) { expect(lineWidth(line)).toBeLessThanOrEqual(cells); expect(plain(line)).not.toContain('\x1b') }
    expect(lines('')).toEqual([])
  })
})

describe('what an edit changed', () => {
  const file = 'export function total(cart) {\n  const net = sum(cart.items)\n  const tax = (net - off) * RATE\n  return net - off + tax\n}\n'

  it('shows whole lines with the numbers of the file, though the edit names a part', () => {
    const parts = partsOf({ old_string: 'net * RATE', new_string: '(net - off) * RATE' }, file)
    expect(changedLines(parts, 60, 20).map(plain)).toEqual(['3 -   const tax = net * RATE', '3 +   const tax = (net - off) * RATE'])
  })

  it('knows the forms that the tools have: several edits, a whole file, a file that went on changing', () => {
    expect(partsOf({ edits: [{ oldText: 'a', newText: 'net' }, { oldText: 'b', newText: 'gone' }] }, file).map((part) => part.startsAt)).toEqual([2, null])
    expect(changedLines(partsOf({ content: 'one\ntwo\n' }, null), 60, 20).map(plain)).toEqual(['1 + one', '2 + two'])
    expect(partsOf({}, file)).toEqual([])
    expect(partsOf(undefined, file)).toEqual([])
  })

  it('says how many lines are left out', () => {
    const content = Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n')
    const shown = changedLines(partsOf({ content }, null), 60, 12).map(plain)
    expect(shown).toHaveLength(13)
    expect(shown.at(-1)).toBe('… 488 more lines')
  })
})
