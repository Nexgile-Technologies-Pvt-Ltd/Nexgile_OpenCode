/**
 * TRC-7: the page of the requirements without a source: the number, the rest by document with a link to each place, a
 * project that does not ask for sources, nothing left and nothing written; and further pages of a long list.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { RequirementsWithoutSource } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { SourceCountsView } from '../../home/ProjectHomeBlocks'
import { byDocument, WithoutList, withPage, type WithoutListProps } from '../RequirementsWithoutSourcePage'

const noop = () => undefined
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const document = (n: number, over: Partial<RequirementsWithoutSource['documents'][number]> = {}) => ({ id: ID(n), specId: ID(100 + n), specSlug: `spec-${n}`, specTitle: `Spec ${n}`, approved: false, counts: { requirements: 4, withSource: 2 }, ...over })
const listOf = (over: Partial<RequirementsWithoutSource> = {}): RequirementsWithoutSource =>
  // the fixtures are what the API answers
  RequirementsWithoutSource.parse({
    counts: { requirements: 210, withSource: 184 },
    required: true,
    documents: [document(1), document(2, { approved: true, specTitle: '<b>退款</b>' })],
    items: [
      { documentId: ID(1), anchor: '3', title: 'Pay it back' },
      { documentId: ID(1), anchor: '3~2', title: 'Pay it back again' },
      { documentId: ID(2), anchor: 'REQ-CHK-003', title: 'Prüfen & zahlen' },
    ],
    nextCursor: null,
    ...over,
  })
const page = (list: RequirementsWithoutSource, over: Partial<WithoutListProps> = {}) =>
  render(createElement(WithoutList, { list: { status: 'ready', list, loadingMore: false, moreError: null }, orgSlug: 'acme-dev', projectKey: 'NEX', mayManage: true, onMore: noop, onRetry: noop, ...over }))

describe('the page', () => {
  test('the number, then each document with its own number and its requirements, each a link to its place', () => {
    const markup = page(listOf())
    expect(textOf(markup)).toContain('184 of 210 requirements of the changes have a source.')
    expect(textOf(markup)).toContain('2 of 4 requirements have a source.')
    expect([...markup.matchAll(/data-without-(document|source)="([^"]*)"/g)].map((m) => m[2])).toEqual([ID(1), '3', '3~2', ID(2), 'REQ-CHK-003'])
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/s/spec-1/requirements?place=3~2"')
    expect(textOf(markup)).toContain('Requirement 3')
    expect(textOf(markup)).toContain('Prüfen')
    // a title is text, whatever is in it
    expect(markup).toContain('&lt;b&gt;退款&lt;/b&gt;')
    expect([...markup.matchAll(/data-without-approved/g)]).toHaveLength(1)
    expect(markup).not.toContain('data-without-optional')
  })

  test('a project that does not ask for a source says so, with the way to the setting for who may change it', () => {
    const markup = page(listOf({ required: false }))
    expect(textOf(markup)).toContain(en('specs.sources.without.optional'))
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/settings/templates?tab=change"')
    const reader = page(listOf({ required: false }), { mayManage: false })
    expect(reader).toContain('data-without-optional')
    expect(reader).not.toContain('/settings/')
  })

  test('nothing left, nothing written, loading, and a failure with Try again', () => {
    expect(textOf(page(listOf({ documents: [], items: [], counts: { requirements: 3, withSource: 3 } })))).toContain('Every requirement has a source.')
    expect(textOf(page(listOf({ documents: [], items: [], counts: { requirements: 0, withSource: 0 } })))).toContain('No requirements are written yet.')
    expect(page(listOf(), { list: { status: 'loading' } })).not.toContain('data-without-counts')
    const failed = page(listOf(), { list: { status: 'error', error: Object.assign(new Error('x'), { status: 403, code: 'feature_disabled' }) } })
    expect(textOf(failed)).toContain(en('specs.sources.errors.off'))
  })

  test('a further page goes behind the first: a document that goes on stays one, and nothing is shown twice', () => {
    const first = listOf({ nextCursor: 'n' })
    const next = listOf({ documents: [document(2, { specTitle: 'Renamed' }), document(3)], items: [{ documentId: ID(2), anchor: 'REQ-CHK-003', title: 'Prüfen & zahlen' }, { documentId: ID(2), anchor: 'REQ-CHK-004', title: 'Next' }, { documentId: ID(3), anchor: '1', title: 'Another' }] })
    const both = withPage(first, next)
    expect(byDocument(both).map((g) => [g.document.specTitle, g.items.map((i) => i.anchor)])).toEqual([['Spec 1', ['3', '3~2']], ['Renamed', ['REQ-CHK-003', 'REQ-CHK-004']], ['Spec 3', ['1']]])
    expect(both.nextCursor).toBeNull()
    expect(page(first)).toContain('data-without-more')
    expect(page(both)).not.toContain('data-without-more')
  })
})

describe('the project’s home', () => {
  const home = (sources: { requirements: number; withSource: number } | null, mayOpen?: boolean) => render(createElement(SourceCountsView, { sources, place: { orgSlug: 'acme-dev', projectKey: 'NEX' }, mayOpen }))
  test('the number, and a link to the rest while there is one', () => {
    const markup = home({ requirements: 210, withSource: 184 })
    expect(textOf(markup)).toContain('184 of 210 requirements of the changes have a source.')
    expect(textOf(markup)).toContain('See the 26 without a source')
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/requirements-without-source"')
    expect(home({ requirements: 2, withSource: 2 })).not.toContain('href=')
    expect(home(null)).toBe('')
    expect(home({ requirements: 0, withSource: 0 })).toBe('')
  })
  test('a guest reads the number without a link: the page behind it is not theirs', () => {
    const markup = home({ requirements: 210, withSource: 184 }, false)
    expect(textOf(markup)).toContain('184 of 210 requirements of the changes have a source.')
    expect(markup).not.toContain('href=')
  })
})
