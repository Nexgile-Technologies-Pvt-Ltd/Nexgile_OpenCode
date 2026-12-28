/** LIV-5: a decision undone as a whole: its suggestions wait again as they did, marks and all, and nobody's later work is lost. */
import { describe, expect, test } from 'bun:test'
import type * as Y from 'yjs'
import { proposeBlocksChange } from '../block-changes.ts'
import { yjsAdapter as A, type SpecAnchor } from '../collab/adapter.ts'
import { parseSpecMarkdown } from '../codec.ts'
import { reopen, reopenPlaces, storedUndo, type ReopenPlace, type StoredUndoPlace } from '../decision-undo.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { newLinesPlace } from '../new-lines.ts'
import { decideSuggestion, overtakenBy, proposeSuggestion, suggestionsIn, type SuggestionDecision } from '../suggestions.ts'

const REQUIREMENTS = `# Requirements Document

## Introduction

The shop keeps **one basket** for each customer.

## Requirements

### Requirement 1: One basket after sign-in

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep every item
2. WHEN an item is in both baskets THE SYSTEM SHALL add the numbers
3. WHEN the baskets are merged THE SYSTEM SHALL show the merged one

### Requirement 2: Prices after the merge

#### Acceptance Criteria

1. WHEN a price has changed THE SYSTEM SHALL say so beside the item
2. THE SYSTEM SHALL check the prices fast enough

| Name | Value |
|---|---|
| retries | 3 |
| timeout | 10 |

Nothing else belongs to it.
`
const KIND: SpecDocumentKind = 'requirements'

interface Change {
  kind: 'insert' | 'replace' | 'delete'
  exact: string
  text?: string
}
interface Kept {
  stored: StoredUndoPlace
  ids: string[]
  anchor: SpecAnchor
}

function propose(doc: Y.Doc, id: string, change: Change): void {
  const found = A.findQuote(doc, KIND, { exact: change.exact, prefix: '', suffix: '' })
  if (found.count !== 1) throw new Error(`"${change.exact}" occurs ${found.count} times`)
  const range = { from: found.from!, to: found.to! }
  A.edit(doc, KIND, (tr) => {
    const place = change.kind === 'delete' ? 'inline' : newLinesPlace(tr.doc, { kind: change.kind, ...range, text: change.text! })
    if (place === 'inline') return proposeSuggestion(tr, { id, kind: change.kind, ...range, ...(change.text === undefined ? {} : { text: change.text }), markdown: true })
    if ('refused' in place) throw new Error(JSON.stringify(place))
    if ('lines' in place) {
      for (const line of [...place.lines].reverse()) proposeSuggestion(tr, { id, kind: 'replace', ...line, markdown: true })
      return
    }
    const blocks = (parseSpecMarkdown(place.markdown, KIND).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json))
    proposeBlocksChange(tr, { id, from: place.from, to: place.to, blocks })
  }, 'test')
}

/** Decides `ids` in one change, and answers what it takes to undo that. */
function decide(doc: Y.Doc, ids: string[], decision: SuggestionDecision): Kept[] | null {
  let places: ReopenPlace[] | null = null
  A.edit(doc, KIND, (tr) => {
    const taken = decision === 'accept' ? overtakenBy(suggestionsIn(tr.doc), new Set(ids)) : []
    for (const id of taken) decideSuggestion(tr, id, 'reject')
    for (const id of ids) decideSuggestion(tr, id, decision)
    places = reopenPlaces(tr, [...ids, ...taken])
  }, 'test')
  const now = A.read(doc, KIND)
  return (places as ReopenPlace[] | null)?.map((place) => ({ stored: storedUndo(now, place), ids: place.ids, anchor: A.anchorAt(doc, KIND, place.from, place.to) })) ?? null
}

