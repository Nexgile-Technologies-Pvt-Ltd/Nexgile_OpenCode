/** The route a `nexgilecode://` link that arrived leads to (`../link-route.ts`). */
import { describe, expect, test } from 'bun:test'
import { linkRoute } from '../link-route'

describe('linkRoute', () => {
  test('a page of the app is followed, an unknown one is refused', () => {
    expect(linkRoute({ view: 'settings/ai' })).toEqual({ route: 'settings/ai' })
    expect(linkRoute({ view: 'nowhere' })).toEqual({ refused: 'page' })
    expect(linkRoute({})).toBeNull()
  })

  test('a link gets a chat ready with its text, but does not send it or give it full rights', () => {
    expect(linkRoute({ action: 'new-session', actionParams: { input: 'a & b', send: 'true', mode: 'allow-all', workdir: '/' } }))
      .toEqual({ route: 'action/new-session?input=a+%26+b' })
    expect(linkRoute({ action: 'new-chat' })).toEqual({ route: 'action/new-session' })
  })

  test('a link does not delete, and a refused action says so', () => {
    expect(linkRoute({ action: 'delete-source', actionParams: { id: 'github' } })).toEqual({ refused: 'action' })
    expect(linkRoute({ action: 'delete-session', actionParams: { id: 's1' } })).toEqual({ refused: 'action' })
    expect(linkRoute({ action: 'flag-session', actionParams: { id: 's1' } })).toEqual({ route: 'action/flag-session/s1' })
  })

  test("the app's own new-tab page starts its example prompt", () => {
    expect(linkRoute({ fromApp: true, action: 'new-session', actionParams: { input: 'hi', send: 'true' } }))
      .toEqual({ route: 'action/new-session?input=hi&send=true' })
  })
})
