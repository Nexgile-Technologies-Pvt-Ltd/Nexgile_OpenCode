/** Places of a long document by their block: the same answers as ProseMirror's own, at every position. */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { placeAnchors } from '../../sources/source-marks'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { serializedDoc } from '../../checks/serialized'
import { numbersOfPlaces } from '../../connections/place-numbers'
import { beforeOf, topBlocks } from '../top-blocks'

const docOf = (markdown: string, kind: SpecDocumentKind = 'requirements') => specSchema(kind).nodeFromJSON(parseSpecMarkdown(markdown, kind).doc)

const EVERY_KIND = `# Requirements: Basket

Words with **weight** and a [link](https://example.test).

---

> A quote
> of two lines

| Item | Price |
| --- | --- |
| Pen | 2 |

\`\`\`ts
const a = 1
\`\`\`

- One
  - Two
    1. Three

### Requirement 1: Keep

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep every item.
   - with its number
2. WHEN a basket is old THE SYSTEM SHALL empty it.
`

describe('places by their block', () => {
  for (const [name, doc] of [['a text of every kind', docOf(EVERY_KIND)], ['tasks', docOf('# Tasks\n\n- [ ] 1. First\n  - more\n  - _Requirements: 1.1_\n- [x] 2. Second\n', 'tasks')], ['an empty text', docOf('')]] as const) {
    test(`${name}: resolve, nodeAt and before are ProseMirror's at every position`, () => {
      const blocks = topBlocks(doc)
      for (let pos = 0; pos <= doc.content.size; pos++) {
        const plain = doc.resolve(pos)
        const place = blocks.resolve(pos)
        const levels = place.offset === 0 ? 0 : 1
        expect(place.at.pos + place.offset).toBe(pos)
        expect(place.at.depth + levels).toBe(plain.depth)
        expect(place.at.parent).toBe(plain.parent)
        expect(place.at.nodeAfter?.toJSON() ?? null).toEqual(plain.nodeAfter?.toJSON() ?? null)
        for (let depth = 0; depth <= place.at.depth; depth++) if (depth + levels > 0) expect(beforeOf(place, depth)).toBe(plain.before(depth + levels))
        expect(blocks.nodeAt(pos)).toBe(doc.nodeAt(pos))
      }
      expect(blocks.nodeAt(doc.content.size + 5)).toBeNull()
      expect(blocks.nodeAt(-1)).toBeNull()
    })
  }

  test('a very long text: its places and their numbers are found in one walk, not in one walk for each', () => {
    const doc = docOf(`# Requirements: Large\n\n## Requirements\n\n${Array.from({ length: 2_000 }, (_, i) => `### Requirement ${i + 1}: Item ${i + 1}\n\n#### Acceptance Criteria\n\n1. WHEN item ${i + 1} is saved THE SYSTEM SHALL keep it\n2. IF item ${i + 1} cannot be saved THEN THE SYSTEM SHALL say so`).join('\n\n')}\n`)
    const serialized = serializedDoc(doc)
    let walks = 0
    // how ProseMirror looks for the block of a position: one after the other from the first
    const content = doc.content as unknown as { findIndex(pos: number): unknown }
    const own = content.findIndex.bind(content)
    content.findIndex = (pos) => {
      walks++
      return own(pos)
    }
    try {
      const placed = placeAnchors(sourceAnchorsOf(serialized.markdown, 'requirements'), { doc, ...serialized })
      expect(placed.filter((place) => place.anchor.kind === 'criterion')).toHaveLength(4_000)
      const numbers = numbersOfPlaces(doc, placed)
      expect(numbers).toHaveLength(4_000)
      expect(numbers.at(-1)).toMatchObject({ number: '2000.2', isWritten: false })
      expect(doc.nodeAt(numbers.at(-1)!.pos)!.textContent).toBe('IF item 2000 cannot be saved THEN THE SYSTEM SHALL say so')
      // the last line above looks once
      expect(walks).toBe(1)
    } finally {
      content.findIndex = own
    }
  })
})
