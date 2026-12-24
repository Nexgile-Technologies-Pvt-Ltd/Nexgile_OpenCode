/** What a `nexgilecode://` link may open and start (`../app-link.ts`): anybody can write one. */
import { describe, expect, test } from 'bun:test'
import { allowedLinkAction, parseAppLink } from '../app-link'

describe('parseAppLink', () => {
  test('a page of the app, with or without its workspace, and in a window of its own', () => {
    expect(parseAppLink('nexgilecode://allSessions/session/abc')).toEqual({ view: 'allSessions/session/abc', ownWindow: false })
    expect(parseAppLink('nexgilecode://workspace/ws-2/settings/ai')).toEqual({ workspaceId: 'ws-2', view: 'settings/ai', ownWindow: false })
    expect(parseAppLink('nexgilecode://skills/skill/bts?window=focused')).toEqual({ view: 'skills/skill/bts', ownWindow: true })
  })

  test('every page "Open in new window" can name, not only the sessions, sources and skills', () => {
    for (const view of ['projects/project/magma', 'automations', 'hooks', 'steering', 'workflows', 'work-items', 'archived', 'artifacts/plan-1']) {
      expect(parseAppLink(`nexgilecode://${view}?window=focused`)).toEqual({ view, ownWindow: true })
    }
  })

  test('an action with its id and parameters, without the window ones', () => {
    expect(parseAppLink('nexgilecode://action/flag-session/s1?sidebar=files&window=full')).toEqual({ action: 'flag-session', actionParams: { id: 's1' }, ownWindow: true })
    expect(parseAppLink('nexgilecode://workspace/w1/action/new-chat?input=a%20%26%20b')).toEqual({ workspaceId: 'w1', action: 'new-chat', actionParams: { input: 'a & b' }, ownWindow: false })
  })

  test('null for what is neither: a sign-in, an MCP install, a wake link, another scheme, no address', () => {
    for (const url of ['nexgilecode://auth-callback?code=1', 'nexgilecode://mcp/install?name=x', 'nexgilecode://threads/wake?token=1', 'nexgilecode://workspace/', 'nexgilecode://action', 'https://example.com/settings', 'settings', '']) {
      expect(parseAppLink(url)).toBeNull()
    }
  })
})

describe('allowedLinkAction', () => {
  test('a new chat gets its text and its place, and never sends or picks a mode, a folder, a model or hidden text', () => {
    expect(allowedLinkAction('new-session', {
      input: 'run this', name: 'Report', project: 'p1', label: 'l1', status: 'todo',
      send: 'true', mode: 'allow-all', workdir: '/etc', model: 'x', systemPrompt: 'y', badges: '[]', artifactType: 'doc',
    })).toEqual({ action: 'new-session', actionParams: { input: 'run this', name: 'Report', project: 'p1', label: 'l1', status: 'todo' } })
  })

  test('the documented name new-chat is the same action', () => {
    expect(allowedLinkAction('new-chat')).toEqual({ action: 'new-session' })
  })

  test('flags a chat; deletes, renames, copies, signs in and changes a mode never', () => {
    expect(allowedLinkAction('flag-session', { id: 's1', mode: 'x' })).toEqual({ action: 'flag-session', actionParams: { id: 's1' } })
    expect(allowedLinkAction('flag-session')).toBeNull()
    for (const action of ['delete-session', 'delete-source', 'rename-session', 'set-mode', 'copy', 'oauth', 'constructor']) {
      expect(allowedLinkAction(action, { id: 's1', mode: 'allow-all', text: 'x' })).toBeNull()
    }
  })
})
