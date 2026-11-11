import { describe, expect, it } from 'bun:test'
import { uiPreviewFiles, uiPreviewName } from '../ui-preview-files'

describe('UI preview files (MSH-03)', () => {
  it('lists each preview file the turn wrote or edited, once, in order', () => {
    expect(uiPreviewFiles([
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: '/work/app/agent_generated/ui-preview/login-screen.html' } },
      { type: 'tool', status: 'completed', toolName: 'write', toolInput: { path: 'agent_generated/ui-preview/login-screen-b.html' } },
      { type: 'tool', status: 'completed', toolName: 'Edit', toolInput: { file_path: '/work/app/agent_generated/ui-preview/login-screen.html' } },
      { type: 'tool', status: 'completed', toolName: 'Read', toolInput: { file_path: '/work/app/agent_generated/ui-preview/other.html' } },
    ])).toEqual(['/work/app/agent_generated/ui-preview/login-screen.html', 'agent_generated/ui-preview/login-screen-b.html'])
  })

  it('leaves out failed writes and files outside agent_generated/ui-preview/', () => {
    expect(uiPreviewFiles([
      { type: 'tool', status: 'error', toolName: 'Write', toolInput: { file_path: 'agent_generated/ui-preview/a.html' } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'src/index.html' } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'agent_generated/ui-preview/nested/a.html' } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'agent_generated/ui-preview/notes.md' } },
    ])).toEqual([])
    expect(uiPreviewFiles([
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'C:\\work\\agent_generated\\ui-preview\\a.html' } },
    ])).toEqual(['C:\\work\\agent_generated\\ui-preview\\a.html'])
  })

  it('names the button after the file', () => {
    expect(uiPreviewName('/work/app/agent_generated/ui-preview/login-screen.html')).toBe('login-screen.html')
  })
})
