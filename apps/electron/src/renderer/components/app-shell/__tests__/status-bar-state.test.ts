import { describe, expect, it } from 'bun:test'
import { agentStateOf, displayPath, languageName, sandboxIndicatorOf } from '../status-bar-state'

describe('agentStateOf', () => {
  it('puts a pending approval first, then working, then a failed turn', () => {
    expect(agentStateOf({ isProcessing: true }, true)).toBe('attention')
    expect(agentStateOf({ isProcessing: true, lastMessageRole: 'error' }, false)).toBe('working')
    expect(agentStateOf({ lastMessageRole: 'error' }, false)).toBe('error')
    expect(agentStateOf({ lastMessageRole: 'assistant' }, false)).toBe('idle')
    expect(agentStateOf(undefined, false)).toBe('idle')
  })
})

describe('sandboxIndicatorOf', () => {
  const base = { enabled: true, active: false, backend: null, network: 'blocked' as const, refusing: false }
  it('tells on, off, unavailable and refusing apart', () => {
    expect(sandboxIndicatorOf({ ...base, active: true, backend: 'bwrap' })).toBe('on')
    expect(sandboxIndicatorOf({ ...base, enabled: false, network: 'open' })).toBe('off')
    expect(sandboxIndicatorOf({ ...base, reason: 'bubblewrap is not installed' })).toBe('unavailable')
    expect(sandboxIndicatorOf({ ...base, refusing: true })).toBe('refusing')
  })
})

describe('displayPath', () => {
  it('shows a path relative to the working directory, else the file name', () => {
    expect(displayPath('/work/app/src/index.ts', '/work/app')).toBe('src/index.ts')
    expect(displayPath('/work/app/src/index.ts', '/work/app/')).toBe('src/index.ts')
    expect(displayPath('/work/application/a.ts', '/work/app')).toBe('a.ts')
    expect(displayPath('/elsewhere/notes.md', '/work/app')).toBe('notes.md')
    expect(displayPath('/work/app/a.ts', undefined)).toBe('a.ts')
  })

  it('handles Windows paths, ignoring the drive letter case', () => {
    expect(displayPath('C:\\Users\\me\\proj\\src\\a.ts', 'c:\\Users\\me\\proj')).toBe('src/a.ts')
  })
})

describe('languageName', () => {
  it('names common languages and capitalizes the rest', () => {
    expect(languageName('typescript')).toBe('TypeScript')
    expect(languageName('json')).toBe('JSON')
    expect(languageName('ruby')).toBe('Ruby')
  })
})
