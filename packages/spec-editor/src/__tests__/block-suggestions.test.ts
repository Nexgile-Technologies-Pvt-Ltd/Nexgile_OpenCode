/**
 * Whole-block suggestions (SPC-04 marks plus the block's `suggestion` attribute; SAG-01's agent jobs): a pending
 * inserted block is left out of the Markdown, a pending deleted block stays in it, and a decision keeps or removes each
 * block whole, so accepting gives exactly the agent's Markdown and rejecting exactly the text before it. Blocks whose
 * text takes no marks (code blocks, horizontal rules, task lines with `_Requirements:_`) and tables (EDT-4) are proposed
 * whole too.
 */
import { describe, expect, it } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import type * as Y from 'yjs'
import { yjsAdapter as A } from '../collab/adapter.ts'
import { parseSpecMarkdown } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { blockSuggestionOf, decideSuggestion, ownInsertedText, proposeBlockSuggestion, proposeInsertions, proposeSuggestion, suggestionsIn, SuggestionTargetError, withoutTheirHeading } from '../suggestions.ts'
import { insertTask, readSpecTasks } from '../tasks.ts'

/** The top-level blocks of `markdown` as nodes of `kind`'s schema. */
function blocksOf(markdown: string, kind: SpecDocumentKind): ProseMirrorNode[] {
  return (parseSpecMarkdown(markdown, kind).doc.content ?? []).map((json) => specSchema(kind).nodeFromJSON(json))
}

/** Where each top-level block of the live document starts, and the document's end. */
function offsets(doc: Y.Doc, kind: SpecDocumentKind): { starts: number[]; end: number } {
  const pm = A.read(doc, kind)
  const starts: number[] = []
  pm.forEach((_block, offset) => starts.push(offset))
  return { starts, end: pm.content.size }
}

function propose(doc: Y.Doc, kind: SpecDocumentKind, id: string, from: number, to: number, markdown: string): void {
  A.edit(doc, kind, (tr) => proposeBlockSuggestion(tr, { id, from, to, blocks: markdown ? blocksOf(markdown, kind) : [] }), 'test')
}

function decide(doc: Y.Doc, kind: SpecDocumentKind, id: string, decision: 'accept' | 'reject'): boolean {
  let found = false
  A.edit(doc, kind, (tr) => (found = decideSuggestion(tr, id, decision)), 'test')
  return found
}

const REQUIREMENTS_LINE = '# Requirements Document: Session timeout\n'
const REQUIREMENT = `### Requirement 1: Warn before signing out

**User Story:** As a signed-in person, I want a warning, so that I can stay signed in.

#### Acceptance Criteria

1. WHEN 25 minutes pass without input THEN the system SHALL show a warning
2. WHEN the person answers the warning THEN the system SHALL keep the session
`

