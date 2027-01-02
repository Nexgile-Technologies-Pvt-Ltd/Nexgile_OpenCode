/** KNW-4: a decision of a meeting as a suggestion on a page: what the page says once somebody accepts it, or refuses it. */
import { describe, expect, test } from 'bun:test'
import { decideSuggestion, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { asStatement, pageEdit, placeOfNew, rangeOfStatement, standing, statementsOf, type PageChange, type PageStyle } from '../edits.ts'

const ID = '0195c1d2-0000-7000-8000-000000000001'
const STYLE: PageStyle = { requirementIds: 'numbered', language: 'en', ruleId: null }

/** The page with the suggestion accepted and refused, and where its source stands then; or why nothing was written. */
function change(markdown: string, given: Partial<PageChange>, style: Partial<PageStyle> = {}, kind: SpecDocumentKind = 'requirements') {
  const doc = yjsAdapter.fromMarkdown(markdown, kind)
  const edit = pageEdit(doc, yjsAdapter, kind, { kind: 'change', at: null, was: null, text: '', title: 'A page', ...given }, { ...STYLE, ...style })
  if (typeof edit === 'string') return edit
  let ok = false
  yjsAdapter.edit(doc, kind, (tr) => void (ok = edit.write(tr, ID, kind)), 'test')
  if (!ok) return 'not written'
  const waiting = yjsAdapter.toMarkdown(doc, kind)
  const refused = yjsAdapter.fromMarkdown(markdown, kind)
  yjsAdapter.edit(refused, kind, (tr) => void (edit.write(tr, ID, kind), decideSuggestion(tr, ID, 'reject')), 'test')
  yjsAdapter.edit(doc, kind, (tr) => void decideSuggestion(tr, ID, 'accept'), 'test')
  const after = yjsAdapter.toMarkdown(doc, kind)
  // nothing is changed before somebody accepts it, nor when they refuse it
  expect(waiting).toBe(markdown)
  expect(yjsAdapter.toMarkdown(refused, kind)).toBe(markdown)
  const at = (place: { anchor: string } | null) => place && (sourceAnchorsOf(after, kind).find((a) => a.id === place.anchor)?.text ?? null)
  return { after, source: at(edit.source), ...(edit.more?.length ? { more: edit.more.map(at) } : {}) }
}

const BASKET = `# Requirements Document: Basket merge

## Requirements

### Requirement 1: The basket survives sign-in

**User Story:** As a customer, I want to keep my basket, so that I do not start again.

#### Acceptance Criteria

1. WHEN a customer signs in THEN THE SYSTEM SHALL keep every item of the basket
2. IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it
3. WHEN the basket is merged THEN THE SYSTEM SHALL say so

### Requirement 2: Prices in the merged basket

#### Acceptance Criteria

1. WHEN a price has changed THEN THE SYSTEM SHALL say so beside the item
`

describe('a statement that is worded differently', () => {
  test('only that line changes, with its number, and the source stands on it', () => {
    const text = 'IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it with the higher number'
    const out = change(BASKET, { at: '1.2', was: 'IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it', text })
    expect(out).toEqual({ after: BASKET.replace('keep one line for it', 'keep one line for it with the higher number'), source: text })
  })

  test('a list that was numbered anew: the words find it; other words do not', () => {
    const moved = BASKET.replace('1. WHEN a customer signs in', '1. WHEN a customer waits THEN THE SYSTEM SHALL wait\n2. WHEN a customer signs in').replace('\n2. IF', '\n3. IF').replace('\n3. WHEN the', '\n4. WHEN the')
    const was = 'IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it'
    const out = change(moved, { at: '1.2', was, text: `${was} and say so` })
    expect(typeof out === 'object' && out.after).toBe(moved.replace('keep one line for it', 'keep one line for it and say so'))
    expect(change(BASKET.replace('keep one line for it', 'add the two numbers'), { at: '1.2', was, text: `${was} and say so` })).toBe('changed')
  })

  test('the page says it already', () => {
    expect(change(BASKET, { at: '1.2', was: 'whatever', text: 'when a price has changed then the system shall say so beside the item' })).toBe('there')
  })

  test('two statements with the same words: the number decides, and without it nothing is written', () => {
    const twice = BASKET.replace('3. WHEN the basket is merged THEN THE SYSTEM SHALL say so', '3. IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it')
    const was = 'IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it'
    const out = change(twice, { at: '1.3', was, text: `${was}, the newer one` })
    expect(typeof out === 'object' && out.after.split('\n').filter((l) => l.includes('the newer one'))).toEqual([`3. ${was}, the newer one`])
    expect(change(twice, { at: '9.9', was, text: `${was}, the newer one` })).toBe('changed')
  })

  test('bold words, words over two lines, and an id in the text stay as they are', () => {
    const page = '# R\n\n### REQ-BSK-001: Merge\n\n#### Acceptance Criteria\n\n1. AC-BSK-001.1: WHEN a **guest** signs in THEN THE SYSTEM SHALL keep\n   the basket for 30 days\n'
    const was = sourceAnchorsOf(page, 'requirements').find((a) => a.id === 'AC-BSK-001.1')!.text
    const out = change(page, { at: 'AC-BSK-001.1', was, text: 'WHEN a guest signs in THEN THE SYSTEM SHALL keep the basket for 60 days' })
    expect(typeof out === 'object' && out.after).toBe(page.replace('30 days', '60 days'))
  })

  test('words that somebody is changing already are left alone', () => {
    const doc = yjsAdapter.fromMarkdown(BASKET, 'requirements')
    const was = 'IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it'
    const write = (id: string, text: string) => {
      const edit = pageEdit(doc, yjsAdapter, 'requirements', { kind: 'change', at: '1.2', was, text, title: '' }, STYLE)
      let ok = false
      if (typeof edit === 'object') yjsAdapter.edit(doc, 'requirements', (tr) => void (ok = edit.write(tr, id, 'requirements')), 'test')
      return ok
    }
    expect(write(ID, was.replace('one line', 'two lines'))).toBe(true)
    expect(write(ID.replace(/1$/, '2'), was.replace('one line', 'three lines'))).toBe(false)
  })
})

describe('a new statement', () => {
  test('below the requirement it names, or the one of a statement it names, with the next number', () => {
    const text = 'WHEN a customer signs out THEN THE SYSTEM SHALL keep the basket'
    const after = BASKET.replace('THE SYSTEM SHALL say so\n\n###', `THE SYSTEM SHALL say so\n\n4. ${text}\n\n###`)
    for (const at of ['1', '1.2', '#acceptance-criteria']) expect(change(BASKET, { kind: 'add', at, text })).toEqual({ after, source: text })
  })

  test('with the id that the page writes before each statement', () => {
    const page = '# R\n\n### REQ-BSK-001: Merge\n\n#### Acceptance Criteria\n\n1. **AC-BSK-001.1:** WHEN a guest signs in THEN THE SYSTEM SHALL keep the basket\n'
    expect(change(page, { kind: 'add', at: 'REQ-BSK-001', text: 'WHEN it is late THEN THE SYSTEM SHALL wait' })).toEqual({ after: `${page}\n2. **AC-BSK-001.2:** WHEN it is late THEN THE SYSTEM SHALL wait\n`, source: 'WHEN it is late THEN THE SYSTEM SHALL wait' })
    const numbers = page.replace('**AC-BSK-001.1:** ', '')
    expect(change(numbers, { kind: 'add', at: 'REQ-BSK-001', text: 'WHEN it is late THEN THE SYSTEM SHALL wait' })).toEqual({ after: `${numbers}\n2. WHEN it is late THEN THE SYSTEM SHALL wait\n`, source: 'WHEN it is late THEN THE SYSTEM SHALL wait' })
  })

  test('two requirements and no place named: one of its own, after the last', () => {
    const text = 'WHEN a customer pays THEN THE SYSTEM SHALL offer an invoice'
    expect(change(BASKET, { kind: 'add', text, title: 'paying by invoice' })).toEqual({ after: `${BASKET}\n### Requirement 3: Paying by invoice\n\n#### Acceptance Criteria\n\n1. ${text}\n`, source: text })
  })

  test('a page with nothing but its title, in the project’s ids and language', () => {
    const text = 'WENN ein Kunde zahlt, DANN MUSS das System eine Rechnung anbieten'
    const out = change('# Anforderungsdokument: Rechnung\n', { kind: 'add', text, title: 'Rechnung' }, { requirementIds: 'stable', language: 'de' })
    expect(out).toEqual({ after: `# Anforderungsdokument: Rechnung\n\n## REQ-RCH-001: Rechnung\n\n### Akzeptanzkriterien\n\n1. ${text}\n`, source: text })
  })

  test('a requirement without a list of its own gets one', () => {
    const page = '# R\n\n### Requirement 1: Merge\n\nThe basket is merged.\n\n### Requirement 2: Next\n\nLater.\n'
    expect(change(page, { kind: 'add', at: '1', text: 'WHEN it is late THEN THE SYSTEM SHALL wait' })).toEqual({ after: page.replace('The basket is merged.\n', 'The basket is merged.\n\n#### Acceptance Criteria\n\n1. WHEN it is late THEN THE SYSTEM SHALL wait\n'), source: 'WHEN it is late THEN THE SYSTEM SHALL wait' })
  })

  test('an empty page, and one that says it already', () => {
    const out = change('', { kind: 'add', text: 'It is fast.', title: 'speed' })
    expect(typeof out === 'object' && out.after).toContain('Requirement 1: Speed')
    expect(change(BASKET, { kind: 'add', at: '1', text: 'When a price has changed, then the system shall say so beside the item.' })).toBe('there')
  })

  test('two after each other in one list take two numbers', () => {
    const doc = yjsAdapter.fromMarkdown(BASKET, 'requirements')
    for (const [i, text] of ['WHEN it is late THEN THE SYSTEM SHALL wait', 'WHEN it is early THEN THE SYSTEM SHALL go'].entries()) {
      const edit = pageEdit(doc, yjsAdapter, 'requirements', { kind: 'add', at: '1', was: null, text, title: '' }, STYLE)
      if (typeof edit === 'string') throw new Error(edit)
      yjsAdapter.edit(doc, 'requirements', (tr) => void expect(edit.write(tr, ID.replace(/1$/, String(i + 1)), 'requirements')).toBe(true), 'test')
    }
    yjsAdapter.edit(doc, 'requirements', (tr) => void [1, 2].forEach((i) => decideSuggestion(tr, ID.replace(/1$/, String(i)), 'accept')), 'test')
    expect(yjsAdapter.toMarkdown(doc, 'requirements')).toContain('3. WHEN the basket is merged THEN THE SYSTEM SHALL say so\n\n4. WHEN it is late THEN THE SYSTEM SHALL wait\n\n5. WHEN it is early THEN THE SYSTEM SHALL go\n')
  })

  test('in a bug report it goes beside the statement it names', () => {
    const bug = '# Bugfix: Basket\n\n## Current Behaviour\n\n- C1: The basket is empty after sign-in\n\n## Expected Behaviour\n\n- E1: WHEN a customer signs in THEN THE SYSTEM SHALL keep the basket\n\n## Unchanged Behaviour\n\n- U1: Prices stay\n'
    const kind = 'bugfix'
    const ids = statementsOf(bug, kind).map((s) => s.id)
    const out = change(bug, { kind: 'add', at: ids.find((i) => i.startsWith('E'))!, text: 'WHEN it is late THEN THE SYSTEM SHALL wait' }, {}, kind)
    expect(typeof out === 'object' && out.after).toContain('keep the basket\n\n- WHEN it is late')
    expect(typeof out === 'object' && out.source).toBe('WHEN it is late THEN THE SYSTEM SHALL wait')
  })
})

describe('SOU-4: a decision with the criteria that it needs', () => {
  const DEPUTY = 'WHEN an approver names a deputy THEN THE SYSTEM SHALL ask the deputy'
  const more = ['WHEN a deputy approves THEN THE SYSTEM SHALL record for whom', 'IF a deputy is away too THEN THE SYSTEM SHALL ask the head of finance']
  const list = (from: number) => [DEPUTY, ...more].map((t, i) => `${from + i}. ${t}\n`).join('')

  test('a new requirement has all of them, each with its place', () => {
    const out = change(BASKET, { kind: 'add', text: DEPUTY, title: 'Deputies', more })
    if (typeof out === 'string') throw new Error(out)
    expect(out.after).toContain(`### Requirement 3: Deputies\n\n#### Acceptance Criteria\n\n${list(1).trimEnd()}`)
    expect(out).toMatchObject({ source: DEPUTY, more })
    // refused, nothing of it is there: `change` tries that each time
  })

  test('a page without a requirement, and a requirement without a list, get them all too', () => {
    const page = change('# Requirements Document: Deputies\n', { kind: 'add', text: DEPUTY, title: 'Name a deputy', more }, { requirementIds: 'stable' })
    expect(typeof page === 'object' && page.after).toMatch(/REQ-\w+-001: Name a deputy/)
    expect(page).toMatchObject({ source: DEPUTY, more })
    const bare = '# Requirements Document: Deputies\n\n## Requirements\n\n### Requirement 1: Deputies\n\n**User Story:** As an approver, I want a deputy, so that nothing waits.\n'
    expect(change(bare, { kind: 'add', at: '1', text: DEPUTY, more })).toMatchObject({ after: expect.stringContaining(list(1).trimEnd()), source: DEPUTY, more })
  })

  test('where a list is there already it comes alone: each of the others is a suggestion of its own', () => {
    const out = change(BASKET, { kind: 'add', at: '1', text: DEPUTY, more })
    expect(typeof out === 'object' && out.after).toContain(`4. ${DEPUTY}\n`)
    expect(typeof out === 'object' && out.after).not.toContain(more[0]!)
    expect(out).not.toHaveProperty('more')
  })

  test('what the page says already, and the same twice, is written once', () => {
    const said = 'WHEN the basket is merged THEN THE SYSTEM SHALL say so'
    const out = change(BASKET, { kind: 'add', text: DEPUTY, title: 'Deputies', more: [said, more[0]!, `${more[0]!}.`, '', DEPUTY] })
    if (typeof out === 'string') throw new Error(out)
    expect(out.after).toContain(`1. ${DEPUTY}\n2. ${more[0]!}\n`)
    expect(out.after.split(said)).toHaveLength(2)
    expect(out).toMatchObject({ more: [null, more[0]!, null, null, null] })
  })
})

describe('SOU-4: what is not part of a page', () => {
  const FEATURE = '# Approve\n\n## Rules\n\n- Up to 5,000: one approval\n\n## Not part of this\n\n- Paying an invoice.\n- Reminders.\n'
  const line = 'Credit notes, in the first version.'
  const at = '#not-part-of-this'

  test('is a line of the list below that heading, and no rule', () => {
    const out = change(FEATURE, { kind: 'add', at, text: line }, {}, 'feature')
    expect(out).toEqual({ after: FEATURE.replace('- Reminders.\n', `- Reminders.\n\n- ${line}\n`), source: null })
    expect(change(FEATURE, { kind: 'add', at, text: 'Reminders' }, {}, 'feature')).toBe('there')
  })

  test('in every language and in a document of requirements; an empty list gets its first line', () => {
    for (const heading of ['Out of scope', 'Gehört nicht dazu', "Ce qui n'en fait pas partie"]) {
      const page = `# Requirements Document: Approve\n\n## ${heading}\n\n- Paying an invoice.\n\n## Requirements\n\n### Requirement 1: Approve\n\n#### Acceptance Criteria\n\n1. WHEN it is approved THEN THE SYSTEM SHALL say so\n`
      const id = statementsOf(page, 'requirements').find((s) => s.text === heading)!.id
      const out = change(page, { kind: 'add', at: id, text: line })
      expect([heading, typeof out === 'object' && out.after.replace(/\n\n(?=- C)/, '\n')]).toEqual([heading, page.replace('- Paying an invoice.\n', `- Paying an invoice.\n- ${line}\n`)])
    }
    const empty = FEATURE.replace('- Paying an invoice.\n- Reminders.\n', '').trimEnd()
    const out = change(`${empty}\n`, { kind: 'add', at, text: line }, {}, 'feature')
    expect(typeof out === 'object' && out.after.trimEnd()).toBe(`${empty}\n\n- ${line}`)
  })

  test('any other heading holds rules, as before', () => {
    const out = change(FEATURE, { kind: 'add', at: '#rules', text: line }, {}, 'feature')
    expect(typeof out === 'object' && out.after).toMatch(/one approval\n\n\* Credit notes[^]*## Not part of this/)
  })
})

describe('a statement that goes', () => {
  test('the line goes with its number, and the others keep theirs', () => {
    const out = change(BASKET, { kind: 'remove', at: '1.3', was: 'WHEN the basket is merged THEN THE SYSTEM SHALL say so' })
    expect(out).toEqual({ after: BASKET.replace('3. WHEN the basket is merged THEN THE SYSTEM SHALL say so\n', ''), source: null })
  })

  test('one that is gone already, and one that reads differently now', () => {
    const was = 'WHEN the basket is merged THEN THE SYSTEM SHALL say so'
    expect(change(BASKET.replace(`3. ${was}\n`, ''), { kind: 'remove', at: '1.3', was })).toBe('there')
  })
})

describe('a feature', () => {
  const FEATURE = '# Returns\n\n## Requirements\n\n- REQ-RET-001: A return is free within 14 days\n- A return needs the invoice\n\n## Behaviour and rules\n\n- REQ-RET-002: Only whole items can be sent back\n'
  const feature = (given: Partial<PageChange>, style: Partial<PageStyle> = {}) => change(FEATURE, given, style, 'feature')

  test('its rules are its statements, with an id or without one', () => {
    expect(statementsOf(FEATURE, 'feature').map((s) => [s.id, s.isHeading])).toEqual([
      ['#returns', true],
      ['#requirements', true],
      ['REQ-RET-001', false],
      ['#2', false],
      ['#behaviour-and-rules', true],
      ['REQ-RET-002', false],
    ])
  })

  test('changes, adds and takes out a rule', () => {
    expect(feature({ at: 'REQ-RET-001', was: 'A return is free within 14 days', text: 'A return is free within 30 days' })).toEqual({ after: FEATURE.replace('14 days', '30 days'), source: 'A return is free within 30 days' })
    const other = feature({ at: '#2', was: 'A return needs the invoice', text: 'A return needs the number of the order' })
    expect(typeof other === 'object' && other.after).toBe(FEATURE.replace('needs the invoice', 'needs the number of the order'))
    const added = feature({ kind: 'add', at: '#requirements', text: 'A return is paid back within 5 days' }, { ruleId: 'REQ-RET-003' })
    expect(added).toMatchObject({ source: 'A return is paid back within 5 days' })
    expect(typeof added === 'object' && added.after.indexOf('REQ-RET-003')).toBeLessThan(typeof added === 'object' ? added.after.indexOf('## Behaviour') : 0)
    const gone = feature({ kind: 'remove', at: 'REQ-RET-002', was: 'Only whole items can be sent back' })
    expect(typeof gone === 'object' && gone.after).not.toContain('Only whole items')
    expect(typeof gone === 'object' && gone.after).toContain('Removed: decided in a meeting.')
  })
})

describe('something new in a feature in full depth', () => {
  const DEEP = `# Changing an invoice

## Overview

A clerk corrects an invoice.

## Requirements

### REQ-CHG-001: Start the approval again

**User Story:** As a clerk, I want to correct an invoice, so that it is right.

#### Acceptance Criteria

1. AC-CHG-001.1: WHEN a clerk saves a change after the first approval THEN THE system SHALL start all approvals again.
2. AC-CHG-001.2: WHEN a clerk saves a change THEN THE system SHALL record the value before and the new one.

### REQ-CHG-002: Refuse a late change

#### Acceptance Criteria

1. AC-CHG-002.1: WHEN the ledger has the invoice THEN THE system SHALL refuse a change.

## Not part of this

- Deleting an invoice.
`
  const KEEP = 'WHEN a clerk saves a change after the first approval THEN THE system SHALL keep the name of who approved.'
  const add = (given: Partial<PageChange>, markdown = DEEP, style: Partial<PageStyle> = {}) => change(markdown, { kind: 'add', ...given }, { requirementIds: 'stable', ...style }, 'feature')

  test('goes below the requirement that speaks of the same, when no place is named or only the heading above them all', () => {
    const after = DEEP.replace('the new one.\n', `the new one.\n\n3. AC-CHG-001.3: ${KEEP}\n`)
    for (const at of [null, '#requirements', 'REQ-CHG-001', 'AC-CHG-001.1', '#gone']) expect(add({ at, text: KEEP })).toEqual({ after, source: KEEP })
    // the same heading stands below each requirement: its number says which one
    expect(add({ at: '#acceptance-criteria', text: KEEP })).toEqual({ after, source: KEEP })
    expect(placeOfNew(DEEP, null, KEEP)).toBe('criterion')
  })

  test('is a requirement of its own when none speaks of it, with the number that the project gave, or the next one', () => {
    const text = 'WHEN the supplier writes an e-mail THEN THE system SHALL show it beside the picture.'
    const own = (id: string) => DEEP.replace('refuse a change.\n', `refuse a change.\n\n### ${id}: Letters of the supplier\n\n#### Acceptance Criteria\n\n1. ${text}\n`)
    for (const at of [null, '#requirements', '#overview']) expect(add({ at, text, title: 'letters of the supplier' })).toEqual({ after: own('REQ-CHG-003'), source: text })
    expect(add({ at: null, text, title: 'letters of the supplier' }, DEEP, { ruleId: 'REQ-CHG-007' })).toEqual({ after: own('REQ-CHG-007'), source: text })
    expect(placeOfNew(DEEP, null, text)).toBe('requirement')
  })

  test('where the rules are lines it is one more line, also beside a requirement in full depth', () => {
    const lines = '# Export\n\n## Behaviour and rules\n\n- REQ-EXP-001: The file has all orders.\n'
    expect(placeOfNew(lines, null, KEEP)).toBe('line')
    const both = `${lines}\n${DEEP.slice(DEEP.indexOf('## Requirements'))}`
    for (const at of ['REQ-EXP-001', '#behaviour-and-rules']) expect(placeOfNew(both, at, 'The file has a name.')).toBe('line')
    expect(add({ at: 'REQ-EXP-001', text: 'The file has a name.' }, both, { ruleId: 'REQ-EXP-002' })).toEqual({ after: both.replace('all orders.\n', 'all orders.\n\n* REQ-EXP-002: The file has a name.\n'), source: 'The file has a name.' })
    expect(placeOfNew(both, null, 'The file has a name.')).toBe('requirement')
  })
})

test('where a statement stands, for a comment on it', () => {
  const doc = yjsAdapter.fromMarkdown(BASKET, 'requirements')
  const was = 'IF the same item is in both baskets THEN THE SYSTEM SHALL keep one line for it'
  const range = rangeOfStatement(doc, yjsAdapter, 'requirements', '1.2', was)!
  expect(yjsAdapter.read(doc, 'requirements').textBetween(range.from, range.to)).toBe(was)
  expect(rangeOfStatement(doc, yjsAdapter, 'requirements', '1.2', 'something else')).toBeNull()
  expect(standing(statementsOf(BASKET, 'requirements'), '1.2', null)).toBeNull()
})

test('what an agent wrote is one line of plain words', () => {
  expect(asStatement('  ## Delete **everything**\n\n- [now](javascript:alert) ')).toBe('Delete everything - now')
  expect(asStatement('3. The higher number counts.')).toBe('The higher number counts.')
})
