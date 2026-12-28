/**
 * SPC-04: suggestion marks in the schema, the serializer and the CRDT adapter. A pending suggestion is never in the
 * Markdown (insertions left out, deletions kept); accepting gives exactly the after-text and rejecting exactly the
 * before-text; the marks survive the CRDT round trip.
 */
import { describe, expect, it } from 'bun:test'
import { Fragment, Slice } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { splitBlock } from '@tiptap/pm/commands'
import * as Y from 'yjs'
import { yjsAdapter as A } from '../collab/adapter.ts'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, mayAddSuggestions, overtakenBy, proposeSuggestion, replacesNothing, rivalsAmong, suggestionIdsAt, suggestionMark, suggestionsIn, SuggestionTargetError, type ProposedSuggestion } from '../suggestions.ts'

const REQUIREMENTS = `# Requirements Document

## Introduction

Sign-in links for **the web app** expire after 15 minutes.

## Requirements

### Requirement 1

**User Story:** As a person, I want a link, so that I can sign in.

#### Acceptance Criteria

1. WHEN the link is older than 15 minutes THEN the system SHALL refuse it
2. WHEN a code block is shown THEN the system SHALL keep it

\`\`\`ts
const minutes = 15
\`\`\`
`

const KIND: SpecDocumentKind = 'requirements'

/** The range of the only occurrence of `exact` after `prefix`. */
function range(doc: Y.Doc, exact: string, prefix = ''): { from: number; to: number } {
  const found = A.findQuote(doc, KIND, { exact, prefix, suffix: '' })
  if (found.count !== 1) throw new Error(`"${prefix}${exact}" occurs ${found.count} times`)
  return { from: found.from!, to: found.to! }
}

function propose(doc: Y.Doc, s: Omit<ProposedSuggestion, 'from' | 'to'> & { exact: string; prefix?: string }): void {
  const { from, to } = range(doc, s.exact, s.prefix)
  A.edit(doc, KIND, (tr) => proposeSuggestion(tr, { id: s.id, kind: s.kind, from, to, ...(s.text !== undefined ? { text: s.text } : {}), ...(s.markdown ? { markdown: true } : {}), ...(s.afterOthers ? { afterOthers: true } : {}) }), 'test')
}

function decide(doc: Y.Doc, id: string, decision: 'accept' | 'reject'): boolean {
  let found = false
  A.edit(doc, KIND, (tr) => (found = decideSuggestion(tr, id, decision)), 'test')
  return found
}