describe('a pending whole-block insertion', () => {
  const cases: { name: string; kind: SpecDocumentKind; base: string; added: string }[] = [
    { name: 'requirements: heading, paragraphs and a numbered list', kind: 'requirements', base: REQUIREMENTS_LINE, added: `\n${REQUIREMENT}` },
    { name: 'tasks: a task list with nested lines and _Requirements:_ lines', kind: 'tasks', base: '# Implementation Plan\n', added: '\n- [ ] 1. Add the timer\n  - Start it on sign-in\n  - _Requirements: 1.1_\n- [ ] 2. Warn the person\n  - _Requirements: 1.2_\n' },
    { name: 'design: a table, a quote, a Mermaid diagram, a rule and a nested list', kind: 'design', base: '# Design Document\n', added: '\n| Part | Owner |\n|---|---|\n| Timer | web |\n\n> Keep it simple.\n\n```mermaid\ngraph TD\n  A[Input] --> B[Timer]\n```\n\n---\n\n1. one\n   - nested\n' },
    { name: 'an empty document', kind: 'requirements', base: '', added: '# Requirements Document\n\nIntroduction.\n' },
    { name: 'text in other scripts, right-to-left text and emoji', kind: 'requirements', base: REQUIREMENTS_LINE, added: '\nمرحبا بالعالم — שלום 🌍 é\n' },
  ]
  for (const c of cases) {
    it(`${c.name}: left out until accepted, then exactly the agent's Markdown; rejected, exactly the text before`, () => {
      const added = blocksOf(c.base + c.added, c.kind).slice(c.base ? blocksOf(c.base, c.kind).length : 0)
      for (const decision of ['accept', 'reject'] as const) {
        const doc = A.fromMarkdown(c.base, c.kind)
        const { end } = offsets(doc, c.kind)
        A.edit(doc, c.kind, (tr) => proposeBlockSuggestion(tr, { id: 'agent-1', from: end, to: end, blocks: added }), 'test')
        expect(A.toMarkdown(doc, c.kind)).toBe(c.base)
        const s = suggestionsIn(A.read(doc, c.kind)).get('agent-1')!
        expect(s.kind).toBe('insert')
        expect(s.parts.every((p) => p.block === true && p.kind === 'insert')).toBe(true)
        expect(s.parts).toHaveLength(added.length)
        expect(decide(doc, c.kind, 'agent-1', decision)).toBe(true)
        expect(A.toMarkdown(doc, c.kind)).toBe(decision === 'accept' ? c.base + c.added : c.base)
        expect(suggestionsIn(A.read(doc, c.kind)).size).toBe(0)
        A.read(doc, c.kind).forEach((block) => expect(blockSuggestionOf(block)).toBeNull())
      }
    })
  }

  it('reads as the text of its blocks, one line each, a task line with its requirements', () => {
    const doc = A.fromMarkdown('# Implementation Plan\n', 'tasks')
    const { end } = offsets(doc, 'tasks')
    propose(doc, 'tasks', 't', end, end, '- [ ] 1. Add the timer\n  - _Requirements: 1.1_\n')
    expect(suggestionsIn(A.read(doc, 'tasks')).get('t')!.inserted).toBe('Add the timer\nRequirements: 1.1')
  })

  it('marks every piece of text that takes marks, so the editor draws it like any insertion', () => {
    const doc = A.fromMarkdown(REQUIREMENTS_LINE, 'requirements')
    const { end } = offsets(doc, 'requirements')
    propose(doc, 'requirements', 'm', end, end, REQUIREMENT)
    let unmarked = 0
    A.read(doc, 'requirements').descendants((node) => {
      if (node.isText && !node.marks.some((m) => m.type.name === 'suggestionInsert' && m.attrs.suggestionId === 'm') && node.text) unmarked++
      return true
    })
    // the title line was there before
    expect(unmarked).toBe(1)
  })
})

describe('what a suggestion holds itself (#1121)', () => {
  const own = (doc: Y.Doc, id: string) => {
    const pm = A.read(doc, 'requirements')
    return ownInsertedText(pm, suggestionsIn(pm).get(id)!)
  }
  /** Where `words` stand in the live document. */
  const find = (doc: Y.Doc, words: string) => {
    const at = A.findQuote(doc, 'requirements', { exact: words, prefix: '', suffix: '' })
    return { from: at.from!, to: at.to! }
  }
  const pending = () => {
    const doc = A.fromMarkdown(REQUIREMENTS_LINE, 'requirements')
    propose(doc, 'requirements', 'first', offsets(doc, 'requirements').end, offsets(doc, 'requirements').end, REQUIREMENT)
    return doc
  }

  it('leaves out what other pending suggestions put into it, and keeps what they would delete', () => {
    const doc = pending()
    const before = own(doc, 'first')
    expect(before).toBe(suggestionsIn(A.read(doc, 'requirements')).get('first')!.inserted)
    A.edit(doc, 'requirements', (tr) => proposeSuggestion(tr, { id: 'second', kind: 'replace', ...find(doc, '25 minutes'), text: '20 minutes 🕰️' }), 'test')
    expect(suggestionsIn(A.read(doc, 'requirements')).get('first')!.inserted).not.toBe(before)
    expect(own(doc, 'first')).toBe(before)
  })

  it('holds what somebody typed into it, and what an accepted suggestion left there', () => {
    const typed = pending()
    A.edit(typed, 'requirements', (tr) => tr.insertText('long ', find(typed, '25 minutes').from), 'editor')
    expect(own(typed, 'first')).toContain('WHEN long 25 minutes pass')
    const decided = pending()
    A.edit(decided, 'requirements', (tr) => proposeSuggestion(tr, { id: 'second', kind: 'replace', ...find(decided, '25 minutes'), text: '20 minutes' }), 'test')
    expect(decide(decided, 'requirements', 'second', 'accept')).toBe(true)
    expect(own(decided, 'first')).toContain('WHEN 20 minutes pass')
  })
})

