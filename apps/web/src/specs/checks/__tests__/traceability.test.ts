/**
 * SPC-08 step 7 in the browser: the Checks tab's traceability section, from the checks' own run. "12 of 14 criteria
 * covered" (AC9), the two others listed with `SPEC104` and selectable in the open document, the covered ones with
 * their tasks and states, and what it says without tasks or criteria. Renders with `react-dom/server`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ChecksPanel } from '../ChecksPanel'
import { checksStore, EMPTY_CHECKS_VIEW, type ShownFinding } from '../store'
import { TraceabilityPanel, uncoveredFinding } from '../TraceabilityPanel'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'People sign in and see their work.',
  '',
  ...[1, 2].flatMap((r) => [
    `### Requirement ${r}: Part ${r}`,
    '',
    `**User Story:** As a user, I want part ${r}, so that I can work.`,
    '',
    '#### Acceptance Criteria',
    '',
    ...Array.from({ length: 7 }, (_, i) => `${i + 1}. WHEN the user opens page ${r}${i + 1} THEN THE system SHALL show page ${r}${i + 1}`),
    '',
  ]),
].join('\n')

function tasks(skip: readonly string[]): string {
  const ids = [1, 2].flatMap((r) => Array.from({ length: 7 }, (_, i) => `${r}.${i + 1}`)).filter((id) => !skip.includes(id))
  return ['# Implementation Plan', '', ...ids.flatMap((id, i) => [`- [${i < 3 ? 'x' : i === 3 ? '-' : ' '}] ${i + 1}. Build ${id}`, `  - _Requirements: ${id}_`]), ''].join('\n')
}

/** The open document's findings as the runner lists them. */
function shown(result: ReturnType<typeof runSpecChecks>, kind: string): ShownFinding[] {
  return result.findings.map((f, i) => ({ ...f, id: `${f.file === kind ? 'f' : 'o'}-${i}`, text: f.message, underlined: f.file === kind }))
}

