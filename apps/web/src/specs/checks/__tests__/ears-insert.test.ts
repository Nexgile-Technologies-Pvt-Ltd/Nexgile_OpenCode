/**
 * Insert EARS criterion (SPC-08 step 6, AC8): where a criterion goes, its number, and what the checks say of it once
 * inserted. The transaction runs on an `EditorState` of SPC-15's schema and the result is read back as the Markdown
 * the export writes.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import { EARS_PATTERNS } from '@nexgile/spec-model/ears'
import { criteriaPlaceAt, earsCriterionText, insertEarsCriterion, listNumbers } from '../ears-insert'
import { partsOf } from '../InsertEarsMenu'

const schema = specSchema('requirements')

function stateOf(markdown: string): EditorState {
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc) })
}

/** The state with the cursor at the end of the first text block containing `text`. */
function cursorAfter(state: EditorState, text: string): EditorState {
  let at = -1
  state.doc.descendants((node, pos) => {
    if (at !== -1) return false
    if (node.isTextblock && node.textContent.includes(text)) at = pos + 1 + node.textContent.indexOf(text) + text.length
    return true
  })
  if (at === -1) throw new Error(`no text ${text}`)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)))
}

const DOC = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Sign in.',
  '',
  '### Requirement 1: Sign in',
  '',
  '**User Story:** As a user, I want to sign in, so that I see my work.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the user signs in THEN THE system SHALL show the dashboard',
  '2. IF the password is wrong THEN THE system SHALL show an error',
  '3. THE system SHALL keep the session for 8 hours',
  '',
  '### Requirement 2: Sign out',
  '',
  '**User Story:** As a user, I want to sign out, so that nobody else uses my session.',
  '',
  '#### Acceptance Criteria',
  '',
  '',
].join('\n')

