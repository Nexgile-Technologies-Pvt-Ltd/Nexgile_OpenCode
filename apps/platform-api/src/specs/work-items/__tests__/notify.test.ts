/**
 * `notifyItemChange`'s dedupe key: a key is unique per person across every organisation they belong to, so an item's
 * key alone (`NEX-1`) would make a person assigned `NEX-1` in two organisations within five minutes hear of only the
 * first (SPC-18's journey met it: each run assigns `NEX-1` to the same seeded person in a new organisation).
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../../../notifications/producers.ts'
import { notifyItemChange, NOTIFY_WINDOW_MS } from '../notify.ts'

const tx = (orgId: string) => ({ orgId, named: () => async () => [{ displayName: 'Asha Owner' }] }) as unknown as OrgTx

function recorder() {
  const sent: Array<{ type: string; recipients: unknown; dedupeKey?: string }> = []
  const notifier: SpecsNotifier = {
    async notify(_tx, input) {
      sent.push({ type: input.type, recipients: input.recipients, dedupeKey: input.dedupeKey })
      return { created: 1, queuedEmails: 0 }
    },
  }
  return { sent, notifier }
}

const item = (projectId: string, assigneeId: string | null) => ({ projectId, projectKey: 'NEX', number: 1, status: 'ready' as const, assigneeId, createdBy: 'asha', blockedReason: null })

describe('notifyItemChange', () => {
  test('the same item key in two projects (two organisations) gives two dedupe keys in one window', async () => {
    const { sent, notifier } = recorder()
    const now = 40 * NOTIFY_WINDOW_MS + 1_000
    const actor = { userId: 'asha', source: 'person' as const }
    await notifyItemChange(tx('org-a'), notifier, actor, item('project-a', null), item('project-a', 'ben'), 'person', now)
    await notifyItemChange(tx('org-b'), notifier, actor, item('project-b', null), item('project-b', 'ben'), 'person', now + 60_000)
    expect(sent.map(s => s.type)).toEqual(['specs.work_item.assigned', 'specs.work_item.assigned'])
    expect(sent.map(s => s.dedupeKey)).toEqual(['work-item:project-a:NEX-1:assigned:40', 'work-item:project-b:NEX-1:assigned:40'])
  })

  test('a burst of edits on one item keeps one dedupe key in its window', async () => {
    const { sent, notifier } = recorder()
    const now = 40 * NOTIFY_WINDOW_MS
    const actor = { userId: 'asha', source: 'person' as const }
    await notifyItemChange(tx('org-a'), notifier, actor, item('project-a', null), item('project-a', 'ben'), 'person', now)
    await notifyItemChange(tx('org-a'), notifier, actor, item('project-a', null), item('project-a', 'ben'), 'person', now + NOTIFY_WINDOW_MS - 1)
    expect(new Set(sent.map(s => s.dedupeKey)).size).toBe(1)
  })
})
