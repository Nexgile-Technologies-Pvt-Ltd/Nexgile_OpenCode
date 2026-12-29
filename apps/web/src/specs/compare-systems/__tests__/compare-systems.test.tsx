/** RPO-16: the pages of **Compare systems** (component tests; the presses are tried in `specs-compare-systems.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import type { MouseEvent } from 'react'
import { AGENT_JOB_ERRORS, COMPARISON_REASONS, ComparisonCandidates, ComparisonList, FeatureComparison, PlatformApiError, type ComparisonRow, type FeatureTreeNode, type SpecProjectListItem } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { LookWords, OwnPair, PairRows, RefusedRows } from '../Candidates'
import { ComparisonRows, SystemChoice } from '../CompareSystemsPage'
import { ComparisonView } from '../ComparisonPage'
import { once } from '../parts'
import { compareProblem, featureLabels, jobFailure, keysOfSearch, likelihoodWords, REASON_WORDS, rowsShown, titleOf } from '../model'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T0 = '2026-12-20T10:00:00.000Z'
const nothing = () => {}
const SHOP = { id: id(1), key: 'SHOP', name: 'Webshop' }
const TILL = { id: id(2), key: 'TILL', name: 'Till' }
const feature = (n: number, title: string, project = SHOP) => ({ id: id(n), name: `f-${n}`, title, projectId: project.id })
const pair = [feature(10, 'Orders'), feature(20, 'Sales orders', TILL)] as const

const look = { state: 'done' as const, error: null, features: 1_200, read: 1_200, isByMeaning: true, byName: 'Eddie Editor', at: T0 }
const found = (over: Partial<ComparisonCandidates> = {}) =>
  ComparisonCandidates.parse({ enabled: true, mayChange: true, projects: [SHOP, TILL], look, pairs: [{ features: pair, score: 0.834, why: ['meaning', 'code'], shared: ['orders', '/api/orders'] }], refused: [], ...over })

describe('looking for features that are the same', () => {
  const words = (over: Partial<ComparisonCandidates>, busy = false) => render(<LookWords value={found(over)} busy={busy} onLook={nothing} />)
  test('nobody has looked: who may change is offered it, who reads is told who can', () => {
    expect(words({ look: null })).toContain('data-compare-look-button')
    const reader = words({ look: null, mayChange: false })
    expect(textOf(reader)).toContain(en('specs.compareSystems.look.reader'))
    expect(reader).not.toContain('<button')
    // while it is off nobody can
    expect(textOf(words({ look: null, mayChange: false, enabled: false }))).not.toContain(en('specs.compareSystems.look.reader'))
  })
  test('while it looks nobody can start another one, and one that failed can be started again', () => {
    expect(words({ look: { ...look, state: 'looking' } })).not.toContain('<button')
    const failed = words({ look: { ...look, state: 'failed', error: 'internal' } })
    expect([textOf(failed).includes(en('specs.compareSystems.look.failed')), failed.includes('<button')]).toEqual([true, true])
  })
  test('what the look goes by: all texts, some of them, or words alone', () => {
    expect(textOf(words({}))).toStartWith('Eddie Editor looked on Dec 20, 2026 in 1,200 features.')
    expect(textOf(words({ look: { ...look, byName: null, features: 1, read: 1 } }))).toStartWith('Looked on Dec 20, 2026 in 1 feature.')
    expect(textOf(words({ look: { ...look, read: 1_100 } }))).toContain('was compared for 1,100 of 1,200 features')
    expect(textOf(words({ look: { ...look, read: 0, isByMeaning: false } }))).toContain(en('specs.compareSystems.look.byWords'))
    expect(textOf(words({ look: { ...look, features: 0, read: 0, isByMeaning: false } }))).not.toContain(en('specs.compareSystems.look.byWords'))
  })
})

describe('pairs', () => {
  const rows = (over: Partial<ComparisonCandidates> = {}, busy = false) => render(<PairRows orgSlug="acme-dev" value={found(over)} busy={busy} onAnswer={nothing} />)
  test('both features with their systems, how alike they are and why, and the names in the code', () => {
    const html = rows()
    expect(textOf(html)).toContain('Webshop : Orders Till : Sales orders Very likely the same Their texts mean much the same Same tables or addresses in the code Both have in their code: orders, /api/orders')
    expect(html).toContain('href="/o/acme-dev/specs/TILL/features/f-20"')
    // a screen reader hears which two
    expect(html).toContain('aria-label="Orders and Sales orders are the same"')
    expect(html).toContain('aria-label="Orders and Sales orders are not the same"')
  })
  test('who only reads answers nothing; while an answer is sent no other one is', () => {
    expect(rows({ mayChange: false })).not.toContain('<button')
    expect(rows({}, true).match(/disabled=""/g)).toHaveLength(2)
  })
  test('no pair: who may change is told what else they can do', () => {
    expect([textOf(rows({ pairs: [] })), textOf(rows({ pairs: [], mayChange: false }))]).toEqual([en('specs.compareSystems.pairs.none'), en('specs.compareSystems.pairs.noneReader')])
  })
  test('a feature without an address is no link, and markup in a title is text', () => {
    const html = rows({ pairs: [{ features: [{ ...pair[0], name: null, title: '<img src=x onerror=alert(1)>' }, { ...pair[1] }], score: 1, why: ['name'], shared: [] }] })
    expect([html.includes('<img'), html.match(/<a /g)?.length]).toEqual([false, 1])
  })
  test('every reason has words, and so has how sure the look is, never a number', () => {
    expect([1, 0.75, 0.74, 0.5, 0.49, 0.35].map((n) => en(likelihoodWords(n)))).toEqual(['Very likely the same', 'Very likely the same', 'Likely the same', 'Likely the same', 'Perhaps the same', 'Perhaps the same'])
    for (const reason of COMPARISON_REASONS) expect([reason, en(REASON_WORDS[reason])]).not.toEqual([reason, REASON_WORDS[reason]])
  })
  test('refused pairs stand closed, with who said so; the person may have left', () => {
    const refused = [{ features: [pair[0], pair[1]] as [typeof pair[0], typeof pair[1]], byName: 'Eddie Editor', at: T0 }, { features: [pair[1], pair[0]] as [typeof pair[0], typeof pair[1]], byName: null, at: T0 }]
    const html = render(<RefusedRows orgSlug="acme-dev" value={found({ refused })} busy={false} onAnswer={nothing} />)
    expect(html).toContain('<details')
    expect(html).not.toContain('open=""')
    expect(textOf(html)).toContain('Eddie Editor said so on Dec 20, 2026.')
    expect(textOf(html)).toContain('Said on Dec 20, 2026.')
    expect(render(<RefusedRows orgSlug="acme-dev" value={found()} busy={false} onAnswer={nothing} />)).toBe('')
    expect(render(<RefusedRows orgSlug="acme-dev" value={found({ refused, mayChange: false })} busy={false} onAnswer={nothing} />)).not.toContain('<button')
  })
})

describe('a pair of one\'s own', () => {
  test('the features of each system in a group; with one system that has any there is nothing to choose', () => {
    const systems = [{ project: SHOP, features: [{ id: id(10), label: 'Sales › Orders' }] }, { project: TILL, features: [{ id: id(20), label: 'Orders' }] }]
    const html = render(<OwnPair systems={systems} busy={false} onAnswer={nothing} />)
    expect(html.match(/<optgroup label="Webshop"/g)).toHaveLength(2)
    expect(html).toContain('Sales › Orders')
    expect(textOf(render(<OwnPair systems={[systems[0]!, { project: TILL, features: [] }]} busy={false} onAnswer={nothing} />))).toBe(en('specs.compareSystems.own.noFeatures'))
  })
  test('a feature is named with those above it; a circle or a missing parent stops there', () => {
    const node = (n: number, title: string, parentId: string | null) => ({ id: id(n), name: `f-${n}`, title, parentId }) as FeatureTreeNode
    expect(featureLabels([node(1, 'Sales', null), node(2, 'Orders', id(1)), node(3, 'Lost', id(99))]).map((f) => f.label)).toEqual(['Sales', 'Sales › Orders', 'Lost'])
    expect(featureLabels([node(1, 'A', id(2)), node(2, 'B', id(1))]).every((f) => f.label.split(' › ').length <= 10)).toBe(true)
    // below the same feature with the same title: only the short name tells them apart
    expect(featureLabels([node(1, 'Sales', null), node(2, 'Orders', id(1)), node(3, 'Orders', id(1)), node(4, 'Orders', null)]).map((f) => f.label)).toEqual(['Sales', 'Sales › Orders (f-2)', 'Sales › Orders (f-3)', 'Orders'])
  })
})

describe('the choice of systems', () => {
  test('the address: a place each, an empty one stays, a key twice counts once, more than three are cut', () => {
    expect(keysOfSearch('?projects=shop,TILL')).toEqual(['SHOP', 'TILL'])
    expect(keysOfSearch('?projects=,TILL')).toEqual(['', 'TILL'])
    expect(keysOfSearch('?projects=SHOP,SHOP,TILL,X')).toEqual(['SHOP', '', 'TILL'])
    expect(keysOfSearch('')).toEqual([''])
  })
  test('each list leaves out what the others have', () => {
    const projects = [SHOP, TILL, { id: id(3), key: 'OLD', name: 'Old shop' }] as SpecProjectListItem[]
    const lists = [...render(<SystemChoice projects={projects} chosen={[projects[0]!, null, projects[2]!]} onChoose={nothing} />).matchAll(/<select[\s\S]*?<\/select>/g)].map((m) => [...m[0].matchAll(/<option value="([^"]+)"/g)].map((o) => projects.find((p) => p.id === o[1])!.key))
    expect(lists).toEqual([['SHOP', 'TILL'], ['TILL'], ['TILL', 'OLD']])
  })
})

test('the second click of a double click presses nothing; the keyboard, whose clicks have no number, does', () => {
  const pressed: number[] = []
  for (const detail of [1, 2, 3, 0]) once(() => pressed.push(detail))({ detail } as MouseEvent)
  expect(pressed).toEqual([1, 0])
})

describe('the list of comparisons', () => {
  const item = (over: Partial<ComparisonList['items'][number]> = {}) => ({ id: id(100), systems: [{ project: SHOP, features: [pair[0]] }, { project: TILL, features: [pair[1]] }], isRunning: false, comparedAt: T0, rows: 12, different: 3, onlyInOne: 1, createdAt: T0, ...over })
  const list = (items: ReturnType<typeof item>[]) => render(<ComparisonRows orgSlug="acme-dev" list={ComparisonList.parse({ enabled: true, items })} />)
  test('its features, its systems, and how it stands', () => {
    expect(textOf(list([item()]))).toBe('Orders / Sales orders Webshop · Till 3 differences 1 rule in one system only Compared on Dec 20, 2026')
    expect(textOf(list([item({ different: 0, onlyInOne: 2 })]))).toBe('Orders / Sales orders Webshop · Till 2 rules in one system only Compared on Dec 20, 2026')
    expect(textOf(list([item({ different: 0, onlyInOne: 0 })]))).toContain(en('specs.compareSystems.list.noDifference'))
    expect(textOf(list([item({ comparedAt: null })]))).toEndWith(en('specs.compareSystems.list.notCompared'))
    expect(textOf(list([item({ comparedAt: null, isRunning: true })]))).toEndWith(en('specs.compareSystems.list.running'))
    expect(textOf(list([]))).toBe(en('specs.compareSystems.list.none'))
  })
  test('one title for features of the same name', () => {
    expect(titleOf([{ features: [{ title: 'Orders' }] }, { features: [{ title: 'Orders' }, { title: 'Returns' }] }])).toBe('Orders / Returns')
  })
})

describe('a comparison', () => {
  const evidence = { repository: 'acme/shop', path: 'src/orders.ts', lineFrom: 3, lineTo: 9, url: 'https://github.test/acme/shop/blob/abc/src/orders.ts#L3-L9', isOld: false }
  const rule = (n: number, text: string, over: Partial<ComparisonRow['cells'][number]['rules'][number]> = {}) => ({ id: id(n), documentId: id(10), ref: `REQ-ORD-00${n}`, text, since: null, evidence: [], moreEvidence: 0, ...over })
  const different: ComparisonRow = { id: id(200), about: 'Free shipping', result: 'different', note: 'From 50 or 75 euros.', cells: [{ projectId: SHOP.id, state: 'found', rules: [rule(1, 'Free from 50 euros.', { evidence: [evidence, { ...evidence, path: 'src/old.ts', lineTo: 3, url: null, isOld: true }], moreEvidence: 1 })] }, { projectId: TILL.id, state: 'found', rules: [rule(2, 'Free from 75 euros.')] }] }
  const alone: ComparisonRow = { id: id(201), about: 'Cancelling', result: null, note: null, cells: [{ projectId: SHOP.id, state: 'found', rules: [rule(3, 'Until it is packed.', { since: 'reworded' }), rule(4, 'By phone.', { since: 'gone', ref: null })] }, { projectId: TILL.id, state: 'not_found', rules: [] }] }
  const unread: ComparisonRow = { ...alone, id: id(202), about: 'Gifts', cells: [{ projectId: SHOP.id, state: 'found', rules: [rule(5, 'Wrapped.')] }, { projectId: TILL.id, state: 'not_compared', rules: [] }] }
  const same: ComparisonRow = { ...different, id: id(203), about: 'Empty orders', result: 'same', note: null }
  const system = (project: typeof SHOP, title: string, n: number, over = {}) => ({ project, features: [{ id: id(n), name: `f-${n}`, title, projectId: project.id, rules: 4, isCompared: true, ...over }] })
  const comparison = (over: Partial<FeatureComparison> = {}) =>
    FeatureComparison.parse({ id: id(100), enabled: true, mayChange: true, mayCompare: true, systems: [system(SHOP, 'Orders', 10), system(TILL, 'Sales orders', 20)], job: null, comparedAt: T0, comparedByName: 'Eddie Editor', rows: [different, alone, unread, same], left: [], moreLeft: 0, createdByName: 'Eddie Editor', createdAt: T0, ...over })
  const view = (over: Partial<FeatureComparison> = {}, busy = false) => render(<ComparisonView orgId={id(900)} orgSlug="acme-dev" comparison={comparison(over)} busy={busy} onCompare={nothing} onStop={nothing} onTakeOut={nothing} onDelete={nothing} />)
  const job = (over: Partial<NonNullable<FeatureComparison['job']>> = {}) => ({ id: id(300), projectId: SHOP.id, status: 'running' as const, errorCode: null, byName: 'Eddie Editor', at: T0, mayStop: false, ...over })

  test('each cell with its evidence: links to the lines, or the place alone; what is old says so', () => {
    const html = view()
    expect(html).toContain('href="https://github.test/acme/shop/blob/abc/src/orders.ts#L3-L9" target="_blank" rel="noopener noreferrer nofollow"')
    expect(html).toContain('aria-label="The code of this rule: acme/shop src/orders.ts:3-9"')
    expect(textOf(html)).toContain('REQ-ORD-001 Free from 50 euros. src/orders.ts:3-9 src/old.ts:3 (the code has changed since) and 1 more place')
    expect(textOf(html)).toContain('REQ-ORD-002 Free from 75 euros. no evidence in the code Different From 50 or 75 euros.')
    expect(html.match(/data-compare-evidence="link"/g)).toHaveLength(2)
  })
  test('a cell without a rule says "not found" or "not compared yet", and the page what that means; nothing says no', () => {
    const html = view()
    expect([...html.matchAll(/data-compare-cell="(\w+)"/g)].map((m) => m[1])).toEqual(['found', 'found', 'found', 'not_found', 'found', 'not_compared', 'found', 'found'])
    expect(textOf(html)).toContain('no evidence in the code not found Found in one system only')
    expect(textOf(html)).toContain('not compared yet Found in one system only')
    expect(textOf(html)).toContain(en('specs.compareSystems.notFoundMeans'))
    expect(textOf(html)).toContain('Until it is packed. (reworded since)')
    expect(textOf(html)).toContain('By phone. (no longer in the document)')
  })
  test('a row that differs without a sentence of the agent, such as one with other numbers, does not leave its reader alone', () => {
    expect(textOf(view())).not.toContain(en('specs.compareSystems.noNote'))
    const html = view({ rows: [{ ...different, note: null }, same] })
    expect(html.match(/data-compare-no-note/g)).toHaveLength(1)
    expect(textOf(html)).toContain(`Different ${en('specs.compareSystems.noNote')}`)
  })
  test('the table is a region that can be scrolled from the keyboard, with a heading for each row and column', () => {
    const html = view()
    expect(html).toContain('role="region" aria-label="The rules side by side" tabindex="0"')
    expect([html.match(/scope="col"/g)?.length, html.match(/scope="row"/g)?.length]).toEqual([4, 4])
  })
  test('which rows are shown: all, those that differ, those that one system alone has', () => {
    const rows = [different, alone, unread, same, { ...different, id: id(204), result: null }]
    expect([rowsShown(rows, 'all').length, rowsShown(rows, 'different').map((r) => r.about), rowsShown(rows, 'one').map((r) => r.about)]).toEqual([5, ['Free shipping'], ['Cancelling', 'Gifts']])
    expect(textOf(view())).toContain('All (4) Different (1) Found in one system only (2)')
  })
  test('nobody compared yet: no table, no file, and the agent is offered', () => {
    const html = view({ comparedAt: null, comparedByName: null, rows: [], left: [{ projectId: SHOP.id, id: id(1), documentId: id(10), ref: null, text: 'A rule.' }] })
    expect(textOf(html)).toContain(en('specs.compareSystems.notComparedYet'))
    expect(html).toContain('data-compare-start')
    for (const not of ['data-compare-table', 'data-compare-export', 'data-compare-left']) expect(html).not.toContain(not)
  })
  test('while the agent works nothing changes; who may stop it can, and the old table stays', () => {
    const running = view({ mayCompare: false, job: job({ mayStop: true }) })
    expect([running.includes('data-compare-stop'), running.includes('data-compare-start'), running.includes('data-compare-take-out'), running.includes('data-compare-table=')]).toEqual([true, false, false, true])
    expect(view({ mayCompare: false, job: job() })).not.toContain('data-compare-stop')
  })
  test('one that failed says why; every code has words, and one that succeeded has none', () => {
    expect(textOf(view({ job: job({ status: 'failed', errorCode: 'no_verdict' }) }))).toContain(en('specs.compareSystems.error.noAnswer'))
    for (const errorCode of [...Object.keys(AGENT_JOB_ERRORS), 'comparison_gone', 'nothing_to_compare', 'something_new', null]) {
      const key = jobFailure({ job: job({ status: 'failed', errorCode }) })!
      expect([errorCode, en(key)]).not.toEqual([errorCode, key])
    }
    expect(['canceled', null].map((errorCode) => jobFailure({ job: job({ status: 'canceled', errorCode }) }))).toEqual(['specs.compareSystems.error.stopped', 'specs.compareSystems.error.stopped'])
    expect([jobFailure({ job: job({ status: 'succeeded' }) }), jobFailure({ job: job() }), jobFailure({ job: null })]).toEqual([null, null, null])
  })
  test('who only reads sees the table and the file, and no button; while it is off nobody is told to compare', () => {
    const reader = view({ mayChange: false, mayCompare: false })
    expect(reader).not.toContain('<button')
    expect(reader).toContain(`href="/api/v1/orgs/${id(900)}/feature-comparisons/${id(100)}/export.md" download=""`)
    expect(textOf(reader)).toContain(en('specs.compareSystems.one.compareReader'))
    expect(textOf(view({ enabled: false, mayChange: false, mayCompare: false }))).not.toContain(en('specs.compareSystems.one.compareReader'))
  })
  test('a feature can be taken out while two systems stay', () => {
    // one each: neither can go
    expect(view()).not.toContain('data-compare-take-out')
    const two = [{ ...system(SHOP, 'Orders', 10), features: [...system(SHOP, 'Orders', 10).features, ...system(SHOP, 'Returns', 11).features] }, system(TILL, 'Sales orders', 20)]
    expect(view({ systems: two }).match(/data-compare-take-out/g)).toHaveLength(2)
    expect(view({ systems: [system(SHOP, 'Orders', 10), system(TILL, 'Sales orders', 20), system({ id: id(3), key: 'OLD', name: 'Old' }, 'Orders', 30)] }).match(/data-compare-take-out/g)).toHaveLength(3)
  })
  test('a feature whose document states no rules says what to do', () => {
    const text = textOf(view({ systems: [system(SHOP, 'Orders', 10, { rules: 0 }), system(TILL, 'Sales orders', 20)] }))
    expect(text).toContain(en('specs.compareSystems.one.noRules'))
    expect(text).not.toContain('0 rules')
  })
  test('a feature that came later says so; rules that are in no row are listed with their system', () => {
    const html = view({ systems: [system(SHOP, 'Orders', 10), system(TILL, 'Sales orders', 20, { isCompared: false, rules: 1 })], left: [{ projectId: TILL.id, id: id(7), documentId: id(20), ref: 'REQ-T-001', text: 'New.' }], moreLeft: 2 })
    expect(textOf(html)).toContain(`1 rule · ${en('specs.compareSystems.one.later')}`)
    expect(textOf(html)).toContain('Rules that are not in the table (3)')
    expect(textOf(html)).toContain('Till: REQ-T-001 New. and 2 more')
  })
  test('one system is left: the page says that there is nothing to compare with', () => {
    expect(textOf(view({ systems: [system(SHOP, 'Orders', 10)], mayCompare: false, rows: [{ ...alone, cells: [alone.cells[0]!] }] }))).toContain(en('specs.compareSystems.one.systemGone'))
  })
})

describe('refusals', () => {
  const refusal = (code: string, status: number, details?: unknown) => new PlatformApiError({ code: code as never, status, message: 'x', requestId: 'r', ...(details ? { details: details as never } : {}) })
  test('each has its own words, and reads the page again when that is old', () => {
    const at = (error: unknown) => {
      const { key, values, stale } = compareProblem(error)
      return [key.replace('specs.', ''), values ?? null, stale === true]
    }
    expect(at(refusal('conflict', 409, { reason: 'together' }))).toEqual(['compareSystems.error.together', null, true])
    expect(at(refusal('conflict', 409, { reason: 'needs_two' }))).toEqual(['compareSystems.error.needsTwo', null, true])
    expect(at(refusal('conflict', 409, { reason: 'nothing_to_compare' }))).toEqual(['compareSystems.error.nothingToCompare', null, true])
    expect(at(refusal('job_running', 409))).toEqual(['compareSystems.error.running', null, true])
    expect(at(refusal('limit_reached', 422, { limit: 'rules_per_feature_comparison', max: 300 }))).toEqual(['compareSystems.error.tooManyRules', { max: 300 }, false])
    expect(at(refusal('limit_reached', 422, { limit: 'feature_comparisons_per_org', max: 500 }))).toEqual(['compareSystems.error.tooManyComparisons', { max: 500 }, false])
    expect(at(refusal('agent_not_ready', 409, { reason: 'no_connection' }))[0]).toStartWith('agent.errors.')
    expect(at(refusal('feature_disabled', 403, { flag: 'specs.compare_systems' }))).toEqual(['compareSystems.off', null, true])
    expect(at(refusal('feature_disabled', 403, { flag: 'specs.agent_drafting' }))[0]).toBe('agent.errors.featureDisabled')
    expect(at(refusal('not_found', 404))).toEqual(['project.errors.notFound', null, true])
    expect(at(refusal('unavailable', 503))[0]).toBe('project.errors.unavailable')
  })
})
