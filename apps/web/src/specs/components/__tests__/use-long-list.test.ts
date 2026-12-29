import { describe, expect, test } from 'bun:test'
import type { PagedListSnapshot } from '../../../settings/components/paged-list'
import { longListOf } from '../use-long-list'

type Page = { items: string[]; nextCursor: string | null; counts: number }
const page = (...items: string[]): Page => ({ items, nextCursor: null, counts: items.length })
const snap = (over: Partial<PagedListSnapshot<string, Page>>): PagedListSnapshot<string, Page> => ({ items: over.page?.items ?? [], status: 'ready', error: null, hasMore: false, loadingMore: false, page: null, ...over })

describe('what a list of a project shows', () => {
  test('its rows with what the answer says beside them, and that "Load more" runs or failed', () => {
    expect(longListOf(snap({ page: page('a'), loadingMore: true }), null)).toEqual({ status: 'ready', page: page('a'), loadingMore: true, moreError: null })
    const error = new Error('offline')
    expect(longListOf(snap({ page: page('a'), error }), null)).toMatchObject({ status: 'ready', moreError: error })
    expect(longListOf(snap({ status: 'error', error }), page('a'))).toEqual({ status: 'error', error })
  })

  test('after a change of the filters, the answer to those from before is not shown as theirs: "none" would be wrong', () => {
    expect(longListOf(snap({ status: 'loading' }), page())).toEqual({ status: 'loading' })
    expect(longListOf(snap({ status: 'loading' }), page('a'))).toEqual({ status: 'loading' })
    // but where a page asks for it, so that it does not jump
    expect(longListOf(snap({ status: 'loading' }), page('a'), true)).toMatchObject({ status: 'ready', page: page('a') })
    expect(longListOf(snap({ status: 'loading' }), null, true)).toEqual({ status: 'loading' })
  })
})
