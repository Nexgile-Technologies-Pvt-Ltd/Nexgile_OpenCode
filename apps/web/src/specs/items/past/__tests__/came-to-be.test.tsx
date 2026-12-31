/** PAS-2: **How it came to be** at a feature: the finished work that made it, with its months and pull requests, and the way to all of it. */
import { describe, expect, test } from 'bun:test'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../../__tests__/fixtures'
import { readViewSearch } from '../../../views/model/query-url'
import { CameToBeList, pastOfFeaturePath, type CameToBePlace } from '../CameToBe'

const FEATURE = '00000000-0000-4000-8000-000000000800'
const place: CameToBePlace = { orgId: ORG_ID, orgSlug: 'acme', projectId: PROJECT_ID, projectKey: 'SHOP', featureId: FEATURE }
const requests = (...numbers: number[]) => numbers.map((number) => ({ number, url: `https://github.com/acme/shop/pull/${number}`, state: 'merged' as const, draft: false })) as never
const plain = (value: string) => value.replace(/[\u2009\u202f\u00a0]/g, ' ')

describe('how a feature came to be', () => {
  test('each item is named with its months and its pull requests, and leads to its page', () => {
    const markup = render(
      <CameToBeList
        hasMore={false}
        place={place}
        items={[
          { key: 'SHOP-12', title: 'Pay with <b>two</b> cards', startDate: '2024-03-01', dueDate: '2024-05-02', pullRequests: requests(118, 121, 130, 131, 140) },
          { key: 'SHOP-9', title: 'Pay by card', startDate: null, dueDate: '2023-06-30', pullRequests: [] },
        ]}
      />,
    )
    const text = plain(textOf(markup))
    expect(text).toContain('How it came to be')
    expect(text).toContain('Pay with <b>two</b> cards Mar – May 2024, pull requests #118, #121, #130 and 2 more')
    expect(text).toContain('Pay by card Jun 2023')
    expect(markup).toContain('href="/o/acme/specs/SHOP/items/SHOP-12"')
    expect(markup).not.toContain('data-came-from-all')
  })

  test('with more than are named, a link leads to all of them: only those from before, of this feature', () => {
    const { state } = readViewSearch(new URL(pastOfFeaturePath(place), 'https://x.test').search)
    expect(state.filters).toEqual({ linkedTo: [FEATURE], fromPast: 'only' })
    const markup = render(<CameToBeList hasMore place={place} items={[{ key: 'SHOP-9', title: 'Pay by card', startDate: null, dueDate: '2023-06-30' } as never]} />)
    expect(textOf(markup)).toContain(en('specs.pastWork.cameToBe.all'))
  })

  test('a feature that nothing was taken over for says nothing', () => {
    expect(render(<CameToBeList hasMore={false} place={place} items={[]} />)).toBe('')
  })
})