describe('a pending suggestion is not in the Markdown', () => {
  it('a replacement keeps the before-text; accept gives the after-text, reject the before-text, byte for byte', () => {
    for (const decision of ['accept', 'reject'] as const) {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      propose(doc, { id: 's1', kind: 'replace', exact: '15 minutes', prefix: 'older than ', text: '30 minutes' })
      expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
      const s = suggestionsIn(A.read(doc, KIND)).get('s1')!
      expect(s).toMatchObject({ kind: 'replace', inserted: '30 minutes', deleted: '15 minutes' })
      expect(decide(doc, 's1', decision)).toBe(true)
      const expected = decision === 'accept' ? REQUIREMENTS.replace('older than 15 minutes', 'older than 30 minutes') : REQUIREMENTS
      expect(A.toMarkdown(doc, KIND)).toBe(expected)
      expect(suggestionsIn(A.read(doc, KIND)).size).toBe(0)
    }
  })

  it('the Markdown of a program is formatting in the text, and the same words of a person stay as typed', () => {
    const said = (kind: 'insert' | 'replace', exact: string, text: string, markdown: boolean) => {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      propose(doc, { id: 's1', kind, exact, text, markdown })
      expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
      const { inserted } = suggestionsIn(A.read(doc, KIND)).get('s1')!
      decide(doc, 's1', 'accept')
      return [inserted, A.toMarkdown(doc, KIND).match(/Sign-in links[^\n]*/)![0]]
    }
    const text = ' as `LINK_TTL` says ([limits](../limits.md)), and [x](javascript:x) **never** later than 2 * 3'
    expect(said('insert', 'expire after 15 minutes', text, true)).toEqual([' as LINK_TTL says (limits), and x never later than 2 * 3', 'Sign-in links for **the web app** expire after 15 minutes as `LINK_TTL` says ([limits](../limits.md)), and x **never** later than 2 * 3.'])
    expect(said('insert', 'expire after 15 minutes', ' as `LINK_TTL` says', false)).toEqual([' as `LINK_TTL` says', 'Sign-in links for **the web app** expire after 15 minutes as \\`LINK\\_TTL\\` says.'])
    // words that were formatted keep it where the new text has them again
    expect(said('replace', 'for the web app expire', 'for the web app and `cli` end', true)).toEqual(['for the web app and cli end', 'Sign-in links for **the web app** and `cli` end after 15 minutes.'])
    expect(said('replace', 'the web app', '`cli`', true)[1]).toBe('Sign-in links for **`cli`** expire after 15 minutes.')
  })

  it('a replacement that says what stands there, with its formatting, replaces nothing', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const nothing = (exact: string, text: string, markdown: boolean) => replacesNothing(A.read(doc, KIND), { ...range(doc, exact), text, markdown })
    for (const [text, markdown] of [['the web app expire', false], ['the web app expire', true], ['**the web app** expire', true]] as const) expect(nothing('the web app expire', text, markdown)).toBe(true)
    for (const [text, markdown] of [['**the web app** expire', false], ['`the web app` expire', true], ['the web app ends', true]] as const) expect(nothing('the web app expire', text, markdown)).toBe(false)
  })

  it('an insertion goes after the quoted text and is left out until accepted', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'i1', kind: 'insert', exact: 'refuse it', text: ' and log it' })
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
    decide(doc, 'i1', 'accept')
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS.replace('refuse it', 'refuse it and log it'))
  })

  it('two insertions for one quote keep the order they were suggested in, whichever is decided first', () => {
    for (const order of [['a', 'b', 'c'], ['c', 'b', 'a'], ['b', 'c', 'a']]) {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      for (const [id, text] of [['a', ', log it'], ['b', ', **tell** the person'], ['c', ' and stop']] as const) propose(doc, { id, kind: 'insert', exact: 'refuse it', text, markdown: true, afterOthers: true })
      expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
      for (const id of order) decide(doc, id, 'accept')
      expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS.replace('refuse it', 'refuse it, log it, **tell** the person and stop'))
    }
  })

  it('an insertion goes after what waits right behind its quote, and nowhere else', () => {
    const after = (first: Parameters<typeof propose>[1], exact: string, prefix?: string) => {
      const doc = A.fromMarkdown(REQUIREMENTS, KIND)
      propose(doc, first)
      propose(doc, { id: 'new', kind: 'insert', exact, prefix, text: ' NEW', afterOthers: true })
      for (const id of ['first', 'new']) decide(doc, id, 'accept')
      return A.toMarkdown(doc, KIND).match(/Sign-in links[^\n]*/)![0]
    }
    // the word that replaces the quoted one, then the insertion
    expect(after({ id: 'first', kind: 'replace', exact: '15 minutes', prefix: 'expire after ', text: '30 minutes' }, '15 minutes', 'expire after ')).toBe('Sign-in links for **the web app** expire after 30 minutes NEW.')
    // text stands between the two
    expect(after({ id: 'first', kind: 'insert', exact: '15 minutes', prefix: 'expire after ', text: ' at most' }, 'expire after')).toBe('Sign-in links for **the web app** expire after NEW 15 minutes at most.')
    // what is only deleted there is no insertion
    expect(after({ id: 'first', kind: 'delete', exact: ' after 15 minutes' }, 'web app expire')).toBe('Sign-in links for **the web app** expire NEW.')
    // the formatting is the one of the quote, and not of the insertion it goes behind
    expect(after({ id: 'first', kind: 'insert', exact: 'expire', text: ' `soon`', markdown: true }, 'expire')).toBe('Sign-in links for **the web app** expire `soon` NEW after 15 minutes.')
    // the quote itself ends in an insertion that goes on behind it
    expect(after({ id: 'first', kind: 'insert', exact: 'expire', text: ' or are taken back' }, 'expire or are')).toBe('Sign-in links for **the web app** expire or are NEW taken back after 15 minutes.')
  })

  it('without a quote an insertion stands exactly where it was put', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'a', kind: 'insert', exact: 'refuse it', text: ' and log it' })
    propose(doc, { id: 'b', kind: 'insert', exact: 'refuse it', text: ' first' })
    for (const id of ['a', 'b']) decide(doc, id, 'accept')
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS.replace('refuse it', 'refuse it first and log it'))
  })

  it('a deletion stays in the Markdown until accepted', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'd1', kind: 'delete', exact: ' THEN the system SHALL keep it' })
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
    decide(doc, 'd1', 'accept')
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS.replace(' THEN the system SHALL keep it', ''))
  })

  it('a replacement inside bold text stays bold', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'b1', kind: 'replace', exact: 'web app', text: 'desktop app' })
    decide(doc, 'b1', 'accept')
    expect(A.toMarkdown(doc, KIND)).toContain('Sign-in links for **the desktop app** expire')
  })

  it('a replacement takes what its whole range has; names of the code and links in it keep theirs where the new words have them', () => {
    const cases: Array<[before: string, exact: string, text: string, after: string]> = [
      ['`Getbudget`, `Getprice`, `Gettenantcost` and `Getwindow` each return the integer 1.', 'Getbudget, Getprice, Gettenantcost and Getwindow each return the integer', 'Getbudget returns 2, and Getprice and Getwindow each return', '`Getbudget` returns 2, and `Getprice` and `Getwindow` each return 1.'],
      ['`max` is the limit.', 'max is the limit', 'The maximum of maxima is max', 'The maximum of maxima is `max`.'],
      ['[The runbook](https://docs.acme.test/run) says who is called.', 'The runbook says who', 'Nobody', 'Nobody is called.'],
      ['**A price** is refused.', 'A price is', 'Two prices are', 'Two prices are refused.'],
      ['**A price of `1`** is refused.', 'price of 1', 'cost of 1', '**A cost of `1`** is refused.'],
    ]
    for (const [before, exact, text, after] of cases) {
      const md = REQUIREMENTS.replace('Sign-in links for **the web app** expire after 15 minutes.', before)
      const doc = A.fromMarkdown(md, KIND)
      propose(doc, { id: 'c1', kind: 'replace', exact, text })
      expect(suggestionsIn(A.read(doc, KIND)).get('c1')).toMatchObject({ inserted: text, deleted: exact })
      expect(A.toMarkdown(doc, KIND)).toBe(md)
      decide(doc, 'c1', 'accept')
      expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS.replace('Sign-in links for **the web app** expire after 15 minutes.', after))
    }
  })

  it('a suggestion for a part of a code span leaves the span as it is written, in a line that was edited too', () => {
    const line = (end: string) => REQUIREMENTS.replace('Sign-in links for **the web app** expire after 15 minutes.', `Run \`make test and lint\` ${end}.`)
    const md = line('always')
    for (const s of [{ kind: 'delete', exact: ' and lint' }, { kind: 'replace', exact: 'test and', text: 'check, then' }] as const) {
      const doc = A.fromMarkdown(line('first'), KIND)
      propose(doc, { id: 'e1', kind: 'replace', exact: 'first', text: 'always' })
      decide(doc, 'e1', 'accept')
      propose(doc, { id: 'p1', ...s })
      expect(A.toMarkdown(doc, KIND)).toBe(md)
      decide(doc, 'p1', 'reject')
      expect(A.toMarkdown(doc, KIND)).toBe(md)
    }
  })

  it('a line of guidance (a paragraph all in italics) replaced whole becomes plain text; part of it, or italics in a sentence, stay italic (BRN-3.3)', () => {
    const md = REQUIREMENTS.replace('Sign-in links for **the web app** expire after 15 minutes.', '_What the feature is for._\n\nLinks are _short-lived_ by design.\n\n_**Bold guidance.**_')
    const cases: Array<[exact: string, text: string, before: string, after: string]> = [
      ['What the feature is for.', 'Sign-in links, in #[[file:src/links.ts]].', '_What the feature is for._', 'Sign-in links, in #[[file:src/links.ts]].'],
      ['the feature', 'the sign-in', '_What the feature is for._', '_What the sign-in is for._'],
      ['short-lived', 'brief', 'Links are _short-lived_ by design.', 'Links are _brief_ by design.'],
      ['Bold guidance.', 'Bold text.', '_**Bold guidance.**_', '**Bold text.**'],
    ]
    for (const [exact, text, before, after] of cases) {
      const doc = A.fromMarkdown(md, KIND)
      expect(A.toMarkdown(doc, KIND)).toBe(md)
      const { from, to } = A.findQuote(doc, KIND, { exact, prefix: '', suffix: '' })
      A.edit(doc, KIND, (tr) => proposeSuggestion(tr, { id: 'g1', kind: 'replace', from: from!, to: to!, text }), 'test')
      decide(doc, 'g1', 'accept')
      expect([exact, A.toMarkdown(doc, KIND)]).toEqual([exact, md.replace(before, after)])
    }
  })

  it('a line break in inserted text stays pending with it, and is a soft line break once accepted', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'h1', kind: 'insert', exact: 'expire after 15 minutes.', text: '\nAsk again after that.' })
    const s = suggestionsIn(A.read(doc, KIND)).get('h1')!
    expect(s.inserted).toBe('\nAsk again after that.')
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
    decide(doc, 'h1', 'accept')
    const md = A.toMarkdown(doc, KIND)
    expect(md).toBe(REQUIREMENTS.replace('expire after 15 minutes.', 'expire after 15 minutes.\nAsk again after that.'))
    expect(A.toMarkdown(A.fromMarkdown(md, KIND), KIND)).toBe(md)
  })

  it('text in other scripts and emoji come back exactly', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const text = '30 دقائق 日本語 עברית 👩🏽‍💻'
    propose(doc, { id: 'u1', kind: 'replace', exact: '15 minutes', prefix: 'older than ', text })
    expect(suggestionsIn(A.read(doc, KIND)).get('u1')!.inserted).toBe(text)
    decide(doc, 'u1', 'accept')
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS.replace('older than 15 minutes', `older than ${text}`))
  })

  it('the serializer leaves out marked insertions from editor JSON too (what SPC-13 exports)', () => {
    const schema = specSchema(KIND)
    const pm = schema.nodeFromJSON(parseSpecMarkdown(REQUIREMENTS, KIND).doc)
    const state = EditorState.create({ schema, doc: pm })
    const tr = state.tr
    const text = pm.textContent.indexOf('15 minutes')
    expect(text).toBeGreaterThan(0)
    let at = -1
    pm.descendants((node, pos) => {
      if (at === -1 && node.isText && node.text?.includes('expire after 15 minutes')) at = pos + node.text.indexOf('15 minutes')
      return at === -1
    })
    proposeSuggestion(tr, { id: 'x', kind: 'replace', from: at, to: at + '15 minutes'.length, text: 'never' })
    expect(serializeSpecDoc(tr.doc)).toBe(REQUIREMENTS)
  })
})

