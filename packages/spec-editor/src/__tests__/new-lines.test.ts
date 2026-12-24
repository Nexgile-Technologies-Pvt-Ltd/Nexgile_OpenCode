/** Where a program's text with lines of its own goes beside a quote (#1240), and what the document says once it is accepted. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { findQuoteInDoc } from '../collab/adapter.ts'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { newLinesPlace, type NewLinesPlace } from '../new-lines.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, proposeBlockSuggestion } from '../suggestions.ts'

const REQUIREMENTS = `# Requirements Document

### Requirement 1: Door

#### Acceptance Criteria

1. WHEN a guest rings THE SYSTEM SHALL open the door

   _Quality target: Answer time_

2. WHEN nobody rings THE SYSTEM SHALL wait

### Requirement 2: Bell

_What the bell does._
`

const open = (markdown: string, kind: SpecDocumentKind = 'requirements') => specSchema(kind).nodeFromJSON(parseSpecMarkdown(markdown, kind).doc)
const find = (doc: ReturnType<typeof open>, exact: string) => {
  const found = findQuoteInDoc(doc, { exact, prefix: '', suffix: '' })
  if (found.from === undefined || found.to === undefined) throw new Error(`"${exact}" occurs ${found.count} times`)
  return { from: found.from, to: found.to }
}
const place = (markdown: string, kind: 'insert' | 'replace', exact: string, text: string, documentKind: SpecDocumentKind = 'requirements'): NewLinesPlace => {
  const doc = open(markdown, documentKind)
  return newLinesPlace(doc, { kind, ...find(doc, exact), text })
}
/** The Markdown once these suggestions, one after the other, are accepted. */
const accepted = (markdown: string, changes: Array<['insert' | 'replace', string, string]>, documentKind: SpecDocumentKind = 'requirements') => {
  let state = EditorState.create({ doc: open(markdown, documentKind) })
  changes.forEach(([kind, exact, text], i) => {
    const at = newLinesPlace(state.doc, { kind, ...find(state.doc, exact), text })
    if (at === 'inline' || 'refused' in at) throw new Error(JSON.stringify(at))
    const tr = state.tr
    const blocks = (parseSpecMarkdown(at.markdown, documentKind).doc.content ?? []).map((json) => state.schema.nodeFromJSON(json))
    proposeBlockSuggestion(tr, { id: `s${i}`, from: at.from, to: at.to, blocks })
    state = state.apply(tr)
  })
  // while it waits, the Markdown is as it was
  expect(serializeSpecDoc(state.doc)).toBe(markdown)
  changes.forEach((_, i) => {
    const tr = state.tr
    decideSuggestion(tr, `s${i}`, 'accept')
    state = state.apply(tr)
  })
  return serializeSpecDoc(state.doc)
}

