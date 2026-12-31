/** Which programs of a package a case needs, and which ones only look at the work afterwards (EVA-5). */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage, Workflow } from '../index.ts'
import { judgesOfWork, scriptsOfWork } from '../index.ts'
import { fixture } from './fixtures.ts'

const BILLS = fixture('bills')
const LETTERS = fixture('incoming-letters')
/** A flow with one step more. */
const withStep = (pkg: AgentPackage, step: object): AgentPackage => ({ ...pkg, workflows: { ...pkg.workflows, more: { id: 'more', title: 'More', steps: [{ id: 'either', kind: 'choose', branches: [{ steps: [step] }] }] } as unknown as Workflow } })

describe('the programs without which no case is worked on', () => {
  test('are none where all of them only judge', () => {
    expect(Object.keys(BILLS.python).length + Object.keys(BILLS.javascript).length).toBe(3)
    expect(scriptsOfWork(BILLS)).toEqual({ python: [], javascript: [] })
  })

  test('are those of a step too, also when a judge has the same one', () => {
    expect(scriptsOfWork(withStep(BILLS, { id: 'add', kind: 'script', language: 'python', script: 'sums' }))).toEqual({ python: ['sums'], javascript: [] })
    // one of the same name in the other language is another program
    expect(scriptsOfWork(withStep(BILLS, { id: 'add', kind: 'script', language: 'javascript', script: 'sums' }))).toEqual({ python: [], javascript: [] })
  })

  test('are those of a judge that a step asks while it works', () => {
    const improve = withStep(BILLS, { id: 'better', kind: 'improve', agent: 'bill-reader', score: { judges: ['dates'] } })
    expect([[...judgesOfWork(improve)], scriptsOfWork(improve)]).toEqual([['dates'], { python: [], javascript: ['dates'] }])
    expect([...judgesOfWork(LETTERS)]).toEqual(['good-answer'])
  })

  test('are also those that nobody names: they are no judges', () => {
    const forgotten: AgentPackage = { ...BILLS, python: { ...BILLS.python, forgotten: 'def run(input):\n    return {}\n' } }
    expect(scriptsOfWork(forgotten)).toEqual({ python: ['forgotten'], javascript: [] })
  })
})
