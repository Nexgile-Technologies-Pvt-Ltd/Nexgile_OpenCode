/** RVW-4: a change that was offered for some words is only right where these words still stand: `unchangedPassages`. */
import { describe, expect, test } from 'bun:test'
import type { Transaction } from '@tiptap/pm/state'
import * as Y from 'yjs'
import { yjsAdapter as A, type SpecAnchor } from '../collab/adapter.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { decideSuggestion, proposeSuggestion } from '../suggestions.ts'

const KIND: SpecDocumentKind = 'requirements'
const LOG = 'THE SYSTEM SHALL write it to the log'
const TEXT = `# Requirements Document

### Requirement 1: Prices

#### Acceptance Criteria

1. WHEN a price has changed THE SYSTEM SHALL say so
2. ${LOG}
3. THE SYSTEM SHALL check the prices fast enough
4. THE SYSTEM SHALL wait 100 ms

### Requirement 2: Stock

#### Acceptance Criteria

1. WHEN the stock has changed THE SYSTEM SHALL say so
2. ${LOG}
3. THE SYSTEM SHALL check the stock fast enough

| Name | Value |
|---|---|
| retries | 3 |
| timeout | 10 |
`

const open = () => A.fromMarkdown(TEXT, KIND)
function anchorOf(doc: Y.Doc, exact: string, prefix = '', suffix = ''): SpecAnchor {
  const found = A.findQuote(doc, KIND, { exact, prefix, suffix })
  if (found.count !== 1) throw new Error(`"${prefix}${exact}" occurs ${found.count} times`)
  return A.anchorAt(doc, KIND, found.from!, found.to!)
}
const change = (doc: Y.Doc, anchor: SpecAnchor, edit: (tr: Transaction, at: { from: number; to: number }) => void) => {
  const at = A.resolveAnchor(doc, KIND, anchor)!
  A.edit(doc, KIND, (tr) => edit(tr, at), 'test')
}
/** The words that the passage has now; null when they are others. */
const now = (doc: Y.Doc, anchor: SpecAnchor): string | null => {
  const [at] = A.unchangedPassages(doc, KIND, [JSON.parse(JSON.stringify(anchor)) as SpecAnchor])
  return at ? A.read(doc, KIND).textBetween(at.from, at.to, '\n') : null
}

describe('the words still stand', () => {
  test('also when the text above and beside them changed', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'fast enough', 'check the prices ')
    change(doc, anchorOf(doc, 'Requirements Document'), (tr, { to }) => tr.insertText(' of the shop', to))
    change(doc, anchorOf(doc, 'check the prices'), (tr, { from }) => tr.insertText('always ', from))
    change(doc, anchor, (tr, { to }) => tr.insertText(' for everybody', to))
    expect(now(doc, anchor)).toBe('fast enough')
  })

  test('of several criteria and of the cells of a table', () => {
    const doc = open()
    for (const exact of [`${LOG}\nTHE SYSTEM SHALL check the prices fast enough`, 'timeout\n10']) expect(now(doc, anchorOf(doc, exact))).toBe(exact)
  })

  test('while a suggestion waits in them: the text that everybody reads is the same', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'check the prices fast enough')
    change(doc, anchorOf(doc, 'fast', 'check the prices '), (tr, at) => proposeSuggestion(tr, { id: 's', kind: 'replace', ...at, text: 'soon' }))
    expect(now(doc, anchor)).toBe('check the prices fastsoon enough')
    A.edit(doc, KIND, (tr) => decideSuggestion(tr, 's', 'accept'), 'test')
    expect(now(doc, anchor)).toBeNull()
  })

  test('after they were cut and pasted with all that is around them', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'fast enough', 'check the prices ')
    A.applyMarkdown(doc, '# Nothing\n', KIND, 'test')
    A.applyMarkdown(doc, TEXT.replace('# Requirements Document', '# Requirements of the shop'), KIND, 'test')
    expect(now(doc, anchor)).toBe('fast enough')
  })
})

