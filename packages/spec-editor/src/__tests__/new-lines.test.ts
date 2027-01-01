/** Where a program's text with lines of its own goes beside a quote (#1240), and what the document says once it is accepted. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { findQuoteInDoc } from '../collab/adapter.ts'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { proposeBlocksChange } from '../block-changes.ts'
import { furtherBlocks, insertPlace, newLinesPlace, ownWordsAt, type NewLinesPlace } from '../new-lines.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, proposeBlockSuggestion, proposeSuggestion, suggestionsIn } from '../suggestions.ts'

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
    if ('lines' in at) {
      for (const line of [...at.lines].reverse()) proposeSuggestion(tr, { id: `s${i}`, kind: 'replace', ...line, markdown: true })
    } else {
      const blocks = (parseSpecMarkdown(at.markdown, documentKind).doc.content ?? []).map((json) => state.schema.nodeFromJSON(json))
      proposeBlockSuggestion(tr, { id: `s${i}`, from: at.from, to: at.to, blocks })
    }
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

  test('in a document that waits as a whole, a further criterion stands below its own list and not at the end of the document', () => {
    // what the agent proposed as a new document: a title, and everything else one suggestion nobody has accepted yet
    const [title, rest] = ['# Requirements Document\n', REQUIREMENTS.slice(REQUIREMENTS.indexOf('### Requirement 1'))]
    const further = accepted(title, [
      ['insert', 'Requirements Document', `\n\n${rest}`],
      ['insert', 'WHEN nobody rings THE SYSTEM SHALL wait', '\n3. WHEN it is night THE SYSTEM SHALL ring softly.'],
      // the next one, quoted by the first criterion or by the one that waits
      ['insert', 'WHEN a guest rings THE SYSTEM SHALL open the door', '\n4. WHEN it rains THE SYSTEM SHALL ring twice.'],
      ['insert', 'THE SYSTEM SHALL ring twice.', '\n5. WHEN it snows THE SYSTEM SHALL ring once.'],
      ['insert', 'What the bell does.', '\n\n### Requirement 3: Lamp'],
      ['insert', 'WHEN it snows', '\n\n### Requirement 1b: Gate'],
    ])
    const lines = further.split('\n').filter((line) => /^(\d+\.|###) /.test(line))
    expect(lines).toEqual([
      '### Requirement 1: Door',
      '1. WHEN a guest rings THE SYSTEM SHALL open the door',
      '2. WHEN nobody rings THE SYSTEM SHALL wait',
      '3. WHEN it is night THE SYSTEM SHALL ring softly.',
      '4. WHEN it rains THE SYSTEM SHALL ring twice.',
      '5. WHEN it snows THE SYSTEM SHALL ring once.',
      '### Requirement 1b: Gate',
      '### Requirement 2: Bell',
      '### Requirement 3: Lamp',
    ])
  })

  test('the numbers of a list are its own: one that another list has while the document waits is free', () => {
    const doc = EditorState.create({ doc: open('# Requirements Document\n') })
    const two = REQUIREMENTS.slice(REQUIREMENTS.indexOf('### Requirement 1')).replace('_What the bell does._', '1. WHEN x THE SYSTEM SHALL y\n2. WHEN v THE SYSTEM SHALL w\n3. WHEN t THE SYSTEM SHALL u')
    const tr = doc.tr
    const at = newLinesPlace(doc.doc, { kind: 'insert', ...find(doc.doc, 'Requirements Document'), text: `\n\n${two}` }) as { from: number; to: number; markdown: string }
    proposeBlockSuggestion(tr, { id: 'all', from: at.from, to: at.to, blocks: (parseSpecMarkdown(at.markdown, 'requirements').doc.content ?? []).map((json) => doc.schema.nodeFromJSON(json)) })
    const waiting = doc.apply(tr).doc
    const text = { kind: 'insert' as const, text: '\n3. WHEN it is night THE SYSTEM SHALL ring softly.' }
    expect(newLinesPlace(waiting, { ...text, ...find(waiting, 'WHEN nobody rings THE SYSTEM SHALL wait') })).toMatchObject({ markdown: '3. WHEN it is night THE SYSTEM SHALL ring softly.\n' })
    expect(newLinesPlace(waiting, { ...text, ...find(waiting, 'WHEN v THE SYSTEM SHALL w') })).toEqual({ refused: 'number_taken', number: 3, next: 4 })
  })

  test('a further criterion of a requirement stands before a new requirement that waits below it; a new section of its level goes after it', () => {
    const markdown = accepted(REQUIREMENTS, [
      ['insert', 'SHALL wait', '\n\n### Requirement 1b: Gate\n\n#### Acceptance Criteria\n\n1. WHEN x THE SYSTEM SHALL y'],
      ['insert', 'SHALL wait', '\n3. WHEN it is night THE SYSTEM SHALL ring softly.'],
      ['insert', 'SHALL wait', '\n\n### Requirement 1c: Fence'],
      ['insert', 'SHALL wait', '\n\n#### Notes\n\nAsk the porter.'],
    ])
    const at = ['2. WHEN nobody', '3. WHEN it is night', '#### Notes', '### Requirement 1b', '1. WHEN x', '### Requirement 1c', '### Requirement 2'].map((line) => markdown.indexOf(line))
    expect(at).toEqual([...at].sort((x, y) => x - y))
    expect(at[0]).toBeGreaterThan(0)
  })

  test('a number that the list has, or that waits in another suggestion, is refused with the next free one', () => {
    expect(place(REQUIREMENTS, 'insert', 'SHALL wait', '\n2. WHEN x THE SYSTEM SHALL y')).toEqual({ refused: 'number_taken', number: 2, next: 3 })
    // before an existing list, too
    expect(place(REQUIREMENTS, 'insert', 'Acceptance Criteria', '\n\n1. WHEN x THE SYSTEM SHALL y')).toEqual({ refused: 'number_taken', number: 1, next: 3 })
    const tasks = '# Plan\n\n- [ ] 1. Build the door\n  - Hinges first\n- [ ] 2. Build the bell\n'
    expect(place(tasks, 'insert', 'Build the bell', '\n- [ ] 2. Paint it', 'tasks')).toEqual({ refused: 'number_taken', number: 2, next: 3 })
    expect(accepted(tasks, [['insert', 'Build the bell', '\n- [ ] 3. Paint it']], 'tasks')).toContain('- [ ] 3. Paint it')
  })

  test('a task that comes with a paragraph above it does not take the number of another task', () => {
    const tasks = '# Plan\n\n<!-- one line per task -->\n\n- [ ] 1. Build the door\n  - Hinges first\n- [ ] 2. Build the bell\n  - [ ] 2.1 The rope\n'
    const text = (number: number) => `\n\nThis plan comes first.\n\n- [ ] ${number}. Level the ground\n  - Before the door\n`
    for (const quote of ['Plan', 'Build the bell']) expect([quote, place(tasks, 'insert', quote, text(1), 'tasks')]).toEqual([quote, { refused: 'number_taken', number: 1, next: 3 }])
    // the second task of a text, too
    expect(place(tasks, 'insert', 'Plan', `${text(3)}- [ ] 2. Another bell\n`, 'tasks')).toEqual({ refused: 'number_taken', number: 2, next: 3 })
    const after = accepted(tasks, [['insert', 'Plan', text(3)]], 'tasks')
    expect(after).toContain('- [ ] 3. Level the ground')
    expect(after.match(/^- \[ \] \d+/gm)!.toSorted()).toEqual(['- [ ] 1', '- [ ] 2', '- [ ] 3'])
  })

  test('a plan that begins its numbers again in each part may do so in one more', () => {
    const parts = '# Plan\n\n## The door\n\n- [ ] 1. Build it\n\n## The bell\n\n- [ ] 1. Hang it\n'
    expect(place(parts, 'insert', 'Hang it', '\n\n## The lamp\n\n- [ ] 1. Light it\n', 'tasks')).toMatchObject({ markdown: expect.stringContaining('- [ ] 1. Light it') })
  })

  test('#1112: a replacement that begins with the mark of its block writes no mark into the words', () => {
    const [item, heading] = ['WHEN nobody rings THE SYSTEM SHALL wait', 'Requirement 2: Bell']
    // the quote is found without its number or its #s, also when it is only the first part of the line
    expect(accepted(REQUIREMENTS, [['replace', item, '2. WHEN nobody rings THE SYSTEM SHALL sleep']])).toBe(REQUIREMENTS.replace('SHALL wait', 'SHALL sleep'))
    expect(accepted(REQUIREMENTS, [['replace', 'WHEN nobody rings', '2. WHILE nobody rings']])).toBe(REQUIREMENTS.replace('WHEN nobody', 'WHILE nobody'))
    expect(accepted(REQUIREMENTS, [['replace', heading, '### Requirement 2: Bells']])).toBe(REQUIREMENTS.replace('2: Bell', '2: Bells'))
    // another block takes the place of the quoted one
    expect(accepted(REQUIREMENTS, [['replace', heading, '## Bells']])).toBe(REQUIREMENTS.replace('### Requirement 2: Bell', '## Bells'))
    expect(accepted(REQUIREMENTS, [['replace', 'What the bell does.', '### Requirement 3: Sound']])).toBe(REQUIREMENTS.replace('_What the bell does._', '### Requirement 3: Sound'))
    expect(accepted(REQUIREMENTS, [['replace', 'What the bell does.', '- It rings.']])).toBe(REQUIREMENTS.replace('_What the bell does._', '- It rings.'))
    // no item holds a heading, and a part of a paragraph is none
    expect(place(REQUIREMENTS, 'replace', item, '### Requirement 3: Sound')).toEqual({ refused: 'part_replaced' })
    expect(place(REQUIREMENTS, 'replace', 'What the bell', '### Requirement 3: Sound')).toEqual({ refused: 'part_replaced' })
    // what begins in the middle of a line, or in place of words that begin so themselves, is as it was written
    expect(place(REQUIREMENTS, 'replace', 'SHALL wait', '3. wait')).toBe('inline')
    expect(place('# Requirements\n\n2026\\. was a good year.\n', 'replace', '2026. was a good year.', '2027. was a good year.')).toBe('inline')
  })

  test('#1112: criteria after a line break without their numbers get the next free ones, and are no words of the quoted criterion', () => {
    const rest = '2. WHEN nobody rings THE SYSTEM SHALL wait\n'
    expect(accepted(REQUIREMENTS, [['insert', 'THE SYSTEM SHALL open the door', '\nIF the door is stuck THEN THE SYSTEM SHALL call the porter']])).toBe(
      REQUIREMENTS.replace(rest, `${rest}\n3. IF the door is stuck THEN THE SYSTEM SHALL call the porter\n`),
    )
    // several in one call, and one of the next call that waits beside them
    expect(
      accepted(REQUIREMENTS, [
        ['insert', 'THE SYSTEM SHALL wait', '\nIF the door is stuck THEN THE SYSTEM SHALL call the porter\n\nTHE SYSTEM SHALL lock the door at night'],
        ['insert', 'THE SYSTEM SHALL open the door', '\nWENN niemand läutet, MUSS das System warten'],
      ]),
    ).toBe(REQUIREMENTS.replace(rest, `${rest}\n3. IF the door is stuck THEN THE SYSTEM SHALL call the porter\n4. THE SYSTEM SHALL lock the door at night\n\n5. WENN niemand läutet, MUSS das System warten\n`))
    // a note on a line of its own stays with its criterion
    expect(place(REQUIREMENTS, 'insert', 'THE SYSTEM SHALL wait', '\n(Source: Doors.pdf)')).toBe('inline')
    const bullets = '# X\n\n### Requirement 1: Door\n\n#### Acceptance Criteria\n\n- AC-DOR-001.1: WHEN a guest rings THE SYSTEM SHALL open the door\n'
    expect(place(bullets, 'insert', 'open the door', '\nIF the door is stuck THEN THE SYSTEM SHALL call the porter')).toEqual({ refused: 'no_number' })
    expect(place(REQUIREMENTS, 'replace', 'WHEN nobody rings THE SYSTEM SHALL wait', 'WHEN nobody rings THE SYSTEM SHALL sleep\nIF the door is stuck THEN THE SYSTEM SHALL call the porter')).toEqual({ refused: 'part_replaced' })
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
    // the list belongs to the table, and not to the section that waits below it
    expect(accepted(design, [['insert', 'two', '\n\n### Which number\n\nThe first.'], ['insert', 'one', '\n\n- b']], 'design')).toBe('# Design\n\n| a | b |\n| --- | --- |\n| one | two |\n\n- b\n\n### Which number\n\nThe first.\n\nEnd.\n')
  })

  test('words that go on in the same line, a soft line break, code and the words of a cell stay where the quote is', () => {
    expect(place(REQUIREMENTS, 'insert', 'SHALL wait', ' for 5 minutes')).toBe('inline')
    expect(place(REQUIREMENTS, 'insert', 'What the bell does.', '\nIt rings.')).toBe('inline')
    const design = '# Design\n\n```ts\nconst a = 1\n```\n\n| a | b |\n| --- | --- |\n| one | two |\n'
    expect(place(design, 'insert', 'const a = 1', '\n\n- b', 'design')).toBe('inline')
    expect(place(design, 'insert', 'one', ' more', 'design')).toBe('inline')
    expect(place(design, 'replace', 'one', 'more', 'design')).toBe('inline')
  })

  describe('a table', () => {
    const design = '# Design\n\n| Key | Default | For |\n| --- | :---: | --- |\n| `batch` | 500 | the size |\n| `max.wait` | 2 s | |\n\nEnd.\n'
    const table = (...rows: string[]) => ['# Design', '', '| Key | Default | For |', '| --- | :---: | --- |', ...rows, '', 'End.', ''].join('\n')
    const [batch, wait] = ['| `batch` | 500 | the size |', '| `max.wait` | 2 s |  |']

    test('a further row is a row, however the text begins, and stands after the quoted one', () => {
      const added = table(batch, '| `retries` | 3 | a pipe \\| too |', wait)
      expect(accepted(design, [['insert', 'the size', '\n| `retries` | 3 | a pipe \\| too |']], 'design')).toBe(added)
      expect(accepted(design, [['insert', '500', '\n| `retries` | 3 | a pipe \\| too |\n']], 'design')).toBe(added)
      expect(accepted(design, [['insert', 'the size', ' |\n| `retries` | 3 | a pipe \\| too']], 'design')).toBe(added)
      expect(accepted(design, [['replace', 'the size', 'the size |\n| `retries` | 3 | a pipe \\| too']], 'design')).toBe(added)
      expect(accepted(design, [['replace', 'batch\n500\nthe size', '| `batch` | 500 | the size |\n| `retries` | 3 | a pipe \\| too |']], 'design')).toBe(added)
      expect(accepted(design, [['insert', 'For', '\n| `first` | 1 | x |']], 'design')).toBe(table('| `first` | 1 | x |', batch, wait))
      expect(accepted(design, [['replace', 'the size', 'the number |\n| `retries` | 3 | x']], 'design')).toBe(table('| `batch` | 500 | the number |', '| `retries` | 3 | x |', wait))
    })

    test('a quote of several cells is replaced cell by cell, written with pipes or one to a line', () => {
      for (const text of ['`batch` | 600 | the most', '| `batch` | 600 | the most |', '`batch`\n600\nthe most']) {
        expect(accepted(design, [['replace', 'batch\n500\nthe size', text]], 'design')).toBe(table('| `batch` | 600 | the most |', wait))
      }
      expect(accepted(design, [['replace', '500\nthe size\nmax.wait\n2 s', '600 | the size |\n| `max.wait` | 3 s']], 'design')).toBe(table('| `batch` | 600 | the size |', '| `max.wait` | 3 s |  |'))
    })

    test('a row with another number of cells is refused, and another number of rows for one whose cells wait', () => {
      for (const text of ['\n| `retries` | 3 |', '\n| a | b | c | d |', '\n| a | b | c |\nand words']) expect(place(design, 'insert', 'the size', text, 'design')).toEqual({ refused: 'row_cells', columns: 3 })
      expect(place(design, 'replace', 'batch\n500\nthe size', '`batch` | 600', 'design')).toEqual({ refused: 'row_cells', columns: 3 })
      const state = EditorState.create({ doc: open(design, 'design') })
      const tr = state.tr
      proposeSuggestion(tr, { id: 'w', kind: 'replace', ...find(state.doc, '2 s'), text: '3 s' })
      expect(newLinesPlace(tr.doc, { kind: 'replace', ...find(tr.doc, 'max.wait'), text: '`max.wait` | 4 s | x |\n| `retries`' })).toEqual({ refused: 'table_waits' })
      // beside it a row comes, and so does one below it
      for (const quote of ['the size', 'max.wait']) expect(newLinesPlace(tr.doc, { kind: 'insert', ...find(tr.doc, quote), text: '\n| `retries` | 3 | x |' })).toHaveProperty('markdown')
    })

    test('a row that is only suggested gets no other rows', () => {
      const doc = open(design, 'design')
      const tr = EditorState.create({ doc }).tr
      proposeBlocksChange(tr, { id: 'w', from: 0, to: doc.content.size, blocks: open(table(batch, wait, '| `retries` | 3 | x |'), 'design').children })
      expect(newLinesPlace(tr.doc, { kind: 'insert', ...find(tr.doc, 'retries'), text: '\n| `more` | 3 | x |' })).toEqual({ refused: 'table_waits' })
      expect(newLinesPlace(tr.doc, { kind: 'replace', ...find(tr.doc, 'retries'), text: '`tries`' })).toBe('inline')
    })
  })

  describe('a quote of several lines', () => {
    const list = '# Design\n\n- **Inputs:** the call.\n- Output: `ok`.\n- Else\n'
    test('is replaced line by line, with the marks of the list or without', () => {
      for (const text of ['**Inputs:** the call and its order.\nOutput: `ok` or `late`.', '- **Inputs:** the call and its order.\n- Output: `ok` or `late`.\n']) {
        expect(accepted(list, [['replace', 'Inputs: the call.\nOutput: ok.', text]], 'design')).toBe('# Design\n\n- **Inputs:** the call and its order.\n- Output: `ok` or `late`.\n- Else\n')
      }
      const criteria = '# Requirements Document\n\n### Requirement 1: Door\n\n#### Acceptance Criteria\n\n1. WHEN a guest rings THE SYSTEM SHALL open the door\n2. WHEN nobody rings THE SYSTEM SHALL wait\n'
      expect(accepted(criteria, [['replace', 'SHALL open the door\nWHEN nobody rings THE SYSTEM SHALL wait', 'SHALL open the gate\n\n2. WHEN nobody rings THE SYSTEM SHALL sleep']])).toBe(criteria.replace('door\n2.', 'gate\n2.').replace('SHALL wait', 'SHALL sleep'))
    })

    test('with another number of lines is refused in a list; whole paragraphs become what the text says; one line joins them', () => {
      expect(place(list, 'replace', 'Inputs: the call.\nOutput: ok.', 'Inputs: a.\nMore: b.\nOutput: ok.', 'design')).toEqual({ refused: 'lines_replaced', quoted: 2, given: 3 })
      expect(place(list, 'replace', 'Inputs: the call.\nOutput: ok.', 'Inputs and output', 'design')).toBe('inline')
      // one item of two lines does not become two items inside it
      const one = '# Design\n\n- Inputs: the call.\n  Output: ok.\n- Else\n'
      expect(place(one, 'replace', 'Inputs: the call.\nOutput: ok.', '- Inputs: a.\n- Output: b.', 'design')).toEqual({ refused: 'part_replaced' })
      expect(place(one, 'replace', 'Inputs: the call.\nOutput: ok.', 'Inputs: a.\nOutput: b.', 'design')).toBe('inline')
      const paragraphs = '# Design\n\nOne.\n\nTwo.\n\nThree.\n'
      expect(accepted(paragraphs, [['replace', 'One.\nTwo.', 'First.\n\n- a\n- b\n\nSecond.']], 'design')).toBe('# Design\n\nFirst.\n\n- a\n- b\n\nSecond.\n\nThree.\n')
    })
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

describe('the numbers of a list (#1123)', () => {
  // what is left of a list when items went and others came: a list for each gap in the numbers
  const GAPS = `# Requirements Document

### Requirement 1: Door

#### Acceptance Criteria

1. WHEN a guest rings THE SYSTEM SHALL open the door
2. WHEN nobody rings THE SYSTEM SHALL wait

5. IF the door is stuck THEN THE SYSTEM SHALL call the porter

8. IF the porter is away THEN THE SYSTEM SHALL ring the alarm

### Requirement 2: Bell

1. WHEN the bell rings THE SYSTEM SHALL log it
`
  const next = '\n9. WHEN the alarm rings THE SYSTEM SHALL log it'

  test('a gap in the numbers does not end the list: a number of it is taken, and one below its last is passed', () => {
    for (const quoted of ['nobody rings', 'the door is stuck', 'the porter is away', 'Acceptance Criteria']) {
      expect(place(GAPS, 'insert', quoted, '\n8. WHEN the alarm rings THE SYSTEM SHALL log it')).toEqual({ refused: 'number_taken', number: 8, next: 9 })
      expect(place(GAPS, 'insert', quoted, '\n6. WHEN the alarm rings THE SYSTEM SHALL log it')).toEqual({ refused: 'number_passed', number: 6, next: 9 })
    }
  })

  test('a new item goes after the last one, whichever item was quoted', () => {
    for (const quoted of ['nobody rings', 'the door is stuck', 'the porter is away', 'Acceptance Criteria']) {
      expect(accepted(GAPS, [['insert', quoted, next]])).toContain('ring the alarm\n\n9. WHEN the alarm rings THE SYSTEM SHALL log it\n\n### Requirement 2')
    }
    // without its number it gets the next free one
    expect(accepted(GAPS, [['insert', 'nobody rings', '\nWHEN the alarm rings THE SYSTEM SHALL log it']])).toContain('9. WHEN the alarm rings THE SYSTEM SHALL log it')
    // and the next one goes after that, while it waits
    expect(accepted(GAPS, [['insert', 'nobody rings', next], ['insert', 'a guest rings', '\n10. IF the log is full THEN THE SYSTEM SHALL say so']])).toContain('log it\n\n10. IF the log is full')
  })

  test('the lists that accepted suggestions left beside each other are one list', () => {
    // as an open document holds them, until it is read from its Markdown again
    const [first, second, third] = ['1. One\n2. Two\n', '10. Ten\n11. Eleven\n', '8. Eight\n'].map((markdown) => parseSpecMarkdown(markdown, 'knowledge').doc.content!)
    const other = parseSpecMarkdown('1. Another list\n', 'knowledge').doc.content!
    const doc = specSchema('knowledge').nodeFromJSON({ type: 'doc', content: [...first!, ...second!, ...third!, ...other] })
    const insert = (quoted: string, text: string) => newLinesPlace(doc, { kind: 'insert', ...find(doc, quoted), text })
    for (const quoted of ['Two', 'Ten', 'Eight']) {
      expect(insert(quoted, '\n8. More')).toEqual({ refused: 'number_taken', number: 8, next: 12 })
      expect(insert(quoted, '\n9. More')).toEqual({ refused: 'number_passed', number: 9, next: 12 })
      expect(insert(quoted, '\n12. More')).toMatchObject({ from: doc.content.size - doc.lastChild!.nodeSize, markdown: '12. More\n' })
    }
    expect(insert('Another list', '\n2. More')).toMatchObject({ from: doc.content.size })
    expect(newLinesPlace(doc, { kind: 'replace', ...find(doc, 'Eight'), text: '9. Eight, in other words' })).toEqual({ refused: 'number_kept', number: 8, given: 9 })
  })

  test('new words for an item that begin with another number are refused, alone and among others', () => {
    const item = 'IF the door is stuck THEN THE SYSTEM SHALL call the porter'
    expect(place(GAPS, 'replace', item, '3. IF the door is stuck THEN THE SYSTEM SHALL call for help')).toEqual({ refused: 'number_kept', number: 5, given: 3 })
    const both = 'WHEN a guest rings THE SYSTEM SHALL open the door\nWHEN nobody rings THE SYSTEM SHALL wait'
    expect(place(GAPS, 'replace', both, '2. WHEN a guest rings THE SYSTEM SHALL open the door\n1. WHEN nobody rings THE SYSTEM SHALL wait')).toEqual({ refused: 'number_kept', number: 1, given: 2 })
  })

  test('its own number does not become a part of its words, and the words of two items can change places', () => {
    expect(accepted(GAPS, [['replace', 'IF the door is stuck THEN THE SYSTEM SHALL call the porter', '5. IF the door is stuck THEN THE SYSTEM SHALL call for help']])).toContain('\n5. IF the door is stuck THEN THE SYSTEM SHALL call for help\n')
    const both = 'WHEN a guest rings THE SYSTEM SHALL open the door\nWHEN nobody rings THE SYSTEM SHALL wait'
    expect(accepted(GAPS, [['replace', both, '1. WHEN nobody rings THE SYSTEM SHALL wait\n2. WHEN a guest rings THE SYSTEM SHALL open the door']])).toContain('1. WHEN nobody rings THE SYSTEM SHALL wait\n2. WHEN a guest rings')
  })

  test('a date is not a number, and a part of an item has none', () => {
    const dates = '# Notes\n\n3. 9\\. January is a holiday\n4. The shop opens in May\n'
    expect(place(dates, 'replace', '9. January is a holiday', '10. January is a holiday', 'knowledge')).toBe('inline')
    expect(place(dates, 'replace', 'opens in May', '10. June is the opening', 'knowledge')).toBe('inline')
  })
})

// Found in #1120: a chat proposed two rows for one table, one of them from inside a code: the second change replaced the table whole, and took the row of the first with it
test('a row that begins inside a code has both its ticks, and the row that another change adds stays', () => {
  const table = '# Design Document\n\n| Column | Notes |\n| --- | --- |\n| `window_end` | `start + 60 minutes` |\n| `sent_at` | time it was sent |\n'
  let state = EditorState.create({ doc: open(table, 'design') })
  const changes = [
    ['time it was sent', 'time it was sent |\n| `message_id` | null until sent'],
    ['start + 60 minutes', 'start + 60 minutes`, the end of the hour |\n| `due_at` | capped at `window_end'],
  ] as const
  for (const [i, [exact, text]] of changes.entries()) {
    const at = newLinesPlace(state.doc, { kind: 'replace', ...find(state.doc, exact), text })
    if (at === 'inline' || !('markdown' in at)) throw new Error(JSON.stringify(at))
    const tr = state.tr
    proposeBlocksChange(tr, { id: `s${i}`, from: at.from, to: at.to, blocks: (parseSpecMarkdown(at.markdown, 'design').doc.content ?? []).map((json) => state.schema.nodeFromJSON(json)) })
    state = state.apply(tr)
  }
  expect([...suggestionsIn(state.doc).values()].map((s) => [s.id, s.kind, s.inserted])).toEqual([
    ['s1', 'insert', ', the end of the hour\ndue_at | capped at window_end'],
    ['s0', 'insert', 'message_id | null until sent'],
  ])
  for (const id of ['s0', 's1']) {
    const tr = state.tr
    decideSuggestion(tr, id, 'accept')
    state = state.apply(tr)
  }
  expect(serializeSpecDoc(state.doc.toJSON()).trimEnd().split('\n').slice(4)).toEqual([
    '| `window_end` | `start + 60 minutes`, the end of the hour |',
    '| `due_at` | capped at `window_end` |',
    '| `sent_at` | time it was sent |',
    '| `message_id` | null until sent |',
  ])
})

test('the blocks a text has after its first words', () => {
  expect(furtherBlocks('It has no other way.\n\nA screen may come.\n- one')).toEqual({ first: 'It has no other way.', further: 'A screen may come.\n- one' })
  expect(furtherBlocks('1. WHEN a\n2. WHEN b\r\n')).toEqual({ first: '1. WHEN a', further: '2. WHEN b' })
  // one line break before plain words is a soft one
  expect(furtherBlocks('two lines\nof one paragraph')).toBeNull()
  expect(furtherBlocks('one line\n\n')).toBeNull()
})

describe('WLK-6: a further criterion for the heading of a requirement, which stands for all of it', () => {
  const STORY = `# Requirements Document

### Requirement 1: Door

**User Story:** As a guest, I want in, so that I am warm.

#### Acceptance Criteria

1. WHEN a guest rings THE SYSTEM SHALL open the door
2. WHEN nobody rings THE SYSTEM SHALL wait

Not relevant: the garden.

### Requirement 2: Bell

**User Story:** As a guest, I want to ring.

### Requirement 3: Light

#### Acceptance Criteria

1. THE SYSTEM SHALL shine
`
  const [wait, rain] = ['2. WHEN nobody rings THE SYSTEM SHALL wait', 'WHEN it rains THE SYSTEM SHALL hurry']

  test('it goes behind the last criterion, not between the heading and the story, and never into the next requirement', () => {
    expect(accepted(STORY, [['insert', 'Requirement 1: Door', `\n3. ${rain}`]])).toBe(STORY.replace(wait, `${wait}\n\n3. ${rain}`))
    // as with the last criterion itself quoted
    expect(accepted(STORY, [['insert', 'SHALL wait', `\n3. ${rain}`]])).toBe(STORY.replace(wait, `${wait}\n\n3. ${rain}`))
    expect(accepted(STORY, [['insert', 'Requirement 3: Light', `\n2. ${rain}`]])).toBe(`${STORY}\n2. ${rain}\n`)
    // two answers, one after the other, keep their order
    expect(accepted(STORY, [['insert', 'Requirement 1: Door', `\n3. ${rain}`], ['insert', 'Requirement 1: Door', '\n4. THE SYSTEM SHALL close']])).toBe(STORY.replace(wait, `${wait}\n\n3. ${rain}\n\n4. THE SYSTEM SHALL close`))
  })

  test('without its number, or with one that is taken, it gets the next free one of its requirement', () => {
    expect(place(STORY, 'insert', 'Requirement 1: Door', `\n${rain}`)).toMatchObject({ markdown: `3. ${rain}\n` })
    expect(place(STORY, 'insert', 'Requirement 1: Door', `\n2. ${rain}`)).toEqual({ refused: 'number_taken', number: 2, next: 3 })
    const doc = open(STORY)
    expect(insertPlace(doc, { ...find(doc, 'Requirement 1: Door'), text: `\n2. ${rain}` })).toMatchObject({ markdown: `3. ${rain}\n` })
    // the last quoted heading of a requirement without criteria: the first one, at its end
    expect(accepted(STORY, [['insert', 'Requirement 2: Bell', `\n1. ${rain}`]])).toBe(STORY.replace('I want to ring.\n', `I want to ring.\n\n1. ${rain}\n`))
  })

  test('a paragraph for the heading stays below it, and any other heading takes only the list right below it', () => {
    expect(accepted(STORY, [['insert', 'Requirement 1: Door', '\n_Only for guests._']])).toBe(STORY.replace('### Requirement 1: Door\n', '### Requirement 1: Door\n\n_Only for guests._\n'))
    expect(accepted(STORY, [['insert', 'Requirements Document', `\n1. ${rain}`]])).toBe(STORY.replace('# Requirements Document\n', `# Requirements Document\n\n1. ${rain}\n`))
  })

  test("a person's own words never go on in the line of a heading", () => {
    const doc = open(STORY)
    const own = (exact: string, text: string) => ownWordsAt(doc, find(doc, exact).to, text)
    expect(own('Requirement 1: Door', ' It hurries\nwhen it rains ')).toBe('\n1. It hurries when it rains')
    expect(own('Requirement 1: Door', `3. ${rain}`)).toBe(`\n3. ${rain}`)
    expect(own('Requirements Document', 'For guests.')).toBe('\nFor guests.')
    expect([own('SHALL wait', 'It stays'), own('SHALL wait', '“It” stays'), own('SHALL wait', ', for 30 days')]).toEqual([' It stays', ' “It” stays', ', for 30 days'])
    const at = insertPlace(doc, { ...find(doc, 'Requirement 1: Door'), text: own('Requirement 1: Door', 'It hurries when it rains') })
    expect(at).toMatchObject({ markdown: '3. It hurries when it rains\n' })
  })
})