describe('a suggestion inside the inserted words of another one (#1121)', () => {
  const ways = [
    { name: 'a replacement in the middle', exact: '25 minutes', text: '20 minutes', all: 'Deploy. Wait for 20 minutes. Then go.' },
    { name: 'a replacement at the end', exact: 'Then go.', text: 'Then stop.', all: 'Deploy. Wait for 25 minutes. Then stop.' },
    { name: 'words between its words', exact: null, text: ' long', all: 'Deploy. Wait for long 25 minutes. Then go.' },
  ]
  for (const way of ways) {
    it(`${way.name}: accepted, it waits with the other one and goes or stays with it`, () => {
      for (const decision of ['accept', 'reject'] as const) {
        const doc = A.fromMarkdown('Deploy.\n', 'design')
        const at = (words: string) => A.findQuote(doc, 'design', { exact: words, prefix: '', suffix: '' })
        A.edit(doc, 'design', (tr) => proposeSuggestion(tr, { id: 'outer', kind: 'insert', from: 0, to: at('Deploy.').to!, text: ' Wait for 25 minutes. Then go.' }), 'test')
        const place = way.exact === null ? { kind: 'insert' as const, from: 0, to: at('Wait for').to! } : { kind: 'replace' as const, from: at(way.exact).from!, to: at(way.exact).to! }
        A.edit(doc, 'design', (tr) => proposeSuggestion(tr, { id: 'inner', ...place, text: way.text }), 'test')
        expect(decide(doc, 'design', 'inner', 'accept')).toBe(true)
        expect(A.toMarkdown(doc, 'design')).toBe('Deploy.\n')
        expect(decide(doc, 'design', 'outer', decision)).toBe(true)
        expect(A.toMarkdown(doc, 'design')).toBe(decision === 'accept' ? `${way.all}\n` : 'Deploy.\n')
      }
    })
  }

  it('words after its last one are the document\'s own', () => {
    const doc = A.fromMarkdown('Deploy.\n', 'design')
    const end = () => A.read(doc, 'design').content.size - 1
    A.edit(doc, 'design', (tr) => proposeSuggestion(tr, { id: 'outer', kind: 'insert', from: 0, to: end(), text: ' Wait.' }), 'test')
    A.edit(doc, 'design', (tr) => proposeSuggestion(tr, { id: 'inner', kind: 'insert', from: 0, to: end(), text: ' Go.' }), 'test')
    decide(doc, 'design', 'inner', 'accept')
    expect(A.toMarkdown(doc, 'design')).toBe('Deploy. Go.\n')
  })
})

describe('a whole-block deletion or replacement', () => {
  const DOC = '# Design Document\n\nFirst paragraph.\n\n```ts\nconst minutes = 15\n```\n\n---\n\nLast paragraph.\n'

  it('stays in the Markdown while pending; accepting removes the blocks whole, code block and rule included', () => {
    for (const decision of ['accept', 'reject'] as const) {
      const doc = A.fromMarkdown(DOC, 'design')
      const { starts } = offsets(doc, 'design')
      propose(doc, 'design', 'r', starts[1]!, starts[4]!, 'One new paragraph.\n')
      expect(A.toMarkdown(doc, 'design')).toBe(DOC)
      const s = suggestionsIn(A.read(doc, 'design')).get('r')!
      expect(s.kind).toBe('replace')
      expect(s.deleted).toBe('First paragraph.\nconst minutes = 15\n---')
      decide(doc, 'design', 'r', decision)
      expect(A.toMarkdown(doc, 'design')).toBe(decision === 'accept' ? '# Design Document\n\nOne new paragraph.\n\nLast paragraph.\n' : DOC)
    }
  })

  it('a deletion of every block leaves an empty document', () => {
    const doc = A.fromMarkdown(DOC, 'design')
    const { end } = offsets(doc, 'design')
    propose(doc, 'design', 'all', 0, end, '')
    expect(suggestionsIn(A.read(doc, 'design')).get('all')!.kind).toBe('delete')
    decide(doc, 'design', 'all', 'accept')
    expect(A.toMarkdown(doc, 'design')).toBe('')
  })

  it('a block a person suggested inside before keeps that suggestion when the whole-block one is rejected', () => {
    const doc = A.fromMarkdown(DOC, 'design')
    const found = A.findQuote(doc, 'design', { exact: 'First', prefix: '', suffix: '' })
    A.edit(doc, 'design', (tr) => proposeSuggestion(tr, { id: 'person', kind: 'replace', from: found.from!, to: found.to!, text: 'Opening' }), 'test')
    const { starts } = offsets(doc, 'design')
    propose(doc, 'design', 'agent', starts[1]!, starts[2]!, '')
    decide(doc, 'design', 'agent', 'reject')
    expect(suggestionsIn(A.read(doc, 'design')).get('person')!.kind).toBe('replace')
    decide(doc, 'design', 'person', 'accept')
    expect(A.toMarkdown(doc, 'design')).toBe(DOC.replace('First paragraph.', 'Opening paragraph.'))
  })
})