describe('the words were changed and are as they were again', () => {
  // what stayed of them, or nothing: at the start, at the end, on both sides, in the middle
  for (const other of ['fast in a second', 'soon enough', 'fast and good enough', 'quick', 'slow']) {
    test(`"${other}" meanwhile`, () => {
      const doc = open()
      const anchor = anchorOf(doc, 'fast enough', 'check the prices ')
      A.applyMarkdown(doc, TEXT.replace('prices fast enough', `prices ${other}`), KIND, 'test')
      expect(now(doc, anchor)).toBeNull()
      A.applyMarkdown(doc, TEXT, KIND, 'test')
      expect(now(doc, anchor)).toBe('fast enough')
      const { from, to } = A.findQuote(doc, KIND, { exact: 'fast enough', prefix: 'check the prices ', suffix: '' })
      expect(A.unchangedPassages(doc, KIND, [anchor])).toEqual([{ from: from!, to: to! }])
    })
  }

  test('a copy of them with all that is around them, at another place, is not these words', () => {
    const doc = open()
    const anchor = anchorOf(doc, LOG, 'say so\n', '\nTHE SYSTEM SHALL check the prices')
    const criteria = TEXT.slice(TEXT.indexOf('1. WHEN a price'), TEXT.indexOf('### Requirement 2'))
    A.applyMarkdown(doc, `${TEXT.replace(LOG, 'THE SYSTEM SHALL write it to a file')}\n### Requirement 3: Prices of the shop\n\n#### Acceptance Criteria\n\n${criteria}`, KIND, 'test')
    expect(A.findQuote(doc, KIND, anchor.quote).count).toBe(1)
    expect(now(doc, anchor)).toBeNull()
  })
})

describe('the words are others', () => {
  const changed: Array<[string, (tr: Transaction, at: { from: number; to: number }) => void]> = [
    ['a word in the middle', (tr, { from }) => tr.insertText('ly', from + 4)],
    ['one character less', (tr, { from }) => tr.delete(from, from + 1)],
    ['all of them gone', (tr, { from, to }) => tr.delete(from, to)],
    ['a longer word at the end', (tr, { to }) => tr.insertText('ish', to)],
    ['a longer word at the start', (tr, { from }) => tr.insertText('un', from)],
    ['cut into two lines', (tr, { from }) => tr.split(from + 5, 2)],
  ]
  for (const [name, edit] of changed) {
    test(name, () => {
      const doc = open()
      const anchor = anchorOf(doc, 'fast enough', 'check the prices ')
      change(doc, anchor, edit)
      expect(now(doc, anchor)).toBeNull()
    })
  }

  test('a number that became another one', () => {
    const doc = open()
    const anchor = anchorOf(doc, '100')
    change(doc, anchor, (tr, { to }) => tr.insertText('0', to))
    expect(now(doc, anchor)).toBeNull()
  })

  test('its criterion went, and the same words stand in another requirement: nothing points there, and a comment from before that was noted may, a change not', () => {
    const doc = open()
    const anchor = anchorOf(doc, LOG, 'say so\n', '\nTHE SYSTEM SHALL check the prices')
    change(doc, anchor, (tr, { from, to }) => tr.delete(from, to))
    expect(A.resolveAnchor(doc, KIND, anchor)).toBeNull()
    expect(A.resolveAnchor(doc, KIND, { ...anchor, alike: undefined })).not.toBeNull()
    expect(now(doc, anchor)).toBeNull()
  })

  test('nothing was quoted, or the place is of another document', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'fast enough', 'check the prices ')
    expect(now(doc, { ...anchor, quote: { exact: '', prefix: '', suffix: '' } })).toBeNull()
    expect(now(A.fromMarkdown('# Other\n', KIND), anchor)).toBeNull()
    expect(A.unchangedPassages(doc, KIND, [])).toEqual([])
  })
})

