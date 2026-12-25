/** DBR-8: what lists of calls say of the code, and the class that a piece of code has by it. */
import { describe, expect, test } from 'bun:test'
import type { UsageListKind } from '@nexgile/platform-client'
import { addMonths, classify, filesLeftOut, isShort, keptId, longestOf, type FoundThing, type ListSaid } from '../classify.ts'
import { NOTHING_SAID, saidOf, type Thing } from '../said.ts'
import type { UsageEntry } from '../list-file.ts'

const thing = (name: string, over: Partial<FoundThing> = {}): FoundThing => ({ name, what: 'program', sort: 'program', in: null, file: `src/${name.toLowerCase()}.cbl`, line: 1, lines: 10, why: 'nothing_uses', by: null, whole: true, used: false, runs: null, ...over })
const used = (name: string, over: Partial<FoundThing> = {}) => thing(name, { why: null, lines: null, whole: false, used: true, ...over })
const route = (name: string, over: Partial<FoundThing> = {}) => used(name, { what: 'route', sort: 'route', used: false, file: 'src/server.ts', ...over })
const entry = (name: string, calls: number, file: string | null = null): UsageEntry => ({ name, file, calls })
const N = NOTHING_SAID
const said = (things: readonly Thing[], kind: UsageListKind, entries: readonly UsageEntry[]) => saidOf(things, kind, entries)
const YEAR = { from: '2025-11-01', to: '2026-11-30' }
const list = (things: readonly FoundThing[], kind: UsageListKind, entries: readonly UsageEntry[], over: Partial<ListSaid> = {}): ListSaid => ({ name: 'Scheduler', ...YEAR, calls: said(things, kind, entries).calls, ...over })
const classes = (things: readonly FoundThing[], lists: readonly ListSaid[], kept: readonly FoundThing[] = []) => classify(things, lists, new Set(kept.map(keptId)))

describe('what a list of programs says', () => {
  const things = [used('PAYROLL'), thing('OLDPROG'), used('PAYJOB', { what: 'job' }), thing('run-old', { what: 'script', file: 'bin/run-old.sh' })]

  test('one with calls was seen, one without was not, and one that is missing beside others of its sort was not either', () => {
    expect(said(things, 'programs', [entry('PAYROLL', 12), entry('OLDPROG', 0)])).toEqual({ calls: [12, 0, N, N], matched: 2 })
    // OLDPROG is missing in a list that has other programs; a list of programs says nothing of jobs and scripts
    expect(said(things, 'programs', [entry('PAYROLL', 12), entry('OTHER', 3)])).toEqual({ calls: [12, 0, N, N], matched: 1 })
  })

  test('a script is known by its file, with or without its ending, and one that the list does not have is another matter', () => {
    const scripts = [used('digest', { what: 'script', file: 'freeze-digest/digest.py' }), used('postInstall', { what: 'script', file: 'gate/pkg/postInstall.sh' }), thing('store_exe.py', { what: 'file', sort: null, file: 'tools/store_exe.py' })]
    expect(said(scripts, 'programs', [entry('digest.py', 1), entry('store_exe.py', 0)])).toEqual({ calls: [1, N, 0], matched: 2 })
    expect(said(scripts, 'programs', [entry('python3 /opt/desk/digest.py --month 11', 4), entry('store_exe', 2)]).calls).toEqual([4, N, 2])
  })

  test('a list of jobs says nothing of the programs that they run', () => {
    expect(said(things, 'programs', [entry('PAYJOB', 30)])).toEqual({ calls: [N, N, 30, N], matched: 1 })
  })

  test('a list of another system says nothing', () => {
    expect(said(things, 'programs', [entry('SHIP01', 30), entry('SHIP02', 0)])).toEqual({ calls: [N, N, N, N], matched: 0 })
  })

  test('a command line, a path and a member are the program that they start', () => {
    expect(said(things, 'programs', [entry('ksh /opt/batch/run-old.sh --all', 4), entry('PROD.LOAD(OLDPROG)', 1)]).calls).toEqual([0, 1, N, 4])
  })
})

