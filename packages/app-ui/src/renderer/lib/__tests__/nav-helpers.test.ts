/** Which page a phone shows, the list or what was opened from it: it has room for one. */
import { describe, expect, it } from 'bun:test'
import { parseRouteToNavigationState } from '../../../shared/route-parser'
import { routes } from '../../../shared/routes'
import { isDetailNavState } from '../nav-helpers'

const showsContent = (route: string) => isDetailNavState(parseRouteToNavigationState(route))

describe('the page of a phone', () => {
  it('shows an open chat, and the list of chats while none is open', () => {
    expect(showsContent(routes.view.allSessions('s1'))).toBe(true)
    expect(showsContent(routes.view.allSessions())).toBe(false)
  })

  it('shows the board, where "Edit task" of a chat leads, and not the list of chats over it', () => {
    expect(showsContent(routes.view.board())).toBe(true)
  })
})