describe('what stands in the place of changed words', () => {
  /** The words that something else would be written for. */
  const place = (doc: Y.Doc, anchor: SpecAnchor): string | null => {
    const [at] = A.passagesNow(doc, KIND, [JSON.parse(JSON.stringify(anchor)) as SpecAnchor])
    return at ? A.read(doc, KIND).textBetween(at.from, at.to, '\n') : null
  }
  /** As a person types: the first letter takes the place of what is marked, and the others follow it. */
  const retype = (doc: Y.Doc, anchor: SpecAnchor, text: string) => {
    let at = A.resolveAnchor(doc, KIND, anchor)!.from
    change(doc, anchor, (tr, { from, to }) => tr.insertText(text[0]!, from, to))
    for (const letter of text.slice(1)) A.edit(doc, KIND, (tr) => tr.insertText(letter, ++at), 'test')
  }

  test('unchanged words are the passage itself', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'fast enough', 'check the prices ')
    expect(A.passagesNow(doc, KIND, [anchor])).toEqual(A.unchangedPassages(doc, KIND, [anchor]))
    expect(A.passagesNow(doc, KIND, [])).toEqual([])
  })

  test('words typed anew, with one letter in common: all of the new words, not that letter', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'check the prices', 'THE SYSTEM SHALL ', ' fast enough\nTHE')
    retype(doc, anchor, 'compare all prices')
    // what a comment points at
    const at = A.resolveAnchor(doc, KIND, anchor)!
    expect(A.read(doc, KIND).textBetween(at.from, at.to)).toBe('c')
    expect(place(doc, anchor)).toBe('compare all prices')
  })

  test('at the start and at the end of a paragraph, and all of a cell', () => {
    for (const [exact, prefix, text] of [
      ['WHEN a price has changed', '', 'Whenever a price goes up'],
      ['fast enough', 'check the prices ', 'fairly soon'],
      ['say so', 'price has changed THE SYSTEM SHALL ', 'show it'],
      ['retries', '', 'repeats'],
      ['10', 'timeout\n', '1 second'],
      ['Requirements Document', '', 'Rules'],
    ] as const) {
      const doc = open()
      const anchor = anchorOf(doc, exact, prefix)
      retype(doc, anchor, text)
      expect([exact, place(doc, anchor)]).toEqual([exact, text])
    }
  })

  test('its first words taken away and others written in front of the rest: they belong to it', () => {
    for (const [exact, prefix, gone, text, words] of [
      ['check the prices', 'THE SYSTEM SHALL ', 'check the', 'compare all', 'compare all prices'],
      ['WHEN a price has changed', '', 'WHEN a', 'As soon as the', 'As soon as the price has changed'],
      // half a word
      ['check the prices', 'THE SYSTEM SHALL ', 'ch', 'cross-ch', 'cross-check the prices'],
    ] as const) {
      const doc = open()
      const anchor = anchorOf(doc, exact, prefix, exact.startsWith('check') ? ' fast enough\nTHE' : '')
      const at = A.resolveAnchor(doc, KIND, anchor)!.from
      A.edit(doc, KIND, (tr) => tr.delete(at, at + gone.length), 'test')
      A.edit(doc, KIND, (tr) => tr.insertText(text, at), 'test')
      expect([exact, place(doc, anchor)]).toEqual([exact, words])
    }
  })

  test('beside a few letters, which stand in many places: they count at the start and at the end of the paragraph', () => {
    const line = 'The old price, the new price and the list go out.'
    for (const [exact, edits, words] of [
      // `The ` stands before it: words in front of what is left of it
      ['old price', [[4, 8, ''], [4, 4, 'one ']], 'one price'],
      ['old price', [[4, 13, 'o'], [5, 5, 'ne of the prices']], 'one of the prices'],
      // ` out.` stands behind it
      ['go', [[42, 44, 'g'], [43, 43, 'et all of it']], 'get all of it'],
    ] as const) {
      const few = A.fromMarkdown(`# Rules\n\n${line}\n`, 'product')
      const { from, to } = A.findQuote(few, 'product', { exact, prefix: '', suffix: '' })
      const start = from! - line.indexOf(exact)
      const anchor = A.anchorAt(few, 'product', from!, to!)
      for (const [a, b, text] of edits) A.edit(few, 'product', (tr) => (text ? tr.insertText(text, start + a, start + b) : tr.delete(start + a, start + b)), 'test')
      const [at] = A.passagesNow(few, 'product', [anchor])
      expect(A.read(few, 'product').textBetween(at!.from, at!.to)).toBe(words)
    }
  })

  test('the words beside it changed too: as far as they still stand, and never half a word', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'check the prices', 'THE SYSTEM SHALL ', ' fast enough\nTHE')
    change(doc, anchorOf(doc, 'fast enough', 'check the prices '), (tr, at) => tr.insertText('soon', at.from, at.to))
    change(doc, anchorOf(doc, 'THE SYSTEM', 'write it to the log\n', ' SHALL check the prices soon'), (tr, at) => tr.insertText('IT', at.from, at.to))
    retype(doc, anchor, 'compare prices')
    expect(place(doc, anchor)).toBe('compare')
  })

  test('its first letters taken away together with what stood before it: no half word is left', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'check the prices', 'THE SYSTEM SHALL ', ' fast enough\nTHE')
    change(doc, anchor, (tr, { from }) => tr.delete(from - 2, from + 2))
    expect(place(doc, anchor)).toBe('SHALeck the prices')
  })

  test('what somebody else wrote in front of it is not a part of it', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'check the prices', 'THE SYSTEM SHALL ', ' fast enough\nTHE')
    change(doc, anchor, (tr, { from }) => tr.insertText('always ', from))
    change(doc, anchor, (tr, { from }) => tr.insertText('ly', from + 5))
    expect(place(doc, anchor)).toBe('checkly the prices')
  })

  test('a paragraph that was cut in two: the part that is left on its line', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'check the prices', 'THE SYSTEM SHALL ', ' fast enough\nTHE')
    change(doc, anchor, (tr, { from }) => tr.split(from + 6, 2))
    expect(place(doc, anchor)).toBe('check ')
  })

  test('words that went are null', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'fast enough', 'check the prices ')
    change(doc, anchor, (tr, { from, to }) => tr.delete(from, to))
    expect(place(doc, anchor)).toBeNull()
    expect(place(A.fromMarkdown('# Other\n', KIND), anchor)).toBeNull()
  })
})

