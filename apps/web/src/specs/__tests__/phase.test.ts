/**
 * SPC-16 step 7: where a spec stands, in the words `describeWorkflow` uses, from translated keys: "Waiting for
 * requirements.md approval" (`specs.project.phaseWaiting`), all approved, or a Quick spec's no approval steps.
 */
import { describe, expect, test } from 'bun:test'
import { describeWorkflow } from '@nexgile/spec-model/flows'
import { DOCUMENT_NAME_KEYS, flowWords, phaseChoices, phaseFilterWords, phaseOf, phaseWords, workflowState } from '../phase'
import { en, spec } from './fixtures'

const at = { approvedAt: '2026-12-01T10:00:00.000Z' }

describe('phase', () => {
  test('a new Requirements-First feature waits for requirements.md', () => {
    const s = spec()
    expect(phaseOf(s)).toBe('requirements')
    const words = phaseWords(s)
    expect(en(words.key, words.values)).toBe('Waiting for requirements.md approval')
  })

  test('each flow in turn, as describeWorkflow says it', () => {
    const cases = [
      spec({ workflow: { flow: 'requirements-first', approvals: { requirements: at } } }),
      spec({ workflow: { flow: 'requirements-first', approvals: { requirements: at, design: at } } }),
      spec({ workflow: { flow: 'design-first', designLevel: 'low-level', approvals: {} } }),
      spec({ workflow: { flow: 'design-first', designLevel: 'high-level', approvals: { design: at } } }),
      spec({ type: 'bugfix', workflow: { flow: 'bugfix', approvals: {} } }),
      spec({ type: 'bugfix', workflow: { flow: 'bugfix', approvals: { bugfix: at, design: at } } }),
    ]
    expect(cases.map(phaseOf)).toEqual(['design', 'tasks', 'design', 'requirements', 'bugfix', 'tasks'])
    for (const s of cases) {
      const words = phaseWords(s)
      // describeWorkflow (English only) names the same file
      expect(describeWorkflow(workflowState(s))).toContain(words.values!.file as string)
    }
  })

  test('every phase approved, and a Quick spec', () => {
    const done = spec({ workflow: { flow: 'requirements-first', approvals: { requirements: at, design: at, tasks: at } } })
    expect(phaseOf(done)).toBe('allApproved')
    expect(en(phaseWords(done).key)).toBe('All documents approved')
    const quick = spec({ workflow: { flow: 'quick', approvals: {} } })
    expect(phaseOf(quick)).toBe('noGates')
    expect(en(phaseWords(quick).key)).toBe('No approval steps')
  })

  test("flows and design levels in the desktop's words (FND-08's shared keys)", () => {
    const words = flowWords(spec({ workflow: { flow: 'design-first', designLevel: 'high-level' } }))
    expect([en(words.flow), en(words.designLevel!)]).toEqual(['Design-First', 'High-Level Design'])
    expect(en(flowWords(spec()).flow)).toBe('Requirements-First')
    expect(flowWords(spec()).designLevel).toBeNull()
    expect(en(flowWords(spec({ type: 'bugfix' })).flow)).toBe('Bugfix')
    expect(en(flowWords(spec({ workflow: { flow: 'quick' } })).flow)).toBe('Quick Spec')
  })

  test('a choice of the phase filter says what the list says beside the specs, with the names of the tabs and with the files', () => {
    const named = (kind: keyof typeof DOCUMENT_NAME_KEYS) => en(DOCUMENT_NAME_KEYS[kind])
    const specs = [
      spec(),
      spec({ type: 'bugfix' }),
      spec({ workflow: { flow: 'requirements-first', approvals: { requirements: at } } }),
      spec({ workflow: { flow: 'requirements-first', approvals: { requirements: at, design: at } } }),
      spec({ workflow: { flow: 'requirements-first', approvals: { requirements: at, design: at, tasks: at } } }),
      spec({ workflow: { flow: 'quick' } }),
    ]
    const said = (words: ReturnType<typeof phaseWords>) => en(words.key, words.values)
    for (const s of specs) {
      expect(phaseFilterWords(phaseOf(s), named)).toEqual(phaseWords(s, named))
      expect(phaseFilterWords(phaseOf(s))).toEqual(phaseWords(s))
    }
    expect(phaseChoices(specs).map((choice) => said(phaseFilterWords(choice, named)))).toEqual([
      'Waiting for Requirements approval', 'Waiting for Design approval', 'Waiting for Tasks approval', 'Waiting for Bugfix approval', 'All documents approved', 'No approval steps',
    ])
    expect(said(phaseFilterWords('design'))).toBe('Waiting for design.md approval')
  })

  test('the phase filter offers the phases the specs are in, in workflow order', () => {
    const specs = [
      spec({ workflow: { flow: 'quick' } }),
      spec({ workflow: { flow: 'requirements-first', approvals: { requirements: at, design: at } } }),
      spec({ type: 'bugfix' }),
      spec(),
    ]
    expect(phaseChoices(specs)).toEqual(['requirements', 'tasks', 'bugfix', 'noGates'])
    expect(phaseChoices([])).toEqual([])
  })
})
