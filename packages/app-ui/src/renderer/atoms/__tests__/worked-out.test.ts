/** "How it was worked out" at an answer over several sources (ACR-3): it opens the databases beside that chat, and no other one. */
import { expect, test } from 'bun:test'
import { createStore } from 'jotai'
import { browserDockSessionsAtom, browserDockTabsAtom } from '../browser-dock'
import { showWorkedOutAtom, workedOutAtom } from '../worked-out'

test('the panel of this chat opens with that answer, and comes back to it at each press', () => {
  const store = createStore()
  store.set(browserDockTabsAtom, { 'chat-1': { tabs: ['b1'], active: 'b1', expanded: true, view: 'browser' } })
  store.set(showWorkedOutAtom, { dockId: 'chat-1', id: 'answer-1' })
  expect(store.get(workedOutAtom)).toEqual({ 'chat-1': { id: 'answer-1', turn: 1 } })
  expect([...store.get(browserDockSessionsAtom)]).toEqual(['chat-1'])
  // what stood in the panel is there when somebody goes back to it
  expect(store.get(browserDockTabsAtom)['chat-1']).toEqual({ tabs: ['b1'], active: 'b1', expanded: true, view: 'data' })
  store.set(showWorkedOutAtom, { dockId: 'chat-1', id: 'answer-1' })
  store.set(showWorkedOutAtom, { dockId: 'chat-2', id: 'answer-2' })
  expect(store.get(workedOutAtom)).toEqual({ 'chat-1': { id: 'answer-1', turn: 2 }, 'chat-2': { id: 'answer-2', turn: 1 } })
})
