/**
 * The check mark rule of an import (SPC-13 step 4.3, `tasksStatusMerge`): when the repository changed only the states
 * of tasks (and their `_Branch:_` lines) in `tasks.md`, each changed task's state is written over the text here, so an
 * edit made here meanwhile stays.
 */
import { describe, expect, test } from 'bun:test'
import { parseTasks } from '@nexgile/spec-model/grammar'
import { planFile, tasksStatusMerge } from '../plan.ts'

const BASE = `# Implementation Plan

- [ ] 1. Set up the project
  - [x] 1.1 Create the folders
    - _Requirements: 1.1_
  - [x] 1.2 Add the config
    - _Requirements: 1.1_

- [ ] 2. Build the sign-in page
  - [ ] 2.1 Add the form
    - _Requirements: 1.1_
  - [ ] 2.2 Add the error message
    - _Requirements: 1.2_

- [ ] 3. Add the projects page
  - _Requirements: 2.1_
`

const states = (text: string) => Object.fromEntries(parseTasks(text).tasks.map((t) => [t.id, t.state]))

/** The Conductor ticked 2.1 on its branch and recorded the branch (2 stays pending: 2.2 is not done). */
const conductor = BASE.replace('  - [ ] 2.1 Add the form\n    - _Requirements: 1.1_\n', '  - [x] 2.1 Add the form\n    - _Requirements: 1.1_\n    - _Branch: nexgile/task-2-1_\n')
/** A colleague renamed task 3 in the browser meanwhile. */
const colleague = BASE.replace('3. Add the projects page', '3. Add the projects page with search')

describe('tasksStatusMerge', () => {
  test("a task ticked in the repository is ticked here, with its branch, and a colleague's title edit stays", () => {
    const out = tasksStatusMerge(BASE, colleague, conductor)!
    expect(out).toContain('3. Add the projects page with search')
    expect(out).toContain('  - [x] 2.1 Add the form\n    - _Requirements: 1.1_\n    - _Branch: nexgile/task-2-1_\n')
    expect(states(out)).toEqual({ '1': 'pending', '1.1': 'done', '1.2': 'done', '2': 'pending', '2.1': 'done', '2.2': 'pending', '3': 'pending' })
    expect(planFile({ base: BASE, mine: colleague, theirs: conductor, kind: 'tasks' })).toEqual({ status: 'tasks_status_only', text: out })
  })

  test("a parent's state is recomputed here from its leaves, not copied", () => {
    // the repository ticked both leaves of 2 and left 2 itself as it was (a hand edit); here 2 becomes done
    const theirs = conductor.replace('  - [ ] 2.2 Add the error message', '  - [x] 2.2 Add the error message')
    const out = tasksStatusMerge(BASE, colleague, theirs)!
    expect(states(out)).toMatchObject({ '2': 'done', '2.1': 'done', '2.2': 'done' })
    expect(states(theirs)['2']).toBe('pending')
  })

  test('a repository that changed more than check marks: null (the three-way merge decides)', () => {
    expect(tasksStatusMerge(BASE, colleague, conductor.replace('Add the error message', 'Show the error'))).toBeNull()
  })

  test('both sides changed one task to different states: null', () => {
    const mine = BASE.replace('  - [ ] 2.1 Add the form', '  - [-] 2.1 Add the form')
    expect(tasksStatusMerge(BASE, mine, conductor)).toBeNull()
  })

  test('both sides made the same change: the text here, and the plan says unchanged', () => {
    const mine = conductor.replace('3. Add the projects page', '3. Add the projects page with search')
    expect(tasksStatusMerge(BASE, mine, conductor)).toBe(mine)
    expect(planFile({ base: BASE, mine, theirs: conductor, kind: 'tasks' })).toEqual({ status: 'unchanged' })
  })

  test('a tick in the repository while nothing changed here: tasks_status_only, not fast_forward', () => {
    expect(planFile({ base: BASE, mine: BASE, theirs: conductor, kind: 'tasks' })).toEqual({ status: 'tasks_status_only', text: conductor })
    // more than marks: still fast_forward
    const renamed = conductor.replace('3. Add the projects page', '3. Add the projects page with search')
    expect(planFile({ base: BASE, mine: BASE, theirs: renamed, kind: 'tasks' })).toEqual({ status: 'fast_forward', text: renamed })
  })

  test('without a sync base, texts that differ only in check marks take the repository states', () => {
    const out = tasksStatusMerge(null, BASE, conductor)!
    expect(states(out)).toEqual(states(conductor))
    expect(out).toBe(conductor)
  })

  test('without a sync base, texts that differ in more than marks: null', () => {
    expect(tasksStatusMerge(null, colleague, conductor)).toBeNull()
  })

  test('a task removed here stays removed; the others still take their state', () => {
    const removed = BASE.replace('- [ ] 3. Add the projects page\n  - _Requirements: 2.1_\n', '').trimEnd() + '\n'
    const theirs = conductor.replace('- [ ] 3. Add the projects page', '- [x] 3. Add the projects page')
    const out = tasksStatusMerge(BASE, removed, theirs)!
    expect(out).not.toContain('3. Add the projects page')
    expect(states(out)['2.1']).toBe('done')
  })
})
