import { describe, expect, it } from 'bun:test'
import { createStore } from 'jotai'
import type { TerminalSummary } from '../../../shared/types'
import {
  newlyStartedTasks,
  resolveSelectedTerminal,
  selectedTerminalAtom,
  selectTerminalAtom,
  sessionTerminalsAtom,
  setSessionTerminalsAtom,
} from '../terminal-dock'

function term(overrides: Partial<TerminalSummary>): TerminalSummary {
  return {
    terminalId: 's1',
    sessionId: 's1',
    kind: 'shell',
    name: 'Terminal',
    command: null,
    cwd: '/work',
    running: true,
    exitCode: null,
    pid: 1,
    startedAt: 1_000,
    sandboxed: false,
    ...overrides,
  }
}

const shell = term({})
const dev = term({ terminalId: 's1:task:1', kind: 'task', name: 'Nexgile: npm run dev', command: 'npm run dev', startedAt: 10_000 })
const api = term({ terminalId: 's1:task:2', kind: 'task', name: 'Nexgile: api', command: 'api', startedAt: 20_000 })

describe('terminal dock tabs', () => {
  it('shows the selected tab while it exists, else the shell', () => {
    expect(resolveSelectedTerminal('s1', undefined, [shell, dev])).toBe('s1')
    expect(resolveSelectedTerminal('s1', 's1:task:1', [shell, dev])).toBe('s1:task:1')
    expect(resolveSelectedTerminal('s1', 's1:task:9', [shell, dev])).toBe('s1')
    expect(resolveSelectedTerminal('s1', 's1', [])).toBe('s1')
  })

  it('finds the dev servers the agent just started', () => {
    expect(newlyStartedTasks([shell], [shell, dev]).map(t => t.terminalId)).toEqual(['s1:task:1'])
    // Known, stopped, or the shell: not new
    expect(newlyStartedTasks([shell, dev], [shell, dev, { ...api, running: false }])).toEqual([])
    // Terminals not known yet: only ones started in the last seconds count
    expect(newlyStartedTasks(undefined, [shell, dev, api], 25_000).map(t => t.terminalId)).toEqual(['s1:task:1', 's1:task:2'])
    expect(newlyStartedTasks(undefined, [shell, dev, api], 30_000).map(t => t.terminalId)).toEqual(['s1:task:2'])
  })

  it('keeps each session\'s list and selection', () => {
    const store = createStore()
    store.set(setSessionTerminalsAtom, { sessionId: 's1', terminals: [shell, dev] })
    store.set(setSessionTerminalsAtom, { sessionId: 's2', terminals: [] })
    store.set(selectTerminalAtom, { sessionId: 's1', terminalId: 's1:task:1' })
    expect(Object.keys(store.get(sessionTerminalsAtom))).toEqual(['s1', 's2'])
    expect(store.get(selectedTerminalAtom)).toEqual({ s1: 's1:task:1' })
  })
})
