/** What a page of Specs takes from the notifications that come while it is open. */
import { describe, expect, test } from 'bun:test'
import type { CenterEvent } from '../../../notifications/stream'
import { noticeFor } from '../use-notices'

const came = (type: string, orgId = 'org-1') => ({ kind: 'notification', item: { orgId, type }, fresh: true }) as unknown as CenterEvent

describe('a notification for a page of Specs', () => {
  test('one of Specs in this organisation, and none of another organisation or product', () => {
    expect(noticeFor(came('specs.member.added'), 'org-1')).toBe('specs.member.added')
    expect(noticeFor(came('specs.member.added', 'org-2'), 'org-1')).toBeUndefined()
    expect(noticeFor(came('studio.release.ready'), 'org-1')).toBeUndefined()
    expect(noticeFor({ kind: 'unread', count: 2 }, 'org-1')).toBeUndefined()
  })

  test('the live connection was cut and is there again: a role may have been given meanwhile', () => {
    expect(noticeFor({ kind: 'resync' }, 'org-1')).toBeNull()
  })
})