describe('in the CRDT', () => {
  it('the block attribute and the marks survive the round trip to another document, and one decision reaches it', () => {
    const doc = A.fromMarkdown(REQUIREMENTS_LINE, 'requirements')
    const { end } = offsets(doc, 'requirements')
    propose(doc, 'requirements', 'crdt', end, end, REQUIREMENT)
    const other = A.createDoc()
    A.applyUpdate(other, A.encodeState(doc), 'test')
    expect(A.toMarkdown(other, 'requirements')).toBe(REQUIREMENTS_LINE)
    expect(suggestionsIn(A.read(other, 'requirements')).get('crdt')!.parts.filter((p) => p.block)).toHaveLength(blocksOf(REQUIREMENT, 'requirements').length)
    const before = A.encodeState(doc)
    decide(doc, 'requirements', 'crdt', 'accept')
    A.applyUpdate(other, A.encodeState(doc), 'test')
    expect(before.length).toBeGreaterThan(0)
    expect(A.toMarkdown(other, 'requirements')).toBe(`${REQUIREMENTS_LINE}\n${REQUIREMENT}`)
  })

  it('is drawn as data attributes and never read back from HTML', () => {
    const schema = specSchema('requirements')
    const [block] = blocksOf('Para.\n', 'requirements')
    const pending = block!.type.create({ ...block!.attrs, suggestion: 'insert:html-1' }, block!.content)
    const spec = pending.type.spec.toDOM!(pending) as unknown as [string, Record<string, string>]
    expect(spec[1]).toMatchObject({ 'data-suggestion-block': 'insert', 'data-suggestion-id': 'html-1' })
    const parsed = schema.nodes.paragraph!.spec.parseDOM ?? []
    expect(parsed.length).toBeGreaterThan(0)
    expect(schema.nodes.paragraph!.spec.attrs?.suggestion?.default).toBeNull()
  })
})

