/** Which tables belong in no map, told by their names and columns (DRF-1). The names are those that such tables have in real systems of several languages. */
import { describe, expect, test } from 'bun:test'
import { table } from '../../from-sql/__tests__/memory-database.ts'
import { inOrder, namedBy, whyNotWorth } from '../worth.ts'

const why = (place: string, columns: Record<string, string>, more: Parameters<typeof table>[2] = {}, isNamed = false) => whyNotWorth(table(place, columns, more), isNamed)

describe('what belongs in no map', () => {
  test('sums of each month and day that come out of other tables', () => {
    const made: [string, Record<string, string>][] = [
      ['dwh.sales_monthly', { month: 'text(7)', region: 'text(20)', revenue: 'decimal', orders: 'integer' }],
      ['dwh.revenue_summary', { fiscal_year: 'integer', month: 'integer', revenue: 'decimal' }],
      ['dbo.UMSATZ_MONAT', { MONAT: 'text(6)', VKORG: 'text(4)', UMSATZ: 'decimal' }],
      ['mart.DailyOrderStats', { orderDay: 'date', orders: 'integer', amount: 'decimal' }],
      ['reporting.kpi_quarter', { quarter: 'text(6)', margin: 'decimal' }],
      ['dbo.Auswertung_Jahr', { Jahr: 'integer', Umsatz: 'decimal', Kosten: 'decimal' }],
    ]
    for (const [place, columns] of made) expect([place, why(place, columns)]).toEqual([place, 'ready_made'])
    expect(why('public.v_turnover', { month: 'text(7)', turnover: 'decimal' }, { kind: 'view' })).toBe('ready_made')
  })
  test('but what somebody decided is in no other table: targets, budgets, rates, price lists', () => {
    const decided: [string, Record<string, string>][] = [
      ['dwh.sales_targets_monthly', { month: 'text(7)', region: 'text(20)', target: 'decimal' }],
      ['dbo.PLAN_MONAT', { MONAT: 'text(6)', VKORG: 'text(4)', PLANWERT: 'decimal' }],
      ['fin.budget_year', { year: 'integer', cost_center: 'text(10)', budget: 'decimal' }],
      ['fin.fx_daily', { day: 'date', currency: 'text(3)', rate: 'decimal' }],
      ['dbo.Wechselkurs_Monat', { Monat: 'text(6)', Waehrung: 'text(3)', Kurs: 'decimal' }],
      ['shop.price_monthly', { month: 'text(7)', sku: 'text(20)', price: 'decimal' }],
      ['dbo.UMSATZ_MONAT', { MONAT: 'text(6)', VKORG: 'text(4)', SOLL: 'decimal' }],
    ]
    for (const [place, columns] of decided) expect([place, why(place, columns)]).toEqual([place, null])
  })
  test('and a thing of the business with a day and an amount is no sum', () => {
    const things: [string, Record<string, string>][] = [
      ['public.payments', { id: 'integer', paid_at: 'date', amount: 'decimal' }],
      ['public.orders', { order_id: 'integer', customer_no: 'text(12)', ordered_at: 'moment', total: 'decimal', currency: 'text(3)' }],
      ['dbo.BSID', { KUNNR: 'text(10)', BELNR: 'text(10)', BUDAT: 'date', WRBTR: 'decimal', WAERS: 'text(5)' }],
      ['public.stock_movements', { id: 'integer', article: 'text(20)', moved_on: 'date', quantity: 'integer' }],
      ['public.time_entries', { employee_id: 'integer', day: 'date', hours: 'decimal' }],
      ['public.annual_reports', { id: 'integer', company: 'text(80)', title: 'text(200)', file: 'text(200)', published_at: 'date', pages: 'integer' }],
      ['public.reports', { id: 'integer', title: 'text(200)', author: 'text(80)', created_at: 'date' }],
    ]
    for (const [place, columns] of things) expect([place, why(place, columns)]).toEqual([place, null])
  })
  test('lists of who may see what', () => {
    expect(why('public.region_access', { email: 'text(200)', region: 'text(20)' })).toBe('rights')
    expect(why('dbo.ZVKORG_BERECHTIGUNG', { BNAME: 'text(12)', VKORG: 'text(4)' })).toBe('rights')
    expect(why('public.user_roles', { user_id: 'integer', role_id: 'integer' }, { primaryKey: ['user_id', 'role_id'] })).toBe('rights')
    expect(why('public.sales_rep_visibility', { login: 'text(40)', customer_no: 'text(12)', granted_at: 'moment' })).toBe('rights')
    // words of people in it, or more that is said about the pair
    expect(why('public.newsletter', { email: 'text(200)', topic: 'text(200)' }, { primaryKey: ['email', 'topic'] })).toBeNull()
    expect(why('public.contacts', { contact_id: 'integer', email: 'text(200)', phone: 'text(40)' })).toBeNull()
    expect(why('public.project_members', { user_id: 'integer', project_id: 'integer', hours: 'decimal', role: 'text(40)' }, { primaryKey: ['user_id', 'project_id'] })).toBeNull()
  })
  test('what a program keeps for itself, and never the log of a team', () => {
    for (const name of ['sessions', 'failed_jobs', 'cron_runs', 'outbox', 'personal_access_tokens', 'oauth_clients', 'feature_flags', 'audit_log', 'order_audit_log', 'etl_runs', 'stg_orders', 'email_log', 'NRIV', 'webhooks']) {
      expect([name, why(`public.${name}`, { id: 'integer', payload: 'text', at: 'moment' })]).toEqual([name, 'by_itself'])
    }
    for (const name of ['call_log', 'visit_log', 'training_sessions', 'print_jobs', 'job_openings', 'tickets', 'service_requests', 'parameter_studies', 'catalog', 'dialogs', 'blogs']) {
      expect([name, why(`public.${name}`, { id: 'integer', note: 'text', at: 'moment' })]).toEqual([name, null])
    }
  })
  test('a name that people use too leaves a table out only when its columns are those of a program, or when there is next to nothing in it', () => {
    const ofPeople: [string, Record<string, string>][] = [
      ['service.jobs', { job_no: 'integer', machine: 'text(20)', customer_no: 'text(12)', done_on: 'date', cost: 'decimal' }],
      ['dbo.Jobs', { JobNo: 'integer', CustomerNo: 'text(12)', StartedAt: 'moment', FinishedAt: 'moment', Priority: 'integer', WorkerId: 'integer' }],
      ['hr.jobs', { id: 'integer', title: 'text(200)', location: 'text(80)', expires_at: 'date', url: 'text(200)' }],
      ['school.sessions', { id: 'integer', course_id: 'integer', teacher_id: 'integer', held_on: 'date', seats: 'integer' }],
      ['plant.sequences', { line: 'text(10)', order_no: 'text(12)', planned_for: 'moment' }],
      ['lab.parameters', { id: 'integer', sample_no: 'text(20)', name: 'text(40)', value: 'decimal', unit: 'text(10)', measured_at: 'moment' }],
      ['quality.audits', { audit_no: 'text(12)', supplier_no: 'text(12)', held_on: 'date', result: 'text(20)' }],
      ['shop.configurations', { id: 'integer', product_no: 'text(20)', color: 'text(20)', width: 'integer' }],
      ['bank.queues', { branch: 'text(20)', counter: 'integer', waited_minutes: 'integer', day: 'date' }],
    ]
    for (const [place, columns] of ofPeople) {
      expect([place, why(place, columns, { rows: { count: 937, how: 'counted' } })]).toEqual([place, null])
      // nobody knows how many there are
      expect([place, why(place, columns, { rows: { count: null, how: 'unknown' } })]).toEqual([place, null])
      expect([place, why(place, columns, { rows: { count: 3, how: 'counted' } })]).toEqual([place, 'by_itself'])
    }
    const ofPrograms: [string, Record<string, string>][] = [
      ['service.jobs', { id: 'integer', queue: 'text(80)', payload: 'text', attempts: 'integer', reserved_at: 'integer', available_at: 'integer' }],
      ['HangFire.Job', { Id: 'integer', StateName: 'text(20)', InvocationData: 'text', Arguments: 'text', CreatedAt: 'moment', ExpireAt: 'moment' }],
      ['pgboss.job', { id: 'uuid', name: 'text', priority: 'integer', data: 'text', state: 'text(20)', retry_limit: 'integer', start_after: 'moment' }],
      ['public.jobs', { id: 'integer', name: 'text(80)', schedule: 'text(40)', command: 'text(200)', is_active: 'boolean' }],
      ['public.sessions', { id: 'text(200)', user_id: 'integer', ip_address: 'text(45)', user_agent: 'text', last_activity: 'integer' }],
      ['public.Session', { sid: 'text(200)', sess: 'text', expire: 'moment' }],
      ['public.sessions', { id: 'text(40)', sessionToken: 'text(200)', userId: 'text(40)', expires: 'moment' }],
      ['public.locks', { name: 'text(64)', lock_until: 'moment', locked_at: 'moment', locked_by: 'text(200)' }],
      ['dbo.Sequences', { Name: 'text(40)', CurrentValue: 'integer' }],
      ['dbo.Parameters', { ParamName: 'text(40)', ParamValue: 'text(200)', Description: 'text(200)' }],
      ['public.configuration', { key: 'text(80)', value: 'text', updated_at: 'moment' }],
      ['public.audits', { id: 'integer', user_id: 'integer', auditable_type: 'text(80)', old_values: 'text', new_values: 'text' }],
      ['public.tokens', { id: 'integer', user_id: 'integer', token: 'text(200)', expires_at: 'moment' }],
      ['public.queue', { id: 'integer', message: 'text', locked_by: 'text(80)' }],
      ['public.jobs', { id: 'integer', created_at: 'moment' }],
    ]
    for (const [place, columns] of ofPrograms) expect([place, Object.keys(columns)[1], why(place, columns, { rows: { count: 50_000, how: 'counted' } })]).toEqual([place, Object.keys(columns)[1], 'by_itself'])
  })
  test('an old copy says so itself, in its name or in its comment', () => {
    expect(why('dbo.customers_old', { id: 'integer', name: 'text(80)' })).toBe('old')
    expect(why('dbo.CUSTOMERS_2019_EXPORT', { id: 'integer', name: 'text(80)' })).toBe('old')
    for (const comment of ['Deprecated: use KNA1', 'Kunden. Nicht mehr verwenden, siehe KNA1', 'No longer maintained since 2023', 'Customers (do not use!)']) expect(why('dbo.customers', { id: 'integer', name: 'text(80)' }, { comment })).toBe('old')
    for (const comment of ['Replaces the deprecated table CUST_ALL', 'Customers. The field fax is unused']) expect(why('dbo.customers', { id: 'integer', name: 'text(80)' }, { comment })).toBeNull()
    expect(why('dbo.household', { id: 'integer', name: 'text(80)' })).toBeNull()
  })
  test('a table to which others lead stays, whatever its name says', () => {
    for (const [place, columns] of [['public.sessions', { id: 'integer' }], ['dbo.customers_old', { id: 'integer' }], ['dwh.sales_monthly', { month: 'text(7)', revenue: 'decimal' }]] as const) expect(why(place, columns, {}, true)).toBeNull()
  })
})

