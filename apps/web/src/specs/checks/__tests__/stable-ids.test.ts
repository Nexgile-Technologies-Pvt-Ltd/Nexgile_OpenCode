/**
 * GRN-9 in the editor: Insert EARS criterion under a requirement with a stable ID (`REQ-CHK-003`), the criteria
 * written with their ID first, and Insert requirement with the next free ID. Each transaction runs on an
 * `EditorState` of SPC-15's schema, and the result is read back as the Markdown the export writes and checked by the
 * same checks the Checks tab runs.
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import { parseRequirements } from '@nexgile/spec-model/grammar'
import { criteriaPlaceAt, earsCriterionText, insertEarsCriterion, requirementIdOfHeading, writtenItemOf } from '../ears-insert'
import { platform } from '../../../shell/platform'
import { forgetStandards, knownStandard, loadStandard, rememberStandard, warmStandard } from '../id-style'
import { insertRequirement, REQUIREMENT_TITLE_PLACEHOLDER, requirementIdsOf, requirementPlace } from '../requirement-insert'

const schema = specSchema('requirements')

function stateOf(markdown: string): EditorState {
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc) })
}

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

const STABLE = [
  '# Requirements Document: Checkout',
  '',
  '## Introduction',
  '',
  'Pay for the cart.',
  '',
  '## Requirements',
  '',
  '### REQ-CHK-003: Payment confirmation',
  '',
  '**User Story:** As a customer, I want a confirmation, so that I know the order was placed',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the payment succeeds THEN THE system SHALL show the order number',
  '2. IF the payment fails THEN THE system SHALL keep the cart',
  '',
  '### REQ-CHK-001: Pay by card',
  '',
  '#### Acceptance Criteria',
  '',
  '- AC-CHK-001.1: WHEN the person enters a card THEN THE system SHALL check its number',
  '- AC-CHK-001.4: IF the card is expired THEN THE system SHALL refuse it',
  '',
  '### REQ-CHK-002: Save a card',
  '',
  '#### Acceptance Criteria',
  '',
  '',
  '## Behaviour and rules',
  '',
  'A saved card is used first.',
  '',
].join('\n')

describe('GRN-9 Insert EARS criterion under a stable requirement', () => {
  test('reads the ID of every kind of requirement heading, and criteria written with their ID first', () => {
    expect(requirementIdOfHeading('REQ-CHK-003: Payment')).toBe('REQ-CHK-003')
    expect(requirementIdOfHeading('Requirement req-chk-003 – Payment')).toBe('REQ-CHK-003')
    expect(requirementIdOfHeading('Requirement 2: Sign in')).toBe('2')
    expect(requirementIdOfHeading('2. Sign in')).toBe('2')
    expect(requirementIdOfHeading('Acceptance Criteria')).toBeNull()
    expect(requirementIdOfHeading('REQ-CHK-003-old: Payment')).toBeNull()
    expect(requirementIdOfHeading('Behaviour and rules')).toBeNull()
    expect(writtenItemOf('AC-CHK-003.2: WHEN x', 'REQ-CHK-003')).toBe(2)
    expect(writtenItemOf('AC-CHK-004.2: WHEN x', 'REQ-CHK-003')).toBeNull()
    expect(writtenItemOf('3.5 WHEN x', '3')).toBe(5)
    expect(writtenItemOf('1.5 MB is the limit', '3')).toBeNull()
    expect(writtenItemOf('WHEN x', 'REQ-CHK-003')).toBeNull()
  })

  test('a numbered list under REQ-CHK-003: criterion AC-CHK-003.3, and the grammar reads it so', () => {
    const state = cursorAfter(stateOf(STABLE), 'keep the cart')
    const place = criteriaPlaceAt(state)!
    expect(place).toMatchObject({ requirement: 'REQ-CHK-003: Payment confirmation', requirementId: 'REQ-CHK-003', number: 3, criterionId: 'AC-CHK-003.3', hasList: true })
    expect(place.writtenIds).toBeUndefined()
    const markdown = serializeSpecDoc(state.apply(insertEarsCriterion(state, place, earsCriterionText('state', { state: 'a payment is pending', system: 'system', response: 'show a spinner' }))).doc)
    expect(markdown).toContain('2. IF the payment fails THEN THE system SHALL keep the cart\n3. WHILE a payment is pending THE system SHALL show a spinner\n')
    expect(parseRequirements(markdown).criteria.map((c) => c.id)).toContain('AC-CHK-003.3')
  })

  test('a list of criteria written with their ID: the next free number after the highest, its ID written first', () => {
    const state = cursorAfter(stateOf(STABLE), 'refuse it')
    const place = criteriaPlaceAt(state)!
    expect(place).toMatchObject({ requirementId: 'REQ-CHK-001', number: 5, criterionId: 'AC-CHK-001.5', hasList: true, writtenIds: true })
    const markdown = serializeSpecDoc(state.apply(insertEarsCriterion(state, place, earsCriterionText('ubiquitous', { system: 'system', response: 'accept Visa' }))).doc)
    expect(markdown).toContain('- AC-CHK-001.4: IF the card is expired THEN THE system SHALL refuse it\n- AC-CHK-001.5: THE system SHALL accept Visa\n')
    const parsed = parseRequirements(markdown)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.criteria.filter((c) => c.requirement === 'REQ-CHK-001').map((c) => c.id)).toEqual(['AC-CHK-001.1', 'AC-CHK-001.4', 'AC-CHK-001.5'])
  })

  test('a stable requirement without a list gets a numbered list starting at 1: AC-CHK-002.1', () => {
    const state = cursorAfter(stateOf(STABLE), 'Save a card')
    const place = criteriaPlaceAt(state)!
    expect(place).toMatchObject({ requirementId: 'REQ-CHK-002', number: 1, criterionId: 'AC-CHK-002.1', hasList: false })
    const markdown = serializeSpecDoc(state.apply(insertEarsCriterion(state, place, earsCriterionText('event'))).doc)
    expect(parseRequirements(markdown).criteria.map((c) => c.id)).toContain('AC-CHK-002.1')
  })

  test('the Behaviour and rules section is not a requirement', () => {
    expect(criteriaPlaceAt(cursorAfter(stateOf(STABLE), 'A saved card is used first'))).toBeNull()
  })

  test('a numbered requirement with a criterion written as 1.7 counts it: the next is 8, a numbered item', () => {
    const md = ['# Requirements Document', '', '### Requirement 1: Sign in', '', '#### Acceptance Criteria', '', '1. THE system SHALL a', '2. THE system SHALL b', '', '- 1.7 THE system SHALL c', ''].join('\n')
    const place = criteriaPlaceAt(cursorAfter(stateOf(md), 'SHALL a'))!
    expect(place).toMatchObject({ requirementId: '1', number: 8, criterionId: '1.8', hasList: true })
    expect(place.writtenIds).toBeUndefined()
  })
})

describe('GRN-9 Insert requirement', () => {
  test('after REQ-CHK-003, 001 and 002 comes REQ-CHK-004, before Behaviour and rules, its title selected', () => {
    const state = stateOf(STABLE)
    expect(requirementIdsOf(state.doc)).toEqual(['REQ-CHK-003', 'REQ-CHK-001', 'REQ-CHK-002'])
    const place = requirementPlace(state.doc, 'numbered')
    expect(place).toMatchObject({ id: 'REQ-CHK-004', style: 'stable', fromDocument: true, level: 3 })
    const after = state.apply(insertRequirement(state, place))
    expect(after.doc.textBetween(after.selection.from, after.selection.to)).toBe(REQUIREMENT_TITLE_PLACEHOLDER)
    const markdown = serializeSpecDoc(after.doc)
    expect(markdown).toContain(
      '### REQ-CHK-004: <requirement title>\n\n**User Story:** As a <role>, I want <capability>, so that <benefit>\n\n#### Acceptance Criteria\n\n1. WHEN <trigger> THEN THE <system> SHALL <response>\n\n## Behaviour and rules',
    )
    const parsed = parseRequirements(markdown)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.requirements.map((r) => r.id)).toEqual(['REQ-CHK-003', 'REQ-CHK-001', 'REQ-CHK-002', 'REQ-CHK-004'])
    expect(parsed.criteria.at(-1)!.id).toBe('AC-CHK-004.1')
    const placeholders = runSpecChecks([{ kind: 'requirements', markdown }]).findings.filter((f) => f.code === 'SPEC_PLACEHOLDER').map((f) => f.values?.placeholder)
    expect(placeholders).toContain('<requirement title>')
  })

  test('a requirement moved above the others keeps its ID, and the next is still after the highest', () => {
    const moved = STABLE.replace('### REQ-CHK-003: Payment confirmation', '### REQ-CHK-009: Payment confirmation')
    expect(requirementPlace(stateOf(moved).doc).id).toBe('REQ-CHK-010')
  })

  test('a numbered document stays numbered whatever the standard: Requirement 3 after 1 and 2', () => {
    const md = ['# Requirements Document: Sign in', '', '## Requirements', '', '### Requirement 1: A', '', '### Requirement 2: B', '', 'Text of B.', ''].join('\n')
    const state = stateOf(md)
    const place = requirementPlace(state.doc, 'stable')
    expect(place).toMatchObject({ id: '3', style: 'numbered', fromDocument: true, level: 3 })
    const markdown = serializeSpecDoc(state.apply(insertRequirement(state, place)).doc)
    expect(markdown.endsWith('Text of B.\n\n### Requirement 3: <requirement title>\n\n**User Story:** As a <role>, I want <capability>, so that <benefit>\n\n#### Acceptance Criteria\n\n1. WHEN <trigger> THEN THE <system> SHALL <response>\n')).toBe(true)
  })

  test('a document without requirements follows the standard, with a prefix made from its title, inside its Requirements section', () => {
    const md = ['# Requirements Document: Checkout', '', '## Introduction', '', 'Why.', '', '## Requirements', '', '## Behaviour and rules', '', 'Rules.', ''].join('\n')
    const state = stateOf(md)
    const stable = requirementPlace(state.doc, 'stable')
    expect(stable).toMatchObject({ id: 'REQ-CHK-001', style: 'stable', fromDocument: false, level: 3 })
    const markdown = serializeSpecDoc(state.apply(insertRequirement(state, stable)).doc)
    expect(markdown).toContain('## Requirements\n\n### REQ-CHK-001: <requirement title>')
    expect(markdown.indexOf('REQ-CHK-001')).toBeLessThan(markdown.indexOf('## Behaviour and rules'))
    expect(requirementPlace(state.doc, 'numbered')).toMatchObject({ id: '1', style: 'numbered' })
    // an empty document: at its end, as a level 2 heading
    const empty = stateOf('')
    expect(requirementPlace(empty.doc, 'stable')).toMatchObject({ id: 'REQ-SPEC-001', level: 2, insertAt: empty.doc.content.size })
    expect(parseRequirements(serializeSpecDoc(empty.apply(insertRequirement(empty, requirementPlace(empty.doc, 'stable'))).doc)).criteria.map((c) => c.id)).toEqual(['AC-SPEC-001.1'])
  })
})

describe('the project\'s ID style and language are known before Insert requirement is pressed', () => {
  const NUMBERED = { requirementIds: 'numbered', language: 'en', sourceRequired: false } as const
  const STABLE_GERMAN = { requirementIds: 'stable', language: 'de', sourceRequired: true } as const
  afterEach(() => forgetStandards())

  test('one read per project however often the action shows; a press reads again; a save in this tab sets it at once', async () => {
    const call = spyOn(platform, 'call').mockImplementation((async () => ({ ...STABLE_GERMAN, terminology: false, behaviourRules: false })) as never)
    try {
      expect(knownStandard('p1')).toBeUndefined()
      warmStandard('o1', 'p1')
      warmStandard('o1', 'p1')
      expect(call).toHaveBeenCalledTimes(1)
      expect(call.mock.calls[0]).toEqual(['specs.writingStandard.get', { params: { orgId: 'o1', projectId: 'p1' } }] as never)
      expect(await loadStandard('o1', 'p1')).toEqual(STABLE_GERMAN)
      expect(call).toHaveBeenCalledTimes(1)
      expect(knownStandard('p1')).toEqual(STABLE_GERMAN)
      warmStandard('o1', 'p1')
      expect(call).toHaveBeenCalledTimes(1)
      await loadStandard('o1', 'p1')
      expect(call).toHaveBeenCalledTimes(2)
      rememberStandard('p1', NUMBERED)
      expect(knownStandard('p1')).toEqual(NUMBERED)
      expect(knownStandard('p2')).toBeUndefined()
    } finally {
      call.mockRestore()
    }
  })

  test('a read that fails counts as numbered and English, or keeps the last known standard, and the toolbar does not try again', async () => {
    const call = spyOn(platform, 'call').mockImplementation((async () => {
      throw new Error('offline')
    }) as never)
    try {
      warmStandard('o1', 'p1')
      expect(await loadStandard('o1', 'p1')).toEqual(NUMBERED)
      warmStandard('o1', 'p1')
      expect(call).toHaveBeenCalledTimes(1)
      rememberStandard('p2', STABLE_GERMAN)
      expect(await loadStandard('o1', 'p2')).toEqual(STABLE_GERMAN)
    } finally {
      call.mockRestore()
    }
  })
})