describe('one suggestion at several places (RUL-1: the ids of rules)', () => {
  const FEATURE = '# Billing\n\n## Requirements\n\n- **Refunds** over 500 need approval.\n- An invoice has a number.\n'
  /** The start of each list item's words. */
  const starts = (doc: Y.Doc): number[] => {
    const at: number[] = []
    A.read(doc, 'feature').descendants((node, pos) => {
      if (node.isTextblock && node.type.name === 'paragraph') at.push(pos + 1)
    })
    return at
  }
  const number = (doc: Y.Doc, order: (at: Array<{ pos: number; text: string }>) => Array<{ pos: number; text: string }> = (at) => at) =>
    A.edit(doc, 'feature', (tr) => proposeInsertions(tr, { id: 'ids', at: order(starts(doc).map((pos, i) => ({ pos, text: `REQ-BIL-00${i + 1}: ` }))) }), 'test')

  it('waits in the text, and is accepted or rejected as one, whatever the order of the places', () => {
    for (const order of [(at: Array<{ pos: number; text: string }>) => at, (at: Array<{ pos: number; text: string }>) => [...at].reverse()]) {
      const doc = A.fromMarkdown(FEATURE, 'feature')
      number(doc, order)
      expect([...suggestionsIn(A.read(doc, 'feature')).keys()]).toEqual(['ids'])
      expect(A.toMarkdown(doc, 'feature')).toBe(FEATURE)
      expect(decide(doc, 'feature', 'ids', 'accept')).toBe(true)
      // the id is not bold, although the rule begins with a bold word
      expect(A.toMarkdown(doc, 'feature')).toBe(FEATURE.replace('- **Refunds**', '- REQ-BIL-001: **Refunds**').replace('- An', '- REQ-BIL-002: An'))
    }
    const rejected = A.fromMarkdown(FEATURE, 'feature')
    number(rejected)
    expect(decide(rejected, 'feature', 'ids', 'reject')).toBe(true)
    expect(A.toMarkdown(rejected, 'feature')).toBe(FEATURE)
  })

  it('refuses no place, no words, a place outside the text or between blocks, and code', () => {
    const attempt = (markdown: string, at: (doc: ProseMirrorNode) => Array<{ pos: number; text: string }>) => {
      const doc = A.fromMarkdown(markdown, 'feature')
      try {
        A.edit(doc, 'feature', (tr) => proposeInsertions(tr, { id: 'x', at: at(tr.doc) }), 'test')
        return 'written'
      } catch (err) {
        return err instanceof SuggestionTargetError ? err.reason : String(err)
      }
    }
    expect(attempt(FEATURE, () => [])).toBe('empty')
    expect(attempt(FEATURE, () => [{ pos: 1, text: '' }])).toBe('empty')
    expect(attempt(FEATURE, (d) => [{ pos: d.content.size + 1, text: 'x' }])).toBe('range')
    expect(attempt(FEATURE, () => [{ pos: 1.5, text: 'x' }])).toBe('range')
    expect(attempt(FEATURE, () => [{ pos: 0, text: 'x' }])).toBe('not_text')
    expect(attempt('```\ncode\n```\n', () => [{ pos: 1, text: 'x' }])).toBe('marks_not_allowed')
    expect(attempt(FEATURE, () => [{ pos: 1, text: 'x' }])).toBe('written')
  })
})

describe('where a whole-block suggestion can go', () => {
  it('refuses a place inside a block, an empty change, a block that is already one, front matter and an empty block', () => {
    const attempt = (kind: SpecDocumentKind, markdown: string, change: (doc: ProseMirrorNode) => { from: number; to: number; blocks: ProseMirrorNode[] }) => {
      const doc = A.fromMarkdown(markdown, kind)
      try {
        A.edit(doc, kind, (tr) => proposeBlockSuggestion(tr, { id: 'x', ...change(tr.doc) }), 'test')
        return 'written'
      } catch (err) {
        return err instanceof SuggestionTargetError ? err.reason : String(err)
      }
    }
    const para = blocksOf('Para.\n', 'requirements')
    expect(attempt('requirements', REQUIREMENTS_LINE, () => ({ from: 2, to: 2, blocks: para }))).toBe('range')
    expect(attempt('requirements', REQUIREMENTS_LINE, (d) => ({ from: d.content.size, to: d.content.size, blocks: [] }))).toBe('empty')
    expect(attempt('requirements', REQUIREMENTS_LINE, (d) => ({ from: 0, to: d.content.size + 1, blocks: [] }))).toBe('range')
    const pending = para[0]!.type.create({ ...para[0]!.attrs, suggestion: 'insert:other' }, para[0]!.content)
    expect(attempt('requirements', REQUIREMENTS_LINE, (d) => ({ from: d.content.size, to: d.content.size, blocks: [pending] }))).toBe('range')
    const empty = specSchema('requirements').nodes.paragraph!.create()
    expect(attempt('requirements', REQUIREMENTS_LINE, (d) => ({ from: d.content.size, to: d.content.size, blocks: [empty] }))).toBe('empty')
    const steering = '---\ninclusion: always\n---\n\n# Product\n\nOld.\n'
    const heading = blocksOf('# X\n', 'steering').filter((b) => b.type.name === 'heading')
    expect(attempt('steering', steering, () => ({ from: 0, to: 0, blocks: heading }))).toBe('not_text')
    expect(attempt('steering', steering, (d) => ({ from: 0, to: d.firstChild!.nodeSize, blocks: [] }))).toBe('marks_not_allowed')
    expect(attempt('steering', steering, (d) => ({ from: d.content.size, to: d.content.size, blocks: heading }))).toBe('written')
  })

  it('a second whole-block suggestion cannot claim blocks another one deletes', () => {
    const doc = A.fromMarkdown('# T\n\nOne.\n\nTwo.\n', 'requirements')
    const { starts } = offsets(doc, 'requirements')
    propose(doc, 'requirements', 'first', starts[1]!, starts[2]!, '')
    expect(() => propose(doc, 'requirements', 'second', starts[1]!, starts[2]!, '')).toThrow(SuggestionTargetError)
  })

  it('leaves inline suggestions as they were (no block attribute, decided as text)', () => {
    const md = '# T\n\nSign in.\n'
    const state = EditorState.create({ schema: specSchema('requirements'), doc: specSchema('requirements').nodeFromJSON(parseSpecMarkdown(md, 'requirements').doc) })
    const tr = state.tr
    let at = 0
    tr.doc.descendants((n, pos) => {
      if (n.isText && n.text === 'Sign in.') at = pos
      return true
    })
    proposeSuggestion(tr, { id: 'inline', kind: 'delete', from: at, to: at + 'Sign in.'.length })
    expect(suggestionsIn(tr.doc).get('inline')!.parts.some((p) => p.block)).toBe(false)
    decideSuggestion(tr, 'inline', 'accept')
    // the emptied paragraph goes with its text (#1121): an empty list item or heading would be written to the Markdown
    expect(tr.doc.childCount).toBe(1)
  })
})

