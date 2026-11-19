import { describe, expect, it } from 'bun:test'
import { HTML_PREVIEW_BUTTONS, htmlPreviewFiles, isSessionUiPreview, isUiPreviewFile, uiPreviewFiles, uiPreviewName } from '../ui-preview-files'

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

describe('Pages a turn wrote (ART-05)', () => {
  const tool = (toolName: string, toolInput: Record<string, unknown>, status = 'completed') => ({ type: 'tool', status, toolName, toolInput })

  it('lists any .html or .htm file a turn wrote or edited, once, first one first', () => {
    const files = htmlPreviewFiles([
      tool('Write', { file_path: 'site/index.html', content: '<h1>Hi</h1>' }),
      tool('write', { path: 'site/about.HTM', content: 'a' }),
      tool('Write', { file_path: 'site/style.css', content: 'h1{}' }),
      tool('Read', { file_path: 'site/old.html' }),
      tool('Edit', { file_path: 'site/index.html', old_string: 'Hi', new_string: 'Hello' }),
      tool('Write', { file_path: 'site/broken.html', content: 'x' }, 'error'),
    ])
    expect(files.map(f => f.path)).toEqual(['site/index.html', 'site/about.HTM'])
    expect(files[0]).toEqual({ path: 'site/index.html', uiDesigner: false, content: '<h1>Hello</h1>' })
  })

  it('a UI Designer preview is one page, marked so it opens as before', () => {
    const files = htmlPreviewFiles([
      tool('Write', { file_path: 'agent_generated/ui-preview/login.html', content: '<p>a</p>' }),
      tool('Edit', { file_path: 'agent_generated/ui-preview/login.html', old_string: 'a', new_string: 'b' }),
    ])
    expect(files).toEqual([{ path: 'agent_generated/ui-preview/login.html', uiDesigner: true, content: '<p>b</p>' }])
  })

  it('treats a Windows path and its slash form as one file', () => {
    const files = htmlPreviewFiles([
      tool('Write', { file_path: 'C:\\work\\site\\index.html', content: 'one' }),
      tool('Write', { file_path: 'C:/work/site/index.html', content: 'two' }),
    ])
    expect(files).toEqual([{ path: 'C:\\work\\site\\index.html', uiDesigner: false, content: 'two' }])
  })

  it('does not claim to know the text when the turn only edited the page, or an edit did not match', () => {
    expect(htmlPreviewFiles([tool('Edit', { file_path: 'a.html', old_string: 'x', new_string: 'y' })]))
      .toEqual([{ path: 'a.html', uiDesigner: false }])
    expect(htmlPreviewFiles([
      tool('Write', { file_path: 'b.html', content: 'abc' }),
      tool('Edit', { file_path: 'b.html', old_string: 'zzz', new_string: 'y' }),
    ])).toEqual([{ path: 'b.html', uiDesigner: false }])
    // Pi's edits[] are replayed in order.
    expect(htmlPreviewFiles([
      tool('write', { path: 'c.html', content: 'one two' }),
      tool('edit', { path: 'c.html', edits: [{ oldText: 'one', newText: '1' }, { oldText: 'two', newText: '2' }] }),
    ])).toEqual([{ path: 'c.html', uiDesigner: false, content: '1 2' }])
  })

  it('lists all seven pages; the turn shows five and "+2 more"', () => {
    const files = htmlPreviewFiles(Array.from({ length: 7 }, (_, i) => tool('Write', { file_path: `p${i}.html`, content: String(i) })))
    expect(files).toHaveLength(7)
    expect(HTML_PREVIEW_BUTTONS).toBe(5)
  })
})
