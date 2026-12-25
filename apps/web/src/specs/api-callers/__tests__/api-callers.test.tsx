/**
 * IMP-4 in the web app: the Callers page of a contract, the callers and the plan beside its breaking changes, what the Impact
 * tab and the Approve dialog say of a spec's contracts, and the form of a log's import, rendered with `react-dom/server` and
 * the real English strings. Asking, importing and the keyboard run in the browser (`e2e/specs/specs-api-callers.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import {
  API_CALLER_LIMITS, API_LOG_FAULTS, API_LOG_PERSONAL, API_LOOK_MISSING, ApiCallers, ApiLogImport, ImpactApi, ImportApiLogQuery, PlatformApiError, type ApiCallerRoute, type ApiInsideCall, type ApiOutsideCaller, type ApiPlanAnswer, type ApiTouched,
} from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { approvalProblem } from '../../approvals/model'
import { Callers, CALLERS_SHOWN, ROUTES_SHOWN } from '../ApiCallersView'
import { ChangeCallers, touchedWords } from '../ChangeCallers'
import { ChangePlan, PLAN_KEYS, toldOf, whomTouched } from '../ChangePlan'
import { CallerFacts } from '../HandCallerDialog'
import { LogFields, LogPreview, PersonalColumns } from '../ImportLogDialog'
import { MeanwhileNotice } from '../MeanwhileNotice'
import {
  bodyOf, callersProblem, callsAt, canCheck, currentOf, FileGone, filterCounts, formFaults, formOf, importProblem, lookProblem, missingOf, PERSONAL_KEYS, queryOf, routesToChoose, routeWords, shownCallers, shownRoutes, todayOf, whomToTell, withColumn, type LogForm,
} from '../model'
import { ApisApproveView, planBlocks, SpecApisList } from '../SpecApis'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const AT = '2026-12-20T10:00:00.000Z'
const EVIL = '<img src=x onerror=alert(1)>'
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const hasWords = (key: string) => en(key) !== key
const noop = () => {}
const client = { call: () => Promise.reject(new Error('not asked here')) } as never
const problem = (code: string, details: Record<string, unknown> = {}, status = 400) => new PlatformApiError({ code, message: '', status, details } as never)

const route = (over: Partial<ApiCallerRoute> = {}): ApiCallerRoute => ({ id: 'GET /orders/{id}', method: 'get', path: '/orders/{id}', deprecated: false, isGone: false, inside: 0, tests: 0, outside: 0, lastUse: null, quietMonths: null, ...over })
const call = (over: Partial<ApiInsideCall> = {}): ApiInsideCall => ({ route: 0, repository: 'acme/shop', file: 'src/orders.ts', line: 12, url: null, routine: 'loadOrder', how: 'address', isSure: true, through: null, isTest: false, fields: [], owners: [], ...over })
const outside = (over: Partial<ApiOutsideCaller> = {}): ApiOutsideCaller => ({ route: 0, name: 'Partner portal', log: 'Gateway', calls: 1200, lastSeen: '2026-12-18', contact: null, ...over })
/** Checked by the wire's own schema. */
const callers = (over: Partial<ApiCallers> = {}): ApiCallers =>
  ApiCallers.parse({ documentId: id(1), name: 'orders.openapi.yaml', mayEdit: true, isReadable: true, look: null, looking: null, failedAt: null, logs: [], period: null, routes: [route()], moreRoutes: 0, inside: [], moreInside: 0, hidden: 0, outside: [], moreOutside: 0, byHand: [], ...over })
const look = (over: Partial<NonNullable<ApiCallers['look']>> = {}): NonNullable<ApiCallers['look']> => ({
  finishedAt: AT, askedByName: 'Dana Owner', isOld: false, missing: [],
  repositories: [{ fullName: 'acme/shop', commit: 'abcdef0123456789', readAt: AT, files: 40, calls: 2, more: 0, isCut: false }], ...over,
})
const view = (value: ApiCallers, over: Partial<Parameters<typeof Callers>[0]> = {}) => render(<Callers callers={value} asking={false} problem={null} said={null} onLook={noop} onOpen={noop} {...over} />)
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => textOf(m[1]!).trim())
const LOG = { id: id(7), name: 'Gateway', from: '2025-11-01', to: '2026-12-15', rows: 900, unmatched: 0, routes: 2, callers: 3, importedAt: AT, importedByName: 'Dana Owner' }

