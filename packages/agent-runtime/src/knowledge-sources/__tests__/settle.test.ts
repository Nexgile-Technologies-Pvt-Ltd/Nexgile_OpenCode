import { describe, expect, test } from 'bun:test'
import { GONE_AFTER, LOST_AFTER, type PageNow, settle } from '../settle.ts'

let place = 0
/** A page that this reading has found and read for the first time, with a text of its own. */
const page = (address: string, more: Partial<PageNow> = {}): PageNow => ({
  address, depth: 1, place: ++place, isAsked: true, isLinked: true, said: 'page', why: null, leadsTo: null, canonical: null, digest: `text of ${address}`, mark: `mark of ${address}`,
  stands: null, stoppedBy: null, stoppedWhy: null, hasDocument: false, isOfOthers: false, isLeftOut: false, isTaken: true, missed: 0, ...more,
})
/** One that is in the base from the reading before, as the site gives it now. */
const known = (address: string, more: Partial<PageNow> = {}): PageNow => page(address, { stands: `mark of ${address}`, hasDocument: true, ...more })
const lost = (said: PageNow['said'], why: string) => ({ said, why, digest: null, mark: null })
const ofAll = (pages: PageNow[], isWhole = true) => settle(pages, { isWhole }).ends.map(({ address, group, does }) => [address, group, does].filter((one) => one !== null).join(' '))
const oneOf = (one: PageNow, isWhole = true) => settle([one], { isWhole }).ends[0]