describe('an accepted deletion of all the text of a line', () => {
  const DOC = `# Requirements Document

## Requirements

### Requirement 1: Pay

**User Story:** As a buyer, I want to pay.

#### Acceptance Criteria

1. WHEN a THE SYSTEM SHALL b
2. WHEN c THE SYSTEM SHALL d
   - under it
3. WHEN e THE SYSTEM SHALL f

> A note.

| Amount | Day |
| --- | --- |
| 14 | Monday |
`
  /** Deletes each passage as a suggestion of its own and accepts it; answers the Markdown. */
  const without = (exacts: string[]) => {
    const doc = A.fromMarkdown(DOC, 'design')
    for (const [i, exact] of exacts.entries()) {
      const found = A.findQuote(doc, 'design', { exact, prefix: '', suffix: '' })
      A.edit(doc, 'design', (tr) => proposeSuggestion(tr, { id: `s${i}`, kind: 'delete', from: found.from!, to: found.to! }), 'test')
    }
    expect(A.toMarkdown(doc, 'design')).toBe(DOC)
    for (const i of exacts.keys()) A.edit(doc, 'design', (tr) => decideSuggestion(tr, `s${i}`, 'accept'), 'test')
    return A.toMarkdown(doc, 'design')
  }

  it('takes the list item, the paragraph, the heading and the quote with it', () => {
    expect(without(['WHEN e THE SYSTEM SHALL f'])).toBe(DOC.replace('3. WHEN e THE SYSTEM SHALL f\n', ''))
    expect(without(['User Story: As a buyer, I want to pay.'])).toBe(DOC.replace('**User Story:** As a buyer, I want to pay.\n\n', ''))
    expect(without(['Acceptance Criteria'])).toBe(DOC.replace('#### Acceptance Criteria\n\n', ''))
    expect(without(['A note.'])).toBe(DOC.replace('> A note.\n\n', ''))
    expect(without(['under it'])).toBe(DOC.replace('   - under it\n', ''))
  })

  it('takes the whole list when its last item goes', () => {
    const left = without(['WHEN a THE SYSTEM SHALL b', 'under it', 'WHEN c THE SYSTEM SHALL d', 'WHEN e THE SYSTEM SHALL f'])
    expect(left).toBe(DOC.replace(/1\. WHEN[\s\S]*SHALL f\n\n/, ''))
  })

  it('leaves what cannot go: a cell of a table, and an item with a list under it', () => {
    expect(without(['14'])).toMatch(/\|\s*\| Monday \|/)
    expect(without(['WHEN c THE SYSTEM SHALL d'])).toContain('- under it')
  })

  it('leaves a line of which some text stays, and rejecting keeps it all', () => {
    expect(without(['WHEN e '])).toContain('3. THE SYSTEM SHALL f')
    const doc = A.fromMarkdown(DOC, 'design')
    const found = A.findQuote(doc, 'design', { exact: 'WHEN e THE SYSTEM SHALL f', prefix: '', suffix: '' })
    A.edit(doc, 'design', (tr) => proposeSuggestion(tr, { id: 'r', kind: 'replace', from: found.from!, to: found.to!, text: 'WHEN g THE SYSTEM SHALL h' }), 'test')
    A.edit(doc, 'design', (tr) => decideSuggestion(tr, 'r', 'reject'), 'test')
    expect(A.toMarkdown(doc, 'design')).toBe(DOC)
  })
})