describe('the Callers page', () => {
  test('before anybody looked, it says how to begin, to those who may; the rest read that nobody did', () => {
    const own = view(callers())
    expect(own).toContain('data-api-callers="empty"')
    expect(buttons(own)).toEqual(['Search the code for callers', 'Import a log', 'Add a caller'])
    // no list of routes that nobody was looked for: "nobody calls it" would say what nobody knows
    expect(own).not.toContain('data-api-route=')
    const reader = view(callers({ mayEdit: false }))
    expect(buttons(reader)).toEqual([])
    expect(textOf(reader)).toContain(en('specs.apiCallers.code.neverReader'))
  })

  test('a number of none is said only where somebody looked', () => {
    const facts = (over: Partial<ApiCallers>) => /data-api-route-facts="">([^<]*)</.exec(view(callers({ routes: [route({ inside: 1, outside: 0 })], inside: [call()], ...over })))![1]
    expect(facts({ look: look() })).toBe('1 call in code')
    expect(facts({ look: look(), logs: [LOG] })).toBe('1 call in code · 0 callers outside')
    expect(facts({ logs: [LOG], routes: [route({ inside: 0, outside: 1 })], inside: [], outside: [outside()] })).toBe('1 caller outside')
  })

  test('each route has its callers inside and outside, the last use and whom to tell', () => {
    const html = view(callers({
      look: look(), logs: [LOG], period: { from: '2025-11-01', to: '2026-12-15', months: 13 },
      routes: [route({ inside: 2, tests: 1, outside: 1, lastUse: '2026-12-18' }), route({ id: 'DELETE /orders/{id}', method: 'delete', quietMonths: 13 })],
      inside: [call({ owners: ['@acme/shop'] }), call({ repository: 'acme/mail', file: 'mail.py', line: 3, how: 'configured', through: { key: 'ORDERS_URL', file: '.env.example', line: 2 }, owners: ['@acme/mail'] }), call({ isTest: true, owners: ['@acme/tests'] })],
      outside: [outside({ contact: 'partners@example.test' })],
    }))
    const said = textOf(html)
    expect(said).toContain('A caller is known for 1 of 2 routes.')
    expect(html).toContain('data-api-route="GET /orders/{id}" data-inside="2" data-outside="1"')
    expect(said).toMatch(/2 calls in code · 1 in tests · 1 caller outside/)
    // the owner of a test is not somebody a change is told to
    expect(said).toContain('@acme/shop')
    expect(said).toContain('partners@example.test')
    expect(said).not.toContain('@acme/tests')
    // criterion: nobody called for 13 months, with the period of the log
    expect(html).toContain('data-api-route-quiet="13"')
    expect(said).toMatch(/13 months.*Nov(?:ember)? 1, 2025.*Dec(?:ember)? 15, 2026/)
    // the period is the days that every log covers: a last call after it (Dec 18) is no contradiction, and the page says why
    expect(said).toMatch(/Every log covers Nov(?:ember)? 1, 2025 to Dec(?:ember)? 15, 2026: 13 months\. Only for these days can it be said that nobody calls a route\. A last call can be on another day that one log covers\./)
  })

  test('a filter counts, and lists those that nobody called for longest first', () => {
    const routes = [route({ id: 'GET /a', path: '/a', inside: 1 }), route({ id: 'GET /b', path: '/b', quietMonths: 3 }), route({ id: 'GET /c', path: '/c', quietMonths: 14 }), route({ id: 'GET /d', path: '/d', outside: 1, isGone: true })]
    expect(filterCounts(routes)).toEqual({ all: 4, called: 2, unknown: 2, quiet: 2, gone: 1 })
    expect(shownRoutes(routes, 'quiet', '').map((r) => r.at)).toEqual([2, 1])
    // a test is no caller, and its calls can still be opened
    expect(filterCounts([route({ tests: 2 })])).toMatchObject({ called: 0, unknown: 1 })
    const tested = view(callers({ look: look(), routes: [route({ tests: 1 })], inside: [call({ isTest: true })] }))
    expect(textOf(tested)).toContain('A caller is known for 0 of 1 route.')
    expect(tested).toContain('aria-expanded="false"')
    expect(shownRoutes(routes, 'all', '  GET  /B ').map((r) => r.at)).toEqual([1])
    expect(shownRoutes(routes, 'gone', 'b')).toEqual([])
    expect(routeWords({ id: 'sends orders.created', method: null, path: 'orders.created' })).toBe('sends orders.created')
  })

  test('says what a look could not read, and offers to start the machine only where that helps', () => {
    for (const reason of API_LOOK_MISSING) {
      const { lines } = missingOf([{ reason, repository: 'acme/shop' }])
      expect([reason, hasWords(lines[0]!.key)]).toEqual([reason, true])
    }
    const asleep = view(callers({ look: look({ missing: [{ reason: 'asleep', repository: null }], repositories: [] }) }))
    expect(asleep).toContain('data-api-callers-look="wake"')
    const removed = view(callers({ look: look({ missing: [{ reason: 'repository_removed', repository: 'acme/old' }, { reason: 'repository_removed', repository: 'acme/older' }] }) }))
    expect(removed).not.toContain('data-api-callers-look="wake"')
    expect(textOf(removed)).toContain('acme/old, acme/older')
    // a reader can start nothing
    expect(view(callers({ mayEdit: false, look: look({ missing: [{ reason: 'asleep', repository: null }], repositories: [] }) }))).not.toContain('data-api-callers-look=')
  })

  test('while it looks, nobody can ask again; a look that failed keeps the callers of the last one', () => {
    const looking = view(callers({ look: look(), looking: { askedAt: AT, askedByName: null, state: 'waiting', wake: true } }))
    expect(looking).toMatch(/<button[^>]*disabled=""[^>]*data-api-callers-look="again"/)
    expect(textOf(looking)).toContain(en('specs.apiCallers.code.waiting', { person: en('specs.approvals.someone') }))
    expect(textOf(view(callers({ look: look(), failedAt: AT })))).toContain(en('specs.apiCallers.code.failedKept'))
    expect(textOf(view(callers({ look: null, failedAt: AT })))).toContain(en('specs.apiCallers.code.failed'))
  })

  test('counts calls that the person cannot open, and draws a large API in parts', () => {
    const many = Array.from({ length: ROUTES_SHOWN + 5 }, (_, i) => route({ id: `GET /r${i}`, path: `/r${i}`, inside: 1 }))
    const html = view(callers({ look: look(), routes: many, hidden: 3, moreRoutes: 7, moreInside: 2 }))
    expect(html).toContain('data-api-callers-hidden="3"')
    expect(html.match(/data-api-route="/g)).toHaveLength(ROUTES_SHOWN)
    expect(html).toContain('data-api-callers-more=""')
    expect(textOf(html)).toContain('7')
    expect(CALLERS_SHOWN).toBeLessThan(API_CALLER_LIMITS.inside)
  })

  test('an opened route lists its callers outside before "Show all", however many calls its tests have', () => {
    const tests = Array.from({ length: CALLERS_SHOWN + 30 }, (_, i) => call({ line: i + 1, isTest: true }))
    const partners = [outside({ name: 'Partner portal' }), outside({ name: 'Statistics office' })]
    const first = shownCallers(callsAt([call(), ...tests], 0), partners, CALLERS_SHOWN)
    expect(first.inside.map((r) => r.calls.length)).toEqual([CALLERS_SHOWN])
    expect(first.outside.map((c) => c.name)).toEqual(['Partner portal', 'Statistics office'])
    expect(first.isCut).toBe(true)
    // the room is shared by the repositories, in their order; one that has no room left is not named
    const two = shownCallers([{ repository: 'acme/shop', calls: tests.slice(0, CALLERS_SHOWN) }, { repository: 'acme/app', calls: [call()] }], [], CALLERS_SHOWN)
    expect(two.inside.map((r) => r.repository)).toEqual(['acme/shop'])
    expect(two.isCut).toBe(true)
    // more callers outside than the room: the first of them, and the button
    const crowd = shownCallers([], Array.from({ length: CALLERS_SHOWN + 1 }, (_, i) => outside({ name: `App ${i}` })), CALLERS_SHOWN)
    expect([crowd.outside.length, crowd.isCut]).toEqual([CALLERS_SHOWN, true])
    // everything fits, and after "Show all"
    expect(shownCallers(callsAt([call()], 0), partners, CALLERS_SHOWN).isCut).toBe(false)
    const all = shownCallers(callsAt([call(), ...tests], 0), partners, Infinity)
    expect([all.inside[0]!.calls.length, all.outside.length, all.isCut]).toEqual([CALLERS_SHOWN + 31, 2, false])
  })

  test('a name in a log, a note and a file are text, never markup, and a link is one of the host', () => {
    const html = view(callers({
      look: look({ repositories: [{ fullName: EVIL, commit: 'abcdef0', readAt: AT, files: 1, calls: 1, more: 1, isCut: true }] }), logs: [{ ...LOG, name: EVIL }], routes: [route({ id: `GET /${EVIL}`, path: `/${EVIL}`, outside: 1 })],
      outside: [outside({ name: EVIL, contact: EVIL }), outside({ route: null, name: EVIL })], byHand: [{ id: id(8), name: EVIL, contact: EVIL, note: EVIL, routes: [], updatedAt: AT, updatedByName: EVIL }],
    }))
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('onerror')
  })

  test('whom to tell: owners of calling code and contacts outside, each once', () => {
    const value = { inside: [call({ owners: ['@a', '@b'] }), call({ owners: ['@b'] }), call({ owners: ['@t'], isTest: true }), call({ route: 1, owners: ['@other'] })], outside: [outside({ contact: '@a' }), outside({ contact: 'x@example.test' }), outside()] }
    expect(whomToTell(value, 0)).toEqual(['@a', '@b', 'x@example.test'])
    expect(callsAt(value.inside, 0)).toEqual([{ repository: 'acme/shop', calls: value.inside.slice(0, 3) }])
  })
})

test('a caller added by hand keeps routes that the API lost, and is offered none that only somebody calls', () => {
  expect(routesToChoose(['GET /gone', 'GET /orders/{id}'], [route(), route({ id: 'POST /orders' }), route({ id: 'GET /quiet', isGone: true })])).toEqual(['GET /gone', 'GET /orders/{id}', 'POST /orders'])
})

const touched = (over: Partial<ApiTouched> = {}): ApiTouched => ({ changeId: 'c1', reach: { kind: 'field', name: 'total' }, inside: 0, maybe: 0, isSearched: true, hidden: 0, outside: 0, calls: [], callers: [], ...over })
const plan = (over: Partial<NonNullable<ApiPlanAnswer['plan']>> = {}): NonNullable<ApiPlanAnswer['plan']> => ({ version: '3.0', due: '2027-03-01', told: ['@acme/shop', 'Partner portal'], note: null, updatedAt: AT, updatedByName: 'Dana Owner', ...over })

describe('whom a breaking change touches', () => {
  test('names the call that reads the field, with its owners, and says when nobody is known', () => {
    const html = render(<ChangeCallers touched={touched({ inside: 1, maybe: 1, outside: 2, hidden: 1, calls: [{ repository: 'acme/shop', file: 'src/orders.ts', line: 12, url: null, routine: null, isSure: true, owners: ['@acme/shop'], route: 'GET /orders/{id}', isTouched: 'yes' }], callers: [{ name: 'Partner portal', calls: 5, lastSeen: '2026-12-18', contact: 'p@example.test' }] })} isCodeKnown />)
    expect(html).toContain('data-api-touched="1/1/2"')
    expect(html).toContain('data-api-touched-call="src/orders.ts:12" data-touched="yes"')
    const said = textOf(html)
    for (const words of ['@acme/shop', 'total', 'Partner portal', 'p@example.test']) expect(said).toContain(words)
    // two of the four are not listed
    expect(said).toContain(en('specs.apiCallers.touched.more', { count: 2, callers: '2' }))
    expect(textOf(render(<ChangeCallers touched={touched()} isCodeKnown />))).toContain(en('specs.apiCallers.touched.nobody'))
    // nothing is said of calls in code that nobody looked for
    expect(textOf(render(<ChangeCallers touched={touched({ outside: 1 })} isCodeKnown={false} />))).not.toContain('total')
  })

  test('does not say that nobody is touched by what the code was not searched for', () => {
    const none = textOf(render(<ChangeCallers touched={touched({ isSearched: false })} isCodeKnown />))
    expect(none).toContain(en('specs.apiCallers.touched.notSearched'))
    expect(none).not.toContain(en('specs.apiCallers.touched.nobody'))
    // a caller of a log is still named
    const outside = textOf(render(<ChangeCallers touched={touched({ isSearched: false, outside: 1 })} isCodeKnown />))
    expect(outside).toContain(en('specs.apiCallers.touched.notSearched'))
    // the code was never searched: that stands once, above the list
    expect(textOf(render(<ChangeCallers touched={touched({ isSearched: false })} isCodeKnown={false} />))).not.toContain(en('specs.apiCallers.touched.notSearched'))
  })

  test('counts in words with their plurals', () => {
    expect(touchedWords({ inside: 1, maybe: 0, outside: 0 }, t)).toHaveLength(1)
    expect(touchedWords({ inside: 0, maybe: 2, outside: 0 }, t)[0]).not.toBe(touchedWords({ inside: 1, maybe: 2, outside: 0 }, t)[1])
    expect(touchedWords({ inside: 0, maybe: 0, outside: 0 }, t)).toEqual([])
  })
})

describe('the plan for breaking changes', () => {
  const show = (answer: ApiPlanAnswer, mayEdit = true) => render(<ChangePlan client={client} orgId={id(1)} documentId={id(2)} answer={answer} callers={null} changeIds={['c1']} mayEdit={mayEdit} onChanged={noop} />)
  test('says what is missing, and has the version, the day and who is told', () => {
    for (const key of Object.values(PLAN_KEYS)) expect([key, hasWords(key)]).toEqual([key, true])
    expect(show({ state: 'none_needed', plan: null })).toBe('')
    expect(buttons(show({ state: 'missing', plan: null }))).toEqual([en('specs.apiCallers.plan.write')])
    expect(buttons(show({ state: 'missing', plan: null }, false))).toEqual([])
    const ready = show({ state: 'ready', plan: plan({ note: EVIL }) })
    expect(ready).not.toContain('<img')
    for (const words of ['3.0', 'Mar', '2027', '@acme/shop and Partner portal']) expect(textOf(ready)).toContain(words)
    // a change that came later: the old plan stays to be read
    const old = show({ state: 'incomplete', plan: plan() })
    expect(textOf(old)).toContain(en(PLAN_KEYS.incomplete))
    expect(old).toContain('data-api-plan-words')
  })

  test('proposes those whom the changes touch, each once and no more than a plan takes', () => {
    const calls = (owners: string[]) => [{ repository: 'r', file: 'f', line: 1, url: null, routine: null, isSure: true, owners, route: 'GET /a', isTouched: 'yes' as const }]
    const known = (changes: ApiTouched[]) => ({ lookedAt: AT, period: null, changes })
    expect(whomTouched(known([touched({ calls: calls(['@a', '@b']), callers: [{ name: 'Portal', calls: 1, lastSeen: null, contact: null }] }), touched({ calls: calls(['@b']), callers: [{ name: 'ERP', calls: 1, lastSeen: null, contact: 'erp@example.test' }] })]))).toEqual(['@a', '@b', 'Portal', 'erp@example.test'])
    expect(whomTouched(known(Array.from({ length: 80 }, (_, i) => touched({ calls: calls([`@${i}`]) }))))).toHaveLength(API_CALLER_LIMITS.planTold)
    expect(whomTouched(null)).toEqual([])
    expect(toldOf(' a \n\n b\na\n')).toEqual(['a', 'b'])
    expect(toldOf('Deck team\n#deck\ndeck TEAM')).toEqual(['Deck team', '#deck'])
  })
})

const api = (over: Partial<ImpactApi> = {}): ImpactApi =>
  ImpactApi.parse({
    documentId: id(4), name: 'orders.openapi.yaml', state: 'compared', base: { release: 'v2', repository: null, at: AT }, breaking: 2, isKnown: true, lookedAt: AT, inside: 2, maybe: 0, outside: 1, unsearched: 0,
    changes: [{ id: 'c1', where: { part: 'route' }, trail: 'orders', message: 'the route was removed', messageKey: 'specs.contracts.change.x', values: {}, route: 'DELETE /orders/{id}', routes: ['DELETE /orders/{id}'], routeCount: 1, inside: 2, maybe: 0, outside: 1 }],
    plan: { state: 'missing', plan: null }, ...over,
  })
const place = { orgSlug: 'acme', projectKey: 'PAY', spec: { id: id(5), slug: 'raise-salaries' } }

describe('the contracts of a spec', () => {
  test('on the Impact tab: how many changes break somebody, whom, and the plan', () => {
    const html = render(<SpecApisList items={[api()]} place={place} />)
    expect(html).toContain('data-breaking="2" data-plan="missing"')
    expect(html).toContain('data-spec-api-touched="2/0/1"')
    expect(textOf(html)).toContain('DELETE /orders/{id}')
    expect(html).toContain('raise-salaries')
    // one of the two is not listed
    expect(textOf(html)).toContain(en('specs.contracts.compare.omitted', { count: 1 }))
    expect(render(<SpecApisList items={[]} place={place} />)).toBe('')
  })

  test('says that nobody looked, and does not say that nobody is touched', () => {
    const html = render(<SpecApisList items={[api({ isKnown: false, lookedAt: null, inside: 0, outside: 0, changes: [] })]} place={place} />)
    expect(html).toContain('data-spec-api-unknown="all"')
    expect(textOf(html)).not.toContain(en('specs.apiCallers.touched.nobodyAll'))
    // a log was imported, and the code was not searched
    const half = render(<SpecApisList items={[api({ lookedAt: null, inside: 0 })]} place={place} />)
    expect(half).toContain('data-spec-api-touched="0/0/1"')
    expect(textOf(half)).toContain(en('specs.apiCallers.spec.codeNotLooked'))
    expect(render(<SpecApisList items={[api()]} place={place} />)).not.toContain('data-spec-api-unknown')
    // the comparison got routes after the search
    const some = render(<SpecApisList items={[api({ unsearched: 1 })]} place={place} />)
    expect(some).toContain('data-spec-api-unknown="some"')
    expect(some).toContain('data-spec-api-touched="2/0/1"')
    const all = render(<SpecApisList items={[api({ unsearched: 2, inside: 0, outside: 0 })]} place={place} />)
    expect(textOf(all)).toContain(en('specs.apiCallers.spec.someNotSearched', { count: 2, changes: '2' }))
    expect(textOf(all)).not.toContain(en('specs.apiCallers.touched.nobodyAll'))
  })

  test('each state of a comparison has words', () => {
    for (const state of ImpactApi.shape.state.options) expect(textOf(render(<SpecApisList items={[api({ state, breaking: 0, changes: [], base: null, plan: { state: 'none_needed', plan: null } })]} place={place} />))).not.toMatch(/specs\.|undefined/)
  })

  test('in the Approve dialog: the plan keeps the design only where the policy asks for one', () => {
    const show = (items: ImpactApi[], required: boolean) => render(<ApisApproveView items={items} required={required} hrefOf={(documentId) => `/x/${documentId}`} />)
    expect(show([api()], true)).toContain('data-approve-apis-blocks')
    expect(show([api()], false)).not.toContain('data-approve-apis-blocks')
    expect(show([api({ plan: { state: 'ready', plan: plan() } })], true)).not.toContain('data-approve-apis-blocks')
    expect(show([api({ breaking: 0, changes: [], plan: { state: 'none_needed', plan: null } })], true)).toBe('')
    expect((['none_needed', 'ready', 'missing', 'incomplete', 'unknown'] as const).map((state) => planBlocks({ plan: { state, plan: null } }))).toEqual([false, false, true, true, true])
    const refused = approvalProblem(problem('conflict', { reason: 'breaking_change_plan_missing', contracts: [{ documentId: id(4), name: 'orders.openapi.yaml' }] }, 409))
    expect(en(refused.key, refused.values)).toContain('orders.openapi.yaml')
  })
})

const read = (over: Partial<ApiLogImport> = {}): ApiLogImport =>
  ApiLogImport.parse({
    isStored: false, columns: { route: 'path', caller: 'client', lastSeen: 'last' }, missing: [], personal: [],
    file: { sheets: [], rows: 10, columns: ['path', 'client', 'last', 'n'].map((name) => ({ name, filled: 10, samples: [`${name} 1`] })) },
    prefix: '/shop', days: { first: '2026-01-02', last: '2026-12-03', order: 'clear' }, counts: { rows: 10, matched: 8, unmatched: 1, leftOut: 1, routes: 2, callers: 3 }, unmatched: [{ route: 'GET /health', rows: 1 }], replaces: 0, ...over,
  })
const form = (over: Partial<LogForm> = {}): LogForm => ({ name: 'Gateway', sheet: null, columns: { route: 'path', caller: 'client', lastSeen: 'last' }, prefix: '', from: '2026-01-01', to: '2026-12-05', dates: null, ...over })
const TODAY = '2026-12-23'

describe('the import of a log', () => {
  test('proposes what the platform read, and keeps what the person wrote for the next file', () => {
    expect(formOf(read(), null)).toEqual({ name: '', sheet: null, columns: { route: 'path', caller: 'client', lastSeen: 'last' }, prefix: '/shop', from: '', to: '2026-12-03', dates: null })
    expect(formOf(read(), form({ to: '2026-12-20' }))).toMatchObject({ name: 'Gateway', from: '2026-01-01', to: '2026-12-20' })
    // the last day is not proposed from days that can be read in two ways
    expect(formOf(read({ days: { first: '2026-03-04', last: '2026-04-03', order: 'ambiguous' } }), null).to).toBe('')
  })

  test('a heading stands for one column at a time', () => {
    expect(withColumn(form(), 'calls', 'client').columns).toEqual({ route: 'path', lastSeen: 'last', calls: 'client' })
    expect(withColumn(form(), 'caller', '').columns).toEqual({ route: 'path', lastSeen: 'last' })
    expect(withColumn(form({ dates: 'day_first' }), 'lastSeen', 'n').dates).toBeNull()
    expect(withColumn(form({ dates: 'day_first' }), 'route', 'n').dates).toBe('day_first')
  })

  test('says what stands in the way', () => {
    const faults = (over: Partial<LogForm>, days = read().days) => Object.fromEntries(Object.entries(formFaults(form(over), days, TODAY)).map(([field, words]) => [field, words!.key.split('.').at(-1)]))
    expect(faults({})).toEqual({})
    expect(faults({ name: '  ', from: '', to: '', columns: {} })).toEqual({ name: 'nameMissing', from: 'dayMissing', to: 'dayMissing', route: 'columnMissing', caller: 'columnMissing', lastSeen: 'columnMissing' })
    expect(faults({ to: '2026-12-24' })).toEqual({ to: 'future' })
    expect(faults({ from: '2026-12-06' })).toEqual({ to: 'backwards' })
    expect(faults({ to: '2026-12-01' })).toEqual({ to: 'outsidePeriod' })
    expect(faults({}, { first: '2026-03-04', last: '2026-04-03', order: 'ambiguous' })).toEqual({ dates: 'datesMissing' })
    expect(faults({ dates: 'month_first' }, { first: '2026-03-04', last: '2026-04-03', order: 'ambiguous' })).toEqual({})
    for (const prefix of ['shop', '/shop v2', '/shop?x']) expect(faults({ prefix })).toEqual({ prefix: 'prefixWrong' })
    expect([canCheck(form()), canCheck(form({ prefix: 'shop' })), canCheck(form({ columns: { route: 'path' } }))]).toEqual([true, false, false])
  })

  test('sends only what is whole, in the terms of the wire', () => {
    const query = queryOf(form({ name: ' Gateway ', from: '2026', prefix: ' /shop ', columns: { route: 'path', caller: 'client', lastSeen: 'last', calls: 'n' }, dates: 'day_first' }), true)
    expect(query).toEqual({ check: 'true', name: 'Gateway', route: 'path', caller: 'client', lastSeen: 'last', calls: 'n', prefix: '/shop', to: '2026-12-05', dates: 'day_first' })
    expect(ImportApiLogQuery.safeParse(query).success).toBe(true)
    expect(queryOf(form({ name: '' }), false)).not.toHaveProperty('name')
    expect(todayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })

  test('names the columns that a file may not have, each kind with words of its own, and no sample of them (criterion 4)', () => {
    expect(new Set(API_LOG_PERSONAL.map((kind) => en(PERSONAL_KEYS[kind], { column: 'x' }))).size).toBe(API_LOG_PERSONAL.length)
    for (const kind of API_LOG_PERSONAL) expect([kind, en(PERSONAL_KEYS[kind], { column: 'x' })]).toEqual([kind, expect.stringContaining('"x"')])
    const html = render(<PersonalColumns columns={[{ column: 'user_name', kind: 'person' }, { column: EVIL, kind: 'email' }]} />)
    expect(textOf(html)).toContain('The column "user_name" holds names or accounts of people.')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('2 columns')
  })

  test('the form has each column of the file, its first cells, and the choice of the days only where it is needed', () => {
    const fields = (answer: ApiLogImport, over: Partial<LogForm> = {}) => render(<LogFields id="x" form={form(over)} answer={answer} names={['Gateway']} today={TODAY} disabled={false} faults={{}} onChange={noop} onSheet={noop} />)
    const html = fields(read())
    for (const name of ['path', 'client', 'last', 'n']) expect(html).toContain(`<option value="${name}"`)
    expect(textOf(html)).toContain('client 1')
    expect(html).not.toContain('data-api-log-dates')
    expect(html).not.toContain('data-api-log-sheet')
    expect(fields(read({ days: { first: '2026-03-04', last: '2026-04-03', order: 'ambiguous' } }))).toContain('data-api-log-dates')
    const sheets = [{ name: 'October', rows: 3, isRead: false }, { name: EVIL, rows: 7, isRead: true }]
    const excel = fields(read({ file: { ...read().file, sheets } }), { sheet: EVIL })
    expect(excel).toContain('data-api-log-sheet')
    expect(excel).not.toContain('<img')
  })

  test('the preview says what an import would do, and what it leaves out', () => {
    const html = render(<LogPreview answer={read({ replaces: 1, unmatched: [{ route: `GET /${EVIL}`, rows: 1 }] })} isCurrent />)
    expect(html).toContain('data-api-log-counts="8/10/2/3"')
    expect(html).toContain('data-api-log-replaces="1"')
    expect(textOf(html)).toContain('8 of 10 rows')
    expect(html).not.toContain('<img')
    expect(render(<LogPreview answer={read({ counts: { ...read().counts, matched: 0 } })} isCurrent={false} />)).toContain('data-api-log-nothing')

    // rows without a day that can be read are not said to be for other routes
    const unread = render(<LogPreview answer={read({ unmatched: [], counts: { ...read().counts, rows: 4, matched: 0, unmatched: 0, leftOut: 4 } })} isCurrent />)
    expect(unread).toContain('data-api-log-left-out="4"')
    expect(unread).toContain('4 rows are left out: they have no route, no caller or no day that can be read.')
    expect(unread).not.toContain('No row is for a route of the API contract')
    const both = render(<LogPreview answer={read({ counts: { ...read().counts, rows: 4, matched: 0, unmatched: 3, leftOut: 1 } })} isCurrent />)
    expect(both).toContain('No row is for a route of the API contract')
    expect(both).toContain('data-api-log-left-out="1"')
  })

  test('a file that went away says so, and one that is there is sent with the type of its name', async () => {
    const gone = { name: 'x.csv', arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) } as unknown as File
    expect(bodyOf(gone)).rejects.toBeInstanceOf(FileGone)
    expect((await bodyOf(new File(['a'], 'Calls.XLSX'))).contentType).toContain('spreadsheetml')
    expect((await bodyOf(new File(['a'], 'calls.tsv'))).contentType).toBe('text/csv')
  })
})

describe('refused requests', () => {
  test('each reason has words, with the numbers and names in them', () => {
    for (const reason of API_LOG_FAULTS) {
      const { key, values } = importProblem(problem('validation_failed', { reason, column: 'Who' }))
      expect([reason, hasWords(key), /\{\{/.test(en(key, values))]).toEqual([reason, true, false])
    }
    expect(en(importProblem(problem('payload_too_large', {}, 413)).key, importProblem(problem('payload_too_large', {}, 413)).values)).toContain('10 MB')
    expect(importProblem(new FileGone()).key).toBe('specs.apiCallers.import.fault.fileGone')
    // a reason that this version of the page does not know is not shown as a key
    expect(importProblem(problem('validation_failed', { reason: 'constructor' })).key).not.toContain('constructor')
  })

  test('who saves second sees what somebody else wrote, or that it was taken away', () => {
    const theirs = plan({ version: '3.0 of a colleague', note: EVIL })
    expect(currentOf(problem('version_conflict', { current: theirs }, 409))).toEqual(theirs)
    expect(currentOf(problem('version_conflict', { current: null }, 409))).toBeNull()
    expect(currentOf(problem('conflict', { reason: 'name_taken' }, 409))).toBeUndefined()
    expect(currentOf(new Error('offline'))).toBeUndefined()
    const shown = render(<MeanwhileNotice words={en('specs.apiCallers.byHand.theirs')}><CallerFacts caller={{ id: id(9), name: 'Night <b>export</b>', contact: '#nights', note: null, routes: [], updatedAt: AT, updatedByName: 'Dana Owner' }} /></MeanwhileNotice>)
    for (const words of [en('specs.apiCallers.byHand.theirs'), 'Night <b>export</b>', '#nights', 'Dana Owner', en('specs.apiCallers.saveOver')]) expect(textOf(shown)).toContain(words)
    // only the page knows whether a log has the name
    expect(textOf(shown)).not.toContain(en('specs.apiCallers.byHand.unknownRoutes'))
    expect(textOf(render(<MeanwhileNotice words={en('specs.apiCallers.plan.theirsGone')} />))).toBe(en('specs.apiCallers.plan.theirsGone'))
  })

  test('the name of a caller that is there already, limits, the switch and what was deleted', () => {
    expect(callersProblem(problem('conflict', { reason: 'name_taken' }, 409))).toMatchObject({ field: 'name' })
    expect(en(callersProblem(problem('limit_reached', { limit: 'api_callers', max: 200 }, 409)).key, { max: '200' })).toContain('200')
    expect(callersProblem(problem('limit_reached', { limit: 'api_callers', max: 200 }, 409)).key).not.toBe(callersProblem(problem('limit_reached', { limit: 'api_caller_logs', max: 60 }, 409)).key)
    expect(callersProblem(problem('feature_disabled', {}, 403)).key).toBe('specs.apiCallers.errors.off')
    expect(callersProblem(problem('not_found', {}, 404))).toMatchObject({ stale: true })
    expect(hasWords(lookProblem(problem('rate_limited', {}, 429)).key)).toBe(true)
    for (const key of ['nameTaken', 'tooManyCallers', 'tooManyLogs', 'routeGone', 'gone', 'off']) expect(hasWords(`specs.apiCallers.errors.${key}`)).toBe(true)
  })
})
