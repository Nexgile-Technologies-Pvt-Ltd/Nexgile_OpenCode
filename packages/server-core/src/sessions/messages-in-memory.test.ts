/**
 * What the threads service asks a session for (#2305). Its stand-ins in tests had the messages in the snapshot, where the real one has none: so a start that
 * a thread already had in its chat was told again, and nothing was seen of a thread's tests.
 */
import { expect, it } from 'bun:test'
import { SessionManager, createManagedSession } from './SessionManager.ts'

it('the messages in memory are those of the session, and a snapshot has none', () => {
  const manager = new SessionManager()
  const managed = createManagedSession({ id: 's1', name: 'Tea' }, { id: 'ws', name: 'Shop', slug: 'shop', rootPath: '/nowhere', createdAt: 0 } as never, { messagesLoaded: true })
  manager.sessions.set('s1', managed)
  managed.messages.push({ id: 'm1', role: 'user', content: 'Start the tea shop', timestamp: 1 })
  expect(manager.getSessionSnapshot('s1')?.messages).toEqual([])
  expect(manager.messagesInMemory('s1').map(({ content }) => content)).toEqual(['Start the tea shop'])
  expect(manager.messagesInMemory('another')).toEqual([])
})
