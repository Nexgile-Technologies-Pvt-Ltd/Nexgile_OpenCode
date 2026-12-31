/** The made-up Apollo (APP-1, #2146). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/apollo.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { APOLLO_PATHS, apolloId, apolloKey, type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const does = (command: string, input: object = {}) => apps.do('apollo', command, input)
const state = () => (apps.state('apollo') as any)[0]
const at = (path: string) => `${apps.at('api.apollo.io')}/api/v1${path}`
const api = (path: string, method = 'GET', body?: unknown, key: string | null = apolloKey()) => ask(at(path), method, body, key === null ? {} : { 'x-api-key': key })
const post = (path: string, body: object = {}, key?: string) => api(path, 'POST', body, key)
const query = (fields: Record<string, string | string[]>) => new URLSearchParams(Object.entries(fields).flatMap(([name, value]) => (Array.isArray(value) ? value.map((one) => [`${name}[]`, one]) : [[name, value]])))
const asks = (path: string, fields: Record<string, string | string[]>, method = 'POST', key?: string) => api(`${path}?${query(fields)}`, method, undefined, key)
const said = async (answer: ReturnType<typeof ask>) => { const { status, body } = await answer; return [status, body.error_details?.code ?? body.error ?? body.error_code ?? body.message] }
const contact = (name: string) => state().contacts.find((one: any) => `${one.first} ${one.last}` === name)
const [OTTO, NELE] = [apolloId('person/otto'), apolloId('person/nele')]
const mails = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => ({ email: `guest${from + index}@muster.test` }))

describe('who may ask', () => {
  it('takes a key in its header, and nowhere else', async () => {
    expect((await api('/users/api_profile')).body).toMatchObject({ first_name: 'Olivia', email: 'owner@acme.test' })
    expect(await said(api('/users/api_profile', 'GET', undefined, null))).toEqual([401, 'AUTH.AUTHENTICATION.CREDENTIALS_MISSING'])
    expect(await said(ask(`${at('/users/api_profile')}?api_key=${apolloKey()}`))).toEqual([401, 'AUTH.AUTHENTICATION.CREDENTIALS_MISSING'])
    expect(await said(api('/users/api_profile', 'GET', undefined, 'other'))).toEqual([401, 'AUTH.AUTHENTICATION.API_KEY_INVALID'])
  })
  it('holds a key to its paths, and lets calls be written down with a master key only', async () => {
    const { key } = await does('make_key', { paths: [APOLLO_PATHS.findContacts, APOLLO_PATHS.makeCall] }) as { key: string }
    expect((await post('/contacts/search', {}, key)).status).toBe(200)
    const denied = await post('/accounts/search', {}, key)
    expect([denied.status, denied.body.error_details]).toEqual([403, expect.objectContaining({ code: 'AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED', context: { endpoint: { value: APOLLO_PATHS.findAccounts, description: expect.any(String) } } })])
    expect(await said(asks('/phone_calls', { status: 'completed' }, 'POST', key))).toEqual([403, 'AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED'])
    expect((await asks('/phone_calls', { status: 'completed' })).status).toBe(200)
  })
  it('keeps to itself what only a paid plan has', async () => {
    await does('plan', { plan: 'free' })
    for (const path of ['/contacts/search', '/accounts/search']) expect(await said(post(path))).toEqual([403, 'This endpoint is only available to Apollo users on paid plans.'])
    expect((await asks('/opportunities/search', {}, 'GET')).status).toBe(403)
  })
  it('shows another team nothing of this one', async () => {
    const { id } = contact('Otto Outside')
    expect(await said(api(`/contacts/${id}`, 'GET', undefined, apolloKey('globex')))).toEqual([422, 'Oops! This contact does not exist in Apollo.'])
    expect(await said(api(`/opportunities/${apolloId('deal/hall')}`, 'GET', undefined, apolloKey('globex')))).toEqual([422, 'You are not authorized to view this page.'])
    expect(await said(api(`/opportunities/${apolloId('deal/none')}`))).toEqual([404, 'Not Found'])
  })
  it('counts the calls of a minute, and says when Apollo itself has too much to do', async () => {
    await does('plan', { plan: 'free' })
    const all = await Promise.all(Array.from({ length: 60 }, () => api('/contact_stages')))
    const refused = all.filter(({ status }) => status === 429)
    expect(refused.length).toBe(10)
    expect([refused[0]!.body.error_details.code, Number(refused[0]!.headers.get('retry-after')) > 0]).toEqual(['USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED', true])
    // each address of the interface has its own
    expect((await api('/account_stages')).status).toBe(200)
    await does('crowded', { calls: 1 })
    const crowded = await api('/account_stages')
    expect([crowded.status, crowded.body.error_details.code, crowded.headers.get('retry-after')]).toEqual([429, 'USAGE.RATE_LIMIT.PLATFORM_RATE_LIMIT', null])
    expect((await api('/account_stages')).status).toBe(200)
  })
})

describe('people and companies that Apollo knows', () => {
  it('finds people for nothing, and hides their names and mails', async () => {
    const { body } = await asks('/mixed_people/api_search', { q_organization_domains_list: ['northwind.test'], person_seniorities: ['head', 'c_suite'] })
    expect([body.total_entries, body.people.map((one: any) => [one.id, one.first_name, one.last_name_obfuscated, one.has_email, one.last_name, one.email])]).toEqual([2, [[OTTO, 'Otto', 'Ou***e', true, undefined, undefined], [NELE, 'Nele', 'No***n', false, undefined, undefined]]])
    expect(state().paid).toEqual([])
    expect((await said(asks('/mixed_people/api_search', { person_seniorities: ['boss'] })))[0]).toBe(422)
    expect((await said(asks('/mixed_people/api_search', { title: 'Buyer' })))[0]).toBe(422)
    expect(await said(asks('/mixed_people/api_search', { per_page: '101' }))).toEqual([422, 'Per page not supported'])
    expect((await said(asks('/mixed_people/api_search', { page: '501', per_page: '100' })))[1]).toStartWith('Invalid parameter passed in.')
  })
  it('takes a credit for a person that it finds, each time, and none for somebody whom it does not know', async () => {
    expect((await asks('/people/match', { id: OTTO })).body.person).toMatchObject({ name: 'Otto Outside', email_status: 'verified', organization: { estimated_num_employees: 420 }, contact_id: contact('Otto Outside').id })
    expect((await asks('/people/match', { email: 'nobody@nowhere.test' })).body.person).toBeNull()
    // two people have this name
    expect((await asks('/people/match', { name: 'Kim Kunde' })).body.person).toBeNull()
    expect((await asks('/people/match', { name: 'Kim Kunde', domain: 'https://www.kunde.test/' })).body.person.title).toBe('Buyer')
    await asks('/people/match', { id: OTTO })
    expect([state().paid, state().credits.used]).toEqual([['otto', 'kim', 'otto'], 2_503])
  })
  it('gives ten people for one question, keeps their places, and does nothing by half', async () => {
    const answer = (await post('/people/bulk_match', { details: [...mails(1, 8), { email: 'nobody@nowhere.test' }, { email: 'guest1@muster.test' }] })).body
    expect([answer.matches.length, answer.matches[8], answer.credits_consumed, answer.missing_records, state().paid.length]).toEqual([10, null, 8, 1, 8])
    expect(await said(post('/people/bulk_match', { details: mails(1, 11) }))).toEqual([400, 'RECORD_LIMIT_EXCEEDED'])
    expect(await said(post('/people/bulk_match', {}))).toEqual([400, 'INVALID_REQUEST'])
    await does('credits', { left: 4 })
    expect(await said(post('/people/bulk_match', { details: mails(20, 25) }))).toEqual([422, 'Insufficient credits. Please upgrade your plan.'])
    expect([state().credits.left, state().paid.length]).toEqual([4, 8])
    await does('half_an_answer', { people: 1 })
    expect((await post('/people/bulk_match', { details: mails(20, 22) })).body.matches.length).toBe(1)
  })
  it('looks for a phone a while, and gives it to who asks again with the number', async () => {
    expect(await said(asks('/people/match', { id: OTTO, reveal_phone_number: 'true' }))).toEqual([400, 'SEARCH.VALIDATION.WEBHOOK_URL_REQUIRED'])
    await does('phones_after', { seconds: 5 })
    const { request_id_str: request, phone_enrichment: enrichment } = (await asks('/people/match', { id: OTTO, reveal_phone_number: 'true', poll_only: 'true' })).body
    expect([enrichment.status, state().credits.used]).toEqual(['pending', 2_509])
    const pending = await api(`/webhook_result/${request}`)
    expect([pending.status, pending.body.error_details.code, pending.body.error_details.suggestions[0].retry_after_seconds]).toEqual([404, 'WEBHOOK_RESULT.NOT_FOUND.RESULT_PENDING', 5])
    later(5_000)
    expect((await api(`/webhook_result/${request}`)).body.webhook_result.people[0]).toMatchObject({ id: OTTO, phone_numbers: [{ sanitized_number: '+491700000004' }] })
    later(31 * 86_400_000)
    expect((await said(api(`/webhook_result/${request}`)))[0]).toBe(410)
    expect(await said(api('/webhook_result/x'))).toEqual([400, 'WEBHOOK_RESULT.VALIDATION.REQUEST_ID_INVALID'])
    // nobody knows a phone, so nothing is looked for and nothing more is taken
    expect((await asks('/people/match', { email: 'kunde@muster.test', reveal_phone_number: 'true', poll_only: 'true' })).body.phone_enrichment.status).toBe('skipped')
  })
  it('takes a credit for a page of companies and for a company', async () => {
    const { body } = await asks('/mixed_companies/search', { organization_num_employees_ranges: ['300,'], organization_locations: ['Germany'] })
    expect([body.organizations.map(({ name }: any) => name), body.pagination.total_entries]).toEqual([['Northwind Lamps', 'Muster Fairs'], 2])
    expect((await asks('/organizations/enrich', { domain: 'northwind.test' }, 'GET')).body.organization).toMatchObject({ estimated_num_employees: 420, city: 'Siegburg', account: { id: apolloId('fabrikam/account/northwind') } })
    expect((await asks('/organizations/enrich', { domain: 'nobody.test' }, 'GET')).body).toEqual({})
    expect(await said(asks('/organizations/enrich', {}, 'GET'))).toEqual([422, 'ORGANIZATION.VALIDATION.ORGANIZATION_IDENTIFIER_REQUIRED'])
    expect(state().credits.used).toBe(2_502)
    expect((await post('/usage_stats/credit_usage_stats')).body.credit_usage_stats.lead_credit).toEqual({ limit: 10_000, consumed: 2_502, left_over: 7_498 })
  })
})

describe('what the team has saved', () => {
  it('makes a contact as often as it is asked, and changes only what is given', async () => {
    const ada = { first_name: 'Ada', last_name: 'Sample', email: 'Ada@muster.test', label_names: ['Fair in Bonn', 'New'], mobile_phone: '+49 170 1' }
    const [one, two] = [(await post('/contacts', ada)).body.contact, (await post('/contacts', ada)).body.contact]
    expect(one.id).not.toBe(two.id)
    expect((await post('/contacts', { ...ada, title: 'Buyer', run_dedupe: true })).body.contact).toMatchObject({ id: one.id, title: 'Buyer' })
    await api(`/contacts/${one.id}`, 'PATCH', { title: '' })
    expect(state().contacts.find(({ id }: any) => id === one.id)).toMatchObject({ first: 'Ada', title: null, lists: ['Fair in Bonn', 'New'], stage: 'Cold' })
    expect(await said(post('/contacts', { ...ada, contact_stage_id: 'Cold' }))).toEqual([422, 'Parameters misconfigured. Cold is not a valid ID'])
    await does('contact_deleted', { contact: one.id })
    expect(await said(api(`/contacts/${one.id}`))).toEqual([422, 'This contact has been deleted.'])
    expect(await said(api(`/contacts/${one.id}`, 'PATCH', { title: 'x' }))).toEqual([422, 'Cannot update contact as it is deleted.'])
  })
  it('sorts by when something was made, and by nothing that it does not know', async () => {
    expect((await post('/contacts/search', { sort_by_field: 'contact_created_at', per_page: 2 })).body.contacts.map(({ name }: any) => name)).toEqual(['Nele Nordmann', "Una O'Neill"])
    expect(await said(post('/contacts/search', { sort_by_field: 'made' }))).toEqual([422, 'Invalid sort criteria'])
    expect((await post('/accounts/search', { q_organization_name: 'wind' })).body.accounts.map(({ domain }: any) => domain)).toEqual(['northwind.test'])
  })
  it('wants a name or a domain for an account, and a name for a deal', async () => {
    expect(await said(post('/accounts', { phone: '1' }))).toEqual([422, 'Please specify at least a name or domain.'])
    expect((await post('/accounts', { domain: 'muster.test' })).body.account).toMatchObject({ name: 'muster.test', organization_id: apolloId('organization/muster') })
    expect(await said(post('/opportunities', { amount: '10' }))).toEqual([422, 'Name is required'])
    // "Commas are not accepted and result in the deal amount being left blank."
    expect((await post('/opportunities', { name: 'With a comma', amount: '1,000' })).body.opportunity.amount).toBeNull()
    expect((await api(`/opportunities/${apolloId('deal/hall')}`, 'PATCH', { amount: '9300.50', closed_date: '2027-06-30' })).body.opportunity).toMatchObject({ amount: 9_300.5, closed_date: '2027-06-30T00:00:00.000+00:00', currency: { iso_code: 'EUR' } })
  })
  it('finds deals by their day, their state and their company', async () => {
    const names = async (fields: Record<string, string | string[]>) => (await asks('/opportunities/search', fields, 'GET')).body.opportunities.map(({ name }: any) => name)
    expect(await names({ opportunity_is_closed: 'false', 'opportunity_close_date_range[min]': '2027-01-01' })).toEqual(['Lamps for the hall'])
    expect(await names({ account_ids: [apolloId('fabrikam/account/northwind')], 'opportunity_amount_range[max]': '5000' })).toEqual(['Lamps for the office'])
    await does('deal_moved', { deal: apolloId('deal/hall'), stage: 'Closed Won' })
    expect(await names({ 'opportunity_updated_at[min]': '2027-03-31', sort_by_field: 'opportunity_updated_at' })).toEqual(['Lamps for the hall'])
  })
})

describe('sequences, tasks and calls', () => {
  const FAIR = apolloId('sequence/fair')
  const adds = (contacts: string[], more: Record<string, string> = {}) => asks(`/emailer_campaigns/${FAIR}/add_contact_ids`, { emailer_campaign_id: FAIR, send_email_from_email_account_id: apolloId('mailbox/mia'), contact_ids: contacts, ...more })
  it('adds who may be in it, and says of each other one why not', async () => {
    const [otto, nele, una, kim] = ['Otto Outside', 'Nele Nordmann', "Una O'Neill", 'Kim Kunde'].map((name) => state().contacts.filter((one: any) => `${one.first} ${one.last}` === name).at(-1).id)
    const { body } = await adds([otto, nele, una, kim, apolloId('nobody')])
    expect([body.contacts, body.skipped_contact_ids]).toEqual([[], { [otto]: 'contacts_finished_in_other_campaigns', [nele]: 'contacts_without_email', [una]: 'contacts_unsubscribed', [kim]: 'contacts_active_in_other_campaigns', [apolloId('nobody')]: 'contact_not_found' }])
    expect((await adds([otto], { sequence_finished_in_other_campaigns: 'true' })).body.contacts.map(({ id }: any) => id)).toEqual([otto])
    expect((await adds([otto])).body.skipped_contact_ids).toEqual({ [otto]: 'contacts_already_exists_in_current_campaign' })
    expect(await said(adds([otto], { send_email_from_email_account_id: apolloId('mailbox/old') }))).toEqual([422, 'These mailboxes are no longer active. old-sales@acme.test'])
    await asks('/emailer_campaigns/remove_or_stop_contact_ids', { emailer_campaign_ids: [FAIR], contact_ids: [otto], mode: 'stop' })
    expect(contact('Otto Outside').sequences.at(-1)).toEqual({ sequence: 'After the fair in Bonn', state: 'paused', from: 'member@acme.test' })
    await asks('/emailer_campaigns/remove_or_stop_contact_ids', { emailer_campaign_ids: [FAIR], contact_ids: [otto], mode: 'remove' })
    expect(contact('Otto Outside').sequences.length).toBe(1)
  })
  it('wants a person, a kind, a state and a day for a task', async () => {
    const task = { user_id: apolloId('user/mia'), contact_id: contact('Otto Outside').id, type: 'call', status: 'scheduled', due_at: '2027-04-02T08:00:00Z' }
    expect((await said(post('/tasks', { ...task, contact_id: undefined })))[1]).toBe('Missing required fields: contact_id')
    expect((await said(post('/tasks', { ...task, type: 'dance' })))[0]).toBe(422)
    const { body } = await post('/tasks', { ...task, title: 'Ask about the hall' })
    expect((await asks('/tasks/search', { sort_by_field: 'task_due_at' })).body.tasks.map(({ id }: any) => id)).toContain(body.task.id)
  })
  it('writes a call down, and finds it by its day', async () => {
    const { phone_call: made } = (await asks('/phone_calls', { logged: 'true', contact_id: contact('Otto Outside').id, to_number: '+4922410000004', status: 'completed', start_time: '2027-03-31T08:30:00Z', duration: '240', note: 'Wants a visit.' })).body
    expect((await asks('/phone_calls/search', { 'date_range[min]': '2027-03-31', 'date_range[max]': '2027-03-31' }, 'GET')).body.phone_calls).toEqual([expect.objectContaining({ id: made.id, note: 'Wants a visit.', end_time: '2027-03-31T08:34:00.000+00:00' })])
    expect((await said(asks('/phone_calls', { status: 'talked' })))[0]).toBe(422)
  })
})
