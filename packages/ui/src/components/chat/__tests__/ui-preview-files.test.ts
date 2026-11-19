import { describe, expect, it } from 'bun:test'
import { isSessionUiPreview, isUiPreviewFile, uiPreviewFiles, uiPreviewName } from '../ui-preview-files'

const SESSION = '/home/ana/.nexgile/workspaces/ws1/sessions/260119-quick-fox'

describe('UI preview files (MSH-03, ART-04)', () => {
  it('lists each preview file the turn wrote or edited, once, in order', () => {
    expect(uiPreviewFiles([
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: `${SESSION}/ui-preview/login-screen.html` } },
      { type: 'tool', status: 'completed', toolName: 'write', toolInput: { path: `${SESSION}/ui-preview/login-screen-b.html` } },
      { type: 'tool', status: 'completed', toolName: 'Edit', toolInput: { file_path: `${SESSION}/ui-preview/login-screen.html` } },
      { type: 'tool', status: 'completed', toolName: 'Read', toolInput: { file_path: `${SESSION}/ui-preview/other.html` } },
    ])).toEqual([`${SESSION}/ui-preview/login-screen.html`, `${SESSION}/ui-preview/login-screen-b.html`])
  })

  it('still lists the previews older chats wrote in the person\'s folder', () => {
    expect(uiPreviewFiles([
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: '/work/app/agent_generated/ui-preview/login-screen.html' } },
      { type: 'tool', status: 'completed', toolName: 'write', toolInput: { path: 'agent_generated/ui-preview/login-screen-b.html' } },
    ])).toEqual(['/work/app/agent_generated/ui-preview/login-screen.html', 'agent_generated/ui-preview/login-screen-b.html'])
  })

  it('leaves out failed writes and files that are not previews', () => {
    expect(uiPreviewFiles([
      { type: 'tool', status: 'error', toolName: 'Write', toolInput: { file_path: `${SESSION}/ui-preview/a.html` } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'src/index.html' } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'ui-preview/a.html' } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: `${SESSION}/ui-preview/nested/a.html` } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: `${SESSION}/ui-preview/notes.md` } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: `${SESSION}/plans/a.html` } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'agent_generated/ui-preview/nested/a.html' } },
    ])).toEqual([])
  })

  it('reads Windows paths in both places', () => {
    const win = 'C:\\Users\\Ana\\.nexgile\\workspaces\\ws1\\sessions\\260119-quick-fox\\ui-preview\\a.html'
    expect(uiPreviewFiles([
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: win } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'C:\\work\\agent_generated\\ui-preview\\a.html' } },
      { type: 'tool', status: 'completed', toolName: 'Write', toolInput: { file_path: 'C:/Users/Ana/.nexgile/workspaces/ws1/sessions/x/ui-preview/b.html' } },
    ])).toEqual([win, 'C:\\work\\agent_generated\\ui-preview\\a.html', 'C:/Users/Ana/.nexgile/workspaces/ws1/sessions/x/ui-preview/b.html'])
    expect(isSessionUiPreview(win)).toBe(true)
    expect(isSessionUiPreview('C:\\work\\agent_generated\\ui-preview\\a.html')).toBe(false)
    expect(uiPreviewName(win)).toBe('a.html')
  })

  it('offers Save to folder only for a preview in the session\'s folder', () => {
    expect(isSessionUiPreview(`${SESSION}/ui-preview/login-screen.html`)).toBe(true)
    expect(isSessionUiPreview('/work/app/agent_generated/ui-preview/login-screen.html')).toBe(false)
    expect(isSessionUiPreview('agent_generated/ui-preview/login-screen.html')).toBe(false)
    expect(isUiPreviewFile('/work/app/agent_generated/ui-preview/login-screen.html')).toBe(true)
    expect(isUiPreviewFile('/work/app/src/index.html')).toBe(false)
  })

  it('names the button after the file', () => {
    expect(uiPreviewName(`${SESSION}/ui-preview/login-screen.html`)).toBe('login-screen.html')
  })
})
