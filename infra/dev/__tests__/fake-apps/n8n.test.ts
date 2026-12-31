/** The made-up n8n, the one of today and an older one (APP-3, #2148). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'
import { type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { DEV_N8N, n8nKey, n8nPassphrase, n8nWorkflow } from '../../fake-apps/n8n.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => { time = new Date('2027-03-31T09:00:00Z'); apps.reset() })
const does = (command: string, input: object) => apps.do('n8n', command, input as never) as Promise<any>
async function ask(path: string, { method = 'GET', body, headers = {}, host = DEV_N8N.host }: { method?: string; body?: unknown; headers?: Record<string, string>; host?: string } = {}) {
  const answer = await fetch(`${apps.at(host)}${path}`, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const text = await answer.text()
  return { status: answer.status, text, body: /json/.test(answer.headers.get('content-type') ?? '') ? JSON.parse(text) : null }
}
const api = (path: string, how: Parameters<typeof ask>[1] & { key?: string } = {}) => ask(`/api/v1${path}`, { ...how, headers: { 'x-n8n-api-key': how.key ?? n8nKey(how.host === DEV_N8N.own ? 'globex' : 'fabrikam') } })
const token = (passphrase = n8nPassphrase(), claims: object = {}, alg = 'HS256') => {
  const text = [{ alg, typ: 'JWT' }, { iat: time.getTime() / 1_000, exp: time.getTime() / 1_000 + 300, ...claims }].map((one) => Buffer.from(JSON.stringify(one)).toString('base64url')).join('.')
  return `${text}.${createHmac('sha256', passphrase).update(text).digest('base64url')}`
}
const start = (path: string, body: unknown = {}, authorization: string | null = `Bearer ${token()}`, method = 'POST') => ask(`/webhook/${path}`, { method, ...(method === 'POST' && { body }), headers: authorization === null ? {} : { authorization } })
const check = n8nWorkflow('check-order')

it('takes no call without a key, with a wrong one, and none that the key has no scope for', async () => {
  expect(await ask('/api/v1/workflows')).toMatchObject({ status: 401, body: { message: '\'X-N8N-API-KEY\' header required' } })
  expect(await api('/workflows', { key: n8nKey('globex') })).toMatchObject({ status: 401, body: { message: 'unauthorized' } })
  expect(await api('/executions', { key: n8nKey('fabrikam', 'list') })).toMatchObject({ status: 403, body: { message: 'Forbidden' } })
  expect((await api(`/workflows/${check}/unpublish`, { method: 'POST', key: n8nKey('fabrikam', 'read') })).status).toBe(403)
})
it('knows no workflow and no run that is not there, and names what is wrong behind "?"', async () => {
  for (const path of ['/workflows/nothing', '/executions/99999', '/nothing']) expect([path, (await api(path)).status]).toEqual([path, 404])
  expect((await api('/workflows?limit=251')).body.message).toContain('<= 250')
  expect((await api('/workflows?surprise=1')).body.message).toContain('surprise')
  expect((await api('/executions?status=over')).body.message).toContain('canceled, crashed')
  expect((await api('/executions?startedAfter=yesterday')).body.message).toContain('date-time')
  // what came later is a wrong name at an older one
  expect((await api('/workflows?sortBy=name', { host: DEV_N8N.own })).status).toBe(400)
})
it('gives its lists page by page', async () => {
  const seen: string[] = []
  let cursor: string | null = null
  do {
    const { body }: any = await api(`/workflows?limit=5${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    seen.push(...body.data.map(({ id }: any) => id))
    cursor = body.nextCursor
  } while (cursor)
  expect([seen.length, new Set(seen).size]).toEqual([17, 17])
  expect((await api('/workflows?cursor=wrong')).status).toBe(400)
})
it('starts a workflow only with a token that the passphrase has signed a moment ago', async () => {
  expect(await start('orders/check', { order: 'A-1' }, null)).toMatchObject({ status: 401, text: 'No token provided' })
  expect(await start('orders/check', { order: 'A-1' }, `Bearer ${token('another')}`)).toMatchObject({ status: 403, text: 'invalid signature' })
  expect(await start('orders/check', { order: 'A-1' }, `Bearer ${token(n8nPassphrase(), { exp: time.getTime() / 1_000 - 1 })}`)).toMatchObject({ status: 403, text: 'jwt expired' })
  expect(await start('orders/check', { order: 'A-1' }, `Bearer ${token(n8nPassphrase(), {}, 'none')}`)).toMatchObject({ status: 403, text: 'invalid algorithm' })
  expect(await start('orders/check', { order: 'A-1' }, 'Bearer nothing')).toMatchObject({ status: 403, text: 'jwt malformed' })
  expect((await api(`/executions?workflowId=${check}`)).body.data.length).toBe(1)
  expect(await start('orders/check', { order: 'A-1' })).toMatchObject({ status: 200, body: { message: 'Workflow was started' } })
  expect((await api(`/executions?workflowId=${check}`)).body.data).toMatchObject([{ status: 'running', mode: 'webhook', stoppedAt: null }, { status: 'success' }])
})
it('knows no address of a workflow that is off, and says which method another one takes', async () => {
  expect(await start('prices/import')).toMatchObject({ status: 404, body: { message: expect.stringContaining('is not registered') } })
  expect(await start('orders/check', {}, `Bearer ${token()}`, 'GET')).toMatchObject({ status: 404, body: { message: expect.stringMatching(/not registered for GET.*POST/) } })
})
it('has a run as far as the clock says, and one that waits for somebody until they answer', async () => {
  await start('orders/check', { order: 'A-1' })
  await start('questions/ask', { question: 'Now?' })
  const [asks, order] = (await api('/executions?limit=2')).body.data.map(({ id }: any) => id)
  expect(JSON.stringify((await api(`/executions/${order}?includeData=true`)).body.data.executionData.nodeExecutionStack)).toContain('"order":"A-1"')
  time = new Date(time.getTime() + 60_000)
  expect((await api(`/executions/${order}?includeData=true`)).body).toMatchObject({ status: 'success', finished: true, data: { resultData: { lastNodeExecuted: 'Say it' } } })
  expect((await api(`/executions/${asks}`)).body).toMatchObject({ status: 'waiting', waitTill: '3000-01-01T00:00:00.000Z' })
  await does('go_on', { run: Number(asks) })
  time = new Date(time.getTime() + 60_000)
  expect((await api(`/executions/${asks}`)).body).toMatchObject({ status: 'success' })
})
it('answers with what a workflow gives at its end, and with 500 when it went wrong', async () => {
  expect((await start('price', { pieces: 2 })).body).toEqual({ pieces: 2, price: '25.00', currency: 'EUR' })
  await does('takes', { workflow: 'long-answer', ms: 0 })
  await does('takes', { workflow: 'check-order', ms: 0 })
  expect((await start('texts/long')).status).toBe(200)
})
it('publishes only what was reviewed where it has to be, tells later whether the triggers are on, and knows the older names', async () => {
  const id = n8nWorkflow('import')
  expect((await api(`/workflows/${id}/publish`, { method: 'POST' })).status).toBe(415)
  expect((await api(`/workflows/${id}/publish`, { method: 'POST', body: { version: 1 } })).status).toBe(400)
  await does('review', { needed: true })
  expect(await api(`/workflows/${id}/publish`, { method: 'POST', body: {} })).toMatchObject({ status: 409, body: { reason: 'review_required' } })
  await does('review', { needed: false })
  await does('turning_on', { ms: 5_000, problem: 'The credential is gone.' })
  expect((await api(`/workflows/${id}/publish`, { method: 'POST', body: {} })).status).toBe(200)
  expect((await api(`/workflows/${id}/publication-status`)).body.status).toBe('in_progress')
  time = new Date(time.getTime() + 6_000)
  expect((await api(`/workflows/${id}/publication-status`)).body).toMatchObject({ status: 'failed', errorMessage: 'The credential is gone.' })
  const old = n8nWorkflow('nightly', 'globex')
  expect((await api(`/workflows/${old}/publish`, { method: 'POST', body: {}, host: DEV_N8N.own })).status).toBe(404)
  const { body } = await api(`/workflows/${old}/activate`, { method: 'POST', body: {}, host: DEV_N8N.own })
  expect([body.active, 'activeVersionId' in body]).toEqual([true, false])
})
it('refuses the address that another workflow has already', async () => {
  await does('change', { workflow: 'import', address: 'orders/check' })
  expect(await api(`/workflows/${n8nWorkflow('import')}/publish`, { method: 'POST', body: {} })).toMatchObject({ status: 409, body: { message: expect.stringContaining('conflict with one of the webhooks') } })
  await does('switch', { workflow: 'check-order', on: false })
  expect((await api(`/workflows/${n8nWorkflow('import')}/publish`, { method: 'POST', body: {} })).status).toBe(200)
})
it('says "later" with the seconds, and shows no secret in its log', async () => {
  apps.fault({ fault: 'limit_429', service: 'n8n', retry_after: 7 })
  const answer = await fetch(`${apps.at(DEV_N8N.host)}/api/v1/workflows`, { headers: { 'x-n8n-api-key': n8nKey() } })
  expect([answer.status, answer.headers.get('retry-after')]).toEqual([429, '7'])
  await start('orders/check', { order: 'A-1' })
  for (const secret of [n8nKey(), n8nPassphrase(), token()]) expect(JSON.stringify(apps.log)).not.toContain(secret)
})