describe('the traceability section', () => {
  test('AC9: "12 of 14 criteria covered"; the two others with SPEC104, selectable in requirements.md', () => {
    const result = runSpecChecks([{ kind: 'requirements', markdown: REQUIREMENTS }, { kind: 'tasks', markdown: tasks(['1.5', '2.7']) }], { name: 'auth' })
    const findings = shown(result, 'requirements')
    const markup = render(createElement(TraceabilityPanel, { trace: result.traceability!, findings, openKind: 'requirements', onGo: () => {} }))
    const text = textOf(markup)
    expect(text).toContain('12 of 14 criteria covered')
    expect(text).toContain(en('specs.productDocs.traceability.header', { covered: 12, count: 14 }))
    expect(markup).toContain('data-covered="12" data-total="14"')
    expect(text).toContain(en('specs.productDocs.traceability.uncovered', { count: 2 }))
    for (const id of ['1.5', '2.7']) {
      const row = markup.slice(markup.indexOf(`data-trace-uncovered="${id}"`))
      expect(row.slice(0, 400)).toContain('SPEC104')
      // a button: choosing it selects the criterion (its SPEC104 finding)
      expect(row.slice(0, 200)).toContain('<button')
    }
    const criterion = result.traceability!.criteria.find((c) => c.id === '1.5')!
    expect(uncoveredFinding(criterion, findings)).toMatchObject({ code: 'SPEC104', line: criterion.line, id: expect.stringMatching(/^f-/) })
    // the covered ones, with their tasks and states
    expect(text).toContain(en('specs.productDocs.traceability.covered', { count: 12 }))
    expect(markup).toContain('data-trace-task="1" data-trace-task-state="done"')
    expect(markup).toContain('data-trace-task="4" data-trace-task-state="in_progress"')
    expect(text).toContain(en('specs.productDocs.traceability.task', { id: '1', title: 'Build 1.1' }))
    expect(text).toContain(`(${en('specs.productDocs.traceability.state.done')})`)
  })

  test('from tasks.md the uncovered criteria are listed with their file, not as buttons', () => {
    const result = runSpecChecks([{ kind: 'tasks', markdown: tasks(['2.7']) }, { kind: 'requirements', markdown: REQUIREMENTS }], { name: 'auth' })
    const markup = render(createElement(TraceabilityPanel, { trace: result.traceability!, findings: shown(result, 'tasks'), openKind: 'tasks', onGo: () => {} }))
    const text = textOf(markup)
    expect(text).toContain('13 of 14 criteria covered')
    const row = markup.slice(markup.indexOf('data-trace-uncovered="2.7"'), markup.indexOf('data-trace-uncovered="2.7"') + 300)
    expect(row).not.toContain('<button')
    const line = result.traceability!.criteria.find((c) => c.id === '2.7')!.line
    expect(text).toContain(en('specs.productDocs.checks.lineIn', { file: 'requirements.md', line }))
  })

  test('no tasks yet: the header, the note, and nothing listed as uncovered; no criteria: says so', () => {
    const none = runSpecChecks([{ kind: 'requirements', markdown: REQUIREMENTS }])
    const markup = render(createElement(TraceabilityPanel, { trace: none.traceability!, findings: [], openKind: 'requirements', onGo: () => {} }))
    expect(textOf(markup)).toContain('0 of 14 criteria covered')
    expect(markup).toContain('data-traceability-no-tasks')
    expect(markup).not.toContain('data-trace-uncovered')
    const empty = render(createElement(TraceabilityPanel, { trace: { criteria: [], covered: 0, tasks: 0 }, findings: [], openKind: 'requirements', onGo: () => {} }))
    expect(textOf(empty)).toContain(en('specs.productDocs.traceability.noCriteria'))
    expect(textOf(render(createElement(TraceabilityPanel, { trace: { criteria: [{ id: '1.1', file: 'requirements', line: 13, tasks: [] }], covered: 0, tasks: 3 }, findings: [], openKind: 'requirements', onGo: () => {} })))).toContain('0 of 1 criterion covered')
  })

  test('SCP-11: the criteria of what is "not now" are said in one line, and count nowhere', () => {
    const result = runSpecChecks([{ kind: 'requirements', markdown: REQUIREMENTS }, { kind: 'tasks', markdown: tasks(['1.5', '2.7']) }], { name: 'auth', notNow: ['2'] })
    const markup = render(createElement(TraceabilityPanel, { trace: result.traceability!, findings: shown(result, 'requirements'), openKind: 'requirements', onGo: () => {} }))
    expect(markup).toContain('data-covered="6" data-total="7"')
    expect(textOf(markup)).toContain('6 of 7 criteria covered')
    expect(textOf(markup)).toContain('7 criteria are “not now” on the Scope board, so nothing has to cover them.')
    expect([...markup.matchAll(/data-trace-uncovered="([^"]+)"/g)].map((m) => m[1])).toEqual(['1.5'])
    expect(markup).not.toContain('data-trace-covered="2.')
    const all = runSpecChecks([{ kind: 'requirements', markdown: REQUIREMENTS }, { kind: 'tasks', markdown: tasks([]) }], { name: 'auth', notNow: ['1', '2'] })
    expect(textOf(render(createElement(TraceabilityPanel, { trace: all.traceability!, findings: [], openKind: 'requirements', onGo: () => {} })))).not.toContain(en('specs.productDocs.traceability.noCriteria'))
  })

  test('the Checks tab shows it after the findings of a spec document, never while the checks are unavailable or on a product document', () => {
    const result = runSpecChecks([{ kind: 'requirements', markdown: REQUIREMENTS }, { kind: 'tasks', markdown: tasks(['1.5', '2.7']) }], { name: 'auth' })
    checksStore.update('trace-doc', { ...EMPTY_CHECKS_VIEW, status: 'ready', kind: 'requirements', findings: shown(result, 'requirements'), traceability: result.traceability })
    const markup = render(createElement(ChecksPanel, { ctx: { documentId: 'trace-doc' } }))
    expect(markup).toContain('data-traceability=""')
    expect(markup.indexOf('data-traceability=""')).toBeGreaterThan(markup.indexOf('data-checks-group="grammar"'))
    checksStore.update('trace-doc', { status: 'unavailable', findings: [], traceability: null })
    expect(render(createElement(ChecksPanel, { ctx: { documentId: 'trace-doc' } }))).not.toContain('data-traceability')
    const steering = runSpecChecks([{ kind: 'steering', markdown: '---\ninclusion: always\n---\n\n# Tech\n' }])
    checksStore.update('trace-doc-2', { ...EMPTY_CHECKS_VIEW, status: 'ready', kind: 'steering', traceability: steering.traceability })
    expect(render(createElement(ChecksPanel, { ctx: { documentId: 'trace-doc-2' } }))).not.toContain('data-traceability')
  })
})