describe('a text with lines of its own beside a quote', () => {
  test('a further criterion is a line of its own after its list, with what belongs to it', () => {
    const text = '\n\n3. WHEN it is night THE SYSTEM SHALL ring softly.\n\n   _Quality target: Quiet_'
    const markdown = accepted(REQUIREMENTS, [['insert', 'WHEN nobody rings THE SYSTEM SHALL wait', text]])
    expect(markdown).toContain('2. WHEN nobody rings THE SYSTEM SHALL wait\n\n3. WHEN it is night THE SYSTEM SHALL ring softly.\n\n   _Quality target: Quiet_\n\n### Requirement 2')
    // also when the quote is an earlier item: the items of a list have no place of their own
    expect(accepted(REQUIREMENTS, [['insert', 'WHEN a guest rings THE SYSTEM SHALL open the door', text]])).toBe(markdown)
  })

  test('a second one goes after the first that still waits', () => {
    const markdown = accepted(REQUIREMENTS, [
      ['insert', 'SHALL wait', '\n3. WHEN x THE SYSTEM SHALL y'],
      ['insert', 'SHALL wait', '\n4. WHEN v THE SYSTEM SHALL w'],
    ])
    expect(markdown.indexOf('3. WHEN x')).toBeGreaterThan(0)
    expect(markdown.indexOf('4. WHEN v')).toBeGreaterThan(markdown.indexOf('3. WHEN x'))
  })

  test('a number that the list has, or that waits in another suggestion, is refused with the next free one', () => {
    expect(place(REQUIREMENTS, 'insert', 'SHALL wait', '\n2. WHEN x THE SYSTEM SHALL y')).toEqual({ refused: 'number_taken', number: 2, next: 3 })
    // before an existing list, too
    expect(place(REQUIREMENTS, 'insert', 'Acceptance Criteria', '\n\n1. WHEN x THE SYSTEM SHALL y')).toEqual({ refused: 'number_taken', number: 1, next: 3 })
    const tasks = '# Plan\n\n- [ ] 1. Build the door\n  - Hinges first\n- [ ] 2. Build the bell\n'
    expect(place(tasks, 'insert', 'Build the bell', '\n- [ ] 2. Paint it', 'tasks')).toEqual({ refused: 'number_taken', number: 2, next: 3 })
    expect(accepted(tasks, [['insert', 'Build the bell', '\n- [ ] 3. Paint it']], 'tasks')).toContain('- [ ] 3. Paint it')
  })

  test('a heading or a paragraph after an empty line goes after the whole block of the quote', () => {
    expect(accepted(REQUIREMENTS, [['insert', 'What the bell does.', '\n\nIt rings.\n\n### Requirement 3: Lamp']])).toEndWith('_What the bell does._\n\nIt rings.\n\n### Requirement 3: Lamp\n')
  })

  test('a heading ends with its line: what follows it, also after one line break only, goes below it', () => {
    const design = '# Design\n\n## Overview\n\n## Architecture\n'
    const text = 'The desk uses `night-shop`.\n\n```mermaid\nflowchart LR\n  A --> B\n```'
    for (const start of ['\n', '\n\n', '']) {
      expect(accepted(design, [['insert', 'Overview', `${start}${text}`]], 'design')).toBe(`# Design\n\n## Overview\n\n${text}\n\n## Architecture\n`)
    }
    expect(place(design, 'insert', 'Overview', '\nThe desk.', 'design')).toMatchObject({ markdown: 'The desk.\n' })
    expect(place(design, 'insert', 'Overview', ' of the desk', 'design')).toBe('inline')
  })

  test('a text that goes on in a line and has a list or a diagram below it is refused: they would become words of the line', () => {
    expect(place(REQUIREMENTS, 'insert', 'What the bell does.', ' It rings.\n\n- softly\n- loudly')).toEqual({ refused: 'part_inserted' })
  })

  test('a heading or a list after words of a table stands below the table, for no cell holds one', () => {
    const design = '# Design\n\n| a | b |\n| --- | --- |\n| one | two |\n\nEnd.\n'
    expect(accepted(design, [['insert', 'two', '\n\n### Which number\n\nThe first.'], ['insert', 'one', '\n\n- b']], 'design')).toBe('# Design\n\n| a | b |\n| --- | --- |\n| one | two |\n\n### Which number\n\nThe first.\n\n- b\n\nEnd.\n')
  })

  test('words that go on in the same line, a soft line break, code and a cell or row of a table stay where the quote is', () => {
    expect(place(REQUIREMENTS, 'insert', 'SHALL wait', ' for 5 minutes')).toBe('inline')
    expect(place(REQUIREMENTS, 'insert', 'What the bell does.', '\nIt rings.')).toBe('inline')
    const design = '# Design\n\n```ts\nconst a = 1\n```\n\n| a | b |\n| --- | --- |\n| one | two |\n'
    expect(place(design, 'insert', 'const a = 1', '\n\n- b', 'design')).toBe('inline')
    expect(place(design, 'insert', 'one', ' more', 'design')).toBe('inline')
    expect(place(design, 'insert', 'two', '\n| three | four |', 'design')).toBe('inline')
  })

  test('a line under an item has no place of its own', () => {
    expect(place(REQUIREMENTS, 'insert', 'SHALL wait', '\n   - for 5 minutes')).toEqual({ refused: 'under_item' })
  })

  test('a heading replaced with the text under it stays a heading, quoted with its marks or without', () => {
    for (const marks of ['### ', '']) expect(accepted(REQUIREMENTS, [['replace', 'Requirement 2: Bell', `${marks}Requirement 2: Gong\n\nIt is loud.`]])).toContain('\n### Requirement 2: Gong\n\nIt is loud.\n\n_What')
  })

  test('a paragraph replaced as a whole by several blocks is; an item replaced by two is refused', () => {
    expect(accepted(REQUIREMENTS, [['replace', 'What the bell does.', 'The bell:\n\n- rings\n- stops']])).toEndWith('### Requirement 2: Bell\n\nThe bell:\n\n- rings\n- stops\n')
    expect(place(REQUIREMENTS, 'replace', 'WHEN nobody rings THE SYSTEM SHALL wait', 'WHEN nobody rings THE SYSTEM SHALL sleep\n3. WHEN x THE SYSTEM SHALL y')).toEqual({ refused: 'part_replaced' })
    expect(place(REQUIREMENTS, 'replace', 'WHEN nobody rings THE SYSTEM SHALL wait', 'WHEN nobody rings THE SYSTEM SHALL sleep')).toBe('inline')
  })
})
