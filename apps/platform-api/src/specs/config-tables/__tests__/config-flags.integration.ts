/**
 * DBR-5 (#1016) against PostgreSQL, through the routes: a list of feature flags is imported, says which paths are live, and
 * names the rules that a new import touches.
 *
 * - The file of the made-up shop: what it holds, what the person chooses, and what is refused; personal data in a remark.
 * - Each flag: its states, its live path, its rules, live or under **Not live**; one state everywhere for more than 90 days.
 * - A new import: the flags whose state is different, the rules of each, and the sources to check; the same state with
 *   another day or remark is no change; a flag that is gone.
 * - Who may see it; a table of settings; the kill switch; no name or state in a log, an audit entry or a notice.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FLAGS_SHOP_FILE } from '../../../../../../packages/code-graph/src/__tests__/flags-shop.ts'
import { askFlags, byName, checkFlags, createFlags, featureOf, flagsAgain, flagsBody, flagsOf, flagsWith, importedFlags, PRICES } from './flags-world.ts'
import { csv, fileOf, xlsx } from './made-up-tables.ts'
import * as world from './tables-world.ts'
import { A, call, cellsOf, clear, closeWorld, create, day, detail, detailsOf, errorOf, good, list, ofProject, openWorld, P, rest, sources, toCheck, underPolicy } from './tables-world.ts'

setDefaultTimeout(60_000)
const ADDRESS = 'anna.kowalski@contoso-mail.com'
beforeAll(() => openWorld('flags'), 120_000)
afterAll(async () => {
  const { w, capture } = world
  const all = JSON.stringify([capture.lines, world.app.logs(), w.logs(), await w.t.admin`select details from audit_events where org_id = ${A}`, await w.t.admin`select data from spec_activity where org_id = ${A}`, await w.t.admin`select payload from notifications`])
  for (const text of [ADDRESS, 'new-pricing', 'loyalty-points', 'see the wiki', 'flags_']) expect([text, all.includes(text)]).toEqual([text, false])
  await closeWorld()
}, 60_000)
beforeEach(async () => {
  await clear()
  await world.w.t.admin`delete from spec_documents where kind = 'feature'`
  world.w.clock.now = Date.parse('2026-12-23T12:00:00Z')
})

describe('a list of flags is imported', () => {
  test('looked at first: the flags, the environments, those that customers use, and the states', async () => {
    const seen = await checkFlags()
    expect(seen).toMatchObject({
      rows: 10,
      key: ['flag', 'environment'],
      flags: { format: 'rows', flags: 5, environments: ['production', 'staging'], needsEnvironment: false, live: ['production'], states: { on: 5, off: 3, share: 1, rule: 0, unknown: 1 }, unreadDays: 0 },
    })
    expect(seen.columns.map((c) => [c.name, c.leave])).toEqual([['flag', false], ['environment', false], ['state', false], ['since', false], ['detail', false]])
    expect((await list()).items).toEqual([])
    // the same file as a table of settings says nothing of flags
    expect((await checkFlags(FLAGS_SHOP_FILE, { flags: undefined })).flags).toBeNull()
  })

  test('its rows are five columns, and it is a list of flags among the tables', async () => {
    const made = await createFlags(FLAGS_SHOP_FILE, { name: 'Flags of the shop', system: 'Shop' })
    expect(made).toMatchObject({ table: { kind: 'flags', live: ['production'], key: ['flag', 'environment'], columns: ['flag', 'environment', 'state', 'since', 'detail'], rows: 10, version: 1 }, sourcesChanged: 0 })
    expect(cellsOf((await detail(made.table.id)).rows)).toContain('gift-wrap production unknown  see the wiki')
    const settings = await create()
    expect((await list()).items.map((t) => [t.kind, t.live])).toEqual(expect.arrayContaining([['flags', ['production']], ['settings', []]]))
    expect(settings.table).toMatchObject({ kind: 'settings', live: [] })
  })

  test('what a person chooses wrongly has its reason, and nothing is stored', async () => {
    const plain = 'name,enabled\na,true\n'
    for (const [text, over, reason] of [
      [FLAGS_SHOP_FILE, { flags: { live: ['prod'] } }, 'flags_live'],
      [plain, { flags: { live: ['production'] } }, 'flags_which_environment'],
      [plain, { flags: { environment: 'production', live: ['test'] } }, 'flags_live'],
      // a flag changed after the day of the export
      [FLAGS_SHOP_FILE, { takenOn: '2026-10-01' }, 'flags_since'],
      [FLAGS_SHOP_FILE, { takenOn: day(3) }, 'future'],
      [FLAGS_SHOP_FILE, { leaveOut: ['state'] }, 'flags_no_state'],
      [FLAGS_SHOP_FILE, { leaveOut: ['flag'] }, 'key_missing'],
      ['CODE,MAX\nNEW,5000\n', {}, 'flags_no_name'],
      ['flag,description\na,b\n', {}, 'flags_no_state'],
      ['flag,env,state\na,production,on\na,production,off\n', {}, 'key_not_unique'],
      ['{"a": ', {}, 'unreadable'],
    ] as const) {
      const res = await call(P.owner, 'POST', ofProject(), flagsBody(text, over))
      expect([reason, errorOf(res)]).toEqual([reason, [422, 'config_table_refused', reason]])
    }
    for (const live of [[], [''], Array.from({ length: 51 }, (_, i) => `e${i}`)]) expect((await call(P.owner, 'POST', ofProject(), flagsBody(FLAGS_SHOP_FILE, { flags: { live } }))).status).toBe(400)
    expect((await list()).items).toEqual([])
    // the environment that the person names is the one of a file without any, and capitals do not matter in a choice
    expect((await createFlags(plain, { flags: { environment: 'production', live: ['Production'] } })).table.live).toEqual(['production'])
  })

  test('JSON, and a workbook with one of its sheets', async () => {
    const json = await createFlags(JSON.stringify({ flags: [{ name: 'a', environments: { production: { enabled: true }, test: { enabled: false } } }] }))
    expect(cellsOf((await detail(json.table.id)).rows)).toEqual(['a production on  ', 'a test off  '])
    const book = fileOf(xlsx({ Notes: [['x'], ['y']], Flags: [['Feature', 'Live', 'Test'], ['a', 'on', '20 %']] }), 'flags.xlsx')
    const made = good(await call(P.owner, 'POST', ofProject(), flagsBody('', { file: book, sheet: 'Flags', flags: { live: ['Live'] } })), 201).body
    expect(cellsOf((await detail(made.table.id)).rows)).toEqual(['a Live on  ', 'a Test 20 %  '])
  })

  test('an address among other words of a remark is hidden, and its flag stays unknown', async () => {
    const { table } = await createFlags(csv([['flag', 'env', 'state'], ['a', 'production', `ask ${ADDRESS}`], ['b', 'production', 'on']]))
    expect(byName(await flagsOf(table.id))['a']).toMatchObject({ livePath: 'unknown', states: [{ state: 'unknown', detail: 'ask [email address hidden]' }] })
    expect(JSON.stringify(await world.w.t.admin`select cells from config_table_rows`)).not.toContain('contoso-mail')
  })

  test('remarks that are addresses are left out before anything is stored; a flag that is called like a secret stays', async () => {
    const text = csv([['flag', 'env', 'state', 'since'], ['reset-password', 'production', ADDRESS, ''], ['api-key-rotation', 'production', 'on', ''], ['c', 'production', 'jan.novak@contoso-mail.com', ''], ['d', 'production', 'eva.lang@contoso-mail.com', '']])
    const seen = await checkFlags(text)
    expect(seen.columns[4]).toMatchObject({ name: 'detail', leave: true, found: { kind: 'email' }, sample: [] })
    const kept = await call(P.owner, 'POST', ofProject(), flagsBody(text))
    expect([kept.status, kept.text.includes(ADDRESS)]).toEqual([422, false])
    const { table } = await createFlags(text, { leaveOut: ['detail'] })
    expect(table.leftOut).toEqual(['detail'])
    expect(JSON.stringify(await world.w.t.admin`select cells from config_table_rows`)).not.toContain('contoso-mail')
    const flags = byName(await flagsOf(table.id))
    expect(flags['reset-password']).toMatchObject({ livePath: 'unknown', states: [{ state: 'unknown', detail: '' }] })
    expect(flags['api-key-rotation']).toMatchObject({ livePath: 'on' })
    await underPolicy({ email: 'mask' }, async () => expect((await call(P.owner, 'POST', ofProject(), flagsBody(text, { keepReason: 'All the same' }))).status).toBe(422))
  })
})

describe('what a list says', () => {
  test('each flag with its states, its live path and its rules', async () => {
    const { table } = await createFlags()
    const doc = await featureOf()
    const flags = await flagsOf(table.id)
    expect([flags.total, flags.counts, flags.changesCut]).toEqual([5, { all: 5, changed: 0, unknown: 1, same: 2 }, false])
    const by = byName(flags)
    expect(Object.fromEntries(Object.entries(by).map(([name, flag]) => [name, flag.livePath]))).toEqual({ 'new-pricing': 'on', 'loyalty-points': 'off', 'express-delivery': 'both', 'gift-wrap': 'unknown', 'summer-sale': 'off' })
    expect(by['new-pricing']!.states).toEqual([
      { environment: 'production', live: true, state: 'on', percent: null, since: '2026-03-03', seenSince: day(), detail: '' },
      { environment: 'staging', live: false, state: 'on', percent: null, since: '2026-02-10', seenSince: day(), detail: '' },
    ])
    expect(by['express-delivery']!.states[0]).toMatchObject({ state: 'share', percent: 20 })
    expect(by['new-pricing']!.rules.map((r) => [r.document.id === doc.id, r.ref, r.live])).toEqual([[true, 'REQ-PRC-001', true], [true, null, false]])
    expect(by['loyalty-points']!.rules).toMatchObject([{ ref: null, live: false, text: expect.stringContaining('collects a point for each 10') }])
    expect([by['summer-sale']!.rulesTotal, by['summer-sale']!.changed]).toEqual([0, null])
  })

  test('one state everywhere for more than 90 days: by the days of the file, or by the exports', async () => {
    const { table } = await createFlags()
    // new-pricing is on in both since 3 March; summer-sale is off in both since last year; the others differ
    expect((await flagsOf(table.id, '?view=same')).items.map((f) => [f.name, f.sameSince])).toEqual([['new-pricing', '2026-03-03'], ['summer-sale', '2025-09-30']])

    // without days, what is known is since when each export says the same
    // a part of the customers and a rule still choose: d and e are no flags that did their work
    const plain = 'flag,env,state\na,production,on\na,test,on\nb,production,on\nb,test,off\nc,production,?\nc,test,?\nd,production,20 %\nd,test,20 %\ne,production,rule\ne,test,rule\n'
    const { table: bare } = await createFlags(plain, { takenOn: day(-91) })
    expect((await flagsOf(bare.id)).counts.same).toBe(0)
    await importedFlags(bare.id, plain, 1, { takenOn: day(-1) })
    expect((await flagsOf(bare.id)).counts.same).toBe(0)
    await importedFlags(bare.id, plain, 2)
    expect((await flagsOf(bare.id, '?view=same')).items.map((f) => [f.name, f.sameSince])).toEqual([['a', day(-91)]])
    // it changes, and starts again
    await importedFlags(bare.id, plain.replace('a,test,on', 'a,test,off'), 3)
    await importedFlags(bare.id, plain, 4)
    expect((await flagsOf(bare.id)).counts.same).toBe(0)
  })

  test('views, words and pages', async () => {
    const text = csv([['flag', 'env', 'state'], ...Array.from({ length: 120 }, (_, i) => [`flag-${String(i).padStart(3, '0')}`, 'production', i % 40 === 0 ? '?' : 'on'])])
    const { table } = await createFlags(text)
    const pages = [await flagsOf(table.id), await flagsOf(table.id, '?offset=50'), await flagsOf(table.id, '?offset=100'), await flagsOf(table.id, '?offset=150')]
    expect(pages.map((p) => [p.items.length, p.total])).toEqual([[50, 120], [50, 120], [20, 120], [0, 120]])
    expect(new Set(pages.flatMap((p) => p.items.map((f) => f.name))).size).toBe(120)
    expect((await flagsOf(table.id, '?view=unknown')).items.map((f) => f.name)).toEqual(['flag-000', 'flag-040', 'flag-080'])
    expect(await flagsOf(table.id, '?view=unknown&search=FLAG-04')).toMatchObject({ total: 1, counts: { all: 120, unknown: 3 } })
    expect((await flagsOf(table.id, `?search=${encodeURIComponent('100%_')}`)).total).toBe(0)
    for (const wrong of ['?view=dead', '?offset=-1', '?offset=x', `?search=${'x'.repeat(500)}`]) expect([wrong, (await askFlags(table.id, wrong)).status]).toEqual([wrong, 400])
  })
})

describe('a new import', () => {
  test('that changes a state lists the rules it touches, and the sources to check', async () => {
    const { table } = await createFlags()
    const doc = await featureOf()
    await rest(doc, table.id, ['new-pricing', 'production'], 'state', 'REQ-PRC-001')
    // a rule that names no flag, and rests on the state of one
    await rest(doc, table.id, ['express-delivery', 'production'], 'state', 'REQ-PRC-004')
    expect((await sources(doc)).map((s) => s.quote).sort()).toEqual(['20 %', 'on'])

    const next = await importedFlags(table.id, flagsWith({ 'new-pricing production': 'off', 'loyalty-points production': 'on', 'express-delivery production': '50 %', 'summer-sale staging': null, 'summer-sale production': null }, 'winter-sale,production,on,\n'), 1)
    expect(next).toMatchObject({ sourcesChanged: 2, import: { added: 1, changed: 3, gone: 2 }, table: { toCheck: 2 } })
    const changed = await flagsOf(table.id, '?view=changed')
    expect(changed.items.map((f) => [f.name, f.changed])).toEqual([
      ['new-pricing', [{ environment: 'production', was: 'on', now: 'off' }]],
      ['loyalty-points', [{ environment: 'production', was: 'off', now: 'on' }]],
      ['express-delivery', [{ environment: 'production', was: '20 %', now: '50 %' }]],
      ['winter-sale', [{ environment: 'production', was: null, now: 'on' }]],
      ['summer-sale', [{ environment: 'production', was: 'off', now: null }, { environment: 'staging', was: 'off', now: null }]],
    ])
    const by = byName(changed)
    expect(by['new-pricing']!.rules.map((r) => [r.ref, r.live])).toEqual([['REQ-PRC-001', true], [null, false]])
    // its rule stands under Not live, and has no source that could say it
    expect(by['loyalty-points']!.rules.map((r) => [r.ref, r.live])).toEqual([[null, false]])
    expect(by['express-delivery']!.rules.map((r) => r.ref)).toEqual(['REQ-PRC-002', 'REQ-PRC-004'])
    expect([by['summer-sale']!.states, by['summer-sale']!.livePath]).toEqual([[], 'unknown'])
    expect((await toCheck()).items.map((i) => i.source.configRow!.now!.value).sort()).toEqual(['50 %', 'off'])
    expect((await flagsOf(table.id)).counts).toMatchObject({ all: 5, changed: 5 })
  })

  test('with another day, remark or order of the same states changes nothing', async () => {
    const { table } = await createFlags()
    const [head, ...lines] = FLAGS_SHOP_FILE.trimEnd().split('\n')
    const text = [head, ...lines.reverse()].join('\n').replace('see the wiki', 'ask the shop team').replace('2026-03-03', '2026-04-04').replace('20 %', '20%')
    const next = await importedFlags(table.id, text, 1)
    expect(next.import).toMatchObject({ added: 0, changed: 0, gone: 0 })
    const flags = await flagsOf(table.id)
    expect(flags.counts.changed).toBe(0)
    expect(byName(flags)['gift-wrap']!.states.find((s) => s.live)!.detail).toBe('ask the shop team')
    expect(byName(flags)['new-pricing']!.changed).toEqual([])
  })

  test('says again which environments customers use; an older export and one that somebody else imported are refused', async () => {
    const { table } = await createFlags()
    expect((await checkFlags(FLAGS_SHOP_FILE, { tableId: table.id, flags: undefined })).flags).toMatchObject({ live: ['production'] })
    expect((await importedFlags(table.id, FLAGS_SHOP_FILE, 1, { flags: { live: ['staging'] } })).table.live).toEqual(['staging'])
    expect(byName(await flagsOf(table.id))['loyalty-points']!.livePath).toBe('on')
    expect((await checkFlags(FLAGS_SHOP_FILE, { tableId: table.id, flags: undefined })).flags).toMatchObject({ live: ['staging'] })
    expect(errorOf(await flagsAgain(table.id, FLAGS_SHOP_FILE, { version: 1 }))[2]).toBe('changed_meanwhile')
    expect(errorOf(await flagsAgain(table.id, FLAGS_SHOP_FILE, { version: 2, takenOn: day(-1) }))[2]).toBe('older')
    expect(errorOf(await flagsAgain(table.id, FLAGS_SHOP_FILE, { version: 2, flags: undefined }))[2]).toBe('flags_live')
    // a list of flags stays one
    expect(errorOf(await flagsAgain(table.id, 'CODE,MAX\nNEW,1\n', { version: 2 }))[2]).toBe('flags_no_name')
  })
})

describe('who may see it', () => {
  test('everybody of the project; nobody else; not a table of settings, and not while it is turned off', async () => {
    const { table } = await createFlags()
    const statuses = await Promise.all([P.owner, P.editor, P.viewer, P.stranger, P.outsider, null].map(async (who) => (await askFlags(table.id, '', who)).status))
    expect(statuses).toEqual([200, 200, 200, 404, 404, 401])
    expect([(await askFlags(table.id, '', P.owner, world.other)).status, (await askFlags(Bun.randomUUIDv7())).status]).toEqual([404, 404])
    expect((await call(P.viewer, 'POST', ofProject(), flagsBody())).status).toBe(403)
    const { table: settings } = await create()
    const wrong = await askFlags(settings.id)
    expect([errorOf(wrong), detailsOf(wrong)]).toEqual([[409, 'conflict', 'not_flags'], { reason: 'not_flags' }])
    await world.switchedOff('specs.config_tables', async () => expect(errorOf(await askFlags(table.id))).toEqual([403, 'feature_disabled', 'specs.config_tables']))
    good(await call(P.owner, 'DELETE', ofProject(`/${table.id}`)), 204)
    expect((await askFlags(table.id)).status).toBe(404)
  })

  test('rules of a document that is in the bin are not named, nor those of a retired feature or of another project', async () => {
    const { table } = await createFlags()
    const doc = await featureOf()
    await featureOf(PRICES, world.other)
    const rules = async () => byName(await flagsOf(table.id))['new-pricing']!.rulesTotal
    expect(await rules()).toBe(2)
    // IMP-11: a retired feature says nothing about the product
    await world.w.t.admin`update spec_documents set retired_at = now(), lock = 'approved' where id = ${doc.id}`
    expect(await rules()).toBe(0)
    await world.w.t.admin`update spec_documents set retired_at = null, lock = 'none' where id = ${doc.id}`
    expect(await rules()).toBe(2)
    await world.w.t.admin`update spec_documents set deleted_at = now() where id = ${doc.id}`
    expect(await rules()).toBe(0)
  })
})