test('300 passages after 30 random edits each: found where they went, or not at all', () => {
  let found = 0
  for (let seed = 1; seed <= 300; seed++) {
    let state = seed * 7919
    const next = (below: number) => {
      state = (state * 1103515245 + 12345) % 2147483648
      return Math.floor((state / 2147483648) * below)
    }
    const doc = open()
    const line = ['WHEN a price has changed', 'fast enough', LOG, '100', 'retries'][seed % 5]!
    const first = A.read(doc, KIND)
    let at = -1
    first.descendants((node, pos) => {
      if (at < 0 && node.isText && node.text!.includes(line)) at = pos + node.text!.indexOf(line)
      return at < 0
    })
    const anchor = A.anchorAt(doc, KIND, at, at + line.length)
    // where these characters go, by the steps of the edits themselves
    let real: { from: number; to: number } | null = { from: at, to: at + line.length }
    for (let i = 0; i < 30; i++) {
      A.edit(doc, KIND, (tr) => {
        const spots: number[] = []
        tr.doc.descendants((node, pos) => {
          if (node.isTextblock) for (let k = 0; k <= node.content.size; k++) spots.push(pos + 1 + k)
          return !node.isTextblock
        })
        const pos = spots[next(spots.length)]!
        const $pos = tr.doc.resolve(pos)
        if (next(3) > 0) tr.insertText(['x', ' and more', LOG, ' ', '7'][next(5)]!, pos)
        else tr.delete(pos, Math.min($pos.end(), pos + 1 + next(6)))
        if (real) {
          const [from, to] = [tr.mapping.map(real.from, 1), tr.mapping.map(real.to, -1)]
          real = from < to ? { from, to } : null
        }
      }, 'test')
    }
    const [place] = A.unchangedPassages(doc, KIND, [anchor])
    if (!place) continue
    found++
    expect([seed, place]).toEqual([seed, real])
    expect(A.read(doc, KIND).textBetween(place.from, place.to)).toBe(line)
  }
  expect(found).toBeGreaterThan(60)
}, 60_000)

test('hasArrived: a page that reads the text in parts has a passage once its text came, also when that is deleted since', () => {
  const doc = open()
  const anchor = JSON.parse(JSON.stringify(anchorOf(doc, 'check the prices fast enough'))) as SpecAnchor
  const page = A.createDoc()
  expect(A.hasArrived(page, [anchor])).toEqual([false])
  // the text of somebody else came first
  Y.applyUpdate(page, Y.encodeStateAsUpdate(A.fromMarkdown('# Another', KIND)))
  expect(A.hasArrived(page, [anchor])).toEqual([false])
  Y.applyUpdate(page, Y.encodeStateAsUpdate(doc))
  expect(A.hasArrived(page, [anchor])).toEqual([true])
  change(doc, anchor, (tr, at) => tr.delete(at.from, at.to))
  expect(A.hasArrived(doc, [anchor])).toEqual([true])
  // a page that was opened when the words were not written yet
  const written = open()
  const old = Y.encodeStateAsUpdate(written)
  change(written, anchorOf(written, 'say so', 'price has changed THE SYSTEM SHALL '), (tr, at) => tr.insertText('really ', at.from))
  const late = anchorOf(written, 'really')
  const before = A.createDoc()
  Y.applyUpdate(before, old)
  expect(A.hasArrived(before, [late])).toEqual([false])
  // a place that names no text is as good as the text there is
  const nowhere = { ...anchor, start: { item: null, assoc: 0 }, end: { item: null, assoc: -1 } } as unknown as SpecAnchor
  expect([A.hasArrived(A.createDoc(), [nowhere]), A.hasArrived(doc, [nowhere])]).toEqual([[false], [true]])
})