describe('what a list of routines says', () => {
  const routine = { what: 'procedure', sort: 'routine' as const, file: 'db/old_api.pkb' }
  const things = [thing('NEVER_CALLED', { ...routine, in: 'OLD_API' }), used('RUN_JOBS', { ...routine, in: 'OLD_API' }), thing('YEARLY', { ...routine, in: 'OLD_API' }), used('YEARLY', { ...routine, in: 'REPORTS_API' })]

  test('the package tells two routines of a name apart, with or without the schema', () => {
    expect(said(things, 'routines', [entry('SHOP.OLD_API.RUN_JOBS', 52), entry('reports_api.yearly', 1)]).calls).toEqual([0, 52, 0, 1])
    // without a package both can be meant
    expect(said(things, 'routines', [entry('YEARLY', 1)]).calls).toEqual([0, 0, 1, 1])
  })

  test('a list by package: one that was called says nothing of what is in it, one that was not says all of it', () => {
    expect(said(things, 'routines', [entry('OLD_API', 7), entry('REPORTS_API', 0)]).calls).toEqual([N, N, N, 0])
  })
})

describe('what a list of addresses says', () => {
  const things = [route('GET /orders/:id'), route('POST /orders/new'), route('GET /reports/old'), route('GET /:page'), used('PAYROLL')]

  test('a gateway puts something before the address, and an identifier stands for the parameter', () => {
    expect(said(things, 'routes', [entry('GET /api/orders/{…}', 1_235), entry('/health', 9)])).toEqual({ calls: [1_235, 0, 0, 9, N], matched: 2 })
  })

  test('the route that names the word is meant, not the one with a parameter; the method counts', () => {
    const both = [route('GET /orders/:id'), route('GET /orders/new')]
    expect(said(both, 'routes', [entry('GET /orders/new', 7)]).calls).toEqual([0, 7])
    expect(said(things, 'routes', [entry('GET /orders/new', 7), entry('DELETE /reports/old', 2)]).calls).toEqual([7, 0, 0, N, N])
  })

  test('a route of everything below it is called by whatever is below, and a list from behind the gateway says nothing of it', () => {
    const gateway = [route('ANY /mall-portal/**'), route('ANY /mall-demo/**'), route('GET /order/list'), route('GET /files/{*path}'), route('ANY /**')]
    expect(said(gateway, 'routes', [entry('GET /mall-portal/order/list', 12), entry('POST /mall-portal/order/{…}/pay', 3)])).toEqual({ calls: [15, 0, 12, 0, N], matched: 2 })
    expect(said(gateway, 'routes', [entry('GET /order/list', 12)])).toEqual({ calls: [N, N, 12, N, N], matched: 1 })
    expect(said(gateway, 'routes', [entry('GET /shop/files/2026/logo.png', 2)]).calls).toEqual([0, 0, 0, 2, N])
    // Istio's `prefix: /api/users` is how an address begins, and a router takes all that is asked for below its place
    const begins = [route('ANY /api/users**'), route('ANY /api/seats**'), route('USE /office'), route('USE /depot'), route('GET /office/list')]
    expect(said(begins, 'routes', [entry('POST /api/users/login', 9), entry('GET /api/users', 1), entry('GET /api/users-v2/{…}', 5), entry('GET /office/list', 7)]).calls).toEqual([15, 0, 7, 0, 7])
  })

  test('of a route without a word of its own nothing is said', () => {
    expect(said(things, 'routes', [entry('GET /reports/old', 1)]).calls).toEqual([0, 0, 1, N, N])
  })

  describe('of a repository with several services', () => {
    const of = (service: string | null, ...names: string[]) => names.map((name) => route(name, { service, file: `${service ?? 'src'}/server.ts` }))
    const shop = [...of('gate', 'GET /orders/:id', 'GET /orders/late', 'GET /credentials'), ...of('orders', 'GET /credentials', 'GET /stock/late'), ...of('admin', 'POST /cache/clear')]

    test('the log of one of them says nothing of the routes of the others', () => {
      expect(said(shop, 'routes', [entry('GET /orders/{…}', 1_235), entry('GET /credentials', 9)])).toEqual({ calls: [1_235, 0, 9, 9, N, N], matched: 2, services: { known: ['gate'], others: 2 } })
      // nor does an address without a call, which another service has as well
      expect(said(shop, 'routes', [entry('GET /orders/{…}', 1_235), entry('GET /credentials', 0)]).calls).toEqual([1_235, 0, 0, N, N, N])
    })

    test('it is about each that has an address of its own in the list', () => {
      expect(said(shop, 'routes', [entry('GET /orders/{…}', 7), entry('GET /credentials', 9), entry('POST /cache/clear', 1)])).toEqual({ calls: [7, 0, 9, 9, N, 1], matched: 3, services: { known: ['admin', 'gate'], others: 1 } })
    })

    test('an address that several of them have does not say which one is meant', () => {
      expect(said(shop, 'routes', [entry('GET /credentials', 9)])).toEqual({ calls: [N, N, 9, 9, N, N], matched: 1, services: { known: [], others: 3 } })
    })

    test('the routes of a gateway in front do not hide the service behind it', () => {
      const behind = [...of('edge', 'ANY /shop/**', 'ANY /office/**'), ...of('orders', 'GET /orders/list', 'GET /orders/late'), ...of('admin', 'POST /cache/clear')]
      expect(said(behind, 'routes', [entry('GET /shop/orders/list', 12)])).toEqual({ calls: [12, 0, 12, 0, N], matched: 1, services: { known: ['orders'], others: 1 } })
    })

    test('a route that takes all that is below it is of its service as well', () => {
      const files = [...of('gate', 'GET /files/{path:.+}', 'GET /charts/{name:.+}', 'GET /orders/:id'), ...of('store', 'GET /files/{path:.+}', 'GET /blobs/{name:.+}')]
      expect(said(files, 'routes', [entry('GET /files/2026/logo.png', 2), entry('GET /orders/{…}', 1)])).toEqual({ calls: [2, 0, 1, 2, N], matched: 2, services: { known: ['gate'], others: 1 } })
    })

    test('where the services are not known, or there is one, all of it is meant as before', () => {
      expect(said([...of(null, 'GET /orders/:id', 'GET /orders/late'), ...of('gate', 'GET /health')], 'routes', [entry('GET /orders/{…}', 3)]).calls).toEqual([3, 0, N])
      expect(said(of('', 'GET /orders/:id', 'GET /orders/late'), 'routes', [entry('GET /orders/{…}', 3)])).toEqual({ calls: [3, 0], matched: 1 })
    })
  })
})

