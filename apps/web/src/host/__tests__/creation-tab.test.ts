/**
 * WEB-09 step 9 against a fake page: Open in browser opens the creation's own tab
 * (`<workspace page>/creation` with the desktop window's query, no opener, before anything is
 * awaited); in that tab Open in chat and the gallery load the workspace page on their route, and
 * Close closes it. On the workspace page those keep WEB-02's behaviour.
 */
import { describe, expect, test } from 'bun:test'
import { ARTIFACT_WINDOW_PARAM, ARTIFACT_WINDOW_VERSION_PARAM, parseArtifactWindowTarget } from '@nexgile/app-ui/shared/artifact-window'
import { METHOD_DISPOSITIONS } from '../method-dispositions'
import { creationPageUrl, isCreationPage, workspacePageOfCreation } from '../methods/creation-tab'
import { pickCreationWorkspace } from '../../pages/WorkspaceAppPage'
import { FakePage, setupHost } from './fakes'

const CLOUD = 'https://app.example.com/o/acme/agents/w/cw-7?ws=engine-1&route=allSessions'
const DEV = 'http://localhost:5180/__dev/runner?ws=engine-1'

describe('the creation tab\'s address', () => {
  test('from the cloud workspace page: <page>/creation with the runner workspace, the creation, its version and route', () => {
    const url = new URL(creationPageUrl(CLOUD, 'engine-1', 'q3-deck', 4)!)
    expect(url.origin + url.pathname).toBe('https://app.example.com/o/acme/agents/w/cw-7/creation')
    expect(url.searchParams.get('workspaceId')).toBe('engine-1')
    expect(url.searchParams.get(ARTIFACT_WINDOW_PARAM)).toBe('q3-deck')
    expect(url.searchParams.get(ARTIFACT_WINDOW_VERSION_PARAM)).toBe('4')
    expect(url.searchParams.get('route')).toBe('artifacts/q3-deck/v/4')
    // The page's own query (ws, route) does not carry over, and the creation view reads it back
    expect(url.searchParams.has('ws')).toBe(false)
    expect(parseArtifactWindowTarget(url.search)).toEqual({ artifactId: 'q3-deck', version: 4 })
  })

  test('on the development server, from a creation tab (no /creation/creation), and without a version', () => {
    expect(new URL(creationPageUrl(DEV, 'engine-1', 'plan')!).pathname).toBe('/__dev/runner/creation')
    const fromCreation = new URL(creationPageUrl('http://localhost:5180/__dev/runner/creation/?workspaceId=engine-1&artifactWindow=a', 'engine-1', 'plan')!)
    expect(fromCreation.pathname).toBe('/__dev/runner/creation')
    expect(fromCreation.searchParams.has(ARTIFACT_WINDOW_VERSION_PARAM)).toBe(false)
    expect(fromCreation.searchParams.get('route')).toBe('artifacts/plan')
  })

  test('nothing for an id that is not a creation\'s or a workspace that is not one', () => {
    for (const id of ['', '../x', 'a/b', 'A B', 'x'.repeat(65)]) expect(creationPageUrl(CLOUD, 'engine-1', id)).toBeNull()
    for (const ws of ['', '../ws', 'a b', '-lead']) expect(creationPageUrl(CLOUD, ws, 'plan')).toBeNull()
  })

  test('isCreationPage and the way back to the workspace page', () => {
    expect(isCreationPage('https://app.example.com/o/acme/agents/w/cw-7/creation?x=1')).toBe(true)
    expect(isCreationPage('http://localhost:5180/__dev/runner/creation/')).toBe(true)
    expect(isCreationPage(CLOUD)).toBe(false)
    expect(isCreationPage('https://app.example.com/o/acme/agents/w/creation-notes')).toBe(false)
    const back = new URL(workspacePageOfCreation('https://app.example.com/o/acme/agents/w/cw-7/creation?workspaceId=engine-1#x', 'engine-1', 'allSessions/session/s1'))
    expect(back.pathname).toBe('/o/acme/agents/w/cw-7')
    expect([...back.searchParams]).toEqual([['ws', 'engine-1'], ['route', 'allSessions/session/s1']])
    expect(back.hash).toBe('')
  })

  test('a creation tab shows the query\'s workspace only when the runner has it', () => {
    const workspaces = [{ id: 'engine-1', slug: 'main' }, { id: 'engine-2', slug: 'other' }]
    expect(pickCreationWorkspace(workspaces, '?workspaceId=engine-2')).toBe('engine-2')
    expect(pickCreationWorkspace(workspaces, '?workspaceId=main')).toBeNull()
    expect(pickCreationWorkspace(workspaces, '?workspaceId=elsewhere')).toBeNull()
    expect(pickCreationWorkspace(workspaces, '')).toBeNull()
  })
})

describe('the window methods', () => {
  test('openArtifactInBrowser is the web host\'s own method', () => {
    expect(METHOD_DISPOSITIONS.openArtifactInBrowser).toEqual({ kind: 'browser' })
    expect(setupHost().host.capabilities.isMethodAvailable('openArtifactInBrowser')).toBe(true)
  })

  test('opens one tab with no opener, in the call itself (nothing awaited first), and asks the runner nothing', async () => {
    const page = new FakePage()
    page.address = CLOUD
    const { api, client } = setupHost({ page })
    const opening = api.openArtifactInBrowser('engine-1', 'q3-deck', { version: 2 })
    // Opened before the call's promise is awaited: still the click's
    expect(page.tabs).toHaveLength(1)
    await opening
    expect(new URL(page.tabs[0]!).pathname).toBe('/o/acme/agents/w/cw-7/creation')
    expect(client.invoked).toEqual([])
    await api.openArtifactInBrowser('engine-1', 'q3-deck')
    expect(new URL(page.tabs[1]!).searchParams.get('route')).toBe('artifacts/q3-deck')
  })

  test('a creation id that is not one opens nothing and says so', async () => {
    const page = new FakePage()
    page.address = CLOUD
    const { api } = setupHost({ page })
    await expect(api.openArtifactInBrowser('engine-1', '../../secret')).rejects.toThrow('Not a creation')
    expect(page.tabs).toEqual([])
  })

  test('in a creation tab, Open in chat loads the workspace page on that route, and Close closes the tab', async () => {
    const page = new FakePage()
    page.address = 'https://app.example.com/o/acme/agents/w/cw-7/creation?workspaceId=engine-1&artifactWindow=plan'
    const { api } = setupHost({ page })
    await api.switchWorkspace('engine-1')
    await api.showInMainWindow('allSessions/session/s1')
    expect(page.assigned).toEqual(['https://app.example.com/o/acme/agents/w/cw-7?ws=engine-1&route=allSessions%2Fsession%2Fs1'])
    expect(page.focused).toBe(0)
    await api.closeWindow()
    expect(page.closed).toBe(1)
  })

  test('on the workspace page they keep WEB-02\'s behaviour: focus, and Close does nothing', async () => {
    const page = new FakePage()
    page.address = CLOUD
    const { api } = setupHost({ page })
    await api.showInMainWindow('allSessions')
    expect(page.focused).toBe(1)
    expect(page.assigned).toEqual([])
    await api.closeWindow()
    expect(page.closed).toBe(0)
  })
})