/** Undoes it as a request does that has only what was stored; the ids that wait again. */
function undo(doc: Y.Doc, given: Kept[] | null): string[] {
  const kept = JSON.parse(JSON.stringify(given ?? [])) as Kept[]
  const at = A.resolveAnchors(doc, KIND, kept.map(({ anchor }) => ({ ...anchor, quote: { exact: '', prefix: '', suffix: '' } })))
  let back = new Set<string>()
  A.edit(doc, KIND, (tr) => {
    back = reopen(tr, kept.map((place, i) => ({ ...place, at: at[i]! })))
  }, 'test')
  return [...back].sort()
}

/** The document without the order of the marks of one place, which says nothing. */
const plain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(plain)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, of]) => [key, key === 'marks' ? (of as unknown[]).map((mark) => JSON.stringify(mark)).sort() : plain(of)]))
}
const isSame = (a: ReturnType<typeof A.read>, b: ReturnType<typeof A.read>): boolean => a.eq(b) || JSON.stringify(plain(a.toJSON())) === JSON.stringify(plain(b.toJSON()))

const typed = (doc: Y.Doc, exact: string, text: string, side: 'before' | 'after' = 'after') => {
  const found = A.findQuote(doc, KIND, { exact, prefix: '', suffix: '' })
  if (found.count !== 1) throw new Error(`"${exact}" occurs ${found.count} times`)
  A.edit(doc, KIND, (tr) => tr.insertText(text, side === 'after' ? found.to! : found.from!), 'test')
}

const CHANGES: Record<string, Change> = {
  'other words': { kind: 'replace', exact: 'fast enough', text: 'within 2 seconds' },
  'words that begin and end alike': { kind: 'replace', exact: 'add the numbers', text: 'add nothing to the numbers' },
  'words with formatting': { kind: 'replace', exact: 'one basket', text: 'one `basket` and *no other*' },
  'words that go': { kind: 'delete', exact: ' beside the item' },
  'a criterion in the middle that goes': { kind: 'delete', exact: 'WHEN an item is in both baskets THE SYSTEM SHALL add the numbers' },
  'the first criterion, whose list begins with 2 then': { kind: 'delete', exact: 'WHEN a customer signs in THE SYSTEM SHALL keep every item' },
  'the last criterion of a list': { kind: 'delete', exact: 'THE SYSTEM SHALL check the prices fast enough' },
  'a heading that goes': { kind: 'delete', exact: 'Requirement 2: Prices after the merge' },
  'the last paragraph': { kind: 'delete', exact: 'Nothing else belongs to it.' },
  'a further criterion': { kind: 'insert', exact: 'THE SYSTEM SHALL check the prices fast enough', text: '\n3. WHEN the check fails THE SYSTEM SHALL keep the old price' },
  'a further paragraph': { kind: 'insert', exact: 'Nothing else belongs to it.', text: '\n\nWish lists stay as they are.' },
  'words after a criterion': { kind: 'insert', exact: 'keep every item', text: ' of both baskets' },
  'two criteria at once': {
    kind: 'replace',
    exact: 'WHEN an item is in both baskets THE SYSTEM SHALL add the numbers\nWHEN the baskets are merged THE SYSTEM SHALL show the merged one',
    text: '2. WHEN an item is in both baskets THE SYSTEM SHALL keep the higher number\n3. WHEN the baskets are merged THE SYSTEM SHALL say so',
  },
  'a further row': { kind: 'insert', exact: 'timeout\n10', text: '\n| wait | 5 |' },
  'a value in a table': { kind: 'replace', exact: 'retries\n3', text: 'retries | 4' },
}

