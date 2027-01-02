/** What the words of a source say about the way in which it keeps an amount: whole cents, thousands, 万, millionths (#2215). */
import { describe, expect, test } from 'bun:test'
import { withPeoplesWords } from '../../entry/asked.ts'
import { compareDrafts, EMPTY_MAP, mergeDrafts, type Actor, type EntryContent } from '../../entry/index.ts'
import { answers, draftsOf, fileOf, group, object, read } from '../../from-openapi/__tests__/api.ts'
import { memoryDatabase, table } from '../../from-sql/__tests__/memory-database.ts'
import { draftFromDatabase, placeDrafts } from '../../from-sql/index.ts'
import { numberFind } from '../../from-sql/numbers.ts'
import { keptInName, keptSaid, keptsIn, withKept } from '../index.ts'

const said = (found: ReturnType<typeof keptSaid>): string => (found === null ? '-' : `${found.kept}${found.currency === undefined ? '' : ` ${found.currency}`}`)

describe('what a comment says', () => {
  const COMMENTS: Record<string, string> = {
    'Net sales (TEUR)': 'thousands EUR', 'Umsatz in T€': 'thousands EUR', 'Umsatz in Tsd. EUR': 'thousands', 'Revenue in thousands of euros': 'thousands', 'Budget (k$)': 'thousands USD', 'Montant en milliers d’euros': 'thousands', 'Importe en miles de euros': 'thousands',
    'Fatturato in migliaia di euro': 'thousands', 'Receita em milhares de reais': 'thousands', 'Umsatz in Mio. EUR': 'millions', 'Revenue (in millions)': 'millions', 'Sales in M€': 'millions EUR', 'Ricavi in milioni': 'millions', 'Umsatz in Mrd. EUR': 'billions',
    'Loan amount in lakhs': 'hundred_thousands', 'Turnover in crores': 'ten_millions', 'The amount in micros of the currency of the account': 'millionths', 'Amount in the smallest currency unit': 'minor_units', 'Amount, in minor units': 'minor_units', 'Betrag in der kleinsten Währungseinheit': 'minor_units',
    '売上（千円）': 'thousands JPY', '売上高 単位：百万円': 'millions JPY', '予算（万円）': 'ten_thousands JPY', '金额（万元）': 'ten_thousands CNY', '单位：亿元': 'hundred_millions CNY', '매출 (단위: 천원)': 'thousands KRW', '매출(백만원)': 'millions KRW', '売上（十億円）': 'billions JPY', '千円単位': 'thousands JPY',
  }
  test.each(Object.entries(COMMENTS))('%s', (comment, wanted) => expect(said(keptSaid(comment))).toBe(wanted))

  const NOTHING = [
    'What the customer pays', 'Price per thousand pieces', 'Preis pro Tsd. Stück', 'Cost per million tokens', 'Distance from the store', 'The limit is 1,000万円', 'A company with millions of customers', 'Parts per million', 'How many people live in the town', 'Net amount in EUR', '',
    'Umsatz in Tsd. oder in Mio.', 'Made in Milan',
  ]
  test.each(NOTHING)('nothing: %s', (comment) => expect(said(keptSaid(comment))).toBe('-'))
})

describe('what a name says', () => {
  const NAMES: Record<string, string> = {
    umsatz_teur: 'thousands EUR', UMSATZ_TEUR: 'thousands EUR', budget_kusd: 'thousands USD', sales_in_thousands: 'thousands', revenueThousands: 'thousands', umsatz_tsd: 'thousands', umsatz_mio: 'millions', revenue_meur: 'millions EUR', umsatz_mio_eur: 'millions', cost_micros: 'millionths',
    amount_minor: 'minor_units', amount_minor_units: 'minor_units', loan_lakh: 'hundred_thousands', turnover_crore: 'ten_millions', '売上_千円': 'thousands JPY', '金额（万元）': 'ten_thousands CNY',
  }
  test.each(Object.entries(NAMES))('%s', (name, wanted) => expect(said(keptInName(name))).toBe(wanted))
  test.each(['net_amount', 'price_per_thousand', 'parts_per_million', 'distance_miles', 'thousands', 'milan', 'minor_damage', 'is_minor', 'keyword', 'team', 'tzar_name', 'micro_site_id', 'mill_no'])('nothing: %s', (name) => expect(said(keptInName(name))).toBe('-'))
})

