import { beforeEach, describe, expect, it } from 'bun:test'
import { outlines } from '../outlines.ts'

const text = (n: number) => `# Page\n\n## Requirements\n\n- REQ-PAG-001: Rule ${n} holds.\n`

describe('the parts that are kept of a project', () => {
  beforeEach(() => outlines.forget())

  it('are those of the texts that its documents have now', () => {
    outlines.add('feature', 'a1', text(1))
    outlines.add('feature', 'b1', text(2))
    outlines.remember('shop', new Map([['a', 'feature:a1'], ['b', 'feature:b1']]))
    outlines.add('feature', 'a2', text(3))
    outlines.remember('shop', new Map([['a', 'feature:a2'], ['b', 'feature:b1']]))
    expect(outlines.get('feature', 'a1')).toBeUndefined()
    expect([outlines.get('feature', 'a2'), outlines.get('feature', 'b1')].map((parts) => parts !== undefined)).toEqual([true, true])
  })

  it('stay for a document that this reader does not see, and for one of another project', () => {
    outlines.add('feature', 'a1', text(1))
    outlines.add('feature', 'b1', text(2))
    outlines.remember('shop', new Map([['a', 'feature:a1'], ['b', 'feature:b1']]))
    // a guest sees one of the two
    outlines.remember('shop', new Map([['b', 'feature:b1']]))
    outlines.remember('garden', new Map([['c', 'feature:c1']]))
    expect(outlines.get('feature', 'a1')).toBeDefined()
    expect(outlines.get('feature', 'b1')).toBeDefined()
    expect([outlines.knows('garden'), outlines.knows('field')]).toEqual([true, false])
  })
})