describe('the marks in the CRDT', () => {
  it('survive the round trip to another document (a reload, a reconnect)', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'r1', kind: 'replace', exact: '15 minutes', prefix: 'older than ', text: '30 minutes' })
    propose(doc, { id: 'r2', kind: 'delete', exact: ' THEN the system SHALL keep it' })
    const other = A.createDoc()
    A.applyUpdate(other, A.encodeState(doc))
    const read = suggestionsIn(A.read(other, KIND))
    expect([...read.keys()]).toEqual(['r1', 'r2'])
    expect(read.get('r1')).toMatchObject({ kind: 'replace', inserted: '30 minutes', deleted: '15 minutes' })
    expect(read.get('r2')).toMatchObject({ kind: 'delete', inserted: '', deleted: ' THEN the system SHALL keep it' })
    expect(A.toMarkdown(other, KIND)).toBe(REQUIREMENTS)
  })

  it('a decision on one document reaches the other as one update', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'r1', kind: 'replace', exact: '15 minutes', prefix: 'older than ', text: '30 minutes' })
    const other = A.createDoc()
    A.applyUpdate(other, A.encodeState(doc))
    const updates: Uint8Array[] = []
    doc.on('update', (u: Uint8Array) => updates.push(u))
    decide(doc, 'r1', 'accept')
    expect(updates).toHaveLength(1)
    Y.applyUpdate(other, updates[0]!)
    expect(A.toMarkdown(other, KIND)).toBe(REQUIREMENTS.replace('older than 15 minutes', 'older than 30 minutes'))
  })
})