describe('the plan of a tasks document while suggestions wait', () => {
  const SUGGESTED = '- [ ] 1. Build the empty service\n  - It answers its health check\n  - _Requirements: 1.1_\n- [ ] 2. Send the messages\n'
  const add = (doc: Y.Doc, title: string, key: string, more: { first?: boolean } = {}) => {
    let id = null as string | null
    A.edit(doc, 'tasks', (tr) => (id = insertTask(tr, { title, meta: [['Item', key]], ...more })), 'test')
    return id
  }
  const tasks = (doc: Y.Doc) => readSpecTasks(A.read(doc, 'tasks'))

  it('gives the lines a suggestion adds as waiting, with their text, and leaves the ids of the plan to the plan', () => {
    const doc = A.fromMarkdown('# Implementation Plan\n\n- [x] 1. Choose the name\n', 'tasks')
    propose(doc, 'tasks', 's1', offsets(doc, 'tasks').starts[1]!, offsets(doc, 'tasks').starts[1]!, SUGGESTED)
    expect(tasks(doc).map((t) => [t.waiting, t.writtenId, t.title, t.requirements])).toEqual([
      [true, '1', 'Build the empty service', ['1.1']],
      [true, '2', 'Send the messages', []],
      [false, '1', 'Choose the name', []],
    ])
    expect(tasks(doc).find((t) => !t.waiting)).toMatchObject({ id: '1', state: 'x', line: 3 })
    expect(new Set(tasks(doc).map((t) => t.id)).size).toBe(3)
  })

  for (const decision of ['accept', 'reject'] as const) {
    it(`a new line is no part of a suggested list, so it keeps its title and stays when that is ${decision}ed`, () => {
      const doc = A.fromMarkdown('# Implementation Plan\n', 'tasks')
      propose(doc, 'tasks', 's1', offsets(doc, 'tasks').end, offsets(doc, 'tasks').end, SUGGESTED)
      expect(add(doc, 'Call the crew', 'WN-1')).toBe('3')
      expect(add(doc, 'Tell the press', 'WN-2')).toBe('4')
      expect(tasks(doc).filter((t) => !t.waiting).map((t) => [t.id, t.title, t.itemKey])).toEqual([['3', 'Call the crew', 'WN-1'], ['4', 'Tell the press', 'WN-2']])
      expect(A.toMarkdown(doc, 'tasks')).toBe('# Implementation Plan\n\n- [ ] 3. Call the crew\n  - _Item: WN-1_\n- [ ] 4. Tell the press\n  - _Item: WN-2_\n')
      decide(doc, 'tasks', 's1', decision)
      expect(tasks(doc).map((t) => [t.id, t.waiting])).toEqual((decision === 'accept' ? ['1', '2', '3', '4'] : ['3', '4']).map((id) => [id, false]))
      expect(A.toMarkdown(doc, 'tasks')).toContain('- [ ] 3. Call the crew\n  - _Item: WN-1_\n- [ ] 4. Tell the press\n')
    })

    it(`a new line is no part of a list that a suggestion writes anew, so it stays when that is ${decision}ed`, () => {
      const doc = A.fromMarkdown('# Implementation Plan\n\n- [ ] 1. Old way\n', 'tasks')
      const { starts, end } = offsets(doc, 'tasks')
      propose(doc, 'tasks', 's1', starts[1]!, end, SUGGESTED)
      expect(add(doc, 'Call the crew', 'WN-1')).toBe('3')
      expect(add(doc, 'Before all', 'WN-2', { first: true })).toBe('4')
      decide(doc, 'tasks', 's1', decision)
      const left = tasks(doc).map((t) => t.title)
      expect(left).toEqual(expect.arrayContaining(['Call the crew', 'Before all']))
      expect(left.includes('Old way')).toBe(decision === 'reject')
      expect(left.includes('Send the messages')).toBe(decision === 'accept')
    })
  }
})

