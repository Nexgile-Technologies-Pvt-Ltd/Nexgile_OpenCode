/** Save to folder (ART-04): copies one of the session's previews into the person's folder. */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveUiPreviewToProject } from '../ui-preview-save'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function setup() {
  // The real path: on macOS the temp folder is reached through a link (/var is /private/var), on Windows by a short name (RUNNER~1), and the save gives real paths
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ui-preview-save-')))
  roots.push(root)
  const session = join(root, 'workspace', 'sessions', '260119-quick-fox')
  const project = join(root, 'project')
  mkdirSync(join(session, 'ui-preview'), { recursive: true })
  mkdirSync(project, { recursive: true })
  const preview = join(session, 'ui-preview', 'login-screen.html')
  writeFileSync(preview, '<h1 id="title">Welcome back</h1>')
  return { root, session, project, preview }
}

describe('saveUiPreviewToProject (ART-04)', () => {
  it('copies the preview to agent_generated/ui-preview/<name>.html in the person\'s folder', async () => {
    const { session, project, preview } = setup()
    const result = await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: project, path: preview })
    expect(result.success).toBe(true)
    const saved = join(project, 'agent_generated', 'ui-preview', 'login-screen.html')
    expect(result.success && result.savedPath).toBe(saved)
    expect(readFileSync(saved, 'utf8')).toBe('<h1 id="title">Welcome back</h1>')
    // Again after a change: the copy follows the preview
    writeFileSync(preview, '<h1 id="title">Hello again</h1>')
    expect((await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: project, path: preview })).success).toBe(true)
    expect(readFileSync(saved, 'utf8')).toBe('<h1 id="title">Hello again</h1>')
  })

  it('refuses a file that is not one of the session\'s previews', async () => {
    const { root, session, project } = setup()
    const other = join(root, 'workspace', 'sessions', 'other', 'ui-preview')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'x.html'), 'x')
    writeFileSync(join(session, 'session.jsonl'), '{}')
    mkdirSync(join(session, 'ui-preview', 'nested'))
    writeFileSync(join(session, 'ui-preview', 'nested', 'a.html'), 'a')
    writeFileSync(join(session, 'ui-preview', 'notes.md'), 'n')
    for (const path of [
      join(other, 'x.html'),
      join(session, 'session.jsonl'),
      join(session, 'ui-preview', 'nested', 'a.html'),
      join(session, 'ui-preview', 'notes.md'),
      join(session, 'ui-preview', '..', '..', 'other', 'ui-preview', 'x.html'),
      'ui-preview/login-screen.html',
    ]) {
      const result = await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: project, path })
      expect(result).toEqual({ success: false, error: 'not_a_preview' })
    }
    expect(existsSync(join(project, 'agent_generated'))).toBe(false)
  })

  it('refuses a link in the preview folder that leads elsewhere', async () => {
    const { root, session, project } = setup()
    writeFileSync(join(root, 'secret.html'), 'secret')
    symlinkSync(join(root, 'secret.html'), join(session, 'ui-preview', 'secret.html'))
    const result = await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: project, path: join(session, 'ui-preview', 'secret.html') })
    expect(result).toEqual({ success: false, error: 'not_a_preview' })
  })

  it('never writes through a link out of the person\'s folder', async () => {
    const { root, session, project, preview } = setup()
    const outside = join(root, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, join(project, 'agent_generated'))
    const result = await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: project, path: preview })
    expect(result).toEqual({ success: false, error: 'unsafe_destination' })
    expect(existsSync(join(outside, 'ui-preview'))).toBe(false)
  })

  it('says when the preview is gone or the chat has no folder', async () => {
    const { session, project, preview } = setup()
    expect(await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: undefined, path: preview })).toEqual({ success: false, error: 'no_folder' })
    expect(await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: join(project, 'gone'), path: preview })).toEqual({ success: false, error: 'no_folder' })
    rmSync(preview)
    expect(await saveUiPreviewToProject({ sessionFolderPath: session, workingDirectory: project, path: preview })).toEqual({ success: false, error: 'missing' })
    expect(await saveUiPreviewToProject({ sessionFolderPath: null, workingDirectory: project, path: preview })).toEqual({ success: false, error: 'not_a_preview' })
  })
})
