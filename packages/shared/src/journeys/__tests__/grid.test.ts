import { describe, expect, it } from 'bun:test'
import { renderJourneyGrid } from '../grid'
import type { JourneyRunResult } from '../run'

function result(over: Partial<JourneyRunResult>): JourneyRunResult {
  return {
    files: ['e2e/home.spec.ts'],
    columns: [{ key: 'local', environment: 'local', label: 'local' }],
    journeys: [{ file: 'e2e/home.spec.ts', title: 'Home', cells: { local: { status: 'pass' } } }],
    notChecked: [],
    baselinesWritten: [],
    leftOut: [],
    missingVariables: [],
    couldNotRun: [],
    runFolder: '/runs/1',
    ...over,
  } as unknown as JourneyRunResult
}

describe('the grid a rerun hands the agent', () => {
  it('asks the agent to pass on what a run left out and which Playwright ran', () => {
    const text = renderJourneyGrid(result({ leftOut: ["This folder has no @playwright/test of its own: the workspace's ran the journeys (1.63.0)."] }))
    expect(text).toContain("Guardrails (say each one in your answer):\n- This folder has no @playwright/test of its own: the workspace's ran the journeys (1.63.0).")
  })

  it('has no guardrails line when a run left nothing out', () => {
    expect(renderJourneyGrid(result({}))).not.toContain('Guardrails')
  })
})
