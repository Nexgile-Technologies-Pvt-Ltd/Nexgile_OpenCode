import { afterEach, describe, expect, it } from 'bun:test'
import {
  clearActiveFile,
  clearProblems,
  getEditorStatus,
  PROBLEMS_STEP_MS,
  requestReveal,
  resetEditorStatus,
  setActiveFile,
  setFileProblems,
  setProblemsRoot,
  subscribeEditorStatus,
  takeReveal,
  type Problem,
} from '../editor-status'

const problem = (path: string, line: number, severity: Problem['severity']): Problem =>
  ({ path, line, column: 1, severity, message: `${severity} at ${line}` })

afterEach(() => resetEditorStatus())

describe('editor status', () => {
  it('counts problems across files, errors first', () => {
    setFileProblems('/b.ts', [problem('/b.ts', 3, 'warning'), problem('/b.ts', 1, 'error')])
    setFileProblems('/a.json', [problem('/a.json', 9, 'error'), problem('/a.json', 2, 'info')])
    const status = getEditorStatus()
    expect(status.errors).toBe(2)
    expect(status.warnings).toBe(1)
    expect(status.problems.map(p => `${p.path}:${p.line}`)).toEqual(['/a.json:9', '/b.ts:1', '/b.ts:3', '/a.json:2'])
  })

  it('drops a file\'s problems when it reports none or closes', () => {
    setFileProblems('/a.ts', [problem('/a.ts', 1, 'error')])
    setFileProblems('/a.ts', [])
    expect(getEditorStatus().problems).toEqual([])
    expect(getEditorStatus().errors).toBe(0)
  })

  it('keeps each reporter\'s problems for a file apart (the editor and language servers)', () => {
    setFileProblems('/a.ts', [problem('/a.ts', 1, 'error')])
    setFileProblems('/a.ts', [problem('/a.ts', 2, 'warning')], 'lsp.typescript')
    setFileProblems('/closed.py', [problem('/closed.py', 4, 'info')], 'lsp.python')
    expect(getEditorStatus()).toMatchObject({ errors: 1, warnings: 1, infos: 1 })
    // The editor closing the file drops only its own problems
    setFileProblems('/a.ts', [])
    expect(getEditorStatus().problems.map(p => `${p.path}:${p.line}`)).toEqual(['/a.ts:2', '/closed.py:4'])
    // Switching folders drops every language server's
    clearProblems('lsp.')
    expect(getEditorStatus().problems).toEqual([])
  })

  it('knows the folder the problems are for', () => {
    expect(getEditorStatus().root).toBeNull()
    setProblemsRoot('/work')
    expect(getEditorStatus().root).toBe('/work')
  })

  it('notifies listeners and keeps the snapshot stable between changes', () => {
    let calls = 0
    const unsubscribe = subscribeEditorStatus(() => { calls += 1 })
    const before = getEditorStatus()
    expect(getEditorStatus()).toBe(before)
    setFileProblems('/a.ts', [problem('/a.ts', 1, 'error')])
    expect(calls).toBe(1)
    expect(getEditorStatus()).not.toBe(before)
    unsubscribe()
  })

  it('tells the views of a burst in steps, and holds the state of now all the time (a server that checks a whole repository)', async () => {
    let calls = 0
    const unsubscribe = subscribeEditorStatus(() => { calls += 1 })
    for (let i = 0; i < 500; i++) setFileProblems(`/work/${i}.py`, [problem(`/work/${i}.py`, 1, 'error')], 'lsp.python')
    expect(calls).toBe(1)
    // What `#problems` adds to a message does not wait for the step
    expect(getEditorStatus().errors).toBe(500)
    await new Promise(resolve => setTimeout(resolve, PROBLEMS_STEP_MS + 100))
    expect(calls).toBe(2)
    // The cursor moves at once, and takes along what waited
    setFileProblems('/work/0.py', [], 'lsp.python')
    setFileProblems('/work/1.py', [], 'lsp.python')
    const before = calls
    setActiveFile({}, { path: '/work/0.py', languageId: 'python', line: 1, column: 1, selected: 0 })
    expect(calls).toBe(before + 1)
    await new Promise(resolve => setTimeout(resolve, PROBLEMS_STEP_MS + 100))
    expect(calls).toBe(before + 1)
    unsubscribe()
  })

  it('tracks the focused editor\'s file and cursor; only that editor clears it', () => {
    const first = {}
    const second = {}
    setActiveFile(first, { path: '/a.ts', languageId: 'typescript', line: 1, column: 1, selected: 0 })
    setActiveFile(second, { path: '/b.ts', languageId: 'json', line: 4, column: 2, selected: 5 })
    clearActiveFile(first)
    expect(getEditorStatus().activeFile).toEqual({ path: '/b.ts', languageId: 'json', line: 4, column: 2, selected: 5 })
    clearActiveFile(second)
    expect(getEditorStatus().activeFile).toBeNull()
  })

  it('hands a requested position to the editor that opens the file, once', () => {
    requestReveal({ path: '/a.ts', line: 7, column: 3 })
    expect(takeReveal('/b.ts')).toBeNull()
    expect(takeReveal('/a.ts')).toEqual({ path: '/a.ts', line: 7, column: 3 })
    expect(takeReveal('/a.ts')).toBeNull()
  })
})
