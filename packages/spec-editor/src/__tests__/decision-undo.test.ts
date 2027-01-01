/** RVW-4: an accepted suggestion can be undone later: the document is then as if it had been rejected, and nobody's later work is lost. */
import { describe, expect, test } from 'bun:test'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import type * as Y from 'yjs'
import { proposeBlocksChange } from '../block-changes.ts'
import { yjsAdapter as A, type SpecAnchor } from '../collab/adapter.ts'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { applyUndo, findUndo, storedUndo, undoPlaces, type StoredUndoPlace } from '../decision-undo.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { setListNumbers } from '../list-numbers.ts'
import { newLinesPlace } from '../new-lines.ts'
import { decideSuggestion, overtakenBy, proposeSuggestion, suggestionsIn } from '../suggestions.ts'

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
`
const KIND: SpecDocumentKind = 'requirements'

interface Change {
  kind: 'insert' | 'replace' | 'delete'
  exact: string
  text?: string
}
interface Kept extends StoredUndoPlace {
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

/** Accepts `ids` as a decision does, and answers what each of them needs to be undone. */
function accept(doc: Y.Doc, ids: string[]): Map<string, Kept[] | null> {
  const before = A.read(doc, KIND)
  const places = new Map(ids.map((id) => [id, undoPlaces(before, id, ids)]))
  A.edit(doc, KIND, (tr) => {
    for (const id of overtakenBy(suggestionsIn(tr.doc), new Set(ids))) decideSuggestion(tr, id, 'reject')
    for (const id of ids) decideSuggestion(tr, id, 'accept')
  }, 'test')
  const now = A.read(doc, KIND)
  return new Map([...places].map(([id, found]) => [id, found && found.map((place) => ({ ...storedUndo(now, place), anchor: A.anchorAt(doc, KIND, place.from, place.to) }))]))
}

/** Undoes it as a request does that has only what was stored; false when something else stands there now. */
function undo(doc: Y.Doc, given: Kept[] | null | undefined): boolean {
  if (!given) return false
  const stored = JSON.parse(JSON.stringify(given)) as Kept[]
  const at = A.resolveAnchors(doc, KIND, stored.map(({ anchor }) => ({ ...anchor, quote: { exact: '', prefix: '', suffix: '' } })))
  const read = A.read(doc, KIND)
  const places = stored.map((place, i) => findUndo(read, place, at[i]!))
  if (places.some((place) => place === null)) return false
  A.edit(doc, KIND, (tr) => applyUndo(tr, places.map((place) => place!)), 'test')
  return true
}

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
  'the last criterion of the document': { kind: 'delete', exact: 'THE SYSTEM SHALL check the prices fast enough' },
  'a heading that goes': { kind: 'delete', exact: 'Requirement 2: Prices after the merge' },
  'a further criterion': { kind: 'insert', exact: 'THE SYSTEM SHALL check the prices fast enough', text: '\n3. WHEN the check fails THE SYSTEM SHALL keep the old price' },
  'words after a criterion': { kind: 'insert', exact: 'keep every item', text: ' of both baskets' },
  'two criteria at once': {
    kind: 'replace',
    exact: 'WHEN an item is in both baskets THE SYSTEM SHALL add the numbers\nWHEN the baskets are merged THE SYSTEM SHALL show the merged one',
    text: '2. WHEN an item is in both baskets THE SYSTEM SHALL keep the higher number\n3. WHEN the baskets are merged THE SYSTEM SHALL say so',
  },
  'a further row': { kind: 'insert', exact: 'timeout\n10', text: '\n| wait | 5 |' },
  'a value in a table': { kind: 'replace', exact: 'retries\n3', text: 'retries | 4' },
}

describe('one accepted suggestion is undone', () => {
  for (const [name, change] of Object.entries(CHANGES)) {
    test(name, () => {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      const was = A.toMarkdown(doc, KIND)
      const nodes = A.read(doc, KIND)
      propose(doc, 's', change)
      const kept = accept(doc, ['s']).get('s')
      const changed = A.toMarkdown(doc, KIND)
      expect(changed).not.toBe(was)
      expect(undo(doc, kept)).toBe(true)
      expect(A.toMarkdown(doc, KIND)).toBe(was)
      expect(A.read(doc, KIND).eq(nodes)).toBe(true)
      // once only: what it would put back stands there already
      expect(undo(doc, kept)).toBe(false)
      expect(A.toMarkdown(doc, KIND)).toBe(was)
    })
  }

  test('DPH-1: requirements that came with it got their numbers since: it goes with them, and not when somebody wrote in it', () => {
    const more: Change = { kind: 'replace', exact: 'Requirement 2: Prices after the merge', text: '### Share a basket\n\nWHOEVER has REQ-SHR-001 may do it.\n\n#### Acceptance Criteria\n\n1. WHEN somebody shares it THE SYSTEM SHALL send a **link**.\n1. IF the link is old THEN THE SYSTEM SHALL say so.\n\n### Requirement 2: Prices after the merge' }
    const numbered = (then?: (doc: Y.Doc) => void) => {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      const was = A.toMarkdown(doc, KIND)
      propose(doc, 's', more)
      const kept = accept(doc, ['s']).get('s')
      typed(doc, 'Share a basket', 'REQ-SHR-001: ', 'before')
      A.edit(doc, KIND, (tr) => {
        tr.doc.descendants((node, pos) => {
          if (node.type.name === 'orderedList' && node.textContent.includes('send a link')) setListNumbers(tr, pos, new Map([[1, 4]]))
        })
      }, 'test')
      expect(A.toMarkdown(doc, KIND)).toContain('### REQ-SHR-001: Share a basket')
      expect(A.toMarkdown(doc, KIND)).toContain('4. IF the link is old')
      then?.(doc)
      const now = A.toMarkdown(doc, KIND)
      return { isBack: undo(doc, kept), text: A.toMarkdown(doc, KIND), was, now }
    }
    const back = numbered()
    expect([back.isBack, back.text]).toEqual([true, back.was])
    const changes: Array<(doc: Y.Doc) => void> = [
      (doc) => typed(doc, 'Share a basket', ' with a friend'),
      (doc) => typed(doc, 'send a ', 'short '),
      (doc) => typed(doc, 'REQ-SHR-001 may', ' and an address'),
      (doc) => A.edit(doc, KIND, (tr) => {
        const { from, to } = A.findQuote(doc, KIND, { exact: 'is old', prefix: '', suffix: '' }) as { from: number; to: number }
        tr.addMark(from, to, tr.doc.type.schema.marks.bold!.create())
      }, 'test'),
    ]
    for (const change of changes) {
      const kept = numbered(change)
      expect([kept.isBack, kept.text]).toEqual([false, kept.now])
    }
  })

  test('what others wrote meanwhile stays, also in the same line', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, 's', CHANGES['other words']!)
    const kept = accept(doc, ['s']).get('s')
    typed(doc, 'THE SYSTEM SHALL check the prices', ' and the stock')
    typed(doc, 'The shop', 'Our plan: ', 'before')
    typed(doc, 'within 2 seconds', ', and say so')
    expect(undo(doc, kept)).toBe(true)
    const now = A.toMarkdown(doc, KIND)
    expect(now).toContain('2. THE SYSTEM SHALL check the prices and the stock fast enough, and say so\n')
    expect(now).toContain('Our plan: The shop keeps')
  })

  test('new words that somebody changed are not written over', () => {
    for (const change of [
      (doc: Y.Doc) => typed(doc, 'within 2', '0'),
      (doc: Y.Doc) => typed(doc, 'within 2 seconds', 'x'),
      (doc: Y.Doc) => typed(doc, 'within 2 seconds', 're', 'before'),
      (doc: Y.Doc) => propose(doc, 'other', { kind: 'replace', exact: '2 seconds', text: '3 seconds' }),
      (doc: Y.Doc) => {
        propose(doc, 'gone', { kind: 'delete', exact: 'THE SYSTEM SHALL check the prices within 2 seconds' })
        accept(doc, ['gone'])
      },
    ]) {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      propose(doc, 's', CHANGES['other words']!)
      const kept = accept(doc, ['s']).get('s')
      change(doc)
      const now = A.toMarkdown(doc, KIND)
      expect(undo(doc, kept)).toBe(false)
      expect(A.toMarkdown(doc, KIND)).toBe(now)
    }
  })

  test('words that went come back where they were, while one side of the line still says where', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, 's', { kind: 'delete', exact: ' in both' })
    const kept = accept(doc, ['s']).get('s')
    typed(doc, 'WHEN an item is baskets', ' or lists')
    expect(undo(doc, kept)).toBe(true)
    expect(A.toMarkdown(doc, KIND)).toContain('WHEN an item is in both baskets or lists THE SYSTEM')
  })

  test('a document that was written anew as a whole refuses, or has the text back at its place', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, 's', CHANGES['other words']!)
    const kept = accept(doc, ['s']).get('s')
    A.applyMarkdown(doc, '# Requirements Document\n\nNothing of it is left.\n', KIND, 'test')
    expect(undo(doc, kept)).toBe(false)
    expect(A.toMarkdown(doc, KIND)).toBe('# Requirements Document\n\nNothing of it is left.\n')
  })

  test('a version that cannot be read any more refuses', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const read = A.read(doc, KIND)
    expect(findUndo(read, { after: [{ type: 'no_such_block' }], before: [], words: false, beside: null }, { from: 0, to: 0 })).toBeNull()
    expect(findUndo(read, { after: [], before: [], words: false, beside: null }, { from: 1_000_000, to: 1_000_000 })).toBeNull()
    expect(findUndo(read, { after: [], before: [], words: false, beside: null }, null)).toBeNull()
  })
})

describe('several accepted together', () => {
  const together: Array<[string, Change]> = [
    ['a', CHANGES['other words']!],
    ['b', CHANGES['words that begin and end alike']!],
    ['c', { kind: 'replace', exact: 'check the prices', text: 'compare all prices' }],
    ['d', CHANGES['a further criterion']!],
    ['e', { kind: 'insert', exact: 'THE SYSTEM SHALL check the prices fast enough', text: '\n4. WHEN the stock changed THE SYSTEM SHALL say so' }],
    ['f', { kind: 'delete', exact: 'WHEN the baskets are merged THE SYSTEM SHALL show the merged one' }],
  ]
  const world = () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const nodes = A.read(doc, KIND)
    // the new criteria first: their quote is changed by the others
    for (const [id, change] of [...together.slice(3), ...together.slice(0, 3)]) propose(doc, id, change)
    return { doc, nodes, kept: accept(doc, together.map(([id]) => id)) }
  }

  test('all are undone, in any order', () => {
    for (const order of [['a', 'b', 'c', 'd', 'e', 'f'], ['f', 'e', 'd', 'c', 'b', 'a'], ['c', 'e', 'a', 'f', 'b', 'd']]) {
      const { doc, nodes, kept } = world()
      for (const id of order) expect([id, undo(doc, kept.get(id))]).toEqual([id, true])
      expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
      expect(A.read(doc, KIND).eq(nodes)).toBe(true)
    }
  })

  test('each of them can be undone alone', () => {
    for (const [id, change] of together) {
      const { doc, kept } = world()
      expect(undo(doc, kept.get(id))).toBe(true)
      const now = A.toMarkdown(doc, KIND)
      if (change.kind !== 'insert') expect(now).toContain(change.exact)
      if (change.text) expect(now).not.toContain(change.text.trim())
    }
  })
})

describe('criteria that went one after the other', () => {
  const [first, second, third] = ['WHEN a customer signs in THE SYSTEM SHALL keep every item', 'WHEN an item is in both baskets THE SYSTEM SHALL add the numbers', 'WHEN the baskets are merged THE SYSTEM SHALL show the merged one']
  const world = (together: boolean) => {
    const doc = A.fromMarkdown(REQUIREMENTS.replace(`3. ${third}`, `3. ${third}\n4. WHEN nothing is left THE SYSTEM SHALL say so`), KIND)
    const was = A.toMarkdown(doc, KIND)
    const gone: Array<[string, string]> = [['2', second], ['3', third]]
    for (const [id, exact] of gone) propose(doc, id, { kind: 'delete', exact })
    const kept = together ? accept(doc, ['2', '3']) : new Map([...accept(doc, ['2']), ...accept(doc, ['3'])])
    return { doc, was, kept }
  }
  for (const together of [true, false]) {
    test(`accepted ${together ? 'together' : 'one by one'}: each comes back to its place or not at all`, () => {
      const down = world(together)
      expect([undo(down.doc, down.kept.get('2')), undo(down.doc, down.kept.get('3'))]).toEqual([true, true])
      expect(A.toMarkdown(down.doc, KIND)).toBe(down.was)
      const up = world(together)
      expect(undo(up.doc, up.kept.get('3'))).toBe(true)
      if (undo(up.doc, up.kept.get('2'))) return expect(A.toMarkdown(up.doc, KIND)).toBe(up.was)
      const now = A.toMarkdown(up.doc, KIND)
      expect(now.indexOf(first)).toBeLessThan(now.indexOf(third))
      expect(now).not.toContain(second)
    })
  }

  test('the criterion beside it may have been changed meanwhile', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, 's', { kind: 'delete', exact: second })
    const kept = accept(doc, ['s']).get('s')
    typed(doc, 'show the merged one', ' at once')
    expect(undo(doc, kept)).toBe(true)
    expect(A.toMarkdown(doc, KIND)).toContain(`1. ${first}\n2. ${second}\n3. ${third} at once\n`)
  })
})

describe('at random', () => {
  /** A small generator, so that a failure can be run again. */
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const pick = <T>(next: () => number, all: readonly T[]): T => all[Math.floor(next() * all.length)]!

  test('200 documents with up to 5 changes: undone, they are what they were; refused, nothing is lost', () => {
    let undone = 0
    let refused = 0
    for (let seed = 1; seed <= 200; seed++) {
      const next = random(seed)
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      const ids: string[] = []
      for (let i = 0; i < 1 + Math.floor(next() * 5); i++) {
        try {
          propose(doc, `s${i}`, pick(next, Object.values(CHANGES)))
          ids.push(`s${i}`)
        } catch {
          // its words wait already in another one
        }
      }
      const state = (change: (tr: Transaction) => void) => {
        const tr = EditorState.create({ doc: A.read(doc, KIND) }).tr
        change(tr)
        return tr.doc
      }
      const id = pick(next, ids)
      const others = ids.filter((one) => one !== id)
      const without = state((tr) => {
        for (const one of overtakenBy(suggestionsIn(tr.doc), new Set(others))) decideSuggestion(tr, one, 'reject')
        for (const one of others) decideSuggestion(tr, one, 'accept')
        for (const one of overtakenBy(suggestionsIn(tr.doc), new Set([id]))) decideSuggestion(tr, one, 'reject')
        decideSuggestion(tr, id, 'reject')
      })
      const kept = accept(doc, ids).get(id)
      const now = A.toMarkdown(doc, KIND)
      if (undo(doc, kept)) {
        undone++
        expect([seed, A.toMarkdown(doc, KIND)]).toEqual([seed, serializeSpecDoc(without)])
        expect([seed, A.read(doc, KIND).eq(without)]).toEqual([seed, true])
      } else {
        refused++
        expect(A.toMarkdown(doc, KIND)).toBe(now)
      }
    }
    expect(undone).toBeGreaterThan(150)
    expect(undone + refused).toBe(200)
  })
})
