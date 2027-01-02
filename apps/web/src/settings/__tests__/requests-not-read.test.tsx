/**
 * Settings > Members says so when the people who ask for something cannot be read (`RequestsCard.tsx`): without a word an Owner would think that nobody waits. While nobody
 * asks, and while the list is on its way, there is no card.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { PlatformApiError, type JoinRequest, type RoleRequest } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { PagedList, type PagedListSnapshot } from '../components/paged-list'
import { JoinRequests } from '../pages/JoinRequests'
import { RoleRequests } from '../pages/RoleRequests'

const words = en as Record<string, string>
const none = { items: [], status: 'ready', error: null, hasMore: false, loadingMore: false } as const
const list = new PagedList<never>(async () => ({ items: [], nextCursor: null }))
const both = (requests: PagedListSnapshot<never>) => [
  render(createElement(JoinRequests, { orgId: 'acme', requests: requests as PagedListSnapshot<JoinRequest>, list: list as unknown as PagedList<JoinRequest>, onDecided: () => {} })),
  render(createElement(RoleRequests, { orgId: 'acme', requests: requests as PagedListSnapshot<RoleRequest>, list: list as unknown as PagedList<RoleRequest>, onDecided: () => {} })),
]

describe('the requests of people that cannot be read', () => {
  test('each card stands there with its heading and one button', () => {
    const error = new PlatformApiError({ status: 500, code: 'internal', message: 'made up', routeId: 'orgs.joinRequests.list' })
    const [join, role] = both({ ...none, status: 'error', error })
    expect(textOf(join!)).toContain(words['web.settings.joinRequests.title']!)
    expect(textOf(role!)).toContain(words['web.settings.roleRequests.title']!)
    for (const card of [join!, role!]) expect(card.match(/<button/g)).toHaveLength(1)
    expect(textOf(join!)).toContain(words['cloud.common.retry']!)
  })
  test('there is no card while nobody asks, and none while the list is on its way', () => {
    expect(both(none)).toEqual(['', ''])
    expect(both({ ...none, status: 'loading' })).toEqual(['', ''])
  })
})