describe('where to begin when a source has more than can be looked at', () => {
  const key = (column: string, to: string) => ({ name: 'fk', columns: [column], to: { schema: 'public', name: to }, toColumns: ['id'] })
  const tables = [
    table('public.zz_misc', { id: 'integer', a: 'text' }, { rows: { count: 5_000_000, how: 'statistics' } }),
    table('public.orders_old', { id: 'integer' }, { rows: { count: 9_000, how: 'counted' } }),
    table('public.empty_orders', { id: 'integer' }, { rows: { count: 0, how: 'counted' } }),
    table('public.orders', { id: 'integer', customer_id: 'integer' }, { foreignKeys: [key('customer_id', 'customers')], rows: { count: 9_000, how: 'counted' } }),
    table('public.customers', { id: 'integer', name: 'text' }, { rows: { count: 300, how: 'counted' } }),
    table('public.invoices', { id: 'integer', customer_id: 'integer' }, { foreignKeys: [key('customer_id', 'customers')], rows: { count: 8_000, how: 'counted' } }),
  ]
  test('with what others lead to and what a word explains, and last with what is old or empty', () => {
    const order = inOrder(tables).map(({ name }) => name)
    expect(order[0]).toBe('customers')
    expect(order.slice(1, 3).sort()).toEqual(['invoices', 'orders'])
    expect(order.at(-1)).toBe('orders_old')
    expect(order.indexOf('zz_misc')).toBeLessThan(order.indexOf('orders_old'))
  })
  test('the order does not depend on the order in which the database tells its tables', () => {
    expect(inOrder([...tables].reverse())).toEqual(inOrder(tables))
  })
  test('a table that leads to itself is not named by another', () => {
    const self = table('public.parts', { id: 'integer', parent_id: 'integer' }, { foreignKeys: [key('parent_id', 'parts')] })
    expect([...namedBy([self, ...tables], [])]).toEqual([['public.customers', 2]])
  })
})