describe('where a criterion goes', () => {
  test('AC8: Unwanted behaviour under criteria 1 to 3 is criterion 4, and the checks list its three placeholders', () => {
    const state = cursorAfter(stateOf(DOC), 'show an error')
    const place = criteriaPlaceAt(state)!
    expect(place).toMatchObject({ requirement: 'Requirement 1: Sign in', number: 4, hasList: true })
    const text = earsCriterionText('unwanted')
    expect(text).toBe('IF <unwanted condition> THEN THE <system> SHALL <response>')
    const after = state.apply(insertEarsCriterion(state, place, text))
    const markdown = serializeSpecDoc(after.doc)
    const lines = markdown.split('\n')
    const line = lines.indexOf('4. IF <unwanted condition> THEN THE <system> SHALL <response>') + 1
    expect(line).toBe(16)
    // the lines around it are as they were
    expect(lines.slice(12, 15)).toEqual(DOC.split('\n').slice(12, 15))
    const placeholders = runSpecChecks([{ kind: 'requirements', markdown }]).findings.filter((f) => f.code === 'SPEC_PLACEHOLDER')
    expect(placeholders.map((f) => [f.line, f.values?.placeholder])).toEqual([
      [16, '<unwanted condition>'],
      [16, '<system>'],
      [16, '<response>'],
    ])
    // the cursor ends after the criterion
    expect(after.selection.from).toBe(after.selection.to)
    expect(after.doc.textBetween(after.selection.from - 10, after.selection.from)).toBe('<response>')
  })

  test('the cursor anywhere in the requirement (its heading, its user story) gives the same place', () => {
    for (const text of ['Requirement 1', 'As a user, I want to sign in', 'Acceptance Criteria', 'keep the session']) {
      const place = criteriaPlaceAt(cursorAfter(stateOf(DOC), text))
      expect({ text, number: place?.number, requirement: place?.requirement }).toEqual({ text, number: 4, requirement: 'Requirement 1: Sign in' })
    }
  })

  test('a requirement with an Acceptance Criteria heading but no list gets a list starting at 1', () => {
    const state = cursorAfter(stateOf(DOC), 'nobody else uses my session')
    const place = criteriaPlaceAt(state)!
    expect(place).toMatchObject({ requirement: 'Requirement 2: Sign out', number: 1, hasList: false })
    const after = state.apply(insertEarsCriterion(state, place, earsCriterionText('event', { trigger: 'the user signs out', system: 'system', response: 'end the session' })))
    expect(serializeSpecDoc(after.doc)).toContain('#### Acceptance Criteria\n\n1. WHEN the user signs out THEN THE system SHALL end the session\n')
  })

  test('existing numbers never change: after 1, 2 and 5 comes 6', () => {
    const md = DOC.replace('3. THE system SHALL keep', '5. THE system SHALL keep')
    const state = cursorAfter(stateOf(md), 'keep the session')
    const place = criteriaPlaceAt(state)!
    expect(place.number).toBe(6)
    const after = serializeSpecDoc(state.apply(insertEarsCriterion(state, place, earsCriterionText('ubiquitous'))).doc)
    expect(after).toContain('2. IF the password is wrong THEN THE system SHALL show an error\n5. THE system SHALL keep the session for 8 hours\n6. THE <system> SHALL <response>\n')
  })

  test('a list starting at 3 continues its own numbers', () => {
    const md = DOC.replace('1. WHEN', '3. WHEN').replace('2. IF', '4. IF').replace('3. THE system SHALL keep', '5. THE system SHALL keep')
    const state = stateOf(md)
    let list = null as null | Parameters<typeof listNumbers>[0]
    state.doc.forEach((node) => {
      if (!list && node.type.name === 'orderedList') list = node
    })
    expect(listNumbers(list!)).toEqual([3, 4, 5])
    expect(criteriaPlaceAt(cursorAfter(state, 'keep the session'))!.number).toBe(6)
  })

  test('outside a requirement (the introduction, the title) there is no place', () => {
    expect(criteriaPlaceAt(cursorAfter(stateOf(DOC), 'Sign in.'))).toBeNull()
    expect(criteriaPlaceAt(cursorAfter(stateOf(DOC), 'Requirements Document'))).toBeNull()
    expect(criteriaPlaceAt(cursorAfter(stateOf('# Requirements Document\n\n### Requirement 1: X\n\nNo criteria heading here.\n'), 'No criteria'))).toBeNull()
  })

  test('the cursor in an empty item of the list fills that item and keeps its number', () => {
    let state = cursorAfter(stateOf(DOC), 'keep the session for 8 hours')
    // Enter at the end of item 3 makes an empty item 4
    const item = schema.nodes.listItem!.create(null, schema.nodes.paragraph!.create())
    const listEnd = state.selection.$from.end(1)
    state = state.apply(state.tr.insert(listEnd, item))
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, listEnd + 2)))
    const place = criteriaPlaceAt(state)!
    expect(place.fillAt).toBe(listEnd + 2)
    expect(place.number).toBe(4)
    const after = state.apply(insertEarsCriterion(state, place, earsCriterionText('state')))
    expect(serializeSpecDoc(after.doc)).toContain('3. THE system SHALL keep the session for 8 hours\n4. WHILE <state> THE <system> SHALL <response>\n')
  })

  test('the parts of each pattern follow its template', () => {
    expect(Object.fromEntries(EARS_PATTERNS.map((p) => [p.id, partsOf(p.id)]))).toEqual({
      event: ['trigger', 'system', 'response'],
      unwanted: ['condition', 'system', 'response'],
      state: ['state', 'system', 'response'],
      optional: ['feature', 'system', 'response'],
      ubiquitous: ['system', 'response'],
      complex: ['state', 'trigger', 'system', 'response'],
    })
    // every part filled leaves no placeholder
    for (const p of EARS_PATTERNS) {
      const fields = Object.fromEntries(partsOf(p.id).map((f) => [f, `the ${f}`]))
      expect(earsCriterionText(p.id, fields)).not.toContain('<')
    }
  })
})