describe('one suggestion', () => {
  for (const decision of ['accept', 'reject'] as const) {
    for (const [name, change] of Object.entries(CHANGES)) {
      test(`${name}: ${decision}ed and undone, it waits as it did`, () => {
        const doc = A.fromMarkdown(REQUIREMENTS, KIND)
        const text = A.toMarkdown(doc, KIND)
        propose(doc, 's', change)
        const nodes = A.read(doc, KIND)
        const kept = decide(doc, ['s'], decision)
        expect(suggestionsIn(A.read(doc, KIND)).size).toBe(0)
        expect(undo(doc, kept)).toEqual(['s'])
        expect(A.read(doc, KIND).eq(nodes)).toBe(true)
        expect(A.toMarkdown(doc, KIND)).toBe(text)
        // once only
        expect(undo(doc, kept)).toEqual([])
        expect(A.read(doc, KIND).eq(nodes)).toBe(true)
        // and it can be decided again
        decide(doc, ['s'], 'accept')
        expect(suggestionsIn(A.read(doc, KIND)).size).toBe(0)
        expect(A.toMarkdown(doc, KIND)).not.toBe(text)
      })
    }
  }

  test('what others wrote meanwhile stays, also in the same line', () => {
    for (const decision of ['accept', 'reject'] as const) {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      propose(doc, 's', CHANGES['other words']!)
      const kept = decide(doc, ['s'], decision)
      typed(doc, 'THE SYSTEM SHALL check the prices', ' and the stock')
      typed(doc, 'The shop', 'Our plan: ', 'before')
      expect(undo(doc, kept)).toEqual(['s'])
      const now = A.toMarkdown(doc, KIND)
      expect(now).toContain('2. THE SYSTEM SHALL check the prices and the stock fast enough\n')
      expect(now).toContain('Our plan: The shop keeps')
      const s = suggestionsIn(A.read(doc, KIND)).get('s')!
      expect([s.deleted, s.inserted]).toEqual(['fast enough', 'within 2 seconds'])
    }
  })

  test('words that somebody changed since are not written over', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, 's', CHANGES['other words']!)
    const kept = decide(doc, ['s'], 'accept')
    typed(doc, 'within 2', '0')
    const now = A.read(doc, KIND)
    expect(undo(doc, kept)).toEqual([])
    expect(A.read(doc, KIND).eq(now)).toBe(true)
  })

  test('one that took others for the same text along brings them back as well', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, 'a', CHANGES['other words']!)
    propose(doc, 'b', { kind: 'replace', exact: 'fast enough', text: 'at once' })
    const nodes = A.read(doc, KIND)
    const kept = decide(doc, ['b'], 'accept')
    expect(suggestionsIn(A.read(doc, KIND)).size).toBe(0)
    expect(undo(doc, kept)).toEqual(['a', 'b'])
    expect(A.read(doc, KIND).eq(nodes)).toBe(true)
  })
})