describe('what a reading comes to', () => {
  test('a page is new, changed or the same', () => {
    expect(ofAll([page('/a'), known('/b', { mark: 'another' }), known('/c'), known('/d', { said: 'same' })])).toEqual(['/a new put', '/b changed put', '/c same', '/d same'])
  })

  test('of several addresses with one text there is one document: the one that is there already, then the one that the pages name, then the shortest', () => {
    const same = { digest: 'one text' }
    expect(ofAll([page('/a?print=1', { ...same, depth: 1 }), page('/a/index.html', { ...same, depth: 1 }), page('/a/', { ...same, depth: 2 })])).toEqual(['/a?print=1 double', '/a/index.html double', '/a/ new put'])
    expect(ofAll([page('/a', { ...same, canonical: '/guides/a' }), page('/guides/a', { ...same, canonical: '/guides/a' })])).toEqual(['/a double', '/guides/a new put'])
    expect(ofAll([known('/a?print=1', { ...same, canonical: '/a' }), page('/a', { ...same, canonical: '/a' })])).toEqual(['/a?print=1 same', '/a double'])
    // two documents have the same text since today
    expect(ofAll([known('/a', same), known('/b', { ...same, depth: 3 })])).toEqual(['/a same', '/b double remove'])
    expect(settle([page('/a', same), page('/b', same)], { isWhole: true }).ends[1]).toMatchObject({ sameAs: '/a' })
    // a page that names another one whose text is not the same stands for itself: some sites name their first page on each of them
    expect(ofAll([page('/a', { canonical: '/' }), page('/')])).toEqual(['/a new put', '/ new put'])
  })

  test('a page that leads to another one is not read twice, however long the way is', () => {
    const moved = (address: string, leadsTo: string, more: Partial<PageNow> = {}) => page(address, { said: 'moved', leadsTo, digest: null, mark: null, ...more })
    expect(ofAll([moved('/old', '/older'), moved('/older', '/new'), page('/new')])).toEqual(['/old moved', '/older moved', '/new new put'])
    expect(settle([moved('/old', '/older'), moved('/older', '/new'), page('/new')], { isWhole: true }).ends[0]).toMatchObject({ sameAs: '/new' })
    // its text stands under the new address from now on
    expect(ofAll([moved('/old', '/new', { stands: 'mark of /old', hasDocument: true }), page('/new')])).toEqual(['/old moved remove', '/new new put'])
    // in a circle, and to a page that is not there, or that the source does not take
    expect(settle([moved('/a', '/b'), moved('/b', '/a')], { isWhole: true }).ends.map(({ group, why }) => [group, why])).toEqual([['broken', 'loop'], ['broken', 'loop']])
    expect(settle([moved('/a', '/b'), page('/b', lost('gone', 'not_found'))], { isWhole: true }).ends.map(({ group, why }) => [group, why])).toEqual([['broken', 'not_found'], ['broken', 'not_found']])
    expect(settle([moved('/a', '/b')], { isWhole: true }).ends.map(({ group, why }) => [group, why])).toEqual([['broken', 'leads_out']])
    // a document whose page asks for a sign-in since today is there until the second time
    expect(oneOf(known('/a', { said: 'moved', leadsTo: '/login', digest: null }))).toMatchObject({ group: 'missing', does: null })
  })

  test.each([['gone', 'not_found', GONE_AFTER], ['closed', 'robots', GONE_AFTER], ['closed', 'sign_in', GONE_AFTER], ['other', 'type', GONE_AFTER], ['broken', 'other_site', GONE_AFTER], ['broken', 'status', LOST_AFTER], ['broken', 'timeout', LOST_AFTER], ['broken', 'robots_away', LOST_AFTER]] as const)(
    'a page that cannot be read (%s, %s) keeps its text until the reading number %d', (said, why, after) => {
      for (let missed = 0; missed < after - 1; missed++) expect(oneOf(known('/a', { ...lost(said, why), missed }))).toEqual({ address: '/a', group: 'missing', why, sameAs: null, missed: missed + 1, does: null })
      expect(oneOf(known('/a', { ...lost(said, why), missed: after - 1 }))).toEqual({ address: '/a', group: 'gone', why, sameAs: null, missed: after, does: 'remove' })
      // a reading that the site has ended in the middle counts for nothing
      expect(oneOf(known('/a', { ...lost(said, why), missed: after - 1 }), false)).toMatchObject({ group: 'missing', missed: after - 1, does: null })
    })

  test('one that has never been read says why, and is forgotten when no page names it any more', () => {
    expect(ofAll([page('/a', lost('gone', 'not_found')), page('/b', lost('broken', 'status')), page('/c', lost('closed', 'robots')), page('/d', lost('other', 'too_large'))])).toEqual(['/a broken', '/b broken', '/c closed', '/d unreadable'])
    const dead = page('/a', { ...lost('gone', 'not_found'), isLinked: false })
    expect(settle([{ ...dead, missed: 1 }], { isWhole: true }).forgotten).toEqual([])
    expect(settle([{ ...dead, missed: 2 }], { isWhole: true })).toEqual({ ends: [], forgotten: ['/a'] })
    expect(settle([{ ...dead, missed: 9, isLinked: true }], { isWhole: true }).forgotten).toEqual([])
    expect(settle([{ ...dead, missed: 9 }], { isWhole: false }).forgotten).toEqual([])
  })

  test('what the settings leave out goes, and a first page can be there for its links only', () => {
    expect(ofAll([known('/old/a', { isTaken: false, isAsked: false }), page('/', { isTaken: false, depth: 0 }), page('/start', { isTaken: false, depth: 0, ...lost('broken', 'status') })])).toEqual(['/old/a left_out remove', '/ left_out', '/start broken'])
    expect(oneOf(known('/', { isTaken: false, ...lost('broken', 'status') }))).toMatchObject({ group: 'left_out', does: 'remove' })
    // its text is not the one of which another page would be the double
    expect(ofAll([page('/', { isTaken: false, digest: 'one' }), page('/index.html', { digest: 'one' })])).toEqual(['/ left_out', '/index.html new put'])
    // more pages than it may take
    expect(oneOf(known('/z', { isAsked: false }))).toMatchObject({ group: 'left_out', why: 'most', does: 'remove' })
  })

  test('what a person has taken out does not come back, also not under another address', () => {
    expect(ofAll([page('/a', { isLeftOut: true, digest: 'one' }), page('/b', { digest: 'one' }), page('/c')])).toEqual(['/a left_out', '/b left_out', '/c new put'])
    // and who has done it is said also when the site has no page there any more, or when nobody asks for it
    expect(oneOf(page('/a', { isLeftOut: true, ...lost('gone', 'not_found') }))).toMatchObject({ group: 'left_out', why: 'person', does: null })
    expect(oneOf(page('/a', { isLeftOut: true, isAsked: false }))).toMatchObject({ group: 'left_out', why: 'person', does: null })
  })

  test('a document of somebody else stays theirs', () => {
    expect(oneOf(page('/a', { isOfOthers: true }))).toMatchObject({ group: 'double', why: 'of_others', does: null })
  })

  test('what the owner has refused, and what nobody could read, does not come once more until it is another text', () => {
    const refused = { stoppedBy: 'refused', stands: 'mark of /a' } as const
    expect(oneOf(page('/a', refused))).toMatchObject({ group: 'left_out', why: 'refused', does: null })
    expect(oneOf(known('/a', refused))).toMatchObject({ group: 'same', why: 'refused', does: null })
    expect(oneOf(known('/a', { ...refused, mark: 'another' }))).toMatchObject({ group: 'changed', does: 'put' })
    // and that a document goes
    expect(oneOf(known('/a', { ...refused, ...lost('gone', 'not_found'), missed: 4 }))).toMatchObject({ group: 'missing', why: 'refused', does: null })
    expect(oneOf(known('/a', { ...refused, isTaken: false }))).toMatchObject({ group: 'left_out', does: null })
    expect(oneOf(page('/a', { stoppedBy: 'unreadable', stoppedWhy: 'password', stands: 'mark of /a' }))).toMatchObject({ group: 'unreadable', why: 'password', does: null })
    expect(oneOf(page('/a', { stoppedBy: 'unreadable', stoppedWhy: 'password', stands: 'mark of /a', mark: 'another' }))).toMatchObject({ group: 'new', does: 'put' })
  })

  test('a reading that the site has ended in the middle takes nothing away', () => {
    expect(ofAll([page('/a'), known('/b', { mark: 'another' }), known('/c', { isAsked: false }), known('/d', { digest: 'one' }), known('/e', { digest: 'one', depth: 4 }), known('/f', { isTaken: false, isAsked: false })], false))
      .toEqual(['/a new put', '/b changed put', '/d same', '/e double', '/f left_out'])
  })
})
