import { expect, it } from 'bun:test'
import type { BoundPr } from '@nexgile/shared/protocol'
import { SessionManager } from './SessionManager.ts'

const pr = (repo: string, number: number): BoundPr => ({ host: 'github.com', owner: repo.split('/')[0]!, repo: repo.split('/')[1]!, number, addedAt: number })

// LST (#2305)
it('the pull requests pinned to chats, and their auto-fix, follow a repository that got another name', () => {
  const sm = new SessionManager()
  const saved: string[] = []
  sm.persistSession = (managed) => { saved.push(managed.id) }
  const chats = {
    pinned: { id: 'pinned', boundPrs: [pr('Acme/shop', 7), pr('acme/other', 7)], prMonitors: { 'github.com/acme/shop#7': { autoFix: true }, 'github.com/acme/other#7': { autoFix: true } } },
    branch: { id: 'branch', prMonitors: { 'github.com/acme/shop#9': { autoFix: true, lastFixAt: 5 } } },
    older: { id: 'older', boundPrs: [pr('acme/shop-docs', 7)] },
    plain: { id: 'plain' },
  }
  for (const chat of Object.values(chats)) sm.sessions.set(chat.id, chat as never)
  const renamed = { was: { fullName: 'acme/shop', host: 'github.com' }, now: { fullName: 'acme-web/webshop', cloneUrl: 'https://github.com/acme-web/webshop.git' } }
  sm.renameBoundPrs(renamed)
  expect(sm.getSessionBoundPrs('pinned')).toEqual([{ ...pr('acme-web/webshop', 7), addedAt: 7 }, pr('acme/other', 7)])
  expect(sm.getSessionPrMonitors('pinned')).toEqual({ 'github.com/acme-web/webshop#7': { autoFix: true }, 'github.com/acme/other#7': { autoFix: true } })
  expect(sm.getSessionPrMonitors('branch')).toEqual({ 'github.com/acme-web/webshop#9': { autoFix: true, lastFixAt: 5 } })
  expect(sm.getSessionBoundPrs('branch')).toEqual([])
  expect(saved).toEqual(['pinned', 'branch'])
  // once more, as after a restart in the middle of it: nothing is left to do
  sm.renameBoundPrs(renamed)
  expect(saved).toHaveLength(2)
})