describe('many at once', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const world = () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, 'd', CHANGES['a further criterion']!)
    propose(doc, 'e', CHANGES['the first criterion, whose list begins with 2 then']!)
    propose(doc, 'f', { kind: 'delete', exact: 'WHEN the baskets are merged THE SYSTEM SHALL show the merged one' })
    propose(doc, 'a', CHANGES['other words']!)
    propose(doc, 'b', CHANGES['words that begin and end alike']!)
    propose(doc, 'c', { kind: 'replace', exact: 'check the prices', text: 'compare all prices' })
    return doc
  }

  for (const decision of ['accept', 'reject'] as const) {
    test(`all ${decision}ed: they wait again together`, () => {
      const doc = world()
      const nodes = A.read(doc, KIND)
      expect(undo(doc, decide(doc, ids, decision))).toEqual(ids)
      expect(A.read(doc, KIND).eq(nodes)).toBe(true)
    })
  }

  test('one after the other, and back again from the last one', () => {
    const doc = world()
    const steps: Array<{ nodes: ReturnType<typeof A.read>; kept: Kept[] | null; id: string }> = []
    ids.forEach((id, i) => {
      const nodes = A.read(doc, KIND)
      steps.push({ nodes, id, kept: decide(doc, [id], i % 2 ? 'reject' : 'accept') })
    })
    for (const { nodes, kept, id } of steps.reverse()) {
      expect(undo(doc, kept)).toEqual([id])
      expect(A.read(doc, KIND).eq(nodes)).toBe(true)
    }
  })

  test('where somebody changed a line since, its suggestions stay decided and the others wait again', () => {
    const doc = world()
    const kept = decide(doc, ids, 'accept')
    typed(doc, 'within 2', '0')
    expect(undo(doc, kept)).toEqual(['b', 'd', 'e', 'f'])
    const left = suggestionsIn(A.read(doc, KIND))
    expect([...left.keys()].sort()).toEqual(['b', 'd', 'e', 'f'])
    expect(A.toMarkdown(doc, KIND)).toContain('compare all prices within 20 seconds')
  })

  test('a hundred and twenty in a long document', () => {
    const lines = Array.from({ length: 120 }, (_, i) => `${i + 1}. THE SYSTEM SHALL keep rule number ${i + 1} of the shop`)
    const doc = A.fromMarkdown(`# Requirements Document\n\n### Requirement 1: Rules\n\n#### Acceptance Criteria\n\n${lines.join('\n')}\n`, KIND)
    const all = lines.map((_, i) => `n${i + 1}`)
    A.edit(doc, KIND, (tr) => {
      // from the end, so that the positions before stay right
      const at: Array<{ from: number; to: number }> = []
      tr.doc.descendants((node, pos) => {
        if (node.isText && node.text!.startsWith('THE SYSTEM')) at.push({ from: pos + 'THE SYSTEM SHALL '.length, to: pos + 'THE SYSTEM SHALL keep'.length })
      })
      at.map((range, i) => ({ ...range, id: all[i]! })).reverse().forEach(({ id, from, to }) => proposeSuggestion(tr, { id, kind: 'replace', from, to, text: 'follow' }))
    }, 'test')
    const nodes = A.read(doc, KIND)
    expect(suggestionsIn(nodes).size).toBe(120)
    const kept = decide(doc, all, 'accept')
    expect(kept).toHaveLength(120)
    expect(undo(doc, kept)).toHaveLength(120)
    expect(A.read(doc, KIND).eq(nodes)).toBe(true)
  })
})

describe('at random', () => {
  const SEEDS = 300
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }

  test('300 documents, decided in up to 4 steps and undone from the last one: they are what they were', () => {
    let refused = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const next = random(seed)
      const pick = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      let waiting: string[] = []
      for (let i = 0; i < 1 + Math.floor(next() * 7); i++) {
        try {
          propose(doc, `s${i}`, pick(Object.values(CHANGES)))
          waiting.push(`s${i}`)
        } catch {
          // its words wait already in another one
        }
      }
      const steps: Array<{ nodes: ReturnType<typeof A.read>; kept: Kept[] | null }> = []
      while (waiting.length > 0 && steps.length < 4) {
        const some = waiting.filter(() => next() < 0.5)
        if (some.length === 0) some.push(waiting[0]!)
        const nodes = A.read(doc, KIND)
        steps.push({ nodes, kept: decide(doc, some, next() < 0.5 ? 'accept' : 'reject') })
        const left = suggestionsIn(A.read(doc, KIND))
        waiting = waiting.filter((id) => left.has(id))
      }
      for (const { nodes, kept } of steps.reverse()) {
        expect([seed, kept === null]).toEqual([seed, false])
        const was = A.read(doc, KIND)
        const back = undo(doc, kept)
        if (back.length < new Set(kept!.flatMap(({ ids }) => ids)).size) {
          // its anchor went with a line that came back, and the same stands twice in the document: it stays decided
          refused++
          if (back.length === 0) expect([seed, A.read(doc, KIND).eq(was)]).toEqual([seed, true])
          break
        }
        expect([seed, isSame(A.read(doc, KIND), nodes)]).toEqual([seed, true])
      }
    }
    expect(refused).toBeLessThanOrEqual(SEEDS / 100)
  })
})
