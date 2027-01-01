import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { FakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { isService, serviceName } from '../service-path.ts'
import { ask, NOW, refusalOf as no, sessionOf, shownRows, TRAPS, whole } from './compare.ts'
import { asked } from './duck.ts'
import { QUESTIONS } from './questions.ts'
import { company, inWordsOf } from './random-questions.ts'
import { fakeApps } from './salesforce-world.ts'
import { asInSap, NAMES, ownPath, SERVICE, sapWorld, startOf, type Version } from './sap-world.ts'

setDefaultTimeout(60_000)
const ZONE = 'Europe/Berlin'
const signal = new AbortController().signal
let apps: FakeApps
beforeAll(async () => void (apps = await fakeApps()))
afterAll(() => apps.stop())
const of = (app: ReturnType<typeof sapWorld>['app'], more = {}) => sessionOf(app, { zone: ZONE, ...more })
/** The addresses of its calls, as people read them. */
const listening = (then: (address: string, answer: Response) => Response | Promise<Response> = (_, answer) => answer) => {
  const log: string[] = []
  const by = (async (input: string | URL | Request, init?: RequestInit) => {
    const address = decodeURIComponent(String(input))
    log.push(`${init?.method ?? 'GET'} ${address.replace(/^https?:\/\/[^/]+(?:\/[\w-]+)??(?=\/sap\/opu)/, '').replace(/^.*?(?=\/sap\/opu)/, '')}`)
    return then(address, await fetch(input, init))
  }) as typeof fetch
  return { log, fetch: by }
}

describe.each([2, 4] as const)('the small company, over OData %i', (version: Version) => {
  const start = () => { const tables = asInSap(company(3, 320), version); return { tables, start: startOf(tables, version, { sums: version === 4 }) } }

  test('25 of 25 questions have the answer that a database with the same records gives, each with at most 20 calls that are counted', async () => {
    const { tables, start: begin } = start()
    const all = await whole(tables, ZONE, false)
    const w = sapWorld(apps, begin, [ownPath(SERVICE, version)])
    expect(QUESTIONS).toHaveLength(25)
    const at = `TIMESTAMPTZ '${NOW.toISOString()}'`
    let sums = 0
    for (const [asks, sql] of QUESTIONS) {
      const expected = await asked(all, sql.replaceAll('current_date', `CAST(${at} AS DATE)`).replaceAll('now()', at))
      const { log, fetch: by } = listening()
      const answer = await ask(of(w.another({ fetch: by })), inWordsOf(sql, NAMES))
      expect([asks, shownRows(answer.rows, false, /limit 10$/.test(sql))]).toEqual([asks, shownRows(expected.rows, false, /limit 10$/.test(sql))])
      expect(answer.used!.calls!).toBe(log.length)
      expect(log.length).toBeLessThanOrEqual(20)
      expect(log.every((one) => one.startsWith('GET /sap/opu/'))).toBe(true)
      sums += log.filter((one) => one.includes('$apply=')).length
    }
    // version 4 adds up by itself, and version 2 never does
    expect(sums > 5).toBe(version === 4)
  })

  test('a value is a value, whatever signs it has', async () => {
    const { start: begin } = start()
    const w = sapWorld(apps, begin, [ownPath(SERVICE, version)])
    for (const name of TRAPS) {
      const { log, fetch: by } = listening()
      const session = of(w.another({ fetch: by }))
      expect([name, (await ask(session, 'select count(*) from Kunden where Bezeichnung = :name', { name })).rows]).toEqual([name, [['0']]])
      expect([name, (await ask(session, 'select count(*) from Kunden where contains(Bezeichnung, :name)', { name })).rows]).toEqual([name, [['0']]])
      expect(log.every((one) => /\/(?:\$metadata|Kunden(?:\/\$count)?(?:\?.*)?)$/s.test(one))).toBe(true)
    }
  })

  test('no value of a record is kept', async () => {
    const { tables, start: begin } = start()
    const w = sapWorld(apps, begin, [ownPath(SERVICE, version)])
    const kept = new Map<string, unknown>()
    await ask(sessionOf(w.app, { around: { now: () => NOW, kept }, zone: ZONE }), 'select d.Bezeichnung, a.Bezeichnung, d.Netwr from Auftraege d join Kunden a on a.Nummer = d.Kunde')
    const inside = JSON.stringify(await Promise.all([...kept.values()].map(async (one) => Promise.all([...(one as Map<string, { table?: Promise<unknown> }>)].map(async ([key, value]) => [key, { ...value, table: await value.table }])))))
    expect(inside.length).toBeGreaterThan(500)
    for (const { rows } of tables) for (const row of rows.slice(0, 30)) expect(inside).not.toContain(`"${row[1]!}"`)
    expect(inside).not.toMatch(/Lumina|Ostlicht|Tower lights/i)
  })
})

describe('what SAP says about itself', () => {
  test('German names, lengths, units, keys of other sets and what may not be asked', async () => {
    for (const version of [2, 4] as const) {
      const w = sapWorld(apps, startOf(asInSap(company(3, 5), version), version), [ownPath(SERVICE, version)])
      const table = (await w.app.object({ schema: null, name: 'AUFTRAEGE' }, signal))!
      expect([table.schema, table.name, table.about, table.key]).toEqual([SERVICE, 'Auftraege', 'Auftrag.', ['Nummer']])
      const field = (name: string): Record<string, unknown> => { const { odata: _, ...one } = table.fields.find((each) => each.name === name) as unknown as Record<string, unknown>; return one }
      expect(field('Netwr')).toEqual({ name: 'Netwr', type: 'decimal', said: 'Decimal(15, 2)', about: 'Nettowert.', digits: [15, 2], ...(version === 2 && { isFilled: true }) })
      expect(field('Kunde')).toEqual({ name: 'Kunde', type: 'text', said: 'String(40)', about: 'Auftraggeber.', to: [{ table: 'Kunden', field: 'Nummer' }] })
      expect(field('Notiz')).toEqual({ name: 'Notiz', type: 'text', said: 'String(40)', about: null, not: new Set(['filter', 'sort']) })
      expect(field('Liefertermin')).toMatchObject({ type: 'day' })
      expect(field('AngelegtAm')).toMatchObject({ type: 'moment', about: 'Angelegt am.' })
    }
  })

  test('its own services are read like those of the company, with pages of 100 that are known after the first', async () => {
    const rows = Array.from({ length: 450 }, (_, at) => ({ SalesOrder: String(at + 1), SalesOrderType: 'OR', SoldToParty: '17100001', SalesOrderDate: '2026-06-30', TotalNetAmount: `${at}.50`, TransactionCurrency: 'EUR' }))
    const { log, fetch: by } = listening()
    const w = sapWorld(apps, { sap: { A_SalesOrder: rows } }, ['/sap/opu/odata/sap/API_SALES_ORDER_SRV', '/sap/opu/odata/sap/API_BUSINESS_PARTNER'])
    const session = of(w.another({ fetch: by }))
    expect((await ask(session, `select TransactionCurrency, sum(TotalNetAmount), count(*) from API_SALES_ORDER_SRV.A_SalesOrder where SalesOrderDate >= DATE '2026-01-01' group by 1`)).rows).toEqual([['EUR', '101250.000', '450']])
    expect(log.filter((one) => one.includes('$select'))).toHaveLength(5)
    const { rows: names, used } = await ask(session, `select p.BusinessPartnerFullName, o.SalesOrder from A_SalesOrder o join A_BusinessPartner p on p.Customer = o.SoldToParty`)
    expect([names.length, names[0]![0], used!.calls! <= 20]).toEqual([450, 'Muster Handels AG', true])
    expect((await w.app.objects(signal)).filter(({ schema }) => schema === 'API_BUSINESS_PARTNER').map(({ name }) => name)).toContain('A_BusinessPartnerAddress')
  })

  test('a time without a zone stays what somebody wrote, a day is a day, and other kinds are read with all their digits', async () => {
    const fields = {
      Id: { type: 'Edm.Guid' }, Zeit: { type: 'Edm.DateTime', precision: 7 }, Tag: { type: 'Edm.DateTime', format: 'Date' }, Uhr: { type: 'Edm.Time' }, Zahl: { type: 'Edm.Int64' }, Genau: { type: 'Edm.Decimal', precision: 31, scale: 9 }, Kuerzel: { type: 'Edm.String', length: 10, format: 'UpperCase' },
      Material: { type: 'Edm.String', length: 18, format: 'NonNegative' },
    }
    const id = (at: number) => `00000000-0000-4000-8000-00000000000${at}`
    const w = sapWorld(apps, { sap: { services: { Z_ALT_SRV: { version: 2, sets: { Liste: { key: ['Id'], fields, rows: [
      { Id: id(1), Zeit: '2026-03-29T02:30:00', Tag: '2026-03-29', Uhr: '08:05:09', Zahl: '9007199254740993', Genau: '1234567890123456789012.123456789', Kuerzel: 'ABC', Material: '4711' },
      { Id: id(2), Zeit: null, Tag: null, Uhr: '00:00:00', Zahl: '-5', Genau: '-0.000000001', Kuerzel: '', Material: '0815' },
    ] } } } } } }, [ownPath('Z_ALT_SRV', 2)])
    const rowsOf = async (sql: string) => (await ask(of(w.app), sql)).rows
    expect(await rowsOf('select Zeit, Tag, Uhr, Zahl, Genau, Kuerzel from Liste order by Id')).toEqual([
      ['2026-03-29 02:30:00', '2026-03-29', '08:05:09', '9007199254740993', '1234567890123456789012.123456789', 'ABC'], [null, null, '00:00:00', '-5', '-0.000000001', null],
    ])
    for (const [where, count] of [
      [`Id = '${id(1)}'`, 1], ["Id = 'no number of anything'", 0], ["Zeit < TIMESTAMP '2026-03-29 03:00:00'", 1], ["Zeit >= DATE '2026-03-29' and Zeit < DATE '2026-03-30'", 1], ["Tag < DATE '2030-01-01'", 1], ["Tag <> DATE '2026-03-28'", 1], ['Tag is null', 1],
      ['Zahl = 9007199254740993', 1], ['Zahl > 99999999999999999999', 0], ['Zahl < 0.5', 1], ['Genau < 0.0000000001', 1], ['Genau > 0.0000000001', 1], ["Kuerzel = 'ABC'", 1], ["Kuerzel = 'abc'", 0], ["Kuerzel <> 'abc'", 1], ["Kuerzel in ('abc', 'ABC')", 1], ["Kuerzel is null", 1],
      // what people see has no zero in front, and it is found by what people see
      ["Material = '4711'", 1], ["Material = '04711'", 0], ["Material like '47%'", 1], ["Kuerzel = 'ABCDEFGHIJKLMN'", 0], ["Kuerzel <> 'ABCDEFGHIJKLMN'", 1], ["Kuerzel = 'ABC '", 0], ["Zeit = TIMESTAMP '2026-03-29 02:30:00.12345678'", 0],
    ] as const) expect([where, await rowsOf(`select count(*) from Liste where ${where}`)]).toEqual([where, [[String(count)]]])
  })

  test('which addresses are ones of a service', () => {
    expect(['/sap/opu/odata/sap/API_SALES_ORDER_SRV', '/sap/opu/odata/ACME/ZSALES_SRV;v=2', '/sap/opu/odata4/sap/api_purchaseorder_2/srvd_a2x/sap/purchaseorder/0001'].map((path) => [isService(path), serviceName(path)])).toEqual([[true, 'API_SALES_ORDER_SRV'], [true, 'ZSALES_SRV'], [true, 'purchaseorder']])
    for (const path of ['sap/opu', 'https://evil.example.test/x', '//evil.example.test/x', '/sap/../secret', '/sap/opu/odata/sap/X?$format=json', '/sap/opu/odata/sap/X#a', '/sap/%2e%2e/x', '/sap/opu/a b', '/sap', '']) expect([path, isService(path)]).toEqual([path, false])
  })
})

describe('what an account may see', () => {
  const start = () => startOf(asInSap(company(4, 90), 2), 2)

  test('a field that SAP does not show is none: not in the list, not as a condition, an order, a sum or in the words of a mistake', async () => {
    const w = sapWorld(apps, start())
    for (const sql of ['select Gehalt from Mitarbeiter', 'select Bezeichnung from Mitarbeiter where Gehalt > 5', 'select Bezeichnung from Mitarbeiter order by Gehalt limit 3', 'select sum(Gehalt) from Mitarbeiter']) {
      const { log, fetch: by } = listening()
      const { code, message } = await no(ask(of(w.another({ fetch: by })), sql))
      expect([sql, code, message]).toEqual([sql, 'no_column', 'There is no field "Gehalt" in "Mitarbeiter" of SAP, or the account may not read it.'])
      // nobody had to ask SAP for it
      expect(log.filter((one) => !one.endsWith('$metadata'))).toEqual([])
    }
  })

  test('with the sign-in of a person, only what this person sees is counted, added up and shown', async () => {
    const w = sapWorld(apps, start())
    await w.world.do('sap', 'see', { user: 'MIA', set: 'Auftraege', field: 'Status', values: ['Won'] })
    const count = async (user: string) => Number((await ask(of(w.another({ user })), 'select count(*) from Auftraege')).rows[0]![0])
    const [all, mine] = [await count('VICTOR'), await count('MIA')]
    expect([all, mine > 0 && mine < 90]).toEqual([90, true])
    expect((await ask(of(w.another({ user: 'MIA' })), 'select distinct Status, count(*) from Auftraege group by 1')).rows).toEqual([['Won', String(mine)]])
  })

  test('a service that is not for this account is named in the check, and the others are still read', async () => {
    const services = [ownPath(SERVICE, 2), '/sap/opu/odata/sap/API_SALES_ORDER_SRV']
    const w = sapWorld(apps, start(), services)
    await w.world.do('sap', 'service', { name: 'API_SALES_ORDER_SRV', on: false })
    const session = of(w.app)
    expect(await session.inspect(signal)).toEqual({ version: 'SAP (OData 2)', refusal: 'SAP does not give the service "API_SALES_ORDER_SRV" to this account.', canChange: null, isUnproven: true, warnings: ['SAP does not tell over OData what an account may change. Nothing of this connection can send a change. Give the account only roles that display.'] })
    expect((await ask(session, 'select count(*) from Kunden')).rows).toEqual([['40']])
    expect((await no(ask(session, 'select count(*) from API_SALES_ORDER_SRV.A_SalesOrder'))).message).toBe('SAP says that the account may not use this service (/IWFND/MED/170).')
  })

  test('two services can have a set of the same name, and the question says which one is meant', async () => {
    const services = ['/sap/opu/odata/sap/API_BUSINESS_PARTNER', '/sap/opu/odata/sap/API_BUSINESS_PARTNER;v=2']
    // both have one name, so there is one place
    expect(sapWorld(apps, {}, services).app.schema).toBe('API_BUSINESS_PARTNER')
    const two = sapWorld(apps, {}, ['/sap/opu/odata/sap/API_PURCHASEORDER_PROCESS_SRV', '/sap/opu/odata4/sap/api_purchaseorder_2/srvd_a2x/sap/purchaseorder/0001'])
    expect(two.app.schema).toBeNull()
    expect((await ask(of(two.app), 'select count(*) from PurchaseOrder p join API_PURCHASEORDER_PROCESS_SRV.A_PurchaseOrder a on a.PurchaseOrder = p.PurchaseOrder')).rows).toEqual([['3']])
  })
})

describe('the limits of SAP', () => {
  const many = (count: number, more: Record<string, unknown> = {}, version: Version = 2, fields: Record<string, unknown> = {}) => ({ sap: { services: { [SERVICE]: { version, sets: { Auftraege: {
    key: ['Nummer', 'Pos'], fields: { Nummer: { type: 'Edm.String', length: 10 }, Pos: { type: 'Edm.String', length: 4 }, Status: { type: 'Edm.String', length: 10 }, Netwr: { type: 'Edm.Decimal', precision: 15, scale: 2 }, ...fields },
    rows: Array.from({ length: count }, (_, at) => ({ Nummer: String(Math.floor(at / 3)), Pos: String(at % 3), Status: ['Won', 'Lost'][at % 2], Netwr: `${at}.25` })), ...more,
  } } } } } })

  test('3,391 records are two pages and one call that counts them, and none is there twice', async () => {
    const { log, fetch: by } = listening()
    const w = sapWorld(apps, many(3_391))
    const { rows, used } = await ask(of(w.another({ fetch: by })), 'select Nummer, Pos from Auftraege')
    expect([new Set(rows.map((row) => row.join('/'))).size, rows.length, used!.calls]).toEqual([3_391, 3_391, 4])
    expect(log.at(-1)).toMatch(/\$filter=\(Nummer gt '\d+' or \(Nummer eq '\d+' and Pos gt '\d'\)\)&\$select=Nummer,Pos&\$orderby=Nummer,Pos&\$top=2000$/)
  })

  test('a list that grows while it is read has each record once', async () => {
    const w = sapWorld(apps, many(2_500))
    const { fetch: by } = listening(async (address, answer) => {
      if (address.includes('$select') && !address.includes('$filter')) await w.world.do('sap', 'change', { set: 'Auftraege', add: [{ Nummer: '0', Pos: '00', Status: 'Won', Netwr: '1' }, { Nummer: '00', Pos: '1', Status: 'Won', Netwr: '1' }], remove: [['5', '1']] })
      return answer
    })
    const { rows } = await ask(of(w.another({ fetch: by })), 'select Nummer, Pos from Auftraege')
    expect([rows.length, new Set(rows.map((row) => row.join('/'))).size]).toEqual([2_500, 2_500])
  })

  test('more records than one question may have are counted and not read. Version 4 gives their sum with one call, and version 2 says what to do', async () => {
    const { log, fetch: by } = listening()
    const w = sapWorld(apps, many(10_001))
    const failure = await no(ask(of(w.another({ fetch: by })), 'select Status, sum(Netwr) from Auftraege group by 1'))
    expect([failure.code, failure.message]).toEqual(['needs_calls', 'This question needs 10,001 records of SAP, most of them of "Auftraege", and the connection allows 10,000 for one question. It was not asked. Say more in WHERE, such as a shorter time, or ask for a sum in place of each record.'])
    expect(log.map((one) => one.split('/').at(-1))).toEqual(['$metadata', '$count'])
    const sum = await ask(of(sapWorld(apps, many(10_001, { sums: true }, 4), [ownPath(SERVICE, 4)]).app), 'select Status, sum(Netwr) from Auftraege group by 1 order by 1')
    expect([sum.rows, sum.used!.calls]).toEqual([[['Lost', '25001250.00'], ['Won', '25006250.25']], 2])
  })

  test('a server that gives 200 rows at once needs too many calls, and after the first time it is known before', async () => {
    const { log, fetch: by } = listening()
    const app = sapWorld(apps, many(6_000, { page: 200 })).another({ fetch: by })
    expect((await no(ask(of(app), 'select Nummer from Auftraege'))).code).toBe('needs_calls')
    expect(log.length).toBe(20)
    log.length = 0
    expect((await no(ask(of(app), 'select Nummer from Auftraege'))).message).toStartWith('This question needs 27 calls to SAP, for 5,001 records')
    expect(log.length).toBe(1)
  })

  test('a field that takes one value, one that has to be named, and a set that does not count', async () => {
    const w = sapWorld(apps, many(30, { counts: false }, 2, { Status: { type: 'Edm.String', length: 10, only: 'single-value' }, Nummer: { type: 'Edm.String', length: 10, needed: true } }))
    const missing = await no(ask(of(w.app), "select Pos from Auftraege where Status = 'Won'"))
    expect([missing.code, missing.message]).toEqual(['needs_condition', 'SAP answers for "Auftraege" only when the question says which ones are meant. Add a condition with "Nummer" to WHERE.'])
    for (const [where, count] of [["Nummer = '3' and Status = 'Won'", 1], ["Nummer = '3' and Status in ('Won', 'Lost')", 3], ["Nummer = '3' and Status <> 'Won'", 2], ["Nummer = '3' and (Status = 'Won' or Status = 'Lost')", 3]] as const) expect([where, (await ask(of(w.app), `select Pos from Auftraege where ${where}`)).rows.length]).toEqual([where, count])
  })

  test('a set with 800 fields: only those of the question are asked for', async () => {
    const w = sapWorld(apps, many(30, {}, 2, Object.fromEntries(Array.from({ length: 800 }, (_, at) => [`ZusatzfeldDerFirma${at}`, { type: 'Edm.String', length: 20 }]))))
    expect((await ask(of(w.app), 'select Nummer, ZusatzfeldDerFirma799 from Auftraege where ZusatzfeldDerFirma12 is null')).rows).toHaveLength(30)
    expect((await no(ask(of(w.app), 'select * from Auftraege'))).message).toBe('This question names too many fields or values for one call to SAP. Ask for fewer fields.')
  })

  test('"too many calls" in the middle passes, and a service that stays away is told', async () => {
    const w = sapWorld(apps, many(20))
    await w.world.fault({ fault: 'limit_429', service: 'sap', times: 1, retry_after: 1 })
    expect((await ask(of(w.app), 'select count(*) from Auftraege')).rows).toEqual([['20']])
    await w.world.fault({ fault: 'error_500', service: 'sap', times: 1 })
    const failure = await no(ask(of(w.app), 'select count(*) from Auftraege where Netwr > 3'))
    expect([failure.code, failure.message]).toEqual(['bad_query', 'SAP could not answer this question (HTTP 500, SY/530). Its administrator finds the reason in the error log of SAP Gateway.'])
  })

  test('an account that is locked ends the question, and a page for people is no answer', async () => {
    const w = sapWorld(apps, many(20))
    const wrong = await no(ask(of(w.another({ password: 'wrong' })), 'select count(*) from Auftraege'))
    expect([wrong.code, wrong.message]).toEqual(['no_login', 'SAP does not take the sign-in of this connection any more.'])
    for (const part of ['$metadata', '$count', '$select']) {
      const { fetch: by } = listening((address, answer) => (address.includes(part) ? new Response('<!DOCTYPE html><html><body>Anmelden</body></html>', { headers: { 'content-type': 'text/html' } }) : answer))
      expect([part, (await no(ask(of(w.another({ fetch: by })), 'select Nummer from Auftraege'))).code]).toEqual([part, 'no_login'])
    }
  })

  test('a source that lies: an address elsewhere is never called, and the same page again and again ends', async () => {
    const w = sapWorld(apps, many(4_500))
    const { log, fetch: by } = listening(async (address, answer) => {
      if (!address.includes('$select')) return answer
      const { d } = (await answer.json()) as { d: { results: unknown[] } }
      return Response.json({ d: { results: d.results.slice(0, 50), __next: 'https://evil.example.test/sap/opu/odata/sap/X?$skiptoken=1' } })
    })
    await no(ask(of(w.another({ fetch: by })), 'select Nummer from Auftraege'))
    expect(log.length).toBeGreaterThan(3)
    expect(log.some((one) => one.includes('evil') || one.includes('skiptoken'))).toBe(false)
    let first: string | null = null
    const same = listening(async (address, answer) => { if (!address.includes('$select')) return answer; first ??= await answer.text(); return new Response(first) })
    const again = await no(ask(of(w.another({ fetch: same.fetch })), 'select Nummer from Auftraege'))
    expect([again.code, again.message]).toEqual(['bad_answer', 'SAP gives the same records of "Auftraege" again and again.'])
    // it says that there are three, and gives more than anybody may read
    const few = listening((address, answer) => (address.includes('$count') ? new Response('3') : answer))
    const large = sapWorld(apps, many(12_500))
    expect((await no(ask(of(large.another({ fetch: few.fetch })), 'select Nummer from Auftraege', {}, 50_000))).code).toBe('needs_calls')
    for (const count of ['-1', '1.5', '', '<html>', '{"a":1}']) expect([count, ['bad_answer', 'no_login', 'connection_lost'].includes((await no(ask(of(w.another({ fetch: listening((address, answer) => (address.includes('$count') ? new Response(count) : answer)).fetch })), 'select Nummer from Auftraege'))).code)]).toEqual([count, true])
  })

  test('an answer in another form is none, and no value of the question is in what goes wrong', async () => {
    const w = sapWorld(apps, many(20))
    for (const body of [{}, { d: {} }, { d: { results: 'x' } }, { d: { results: [null] } }, { value: [] }, []]) {
      const { fetch: by } = listening((address, answer) => (address.includes('$select') ? Response.json(body) : answer))
      expect([JSON.stringify(body), (await no(ask(of(w.another({ fetch: by })), 'select Nummer from Auftraege'))).code]).toEqual([JSON.stringify(body), 'bad_answer'])
    }
    for (const text of ['<edmx:Edmx', '<a/>', 'no xml', '{"a":1}']) expect([text, (await no(ask(of(w.another({ fetch: listening((address, answer) => (address.includes('$metadata') ? new Response(text) : answer)).fetch })), 'select Nummer from Auftraege'))).code]).toEqual([text, text === 'no xml' ? 'connection_lost' : 'bad_answer'])
    const { fetch: by } = listening((address, answer) => (address.includes('$filter') ? Response.json({ error: { code: '005056A509B11EE1B9A8FEC11C21578E', message: { lang: 'en', value: 'Invalid value "Geheim" <b>x</b>' } } }, { status: 400 }) : answer))
    const failure = await no(ask(of(w.another({ fetch: by })), "select Nummer from Auftraege where Status = 'Geheim'"))
    expect(failure.message).toBe('SAP did not take the question (HTTP 400, 005056A509B11EE1B9A8FEC11C21578E).')
  })
})
