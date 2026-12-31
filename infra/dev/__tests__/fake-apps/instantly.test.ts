/** The made-up Instantly (APP-2, #2147). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/instantly.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { instantlyId, instantlyKey } from '../../fake-apps/instantly.ts'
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

const does = (command: string, input: object = {}) => apps.do('instantly', command, input) as Promise<any>
const state = () => (apps.state('instantly') as any)[0]
const api = (path: string, method = 'GET', body?: unknown, key: string | null = instantlyKey()) => ask(`${apps.at('api.instantly.ai')}/api/v2${path}`, method, body, key === null ? {} : { authorization: `Bearer ${key}` })
const post = (path: string, body: unknown = {}, key?: string) => api(path, 'POST', body, key)
const said = async (answer: ReturnType<typeof ask>) => { const { status, body } = await answer; return [status, body.code ?? body.message] }
const [FAIR, SPRING, WINTER] = ['fair', 'spring', 'winter'].map((key) => instantlyId(`fabrikam/campaign/${key}`)) as [string, string, string]
const OTTO = instantlyId('fabrikam/lead/fair/otto')
const asked = instantlyId('fabrikam/mail/otto/asks')
const times = { schedules: [{ name: 'Times', timing: { from: '09:00', to: '17:00' }, days: { 1: true }, timezone: 'Arctic/Longyearbyen' }] }
const campaign = { name: 'New', campaign_schedule: times, sequences: [{ steps: [{ type: 'email', delay: 0, variants: [{ subject: 'A', body: 'B' }] }] }], email_list: ['mia@fabrikam-lamps.test'] }

describe('who may ask', () => {
  it('takes a key of its own as a bearer token, and no other', async () => {
    expect((await api('/workspaces/current')).body).toMatchObject({ name: 'Fabrikam Lamps' })
    expect((await api('/workspaces/current', 'GET', undefined, null)).status).toBe(401)
    expect((await api('/workspaces/current', 'GET', undefined, 'other')).status).toBe(401)
  })
  it('holds a key to its scopes', async () => {
    const { key } = await does('make_key', { scopes: ['campaigns:read'] })
    expect((await api('/campaigns', 'GET', undefined, key)).status).toBe(200)
    for (const [path, method] of [['/emails', 'GET'], [`/campaigns/${FAIR}/pause`, 'POST'], ['/workspaces/current', 'GET']] as const) expect((await api(path, method, method === 'POST' ? {} : undefined, key)).status).toBe(403)
    const { key: all } = await does('make_key', { scopes: ['campaigns:all'] })
    expect((await post(`/campaigns/${FAIR}/pause`, {}, all)).status).toBe(200)
  })
  it('answers a workspace without a paid plan with 402', async () => {
    await does('plan', { is_paid: false })
    expect((await api('/campaigns')).status).toBe(402)
  })
  it('shows another workspace nothing of this one', async () => {
    const theirs = instantlyKey('globex')
    expect((await api('/campaigns', 'GET', undefined, theirs)).body.items.map((one: any) => one.name)).toEqual(['Globex shops'])
    for (const path of [`/campaigns/${FAIR}`, `/leads/${OTTO}`, `/emails/${asked}`]) expect((await api(path, 'GET', undefined, theirs)).status).toBe(404)
  })
})

describe('what is wrong in a question', () => {
  it('a field that does not exist, a value that cannot be, a number that is none', async () => {
    for (const answer of [post('/campaigns', { ...campaign, subject: 'x' }), post('/campaigns', { ...campaign, name: undefined }), api('/campaigns?colour=red'), api('/campaigns/12'), api('/accounts?status=9'), api('/leads/12', 'PATCH', { first_name: 'x' })]) expect(await said(answer)).toEqual([400, 'FST_ERR_VALIDATION'])
  })
  it('a time zone that its list does not have', async () => {
    const at = (timezone: string) => ({ ...campaign, campaign_schedule: { schedules: [{ ...times.schedules[0], timezone }] } })
    expect(await said(post('/campaigns', at('Europe/Berlin')))).toEqual([400, 'FST_ERR_VALIDATION'])
    expect((await post('/campaigns', at('Arctic/Longyearbyen'))).status).toBe(200)
  })
  it('more than a hundred on a page', async () => {
    expect((await said(api('/campaigns?limit=101')))[0]).toBe(400)
    expect((await said(post('/leads/list', { limit: 101 })))[0]).toBe(400)
  })
})

describe('campaigns', () => {
  it('begin as a draft, start, pause and go', async () => {
    const { body: made } = await post('/campaigns', campaign)
    expect(made).toMatchObject({ name: 'New', status: 0 })
    expect((await post(`/campaigns/${made.id}/activate`)).body.status).toBe(1)
    expect((await post(`/campaigns/${made.id}/pause`)).body.status).toBe(2)
    expect((await api(`/campaigns/${made.id}`, 'DELETE')).status).toBe(200)
    expect((await api(`/campaigns/${made.id}`)).status).toBe(404)
  })
  it('write again to those who had everything when a mail comes to them, unless somebody says no', async () => {
    const { body: { created_leads: [{ id }] } } = await post('/leads/add', { campaign_id: WINTER, leads: [{ email: 'new@many-people.test' }] })
    const state_of = () => state().leads.find((one: any) => one.id === id).status
    await post(`/campaigns/${WINTER}/activate`)
    await does('let_it_send', { campaign: 'Winter fair' })
    await does('let_it_send', { campaign: 'Winter fair' })
    expect(state_of()).toBe(3)
    const [step] = campaign.sequences[0]!.steps
    await api(`/campaigns/${WINTER}`, 'PATCH', { sequences: [{ steps: [step, step] }], skip_lead_reactivation: true })
    expect(state_of()).toBe(3)
    await api(`/campaigns/${WINTER}`, 'PATCH', { sequences: [{ steps: [step, step, step] }] })
    expect(state_of()).toBe(1)
  })
  it('count the last day of a range not, because it ends with its first moment', async () => {
    const day = (days: number) => new Date(START.getTime() - days * 86_400_000).toISOString().slice(0, 10)
    const sent = async (from: string, to: string) => (await api(`/campaigns/analytics?id=${FAIR}&start_date=${from}&end_date=${to}`)).body[0].emails_sent_count
    expect([await sent(day(28), day(28)), await sent(day(28), day(27))]).toEqual([0, 60])
  })
})

describe('people', () => {
  it('more than a thousand at once are refused, and a campaign and a list at once too', async () => {
    const leads = Array.from({ length: 1_001 }, (_, index) => ({ email: `n${index}@many-people.test` }))
    expect((await post('/leads/add', { campaign_id: WINTER, leads })).status).toBe(400)
    expect((await post('/leads/add', { campaign_id: WINTER, list_id: instantlyId('fabrikam/list/visitors'), leads: leads.slice(0, 1) })).status).toBe(400)
  })
  it('who is there already, is blocked or has no right address is counted and not named', async () => {
    const { status, body } = await post('/leads/add', { campaign_id: FAIR, leads: [{ email: 'otto@northwind.test' }, { email: 'x@muster.test' }, { email: 'nothing' }, { email: 'new@many-people.test' }] })
    expect([status, body.leads_uploaded, body.duplicated_leads, body.in_blocklist, body.invalid_email_count]).toEqual([200, 1, 1, 1, 1])
    expect(body.created_leads.map(({ index, email }: any) => [index, email])).toEqual([[3, 'new@many-people.test']])
  })
  it('the same key makes nobody twice, and names those who are there already', async () => {
    const body = { campaign_id: WINTER, idempotency_key: 'one', leads: [{ email: 'a@many-people.test' }, { email: 'b@many-people.test' }] }
    const [first, second] = [await post('/leads/add', body), await post('/leads/add', body)]
    expect(second.body.created_leads.map((one: any) => one.id)).toEqual(first.body.created_leads.map((one: any) => one.id))
    expect(state().leads.filter((one: any) => one.campaign === 'Winter fair')).toHaveLength(2)
  })
  it('how it goes with somebody is written down a moment later, and only where it was said', async () => {
    expect((await post('/leads/update-interest-status', { lead_email: 'otto@northwind.test', interest_value: 2, campaign_id: SPRING })).status).toBe(202)
    await Bun.sleep(20)
    expect(state().leads.filter((one: any) => one.email === 'otto@northwind.test').map((one: any) => [one.campaign, one.interest]).sort()).toEqual([['After the fair in Bonn', 1], ['Spring offers for lamps', 2]])
  })
})

describe('mails', () => {
  it('come at most 20 times in a minute, with the time to wait', async () => {
    const all = []
    for (let count = 0; count < 21; count++) all.push(await api('/emails?limit=1'))
    expect(all.map(({ status }) => status)).toEqual([...Array<number>(20).fill(200), 429])
    expect(Number(all[20]!.headers.get('retry-after'))).toBeGreaterThan(0)
    // the others go on
    expect((await api('/campaigns')).status).toBe(200)
    later(61_000)
    expect((await api('/emails?limit=1')).status).toBe(200)
  })
  it('an answer goes to whoever wrote, from the mailbox that is named', async () => {
    const { status, body } = await post('/emails/reply', { eaccount: 'mia@fabrikam-lamps.test', reply_to_uuid: asked, subject: 'Re: x', body: { text: 'Yes' } })
    expect([status, body.to_address_email_list, body.ue_type]).toEqual([200, 'otto@northwind.test', 3])
    expect((await post('/emails/reply', { eaccount: 'nobody@fabrikam-lamps.test', reply_to_uuid: asked, subject: 'Re: x', body: { text: 'Yes' } })).status).toBe(400)
  })
  it('one of which nobody knows whether it went out is refused with a code of its own', async () => {
    const before = state().mails.length
    for (const was_sent of [true, false]) {
      await does('no_outcome', { was_sent })
      const { status, body } = await post('/emails/reply', { eaccount: 'mia@fabrikam-lamps.test', reply_to_uuid: asked, subject: 'Re: x', body: { text: 'Yes' } })
      expect([status, body.code, typeof body.email_id]).toEqual([400, 'send_outcome_unknown', 'string'])
    }
    expect(state().mails).toHaveLength(before + 1)
  })
})

describe('the rest', () => {
  it('a hundred requests in a second, and the next one is refused without a time', async () => {
    const all = await Promise.all(Array.from({ length: 101 }, () => api('/lead-lists')))
    const refused = all.filter(({ status }) => status === 429)
    expect([refused.length, refused[0]?.headers.get('retry-after')]).toEqual([1, null])
  })
  it('an address that nobody has had checked is not there, and a check costs one credit', async () => {
    expect((await api('/email-verification/pia@example.test')).status).toBe(404)
    const { credits } = state()
    expect((await post('/email-verification', { email: 'pia@example.test' })).body).toMatchObject({ credits_used: 1 })
    expect((await api('/email-verification/pia@example.test')).body.verification_status).toMatch(/verified|invalid/)
    expect(state().credits).toBe(credits - 1)
  })
})
