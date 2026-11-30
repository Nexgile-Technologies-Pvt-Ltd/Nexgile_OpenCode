/** Which runner workspace the workspace page shows (WEB-01, pages/WorkspaceAppPage.tsx). */
import { describe, expect, test } from 'bun:test'
import { pickRunnerWorkspace } from '../WorkspaceAppPage'

const workspaces = [
  { id: 'ws-1', slug: 'alpha' },
  { id: 'ws-2', slug: 'beta' },
  { id: 'ws-3', slug: 'ws-1' },
]

describe('pickRunnerWorkspace', () => {
  test('the ws slug of the address wins', () => {
    expect(pickRunnerWorkspace(workspaces, '?ws=beta')).toBe('ws-2')
    expect(pickRunnerWorkspace(workspaces, '?route=allSessions&ws=beta')).toBe('ws-2')
  })

  test('an id works too, and a slug is checked before an id in list order', () => {
    expect(pickRunnerWorkspace(workspaces, '?ws=ws-2')).toBe('ws-2')
    // "ws-1" is both workspace 1's id and workspace 3's slug: the first in the list that matches either wins
    expect(pickRunnerWorkspace(workspaces, '?ws=ws-1')).toBe('ws-1')
  })

  test('an unknown, empty or missing ws falls back to the first workspace', () => {
    expect(pickRunnerWorkspace(workspaces, '?ws=gone')).toBe('ws-1')
    expect(pickRunnerWorkspace(workspaces, '?ws=')).toBe('ws-1')
    expect(pickRunnerWorkspace(workspaces, '')).toBe('ws-1')
  })

  test('the only workspace of a cloud runner is picked', () => {
    expect(pickRunnerWorkspace([{ id: 'only', slug: 'only' }], '?ws=other')).toBe('only')
  })

  test('no workspace: null, so the shared app shows its own workspace creation', () => {
    expect(pickRunnerWorkspace([], '?ws=alpha')).toBeNull()
    expect(pickRunnerWorkspace([], '')).toBeNull()
  })

  test('an encoded slug is decoded', () => {
    expect(pickRunnerWorkspace([{ id: 'x', slug: 'my space' }, { id: 'y', slug: 'b' }], '?ws=my%20space')).toBe('x')
  })
})
