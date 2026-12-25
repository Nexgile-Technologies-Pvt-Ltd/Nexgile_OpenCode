/** "Show in the design" (DSI-2): a check quotes the design's Markdown, and the page has the words without it. */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { passageRange } from '../passage'

const MARKDOWN = `# Moving the data

Amounts are kept as **DECIMAL(10,2)**, see [the table](#mapping).

- The old system stays \`read only\` for 14 days.

## Mapping

| Old field | New field | Type | Rule |
| --- | --- | --- | --- |
| \`oms_order.total_amount\` | \`oms_order.total_amount\` | decimal → decimal | 原样迁移 |
| \`oms_order.pay_amount\` | \`oms_order.pay_amount\` | decimal → decimal | 原样迁移 |
`

const doc = specSchema('design').nodeFromJSON(parseSpecMarkdown(MARKDOWN, 'design').doc)
const shown = (passage: string) => {
  const range = passageRange(doc, passage)
  return range && doc.textBetween(range.from, range.to, '\n')
}

describe('where a quoted passage stands in the design', () => {
  test('words with their Markdown marks, and a list item with its bullet', () => {
    expect(shown('Amounts are kept as **DECIMAL(10,2)**, see [the table](#mapping).')).toBe('Amounts are kept as DECIMAL(10,2), see the table.')
    expect(shown('- The old system stays `read only` for 14 days.')).toBe('The old system stays read only for 14 days.')
  })

  test('a row of a table, with and without the pipes at its edges, and two rows', () => {
    const cells = 'oms_order.total_amount\noms_order.total_amount\ndecimal → decimal\n原样迁移'
    expect(shown('oms_order.total_amount | oms_order.total_amount | decimal → decimal | 原样迁移')).toBe(cells)
    expect(shown('| `oms_order.total_amount` | `oms_order.total_amount` | decimal → decimal | 原样迁移 |')).toBe(cells)
    expect(shown('| `oms_order.total_amount` | `oms_order.total_amount` | decimal → decimal | 原样迁移 |\n| `oms_order.pay_amount` | `oms_order.pay_amount` | decimal → decimal | 原样迁移 |')).toBe(
      `${cells}\noms_order.pay_amount\noms_order.pay_amount\ndecimal → decimal\n原样迁移`,
    )
  })

  test('words that are gone, or there twice, lead nowhere', () => {
    expect(shown('Amounts are kept in cents.')).toBeNull()
    expect(shown('decimal → decimal')).toBeNull()
    expect(shown('| a | b |')).toBeNull()
  })
})