describe('the amounts of a table', () => {
  const whole = { type: 'integer' }
  const amount = { type: 'string', format: 'decimal' }
  test('cents beside the currency of each row are its smallest coin, and alone they are hundredths', () => {
    const { kepts, guess } = keptsIn({ net_ct: whole, tax_ct: whole, total_cents: { ...amount, currency_field: 'coin' }, fee: { ...whole, description: 'The fee in whole cents.' }, paid: { ...amount, currency_field: 'coin', description: 'In minor units.' }, tip: { ...amount, description: 'In minor units.' }, head: { ...amount, currency_field: 'order.currency', description: 'In minor units.' }, coin: { type: 'string' }, pieces: whole, visits_ct: whole, weight_ct: { ...whole, unit: 'ct' }, plan: { ...amount, title: 'Plan (TEUR)' } })
    expect(Object.fromEntries(Object.entries(kepts).map(([name, one]) => [name, said(one)]))).toEqual({ net_ct: 'hundredths', tax_ct: 'hundredths', total_cents: 'minor_units', fee: 'hundredths', paid: 'minor_units', tip: 'hundredths', head: 'hundredths', plan: 'thousands EUR' })
    expect(guess!.value).toEqual({ net_ct: 'hundredths', tax_ct: 'hundredths', total_cents: 'minor_units', fee: 'hundredths', paid: 'minor_units', tip: 'hundredths', head: 'hundredths', plan: 'thousands' })
    expect(guess!.text).toBe('Does 4,711 in "net_ct", "tax_ct", "fee", "tip", and "head" mean 47.11? Does 4,711 in "total_cents" and "paid" mean 47.11 euros, and 4,711 yen? Does 12 in "plan" mean 12,000?')
  })
  test('the one column with the currency of each row belongs to them, and of two nobody knows which', () => {
    const of = (fields: object) => keptsIn({ net_ct: whole, ...fields }).kepts.net_ct
    expect(of({ currency: { type: 'string' } })).toEqual({ kept: 'minor_units', currency_field: 'currency' })
    expect(of({ WAERS: { type: 'string', enum: ['EUR'] } })).toEqual({ kept: 'minor_units', currency_field: 'WAERS' })
    expect(of({ currency_code: { type: 'string' }, local_currency: { type: 'string' }, currency_day: amount })).toEqual({ kept: 'minor_units', currency_field: 'currency_code' })
    // `net_ct * KURS` is in the company's own currency, and only a person can say which of the two a number means
    for (const rate of ['KURS', 'currency_rate', 'fx']) expect(of({ currency: { type: 'string' }, [rate]: amount })).toEqual({ kept: 'hundredths' })
    expect(of({ currency: { type: 'string' }, order_currency: { type: 'string' } })).toEqual({ kept: 'hundredths' })
  })
  test('a field that says it already stays, and a table without one has no question', () => {
    expect(keptsIn({ net_ct: { ...amount, kept_in: 'hundredths' }, net: amount })).toEqual({ kepts: {}, guess: null })
  })
  test('a whole number becomes an amount with something behind its point', () => {
    expect(withKept({ type: 'integer', title: 'Plan', nullable: true, enum: [1, 2], minimum: 0 } as object, { kept: 'thousands', currency: 'EUR' })).toEqual({ type: 'string', format: 'decimal', title: 'Plan', nullable: true, currency: 'EUR', kept_in: 'thousands' })
    expect(withKept({ ...amount }, undefined)).toEqual(amount)
  })
})

