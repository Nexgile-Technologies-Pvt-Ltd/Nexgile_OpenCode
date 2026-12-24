/** RUL-1: the block of the live document that each line of its Markdown is, whatever signs the line was written with. */
import { describe, expect, test } from 'bun:test'
import { yjsAdapter } from '@nexgile/spec-editor'
import { rulesWithoutId } from '@nexgile/spec-model/feature-rule-ids'
import { textBlocks, unnumberedRules } from '../rule-ids.ts'

const live = (markdown: string) => yjsAdapter.fromMarkdown(markdown, 'feature')

/** The text of the block that each rule without an id is found in. */
function found(markdown: string): Array<string | null> {
  const doc = live(markdown)
  const { markdown: text, of } = textBlocks(doc, yjsAdapter, 'feature')
  const read = yjsAdapter.read(doc, 'feature')
  return rulesWithoutId(text).map((rule) => {
    const block = of(rule.line)
    return block ? read.resolve(block.pos).parent.textContent : null
  })
}

describe('textBlocks', () => {
  test('a rule is found whatever its signs were escaped with, so that it can be numbered and corrected', () => {
    // the writer escaped the two angles only; written anew, the brackets are escaped and the second angle is not
    const markdown = '## Requirements\n\n1. Any other type is an error "unsupported: [\\<type\\>]".\n1. "\\<type\\> limit reached" is said at the limit.\n1. A plain one.\n'
    expect(found(markdown)).toEqual(['Any other type is an error "unsupported: [<type>]".', '"<type> limit reached" is said at the limit.', 'A plain one.'])
    expect(unnumberedRules(live(markdown), yjsAdapter, 'feature').at).toHaveLength(3)
  })

  test('two lines with the same words are two blocks, and what stands between them is not mixed up', () => {
    const doc = live('## Requirements\n\n- The limit is 5.\n- See [\\<here\\>].\n- The limit is 5.\n')
    const { markdown, of } = textBlocks(doc, yjsAdapter, 'feature')
    const at = rulesWithoutId(markdown).map((r) => of(r.line)!.pos)
    expect(at).toHaveLength(3)
    expect(at).toEqual([...new Set(at)].sort((a, b) => a - b))
  })

  test('a line that is no block of text has none', () => {
    const { of } = textBlocks(live('## Requirements\n\n- One.\n'), yjsAdapter, 'feature')
    expect([of(1), of(99)]).toEqual([null, null])
  })
})
