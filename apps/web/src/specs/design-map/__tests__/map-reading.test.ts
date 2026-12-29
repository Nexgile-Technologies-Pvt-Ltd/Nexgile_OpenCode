import { describe, expect, test } from 'bun:test'
import { namesOf, readableDesign, type ReadingWords } from '../map-reading'

const words: ReadingWords = { nameOf: namesOf([{ component: 'BasketsAndOrders', name: 'Baskets and orders' }, { component: null, name: 'Web shop' }]), sendsTo: (names) => `Sends to ${names.join(' and ')}` }
const read = (...lines: string[]) => readableDesign(lines.join('\n'), words)

describe('the text of a design, to read', () => {
  test('a block is an entry of a list, and the settings on top are gone', () => {
    const text = read('---', 'inclusion: manual', '---', '', '# Checkout', '', '```component', 'name: Orders', 'title: Orders of today', 'responsibility: Makes the order once.', 'depends_on:', '  - basketsandorders', '  - CardProvider', '```', '', '- A line of the text')
    expect(text).toBe(['# Checkout', '', '', '* **Orders of today**: Makes the order once. Sends to Baskets and orders and CardProvider', '', '', '- A line of the text'].join('\n'))
  })
  test('a system of others, and a block with nothing but a name', () => {
    expect(read('```integration', 'name: CardProvider', 'purpose: Outside our company', '```')).toContain('* **CardProvider**: Outside our company')
    expect(read('```component', 'name: BasketsAndOrders', '```').trim()).toBe('* **Baskets and orders**')
  })
  test('what a block says is text, not a sign of the document', () => {
    expect(read('```component', 'name: Orders', "title: 'Orders *new* [x](y)'", "responsibility: '<b># 1 `a`</b>'", '```').trim()).toBe('* **Orders \\*new\\* \\[x\\]\\(y\\)**: \\<b\\>\\# 1 \\`a\\`\\</b\\>')
  })
  test('what cannot be read, a data model, code and a line of dashes stay as they are', () => {
    for (const text of ['```component\nname: [\n```', '```component\ntitle: No name\n```', '```model\nname: Basket\nfields:\n  - name: id\n    type: uuid\n```', '````text\n```component\nname: Orders\n```\n````', 'Before\n\n---\n\nAfter\n\n---\n\nEnd', '# Only text', '']) expect(readableDesign(text, words)).toBe(text)
  })
  test('a reference to code is its path, and stays what it is in a piece of code', () => {
    expect(read('The code: #[[file:src/uLease.pas]] and #[[folder:src/app/[slug]]].')).toBe('The code: `src/uLease.pas` and `src/app/[slug]`.')
    expect(read('- #[[file:acme/api//src/orders.ts#L10-L20]]', '- #[[file:src/a.ts#L7]]', '- #[[folder:acme/api//]]')).toBe('- `src/orders.ts:10-20` (acme/api)\n- `src/a.ts:7`\n- `acme/api`')
    for (const text of ['Write `#[[file:src/a.ts]]` so', '```text\n#[[file:src/a.ts]]\n```', '~~~\n```\n#[[file:src/a.ts]]\n~~~', '#[[file:', '#[[picture:a.png]]']) expect(read(text)).toBe(text)
    expect(read('```text', 'x', '```', '#[[file:a.ts]]')).toBe('```text\nx\n```\n`a.ts`')
  })
  test('settings that never end are text; a block that never ends is read; Windows lines too', () => {
    expect(read('---', 'inclusion: manual', '', '# Checkout')).toContain('inclusion: manual')
    expect(read('Text', '', '```component', 'name: Orders')).toContain('* **Orders**')
    expect(readableDesign('---\r\ninclusion: manual\r\n---\r\n\r\n# Checkout\r\n', words)).toBe('# Checkout\n')
  })
})