describe('a draft', () => {
  const drafted = async (): Promise<(at: string) => { content: EntryContent; open: readonly { code: string; text: string; value?: unknown }[] }> => {
    const row = (id: number, currency: string) => ({ id, net_ct: id * 4711, tax_ct: id * 895, pieces: id, currency, ordered_on: '2026-12-01' })
    const tables = [
      table('shop.orders', { id: 'integer', net_ct: 'integer', tax_ct: 'integer', pieces: 'integer', currency: 'text(3)', ordered_on: 'date' }, { primaryKey: ['id'], data: [row(1, 'EUR'), row(2, 'JPY'), row(3, 'EUR')] }),
      table('shop.plan', { id: 'integer', umsatz_teur: 'decimal', headcount: 'integer', cost: 'decimal' }, { primaryKey: ['id'], comments: { cost: 'Planned cost in Tsd. CHF' }, data: [1, 2].map((id) => ({ id, umsatz_teur: id * 10, headcount: id, cost: id })) }),
    ]
    const reader = memoryDatabase(tables)
    const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), questions: true, exampleValues: true })
    const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2027-01-02T00:00:00Z', { ask: 'shop' })
    return (at) => { const { content, open } = map.entries.find(({ kind, content }) => kind === 'object' && content.table === at)!; return { content, open: (open ?? []).filter(({ code }) => code === 'kept_in') as never } }
  }
  const fieldsOf = (content: EntryContent) => content.fields as Record<string, Record<string, unknown>>

  test('from a database has the amounts in full, and asks a person whether it is so', async () => {
    const of = await drafted()
    const [orders, plan] = [of('shop.orders'), of('shop.plan')]
    expect(fieldsOf(orders.content)).toMatchObject({ net_ct: { type: 'string', format: 'decimal', currency_field: 'currency', kept_in: 'minor_units', agents_may: ['show', 'add_up'] }, tax_ct: { kept_in: 'minor_units', agents_may: ['show', 'add_up'] }, pieces: { type: 'integer' } })
    expect(fieldsOf(orders.content).pieces).not.toHaveProperty('kept_in')
    expect(fieldsOf(plan.content)).toMatchObject({ umsatz_teur: { kept_in: 'thousands', currency: 'EUR' }, cost: { kept_in: 'thousands' }, headcount: { type: 'integer' } })
    expect([orders.open.map(({ value }) => value), plan.open.map(({ value }) => value)]).toEqual([[{ net_ct: 'minor_units', tax_ct: 'minor_units' }], [{ umsatz_teur: 'thousands', cost: 'thousands' }]])
  })
  test('and a number that a model wrote over the cents does not divide them once more', async () => {
    const { content } = (await drafted())('shop.plan')
    const guess = { table: { schema: 'shop', name: 'plan' }, title: 'Planned turnover', formula: 'sum(umsatz_teur) * 1000', where: 'umsatz_teur > 50', model: 'made-up', prompt: '1' }
    const found = numberFind({ name: 'shop' }, guess as never, content, '2027-01-02T00:00:00Z')
    expect(found!.content).toMatchObject({ formula: 'sum(umsatz_teur)', where: 'umsatz_teur > 50000' })
    expect(found!.open![0]).toMatchObject({ value: 'sum(umsatz_teur) where umsatz_teur > 50000' })
  })
  test('from the description of a service has them in the thing, and the answer of the call stays as it was', async () => {
    const drafts = await draftsOf(fileOf({ '/charges/{id}': { get: answers(group({ id: { type: 'string' }, amount: { type: 'integer', description: 'Amount in the smallest currency unit' }, currency: { type: 'string' }, fee_cents: { type: 'integer' } })) } }))
    const fields = object(drafts, 'charge')!.fields as Record<string, object>
    expect(fields).toMatchObject({ fee_cents: { type: 'string', format: 'decimal', currency_field: 'currency', kept_in: 'minor_units' }, amount: { type: 'string', format: 'decimal', currency_field: 'currency', kept_in: 'minor_units' } })
    expect(JSON.stringify(read(drafts, 'GET /charges/{id}').output)).not.toContain('kept_in')
  })
  test('that is made again leaves what the map has: numbers that divide by themselves stay right until a person says it', () => {
    const entry = (fields: object) => ({ id: 'order', questions: { connection: 'erp', rows: [] }, fields }) as never
    const net = (found: object, known: object) => (withPeoplesWords(entry({ net_ct: found }), entry({ net_ct: known })).fields as Record<string, object>).net_ct
    const [whole, full] = [{ type: 'integer', agents_may: ['show', 'add_up'] }, { type: 'string', format: 'decimal', kept_in: 'hundredths', agents_may: ['show'] }]
    expect(net(full, whole)).toEqual(whole)
    expect(net(whole, { ...full, tax: 'without_tax' })).toEqual({ ...full, tax: 'without_tax' })
    expect(net({ ...full, kept_in: 'hundredths' }, { ...full, kept_in: 'minor_units', currency: 'JPY' })).toMatchObject({ kept_in: 'minor_units' })
    expect(net({ type: 'string' }, full)).toEqual({ type: 'string' })
  })
  test('and a number that is found together with the table takes the amounts as the map has them', async () => {
    const source = (place: string) => ({ kind: 'database' as const, ref: 'shop', place, read_at: '2027-01-01T00:00:00Z' })
    const orders = (net_ct: object) => ({ id: 'order', title: 'Order', key: ['id'], questions: { connection: 'shop', rows: [] }, fields: { id: { type: 'string' }, net_ct }, source: source('shop.orders') }) as unknown as EntryContent
    const [whole, full] = [{ type: 'integer', agents_may: ['show', 'add_up'] }, { type: 'string', format: 'decimal', kept_in: 'hundredths', currency: 'EUR', agents_may: ['show', 'add_up'] }]
    const number = (formula: string, where?: string) => ({ kind: 'number' as const, content: { id: 'turnover', title: 'Turnover', object: 'order', formula, ...(where && { where }), unit: 'EUR', source: source(`shop.orders: ${formula}`) } as unknown as EntryContent, open: [{ kind: 'guess' as const, code: 'guessed_number', risk: 'high' as const, text: 'Is it?', value: `${formula}${where ? ` where ${where}` : ''}` }] })
    const by = { kind: 'program' as const, name: 'from-sql' }
    let who: Actor = { kind: 'person', id: 'person:olivia', roles: [] }
    const turnover = async (known: object, found: object, ...said: [string, string?]) => {
      const { map } = await mergeDrafts(EMPTY_MAP, [{ kind: 'object', content: orders(known) }], by, '2027-01-01T00:00:00Z')
      const before = { ...map, entries: map.entries.map((entry) => ({ ...entry, writtenBy: who })) }
      const finds = [{ kind: 'object' as const, content: orders(found) }, number(...said)]
      const { entries } = (await mergeDrafts(before, finds, by, '2027-01-02T00:00:00Z')).map
      const shown = (await compareDrafts(before, finds, by, '2027-01-02T00:00:00Z'))[1]!
      const entry = entries.find(({ kind }) => kind === 'number')!
      expect(shown.content).toMatchObject({ formula: entry.content.formula })
      return [entries[0]!.content.fields, entry.content.formula, entry.content.where, entry.open?.[0]?.value]
    }
    expect(await turnover(whole, full, 'sum(net_ct)', 'net_ct > 100')).toEqual([{ id: { type: 'string' }, net_ct: whole }, 'sum(net_ct) / 100', 'net_ct > 10000', 'sum(net_ct) / 100 where net_ct > 10000'])
    // somebody has said it, and a program that knows nothing of it divides by itself
    expect(await turnover(full, whole, 'sum(net_ct) / 100')).toEqual([{ id: { type: 'string' }, net_ct: full }, 'sum(net_ct)', undefined, 'sum(net_ct)'])
    expect((await turnover(full, full, 'sum(net_ct)'))[1]).toBe('sum(net_ct)')
    // a draft that nobody has touched is written anew, and its numbers with it
    who = by
    expect((await turnover(whole, full, 'sum(net_ct)')).slice(0, 2)).toEqual([{ id: { type: 'string' }, net_ct: full }, 'sum(net_ct)'])
  })
  test('a table that nobody has touched keeps its cents when a person has written a number over it', async () => {
    const by = { kind: 'program' as const, name: 'from-sql' }
    const at = '2027-01-01T00:00:00Z'
    const source = { kind: 'database' as const, ref: 'shop', place: 'shop.orders', read_at: at }
    const orders = (net_ct: object) => ({ kind: 'object' as const, content: { id: 'order', title: 'Order', key: ['id'], questions: { connection: 'shop', rows: [] }, fields: { net_ct }, source } as unknown as EntryContent })
    const { map } = await mergeDrafts(EMPTY_MAP, [orders({ type: 'integer' }), { kind: 'number', content: { id: 'turnover', title: 'Turnover', object: 'order', formula: 'sum(net_ct) / 100', source: { ...source, place: 'by hand' } } as unknown as EntryContent }], by, at)
    const again = async (writtenBy: Actor) => (await mergeDrafts({ ...map, entries: map.entries.map((entry) => (entry.kind === 'number' ? { ...entry, writtenBy } : entry)) }, [orders({ type: 'string', format: 'decimal', kept_in: 'hundredths' })], by, at)).map.entries[0]!.content.fields
    expect(await again({ kind: 'person', id: 'person:olivia', roles: [] })).toEqual({ net_ct: { type: 'integer' } })
    expect(await again(by)).toEqual({ net_ct: { type: 'string', format: 'decimal', kept_in: 'hundredths' } })
  })
})
