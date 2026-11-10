/**
 * THR-18 (#159): the Overview's filters and counts, its groups (needs-you first, pinned on top),
 * snooze, Rename… and Export….
 */
import { describe, expect, it } from 'bun:test'
import type { ThreadRecord, ThreadReport } from '../types.ts'
import {
  filterCounts,
  isSnoozed,
  matchesFilter,
  needsYouKeys,
  nestChatMarkdown,
  newSnooze,
  overviewGroups,
  snoozeHolds,
  threadExportFileName,
  threadExportMarkdown,
  tomorrowAtNine,
  unreadIds,
  validThreadTitle,
} from '../overview.ts'

const NOW = Date.parse('2026-11-10T12:00:00.000Z')
let n = 0
function th(over: Partial<ThreadRecord> = {}): ThreadRecord {
  n++
  return {
    id: `thr_${n}`, title: `Thread ${n}`, task: 'Do it', createdAt: `2026-11-10T0${n % 10}:00:00.000Z`,
    folder: '/repo', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId: `s${n}`, ...over,
  }
}
const report = (outcome: ThreadReport['outcome'], extra: Partial<ThreadReport> = {}): ThreadRecord['lastReport'] => ({
  at: '2026-11-10T10:00:00.000Z',
  report: { outcome, summary: `It ${outcome}.`, asked: 'Do it', did: '', assumed: [], couldNotReach: [], doneWhen: [], ...extra },
})

describe('filters', () => {
  const working = th({ running: true })
  const asks = th({ running: true, needsYou: true, lastActivityAt: '2026-11-10T11:00:00.000Z' })
  const blocked = th({ lastReport: report('blocked'), unread: true })
  const failed = th({ lastReport: report('failed'), unread: true })
  const finished = th({ lastReport: report('finished'), unread: true })
  const held = th({ lastReport: report('stopped'), stopped: { reason: 'coordinator', at: '2026-11-10T10:00:00.000Z' } })
  const resolved = th({ lastReport: report('finished'), resolvedAt: '2026-11-10T11:00:00.000Z', unread: true })
  const snoozed = th({ lastReport: report('blocked'), snoozed: newSnooze('2026-11-10T11:00:00.000Z', undefined, ['report:2026-11-10T10:00:00.000Z']) })
  const all = [working, asks, blocked, failed, finished, held, resolved, snoozed]

  it('counts each filter: All, Unread, Needs you, Errors, Snoozed', () => {
    expect(filterCounts(all, NOW)).toEqual({ all: 7, unread: 3, needs_you: 3, errors: 1, snoozed: 1 })
  })

  it('shows a resolved thread only under All, and a snoozed one only under Snoozed', () => {
    expect(matchesFilter(resolved, 'all', NOW)).toBe(true)
    expect(matchesFilter(resolved, 'unread', NOW)).toBe(false)
    expect(matchesFilter(snoozed, 'all', NOW)).toBe(false)
    expect(matchesFilter(snoozed, 'needs_you', NOW)).toBe(false)
    expect(matchesFilter(snoozed, 'snoozed', NOW)).toBe(true)
  })

  it('Mark all as read marks the unread threads the filter shows', () => {
    expect(unreadIds(all, 'all', NOW)).toEqual([blocked.id, failed.id, finished.id])
    expect(unreadIds(all, 'errors', NOW)).toEqual([failed.id])
  })

  it('groups by state with what needs you first, pinned threads on top', () => {
    const pinned = th({ running: true, pinned: true })
    const pinnedResolved = th({ resolvedAt: '2026-11-10T09:00:00.000Z', pinned: true })
    const groups = overviewGroups([...all, pinned, pinnedResolved], 'all', NOW)
    expect(groups.map(g => g.key)).toEqual(['pinned', 'needs_you', 'blocked', 'failed', 'stopped', 'working', 'finished', 'resolved'])
    expect(groups[0]!.threads).toEqual([pinned])
    // A resolved pinned thread sits first in Resolved.
    expect(groups.at(-1)!.threads.map(t => t.id)).toEqual([pinnedResolved.id, resolved.id])
  })
})