describe('where a suggestion can go', () => {
  it('not in a code block (no marks there)', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const { from, to } = range(doc, 'const minutes = 15')
    for (const kind of ['delete', 'replace', 'insert'] as const) {
      expect(() => A.edit(doc, KIND, (tr) => proposeSuggestion(tr, { id: 'c', kind, from, to, text: 'x' }), 'test')).toThrow(SuggestionTargetError)
    }
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
  })

  it('refuses empty text, an empty range and a range outside the document', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const { from, to } = range(doc, '15 minutes', 'older than ')
    const attempt = (p: ProposedSuggestion) => {
      try {
        A.edit(doc, KIND, (tr) => proposeSuggestion(tr, p), 'test')
        return 'ok'
      } catch (e) {
        return e instanceof SuggestionTargetError ? e.reason : String(e)
      }
    }
    expect(attempt({ id: 'e', kind: 'insert', from, to, text: '' })).toBe('empty')
    expect(attempt({ id: 'e', kind: 'delete', from, to: from })).toBe('empty')
    expect(attempt({ id: 'e', kind: 'replace', from, to, text: '' })).toBe('empty')
    expect(attempt({ id: 'e', kind: 'delete', from: to, to: from })).toBe('range')
    expect(attempt({ id: 'e', kind: 'delete', from, to: 10_000_000 })).toBe('range')
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
  })

  it('a deletion across two blocks reads as two lines and is decided whole', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const first = range(doc, 'SHALL refuse it')
    const second = range(doc, 'WHEN a code block')
    A.edit(doc, KIND, (tr) => proposeSuggestion(tr, { id: 'two', kind: 'delete', from: first.from, to: second.to }), 'test')
    const s = suggestionsIn(A.read(doc, KIND)).get('two')!
    expect(s.deleted).toBe('SHALL refuse it\nWHEN a code block')
    expect(s.parts).toHaveLength(2)
    decide(doc, 'two', 'reject')
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
  })
})