describe('text that belongs to a section which is only suggested yet (DPH-4)', () => {
  const kind = 'requirements' as const
  const criterion = '3. WHEN nobody answers THEN the system SHALL sign out\n'
  const early = (doc: Y.Doc, ...ids: string[]) => withoutTheirHeading(A.read(doc, kind), new Set(ids))
  /** The page with a requirement that `draft` adds, and an answer behind its criteria. */
  function drafted(base = REQUIREMENTS_LINE, added = REQUIREMENT): Y.Doc {
    const doc = A.fromMarkdown(base, kind)
    propose(doc, kind, 'draft', offsets(doc, kind).end, offsets(doc, kind).end, added)
    propose(doc, kind, 'answer', offsets(doc, kind).end, offsets(doc, kind).end, criterion)
    return doc
  }

  it('waits as long as the heading above it is suggested, unless both are accepted together', () => {
    const doc = drafted()
    expect(early(doc, 'answer')).toEqual(['answer'])
    expect(early(doc, 'answer', 'draft')).toEqual([])
    expect(early(doc, 'draft')).toEqual([])
    expect(early(doc, 'gone')).toEqual([])
    decide(doc, kind, 'draft', 'accept')
    expect(early(doc, 'answer')).toEqual([])
  })

  it('goes in when the heading is there: only further criteria are suggested, the heading gets other words, or there is none', () => {
    const [heading, story, , criteria] = REQUIREMENT.split('\n\n')
    expect(early(drafted(`${REQUIREMENTS_LINE}\n${heading}\n\n${story}\n`, criteria), 'answer')).toEqual([])
    expect(early(drafted('Words without a heading.\n', criteria), 'answer')).toEqual([])
    const renamed = A.fromMarkdown(`${REQUIREMENTS_LINE}\n${REQUIREMENT}`, kind)
    const { starts, end } = offsets(renamed, kind)
    propose(renamed, kind, 'words', starts[3]!, starts[4]!, '#### Criteria\n')
    propose(renamed, kind, 'answer', offsets(renamed, kind).end, offsets(renamed, kind).end, criterion)
    expect(offsets(renamed, kind).end).toBeGreaterThan(end)
    expect(early(renamed, 'answer')).toEqual([])
  })

  it('an answer that brings the heading of the criteria waits for the requirement above it', () => {
    const doc = A.fromMarkdown(REQUIREMENTS_LINE, kind)
    propose(doc, kind, 'draft', offsets(doc, kind).end, offsets(doc, kind).end, '### Requirement 1: Sign out\n')
    propose(doc, kind, 'answer', offsets(doc, kind).end, offsets(doc, kind).end, '#### Acceptance Criteria\n\n1. THE system SHALL sign out\n')
    expect(early(doc, 'answer')).toEqual(['answer'])
  })
})