describe('what coverage says', () => {
  const at = (name: string, file: string, over: Partial<FoundThing> = {}) => thing(name, { what: 'function', sort: null, file, ...over })
  const things = [
    at('oldReport', 'apps/api/orders.ts'),
    at('showOrder', 'apps/api/orders.ts'),
    at('island.ts', 'apps/api/island.ts', { what: 'file' }),
    at('attic.ts', 'apps/api/attic.ts', { what: 'file' }),
    route('GET /reports/old', { runs: { name: 'oldReport', file: 'apps/api/orders.ts', line: 9 } }),
  ]

  test('a function by its name, a file as a whole, and a route by the function that it runs', () => {
    const entries = [entry('', 41, 'shop/api/orders.ts'), entry('showOrder', 41, 'shop/api/orders.ts'), entry('oldReport', 0, 'shop/api/orders.ts'), entry('', 0, 'shop/api/island.ts')]
    // the folders are called otherwise where it ran: two of three parts are the same, which is enough for a call and not for none
    expect(said(things, 'coverage', entries).calls).toEqual([N, 41, N, N, N])
    const same = entries.map((e) => ({ ...e, file: e.file!.replace('shop/', '/srv/apps/') }))
    // the file that the coverage does not have is not judged
    expect(said(things, 'coverage', same).calls).toEqual([0, 41, 0, N, 0])
  })

  test('a file that ran says nothing of a function that the list does not name', () => {
    expect(said(things, 'coverage', [entry('', 3, 'apps/api/orders.ts')]).calls).toEqual([N, N, N, N, N])
    expect(said(things, 'coverage', [entry('', 0, 'apps/api/orders.ts')]).calls).toEqual([0, 0, N, N, 0])
  })

  test('of two files with the same end, each has its own calls', () => {
    const twins = ['aka', 'sim'].map((name) => thing('Cleanup', { what: 'function', sort: null, file: `eap/${name}/provider/api.go` }))
    const of = (under: string) => [entry('Cleanup', 7, `${under}aka/provider/api.go`), entry('Cleanup', 0, `${under}sim/provider/api.go`)]
    expect(said(twins, 'coverage', of('srv/build/eap/')).calls).toEqual([7, 0])
    expect(said(twins, 'coverage', of('')).calls).toEqual([7, 0])
    // the end alone can be either
    expect(said(twins, 'coverage', [entry('Cleanup', 7, 'provider/api.go')]).calls).toEqual([7, 7])
    expect(said(twins, 'coverage', [...of('srv/build/eap/'), entry('Cleanup', 2, 'provider/api.go')]).calls).toEqual([9, 2])
  })

  test('a name without its folder can be any file', () => {
    expect(said(things, 'coverage', [entry('', 0, 'island.ts')]).calls).toEqual([N, N, N, N, N])
  })
})