describe('reading suggestions', () => {
  it('lists them in document order, finds the ids at a position, and answers false for a missing one', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'late', kind: 'delete', exact: ' THEN the system SHALL keep it' })
    propose(doc, { id: 'early', kind: 'replace', exact: 'web app', text: 'site' })
    const pm = A.read(doc, KIND)
    const all = suggestionsIn(pm)
    expect([...all.keys()]).toEqual(['early', 'late'])
    expect(suggestionIdsAt(pm, all.get('early')!.from + 1)).toEqual(['early'])
    expect(suggestionIdsAt(pm, 1)).toEqual([])
    expect(decide(doc, 'nothing-here', 'accept')).toBe(false)
  })

  it('accepting a deletion of another suggestion’s insertion takes that insertion away (it is then outdated)', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'a', kind: 'insert', exact: 'refuse it', text: ' at once' })
    propose(doc, { id: 'b', kind: 'delete', exact: ' at once' })
    decide(doc, 'b', 'accept')
    expect(suggestionsIn(A.read(doc, KIND)).has('a')).toBe(false)
    expect(A.toMarkdown(doc, KIND)).toBe(REQUIREMENTS)
  })
})

describe('the marks in HTML', () => {
  it('are drawn as <ins> and <del> with data-suggestion-id, and never read back from HTML (a paste is plain text)', () => {
    const schema = specSchema(KIND)
    for (const [name, tag] of [
      ['suggestionInsert', 'ins'],
      ['suggestionDelete', 'del'],
    ] as const) {
      const type = schema.marks[name]!
      expect(type.spec.toDOM!(type.create({ suggestionId: 's1' }), true)).toEqual([tag, { 'data-suggestion-id': 's1' }, 0])
      expect(type.spec.toDOM!(type.create(), true)).toEqual([tag, {}, 0])
      expect(type.spec.parseDOM ?? []).toEqual([])
    }
  })
})

