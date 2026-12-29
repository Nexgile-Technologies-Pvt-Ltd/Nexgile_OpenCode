/**
 * TRC-1.3: where each source stands in the text on the screen (as the person types, and once the service's list is read
 * again), the groups the tab lists, the names of places and the words for refusals.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type OpenPointState, type PlatformErrorCode } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { changedLines, codeHost, followPlaces, groupName, groupSources, groupsToCheck, kindKeyOf, placeName, placesAsStored, placesOfList, placesStored, refusesSources, shortened, sourceProblem, withoutSharedIndent } from '../model'
import { A, B, C, CHANGED, code, places, source, text } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const FRESH = 'IF the shop is closed THEN THE SYSTEM SHALL say when it opens.'

describe('the places of sources while the text changes', () => {
  const own = source({ anchor: '1.2', anchorText: B })
  const [before, above] = [places(text([1, A], [2, B])), places(text([1, A], [2, FRESH], [2, B]))]

  test('a criterion written above it with its number, numbered again, deleted and undone: the source stays with its words', () => {
    const start = placesOfList([own], new Map(), before)
    expect(start.get(own.id)).toEqual({ anchor: '1.2', text: B, gone: false })
    const doubled = followPlaces([own], start, before, above)
    expect(doubled.get(own.id)).toEqual({ anchor: '1.2~2', text: B, gone: false })
    const numbered = places(text([1, A], [2, FRESH], [3, B]))
    expect(followPlaces([own], doubled, above, numbered).get(own.id)?.anchor).toBe('1.3')
    const deleted = places(text([1, A], [2, FRESH]))
    const lost = followPlaces([own], doubled, above, deleted)
    expect(lost.get(own.id)?.gone).toBe(true)
    expect(followPlaces([own], lost, deleted, above).get(own.id)).toEqual({ anchor: '1.2~2', text: B, gone: false })
  })

  test('the list read again: what the service says holds for the same words, else the place followed to', () => {
    const followed = followPlaces([own], placesOfList([own], new Map(), before), before, above)
    // it stored the text before the new criterion
    expect(placesOfList([own], followed, above).get(own.id)?.anchor).toBe('1.2~2')
    expect(placesStored([own], followed)).toBe(false)
    const stored = { ...own, anchor: '1.2~2' }
    expect(placesStored([stored], placesOfList([stored], followed, above))).toBe(true)
    // gone on the service, there again on the screen (an undo it has not stored yet)
    const gone = { ...own, anchorGone: true }
    expect(placesOfList([gone], followed, above).get(own.id)?.gone).toBe(false)
    expect(placesStored([gone], followed)).toBe(false)
    expect(placesOfList([gone], new Map(), places(text([1, A]))).get(own.id)?.gone).toBe(true)
    expect(placesStored([gone], placesOfList([gone], new Map(), places(text([1, A]))))).toBe(true)
  })
})

describe('the groups of the tab', () => {
  const anchors = places(text([1, A], [2, B], [2, C]))
  test('by place, in the order of the text, a place that is gone left out', () => {
    const list = [source({ anchor: '1.2', anchorText: B }), source(), source({ anchor: '#introduction', anchorText: 'Introduction', kind: 'statement' }), source({ anchor: '1.2~2', anchorText: C }), source(), source({ anchor: '1.9', anchorText: 'Deleted', anchorGone: true })]
    const groups = groupSources(list, placesOfList(list, new Map(), anchors), anchors)
    expect(groups.map((g) => [g.anchor, g.sources.length])).toEqual([['#introduction', 1], ['1.1', 2], ['1.2', 1], ['1.2~2', 1]])
    expect(groups.map((g) => groupName(g, t))).toEqual(['“Introduction”', 'Criterion 1.1', 'Criterion 1.2 (no. 1 with this number)', 'Criterion 1.2 (no. 2 with this number)'])
  })
  test('before the text is read, and of a suggestion: the places the service names, by their numbers', () => {
    const list = [source({ anchor: '1.10' }), source({ anchor: '1.9~2' }), source({ anchor: '2' }), source({ anchor: '#data-model' })]
    const groups = groupSources(list, null, [])
    expect(groups.map((g) => groupName(g, t))).toEqual(['Criterion 1.9 (no. 2 with this number)', 'Criterion 1.10', 'Requirement 2', '“data-model”'])
  })
  test('a version keeps the places it had, also of a source whose place is gone by now', () => {
    const old = source({ anchor: '1.1', anchorGone: true })
    expect(groupSources([old], placesAsStored([old]), anchors).map((g) => g.place?.text)).toEqual([A])
  })
  test('names', () => {
    expect(placeName({ id: '3', kind: 'requirement', text: 'Pay' }, t)).toBe('Requirement 3')
    expect(placeName({ id: 'AC-CHK-003.1', kind: 'criterion', text: 'x' }, t)).toBe('Criterion AC-CHK-003.1')
    expect(shortened('  a\n\nb  ', 10)).toBe('a b')
    expect(shortened('👩‍🚀'.repeat(3), 4)).toBe(`${Array.from('👩‍🚀'.repeat(3)).slice(0, 3).join('')}…`)
  })
})

describe('refusals in words', () => {
  const refused = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: code, requestId: 'r', ...(details ? { details } : {}) })
  const said = (error: unknown) => {
    const problem = sourceProblem(error)
    return en(problem.key, problem.values)
  }
  test('each problem of a source has its own words; one this version does not know has general ones', () => {
    expect(said(refused(422, 'source_refused', { problem: 'already_there' }))).toBe(en('specs.sources.errors.alreadyThere'))
    expect(said(refused(422, 'source_refused', { problem: 'quote_not_found' }))).toBe(en('specs.sources.errors.quoteNotFound'))
    for (const problem of ['something_new', 'constructor', undefined]) expect(said(refused(422, 'source_refused', { problem }))).toBe(en('specs.sources.errors.refused'))
    expect(said(refused(409, 'document_locked'))).toBe(en('specs.sources.errors.locked'))
    expect(said(refused(422, 'limit_reached', { limit: 'requirement_sources', max: 50 }))).toContain('50')
    expect(said(refused(403, 'feature_disabled'))).toBe(en('specs.sources.errors.off'))
  })
  test('no right, another organisation, the kill switch: nothing is shown; a failure is one', () => {
    expect([refused(403, 'feature_disabled'), refused(403, 'forbidden'), refused(404, 'not_found')].map(refusesSources)).toEqual([true, true, true])
    expect([refused(500, 'internal'), refused(429, 'rate_limited'), new TypeError('offline')].map(refusesSources)).toEqual([false, false, false])
  })
})

describe('code that a push changed (RUL-1.2)', () => {
  test('which lines differ: a changed one, an added and a removed one, another indent, everything, nothing', () => {
    const f = false, x = true
    expect(changedLines('a\nb\nc', 'a\nB\nc')).toEqual({ before: [f, x, f], after: [f, x, f] })
    expect(changedLines('a\nc', 'a\nb\nc')).toEqual({ before: [f, f], after: [f, x, f] })
    expect(changedLines('a\nb\nc', 'a\nc')).toEqual({ before: [f, x, f], after: [f, f] })
    expect(changedLines('  a\n  b', 'a\nb')).toEqual({ before: [f, f], after: [f, f] })
    expect(changedLines('a', 'b')).toEqual({ before: [x], after: [x] })
    expect(changedLines('a\na\nb', 'a\nb\nb')).toEqual({ before: [f, x, f], after: [f, f, x] })
  })

  test('the depth at which all lines stand is left out, in both pieces alike, and how the lines stand to each other stays', () => {
    expect(withoutSharedIndent('    if (a) {\n      b()\n    }', '    if (c) {\n\n      b()\n    }')).toEqual(['if (a) {\n  b()\n}', 'if (c) {\n\n  b()\n}'])
    // one of them stands less deep: only what both have goes
    expect(withoutSharedIndent('    a', '  a')).toEqual(['  a', 'a'])
    expect(withoutSharedIndent('\t\ta\n\t b')).toEqual(['\ta\n b'])
    expect(withoutSharedIndent('\ta', '    a')).toEqual(['\ta', '    a'])
    expect(withoutSharedIndent('  a\n ', null)).toEqual(['a\n', null])
    expect(withoutSharedIndent('', null)).toEqual(['', null])
    expect(withoutSharedIndent(null, null)).toEqual([null, null])
  })
  test('what is to check: changed, gone and wrong lines; not ones that wait for their check, nor another kind', () => {
    const sources = [code({ ...CHANGED }), code({ state: 'gone' }), code({ state: 'wrong' }), code({ state: 'unchecked' }), code(), source(), source({ anchor: '1.2', anchorText: B })]
    const anchors = places(text([1, A], [2, B]))
    const groups = groupSources(sources, placesOfList(sources, new Map(), anchors), anchors)
    expect(groupsToCheck(groups).map((g) => [g.anchor, g.sources.map((s) => s.code?.state)])).toEqual([['1.1', ['changed', 'gone', 'wrong']]])
  })
  test('a point is called open only while it is', () => {
    const called = (state?: OpenPointState) => kindKeyOf({ kind: 'open_point', ...(state ? { point: { number: 4, kind: 'contradiction', state } } : {}) })
    for (const state of [undefined, 'proposed', 'open'] as const) expect(called(state)).toBe('specs.sources.kind.openPoint')
    for (const state of ['decided', 'confirmed', 'wrong', 'dismissed'] as const) expect(called(state)).toBe('specs.sources.kind.pointSettled')
    expect(kindKeyOf({ kind: 'statement' })).toBe('specs.sources.kind.statement')
  })
  test('the host an address leads to', () => {
    expect([codeHost('https://github.com/a/b/blob/c0/x.ts#L1'), codeHost('https://git.example.test/a/b/-/blob/c0/x.ts#L1')]).toEqual(['GitHub', 'GitLab'])
    // RPO-3.2; a file of GitHub in a folder with such a name stays GitHub's
    expect([codeHost('https://dev.azure.com/contoso/Shop/_git/web%20shop?path=/src/x.ts&version=GCc0&line=1'), codeHost('https://github.com/a/b/blob/c0/_git/x.ts#L1')]).toEqual(['Azure DevOps', 'GitHub'])
    expect([codeHost('https://bitbucket.org/contoso/shop/src/c0/src/x.ts#lines-3:9'), codeHost('https://git.example.test/projects/SHOP/repos/web/browse/src/x.ts?at=c0#3-9')]).toEqual(['Bitbucket', 'Bitbucket'])
    // OSS test (#1121): uploaded code and an imported database open in the app, on no host
    const app = 'https://app.example.test/o/acme/specs/SHOP'
    expect(['upload', 'database'].map((kind) => codeHost(`${app}/${kind}/01a2b0e9-c9d4-761c-b2a3-aeaa3b77a2bf?file=src%2Fx.ts&commit=c0#L1`))).toEqual([null, null])
  })
  test('the refusals of "still right"', () => {
    const conflict = (reason: string) => new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason }, requestId: 'r' })
    expect([sourceProblem(conflict('changed_again')).key, sourceProblem(conflict('no_lines')).key]).toEqual(['specs.sources.errors.changedAgain', 'specs.sources.errors.noLines'])
    // QAL-2: lines that are known to say something else, and what stands in the way of writing that down
    const known = (state: string) => sourceProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason: 'known_difference', difference: 3, state }, requestId: 'r' }))
    expect([known('code_wrong'), known('open')]).toEqual([{ key: 'specs.sources.errors.codeIsWrong', values: { number: 3 } }, { key: 'specs.sources.errors.knownDifference', values: { number: 3 } }])
    expect(['too_many_waiting', 'place_not_found', 'repository_not_connected'].map((r) => sourceProblem(conflict(r)).key)).toEqual(['specs.sources.errors.tooManyDifferences', 'specs.sources.errors.anchorNotFound', 'specs.sources.errors.repositoryNotConnected'])
    const switchedOff = (flag: string) => sourceProblem(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'x', details: { flag }, requestId: 'r' })).key
    expect([switchedOff('specs.drift_differences'), switchedOff('specs.sources')]).toEqual(['specs.sources.errors.differencesOff', 'specs.sources.errors.off'])
  })
})
