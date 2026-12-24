import { describe, expect, it } from 'bun:test'
import { agentStateOf, displayPath, languageName } from '../status-bar-state'

describe('agentStateOf', () => {
  it('puts a pending approval first, then working, then a failed turn', () => {
    expect(agentStateOf({ isProcessing: true }, 'approval')).toBe('approval')
    expect(agentStateOf({ isProcessing: true }, 'input')).toBe('input')
    expect(agentStateOf({ isProcessing: true, lastMessageRole: 'error' }, null)).toBe('working')
    expect(agentStateOf({ lastMessageRole: 'error' }, null)).toBe('error')
    expect(agentStateOf({ lastMessageRole: 'assistant' }, null)).toBe('idle')
    expect(agentStateOf(undefined, null)).toBe('idle')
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