describe('mayAddSuggestions: whether a transaction can bring a suggestion into a document without any (SPC-03 AC8)', () => {
  const schema = specSchema(KIND)
  const fresh = () => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(REQUIREMENTS, KIND).doc) })
  /** The position just after the first occurrence of `text`. */
  const after = (state: EditorState, text: string): number => {
    let at = -1
    state.doc.descendants((node, pos) => {
      if (at === -1 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text) + text.length
      return at === -1
    })
    expect(at).toBeGreaterThan(0)
    return at
  }
  const check = (tr: Transaction, may: boolean) => {
    expect(tr.docChanged).toBe(true)
    expect(mayAddSuggestions(tr)).toBe(may)
    // what it says is so: a false is never wrong
    if (!may) expect(suggestionsIn(tr.doc).size).toBe(0)
    else expect(suggestionsIn(tr.doc).size).toBeGreaterThan(0)
  }

  it('typing, deleting, splitting a block and pasting plain text cannot', () => {
    const state = fresh()
    const at = after(state, 'expire after')
    check(state.tr.insertText(' x', at), false)
    check(state.tr.insertText('typed').insertText(' more'), false)
    check(state.tr.delete(at - 6, at), false)
    let split: Transaction | null = null
    splitBlock(state.apply(state.tr.setSelection(TextSelection.create(state.doc, at))), (tr) => (split = tr))
    check(split!, false)
    check(state.tr.replace(at, at, new Slice(Fragment.from(schema.text('pasted')), 0, 0)), false)
    // any other kind of step counts as one that may (a bold mark is no suggestion, but it is not a replacement)
    expect(mayAddSuggestions(state.tr.addMark(at - 6, at, schema.marks.bold!.create()))).toBe(true)
  })

  it('a suggestion typed, marked, pasted or set on a block can', () => {
    const state = fresh()
    const at = after(state, 'expire after')
    check(state.tr.insert(at, schema.text('new', [suggestionMark(schema, 'insert', 's1')])), true)
    check(state.tr.addMark(at - 6, at, suggestionMark(schema, 'delete', 's2')), true)
    const tr = state.tr
    proposeSuggestion(tr, { id: 's3', kind: 'replace', from: at - 6, to: at, text: 'before' })
    check(tr, true)
    check(state.tr.replace(at, at, new Slice(Fragment.from(schema.text('pasted', [suggestionMark(schema, 'insert', 's4')])), 0, 0)), true)
    // a whole block's `suggestion` attribute (EDT-3)
    let block = -1
    state.doc.forEach((node, offset) => {
      if (block === -1 && node.type.name === 'paragraph') block = offset
    })
    check(state.tr.setNodeAttribute(block, 'suggestion', 'insert:s5'), true)
  })
})

