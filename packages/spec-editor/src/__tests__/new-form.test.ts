/**
 * DPH-1, Bring this page to the new form: one suggestion takes lines away and writes their requirement at the end of their group. While it
 * waits the Markdown is what it was; accepted, the line is gone and the requirement is there; rejected, the page is the one before.
 */
import { describe, expect, it } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type * as Y from 'yjs'
import { yjsAdapter as A } from '../collab/adapter.ts'
import { parseSpecMarkdown } from '../codec.ts'
import { hasSuggestion, proposeNewForm } from '../new-form.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, proposeSuggestion, suggestionsIn } from '../suggestions.ts'

const KIND = 'feature' as const
const deep = (ref: string, title: string) => `### ${ref}: ${title}\n\n**User Story:** As a clerk, I want it, so that it is clear.\n\n#### Acceptance Criteria\n\n1. ${title} holds.\n`
const blocks = (markdown: string): ProseMirrorNode[] => (parseSpecMarkdown(markdown, KIND).doc.content ?? []).map((json) => specSchema(KIND).nodeFromJSON(json))

/** Where the text of the block begins that says `words`. */
function at(doc: ProseMirrorNode, words: string): number {
  let found = -1
  doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.textContent.includes(words)) found = pos + 1
  })
  if (found < 0) throw new Error(`no block says ${words}`)
  return found
}

function propose(doc: Y.Doc, id: string, words: string[], requirement: string, isHeading = false): boolean {
  let made = false
  A.edit(doc, KIND, (tr) => {
    const lines = words.map((one) => at(tr.doc, one))
    made = proposeNewForm(tr, { id, at: lines[0]!, isHeading, lines: isHeading ? lines.slice(1) : lines, blocks: blocks(requirement) })
  }, 'test')
  return made
}
const decide = (doc: Y.Doc, id: string, decision: 'accept' | 'reject') => A.edit(doc, KIND, (tr) => void decideSuggestion(tr, id, decision), 'test')

const PAGE = '# Orders\n\nWhat clerks do.\n\n## Behaviour and rules\n\n- REQ-ORD-001: One is one.\n- REQ-ORD-002: Two is two.\n  - Two is a pair.\n- REQ-ORD-003: Three is three.\n\n## Edge cases\n\n- REQ-ORD-004: Four is four.\n'

describe('a new form that waits', () => {
  it('leaves the Markdown as it is, stands at the end of its group, and each is decided alone', () => {
    const doc = A.fromMarkdown(PAGE, KIND)
    expect(propose(doc, 'one', ['One is one'], deep('REQ-ORD-001', 'One'))).toBe(true)
    expect(propose(doc, 'two', ['Two is two', 'Two is a pair'], deep('REQ-ORD-002', 'Two'))).toBe(true)
    expect(propose(doc, 'four', ['Four is four'], deep('REQ-ORD-004', 'Four'))).toBe(true)
    expect(A.toMarkdown(doc, KIND)).toBe(PAGE)
    expect([...suggestionsIn(A.read(doc, KIND)).keys()].sort()).toEqual(['four', 'one', 'two'])

    decide(doc, 'two', 'accept')
    expect(A.toMarkdown(doc, KIND)).toBe(`# Orders\n\nWhat clerks do.\n\n## Behaviour and rules\n\n- REQ-ORD-001: One is one.\n- REQ-ORD-003: Three is three.\n\n${deep('REQ-ORD-002', 'Two')}\n## Edge cases\n\n- REQ-ORD-004: Four is four.\n`)
    decide(doc, 'one', 'reject')
    decide(doc, 'four', 'accept')
    // the last rule of a group takes its list with it
    expect(A.toMarkdown(doc, KIND)).toBe(`# Orders\n\nWhat clerks do.\n\n## Behaviour and rules\n\n- REQ-ORD-001: One is one.\n- REQ-ORD-003: Three is three.\n\n${deep('REQ-ORD-002', 'Two')}\n## Edge cases\n\n${deep('REQ-ORD-004', 'Four')}`)
    expect(suggestionsIn(A.read(doc, KIND)).size).toBe(0)
  })

  it('rejected, the page is letter for letter the one before', () => {
    const doc = A.fromMarkdown(PAGE, KIND)
    for (const [id, words] of [['one', 'One is one'], ['three', 'Three is three']] as const) propose(doc, id, [words], deep('REQ-ORD-009', words))
    decide(doc, 'three', 'reject')
    decide(doc, 'one', 'reject')
    expect(A.toMarkdown(doc, KIND)).toBe(PAGE)
  })

  it('those of one group stand in the order in which they came', () => {
    const doc = A.fromMarkdown(PAGE, KIND)
    propose(doc, 'one', ['One is one'], deep('REQ-ORD-001', 'One'))
    propose(doc, 'three', ['Three is three'], deep('REQ-ORD-003', 'Three'))
    decide(doc, 'three', 'accept')
    decide(doc, 'one', 'accept')
    expect(A.toMarkdown(doc, KIND).match(/^### .*$/gm)).toEqual(['### REQ-ORD-001: One', '### REQ-ORD-003: Three'])
  })

  it('a heading that is a rule stays, and what it gets stands before the requirements that wait below it', () => {
    const page = '# Orders\n\n## Requirements\n\n### REQ-ORD-001: One is one\n\n- One is no two.\n'
    const doc = A.fromMarkdown(page, KIND)
    expect(propose(doc, 'one', ['One is one', 'One is no two'], '#### Acceptance Criteria\n\n1. One is no two.\n', true)).toBe(true)
    expect(A.toMarkdown(doc, KIND)).toBe(page)
    decide(doc, 'one', 'accept')
    expect(A.toMarkdown(doc, KIND)).toBe('# Orders\n\n## Requirements\n\n### REQ-ORD-001: One is one\n\n#### Acceptance Criteria\n\n1. One is no two.\n')
  })

  it('does not touch a line on which something waits, whoever suggested it', () => {
    const doc = A.fromMarkdown(PAGE, KIND)
    A.edit(doc, KIND, (tr) => {
      const from = at(tr.doc, 'One is one')
      proposeSuggestion(tr, { id: 'person', kind: 'replace', from, to: from + 3, text: 'Uno' })
    }, 'test')
    const before = JSON.stringify(A.read(doc, KIND).toJSON())
    expect(hasSuggestion(A.read(doc, KIND), at(A.read(doc, KIND), 'is one'))).toBe(true)
    expect(propose(doc, 'one', ['is one'], deep('REQ-ORD-001', 'One'))).toBe(false)
    // nor its new form a second time
    expect(propose(doc, 'three', ['Three is three'], deep('REQ-ORD-003', 'Three'))).toBe(true)
    expect(propose(doc, 'again', ['Three is three'], deep('REQ-ORD-003', 'Three'))).toBe(false)
    decide(doc, 'three', 'reject')
    expect(JSON.stringify(A.read(doc, KIND).toJSON())).toBe(before)
  })
})