describe('the class', () => {
  test('a program that ran once in twelve months is used, whatever other lists say', () => {
    const things = [thing('YEAREND')]
    const once = list(things, 'programs', [entry('YEAREND', 1)], { name: 'Mainframe', from: '2025-12-01', to: '2026-11-30' })
    const never = list(things, 'programs', [entry('YEAREND', 0)], { name: 'Last month', from: '2026-11-01', to: '2026-11-30' })
    expect(classes(things, [never, once])).toMatchObject([{ class: 'used', seen: { calls: 1, list: 'Mainframe' }, notSeen: null, leftOut: false }])
  })

  test('only what nothing uses in the code and no list has seen is probably unused', () => {
    const things = [thing('OLDPROG'), thing('ALONE'), used('PAYROLL'), used('TAXCALC'), used('OTHER', { what: 'job' })]
    const all = classes(things, [list(things, 'programs', [entry('OLDPROG', 0), entry('PAYROLL', 0), entry('TAXCALC', 5)])])
    expect(all.map((of) => [of.thing.name, of.class, of.leftOut])).toEqual([
      ['OLDPROG', 'probably_unused', true],
      // missing in a list of its sort
      ['ALONE', 'probably_unused', true],
      ['PAYROLL', 'not_seen', false],
      ['TAXCALC', 'used', false],
    ])
    expect(classes(things, []).map((of) => [of.thing.name, of.class, of.leftOut])).toEqual([['OLDPROG', 'candidate', false], ['ALONE', 'candidate', false]])
  })

  test('a route that nobody asked for is probably unused: nothing in the code can say who asks for it', () => {
    const things = [route('GET /orders'), route('GET /reports/old')]
    expect(classes(things, [list(things, 'routes', [entry('/orders', 3)])]).map((of) => [of.class, of.why, of.leftOut])).toEqual([['used', 'started_outside', false], ['probably_unused', 'started_outside', false]])
  })

  test('a period of 30 days is short, one of 13 months is not, and lists that follow each other count together', () => {
    const things = [thing('OLDPROG')]
    const of = (...periods: Array<[string, string]>) => classes(things, periods.map(([from, to]) => list(things, 'programs', [entry('OLDPROG', 0)], { from, to })))[0]!.notSeen
    expect(of(['2026-11-01', '2026-11-30'])).toEqual({ from: '2026-11-01', to: '2026-11-30', short: true })
    expect(of(['2025-11-01', '2026-11-30'])).toEqual({ from: '2025-11-01', to: '2026-11-30', short: false })
    expect(of(['2025-11-02', '2026-11-30'])).toMatchObject({ short: true })
    expect(of(['2026-05-01', '2026-11-30'], ['2025-11-01', '2026-04-30'])).toEqual({ from: '2025-11-01', to: '2026-11-30', short: false })
    // a month is missing between them
    expect(of(['2026-06-01', '2026-11-30'], ['2025-11-01', '2026-04-30'])).toEqual({ from: '2026-06-01', to: '2026-11-30', short: true })
  })

  test('the days are counted as a calendar has them', () => {
    expect([addMonths('2025-01-31', 13), addMonths('2024-02-29', 12), addMonths('2025-12-01', 13)]).toEqual(['2026-02-28', '2025-02-28', '2027-01-01'])
    expect(isShort({ from: '2025-01-31', to: '2026-02-27' })).toBe(false)
    expect(isShort({ from: '2025-01-31', to: '2026-02-26' })).toBe(true)
    expect(longestOf([])).toBeNull()
  })
})

describe('what a run leaves out', () => {
  const file = 'db/old_api.pkb'
  const things = [thing('A', { file }), thing('B', { file }), thing('C'), thing('D', { whole: false })]
  const none = list(things, 'programs', things.map((t) => entry(t.name, 0)))

  test('a file in which everything is probably unused, with its lines', () => {
    expect(filesLeftOut(classes(things, [none]))).toEqual([{ file, lines: 20, names: ['A', 'B'], short: false }, { file: 'src/c.cbl', lines: 10, names: ['C'], short: false }])
  })

  test('not one of which a part is used, or was put back, or is not known', () => {
    const seen = list(things, 'programs', [entry('A', 1), entry('B', 0), entry('C', 0), entry('D', 0)])
    expect(filesLeftOut(classes(things, [seen])).map((f) => f.file)).toEqual(['src/c.cbl'])
    expect(filesLeftOut(classes(things, [none], [things[1]!, things[2]!]))).toEqual([])
    expect(filesLeftOut(classes(things, []))).toEqual([])
  })

  test('a file whose lists were for too short a time says so', () => {
    expect(filesLeftOut(classes(things, [{ ...none, from: '2026-11-01' }])).map((f) => f.short)).toEqual([true, true])
  })
})
