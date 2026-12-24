import { describe, expect, it } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { openBrowserProjectFile, projectFileStateKey } from '../BrowserProjectSettings'

/** "Open file" on the desktop (the editor opened it) and in the browser (the runner answers `{ path }`, RUN-18). */
function api(answer: string | { path: string } | Error) {
  const opened: string[] = []
  return {
    opened,
    browserSettings: {
      openProjectFile: async (workspaceId: string) => {
        expect(workspaceId).toBe('ws-1')
        if (answer instanceof Error) throw answer
        return answer
      },
    },
    openFile: async (path: string) => { opened.push(path) },
  }
}

describe('openBrowserProjectFile', () => {
  it('desktop: the editor opened the file, so nothing else opens it', async () => {
    const host = api('/work/app/.nexgile/browser.json')
    expect(await openBrowserProjectFile('ws-1', host)).toBe('/work/app/.nexgile/browser.json')
    expect(host.opened).toEqual([])
  })

  it('browser: the runner answers the path, which the web app opens once', async () => {
    const host = api({ path: '/home/runner/work/app/.nexgile/browser.json' })
    expect(await openBrowserProjectFile('ws-1', host)).toBe('/home/runner/work/app/.nexgile/browser.json')
    expect(host.opened).toEqual(['/home/runner/work/app/.nexgile/browser.json'])
  })

  it('a refusal (no file yet, a viewer) opens nothing and keeps its message', async () => {
    const host = api(new Error('There is no .nexgile/browser.json in this folder yet.'))
    await expect(openBrowserProjectFile('ws-1', host)).rejects.toThrow('There is no .nexgile/browser.json in this folder yet.')
    expect(host.opened).toEqual([])
  })

  it('a failed open in the browser is the click\'s error', async () => {
    const host = { ...api({ path: '/p/.nexgile/browser.json' }), openFile: async () => { throw new Error('The file could not be read.') } }
    await expect(openBrowserProjectFile('ws-1', host)).rejects.toThrow('The file could not be read.')
  })
})

setupI18n()

describe('the state of the file', () => {
  it('waits for the workspace\'s owner, said to everybody who cannot approve it', () => {
    expect(projectFileStateKey('untrusted', true)).toBe('settings.browser.sites.fileState.untrusted')
    expect(projectFileStateKey('untrusted', false)).toBe('settings.browser.sites.fileState.untrusted-owner')
    expect(projectFileStateKey('stale', false)).toBe('settings.browser.sites.fileState.stale-owner')
    expect(projectFileStateKey('trusted', false)).toBe('settings.browser.sites.fileState.trusted')
    for (const state of ['untrusted', 'stale', 'trusted', 'none', 'not-applicable', 'folder-untrusted'] as const) {
      for (const mayApprove of [true, false]) expect(i18n.exists(projectFileStateKey(state, mayApprove))).toBe(true)
    }
  })
})