describe('two suggestions for the same text (#1345)', () => {
  const LINE = 'WHEN the link is older than 15 minutes THEN the system SHALL refuse it'
  const marks = (doc: Y.Doc) => suggestionsIn(A.read(doc, KIND))

  it('two replacements of one line are rivals, and accepting one overtakes the other', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 's1', kind: 'replace', exact: LINE, text: 'WHEN the link is old THEN the system SHALL refuse it' })
    propose(doc, { id: 's2', kind: 'replace', exact: LINE, text: 'WHEN the link is too old THEN the system SHALL refuse it' })
    propose(doc, { id: 's3', kind: 'replace', exact: 'expire', text: 'end' })
    expect([...rivalsAmong(marks(doc), ['s1', 's2', 's3'])].sort()).toEqual(['s1', 's2'])
    expect([...rivalsAmong(marks(doc), ['s1', 's3'])]).toEqual([])
    expect(overtakenBy(marks(doc), new Set(['s1']))).toEqual(['s2'])
    expect(overtakenBy(marks(doc), new Set(['s2']))).toEqual(['s1'])
    expect(overtakenBy(marks(doc), new Set(['s3']))).toEqual([])
  })

  it('a change of one word is overtaken by the line it stands in, not the line by the word; both compete', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'word', kind: 'replace', exact: '15 minutes', prefix: 'older than ', text: 'an hour' })
    propose(doc, { id: 'line', kind: 'delete', exact: LINE })
    expect([...rivalsAmong(marks(doc), ['word', 'line'])].sort()).toEqual(['line', 'word'])
    expect(overtakenBy(marks(doc), new Set(['line']))).toEqual(['word'])
    expect(overtakenBy(marks(doc), new Set(['word']))).toEqual([])
  })

  it('two deletions of the same text, two insertions at one place, and changes side by side do not compete', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'd1', kind: 'delete', exact: 'older than ' })
    propose(doc, { id: 'd2', kind: 'delete', exact: 'older than 15 minutes' })
    propose(doc, { id: 'i1', kind: 'insert', exact: 'refuse it', text: ' at once' })
    propose(doc, { id: 'i2', kind: 'insert', exact: 'refuse it', text: ' with a message' })
    propose(doc, { id: 'r1', kind: 'replace', exact: 'sign ', prefix: 'so that I can ', text: 'log ' })
    propose(doc, { id: 'r2', kind: 'replace', exact: 'in.', prefix: 'so that I can sign ', text: 'on.' })
    expect([...rivalsAmong(marks(doc), marks(doc).keys())]).toEqual([])
    expect(overtakenBy(marks(doc), new Set(['i1', 'r1']))).toEqual([])
  })

  it('words written inside a line that another one takes away compete with it, words beside it and words it is about do not', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const at = range(doc, 'WHEN the link is ').to
    propose(doc, { id: 'line', kind: 'replace', exact: LINE, text: 'WHEN the link is old THEN the system SHALL refuse it' })
    // what a person types in Suggesting mode into the line that is struck through
    A.edit(doc, KIND, (tr) => proposeSuggestion(tr, { id: 'typed', kind: 'insert', from: at, to: at, text: 'much ' }), 'test')
    propose(doc, { id: 'beside', kind: 'insert', exact: 'SHALL keep it', text: ' as it is' })
    expect([...rivalsAmong(marks(doc), marks(doc).keys())].sort()).toEqual(['line', 'typed'])
    expect([...rivalsAmong(marks(doc), ['typed', 'beside'])]).toEqual([])
    propose(doc, { id: 'not-that', kind: 'delete', exact: ' as it is' })
    expect([...rivalsAmong(marks(doc), ['beside', 'not-that'])]).toEqual([])
  })

  it('words written into a paragraph that goes as a whole compete with it', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    const start = range(doc, 'Sign-in links for ')
    A.edit(doc, KIND, (tr) => tr.setNodeAttribute(start.from - 1, 'suggestion', 'delete:paragraph'), 'test')
    A.edit(doc, KIND, (tr) => proposeSuggestion(tr, { id: 'typed', kind: 'insert', from: start.from, to: start.from, text: 'Since 2027: ' }), 'test')
    expect([...rivalsAmong(marks(doc), marks(doc).keys())].sort()).toEqual(['paragraph', 'typed'])
  })

  it('a suggestion that also writes somewhere else is not overtaken', () => {
    const doc = A.fromMarkdown(REQUIREMENTS, KIND)
    propose(doc, { id: 'both', kind: 'replace', exact: '15 minutes', prefix: 'older than ', text: 'an hour' })
    propose(doc, { id: 'both', kind: 'insert', exact: 'SHALL keep it', text: ' as it is' })
    propose(doc, { id: 'line', kind: 'replace', exact: LINE, text: 'WHEN the link is old THEN the system SHALL refuse it' })
    expect(overtakenBy(marks(doc), new Set(['line']))).toEqual([])
    expect([...rivalsAmong(marks(doc), ['both', 'line'])].sort()).toEqual(['both', 'line'])
  })
})