describe('snooze', () => {
  it('holds until its time passes', () => {
    const snooze = newSnooze('2026-11-10T11:00:00.000Z', '2026-11-10T13:00:00.000Z', [])
    expect(snoozeHolds(snooze, [], NOW)).toBe(true)
    expect(snoozeHolds(snooze, [], Date.parse('2026-11-10T13:00:00.000Z'))).toBe(false)
  })

  it('comes back as soon as the thread needs you for something new, not for what it already did', () => {
    const blocked = th({ lastReport: report('blocked') })
    const thread = { ...blocked, snoozed: newSnooze('2026-11-10T11:00:00.000Z', undefined, needsYouKeys(blocked)) }
    expect(isSnoozed(thread, NOW)).toBe(true)
    // A new report wakes it.
    const again = { ...thread, lastReport: { ...thread.lastReport!, at: '2026-11-10T11:30:00.000Z' } }
    expect(isSnoozed(again, NOW)).toBe(false)
    // A question it asks wakes it.
    const asks = { ...thread, running: true, needsYou: true, lastActivityAt: '2026-11-10T11:40:00.000Z' }
    expect(isSnoozed(asks, NOW)).toBe(false)
    // A working thread with nothing new stays snoozed.
    const working = th({ running: true })
    expect(isSnoozed({ ...working, snoozed: newSnooze('2026-11-10T11:00:00.000Z', undefined, needsYouKeys(working)) }, NOW)).toBe(true)
  })

  it('Until tomorrow 9:00 is 9:00 the next day here', () => {
    const at = tomorrowAtNine(new Date(2026, 10, 10, 22, 30))
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()]).toEqual([2026, 10, 11, 9, 0])
  })
})

describe('Rename…', () => {
  it('takes one line of 1 to 80 characters', () => {
    expect(validThreadTitle('  Fix  the\nlogin ')).toBe('Fix the login')
    expect(validThreadTitle('   ')).toBeNull()
    expect(validThreadTitle('x'.repeat(80))).toBe('x'.repeat(80))
    expect(validThreadTitle('x'.repeat(81))).toBeNull()
  })
})

describe('Export…', () => {
  const t = (key: string) => key.split('.').at(-1)!
  it('names the file after the title, without what a file name cannot hold', () => {
    expect(threadExportFileName('Fix: a/b <c>?', 'Thread')).toBe('Fix a b c.md')
    expect(threadExportFileName('...', 'Thread')).toBe('Thread.md')
  })

  it('writes the facts, the latest report with every field, then the chat', () => {
    const thread = th({
      title: 'Add health check', labels: ['api'],
      lastReport: report('blocked', { did: 'Read the client.', assumed: ['Bun'], waitsOn: 'The STRIPE_KEY secret', doneWhen: [{ line: 'bun test passes', met: false, how: 'ran it' }] }),
    })
    const chat = '# Add health check\n\n- Created: x\n\n## You\n\nDo it\n\n```md\n# not a heading\n```\n\n## Nexgile Code\n\nDone.'
    const md = threadExportMarkdown({ thread, projectName: 'Shop', chatMarkdown: chat, t })
    expect(md.startsWith('# Add health check\n\n- **project:** Shop\n- **startedBy:** startedByCoordinator\n- **state:** blocked\n- **labels:** api')).toBe(true)
    expect(md).toContain('## task\n\nDo it')
    expect(md).toContain('**waitsOn:** The STRIPE_KEY secret')
    expect(md).toContain('- [ ] bun test passes (ran it)')
    expect(md).toContain('**assumed:**\n\n- Bun')
    expect(md).toContain('## chat\n\n- Created: x\n\n### You')
    expect(md).toContain('```md\n# not a heading\n```')
    expect(md).toContain('### Nexgile Code')
  })

  it('says when it has no report or chat yet', () => {
    const md = threadExportMarkdown({ thread: th(), projectName: 'Shop', t })
    expect(md).toContain('## report\n\nnoReport')
    expect(md).toContain('## chat\n\nnoChat')
    expect(nestChatMarkdown('# Title\n\n## You')).toBe('### You')
  })
})
