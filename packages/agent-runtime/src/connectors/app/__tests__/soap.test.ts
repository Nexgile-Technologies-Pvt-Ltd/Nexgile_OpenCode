/** A system that has some of its calls only in SOAP: the message, the token inside of it, the answer, and an error that means the same as one in JSON. */
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { type AppFunctions, NotDone } from '@nexgile/agent-connectors/run'
import { type AppDescription, AppDescriptionSchema } from '@nexgile/agent-connectors/schema'
import type { ToolOutcome } from '../../../contracts/index.ts'
import { ODD } from './odd-app.ts'
import { callOf, connectorTo } from './system.ts'

const text = { type: 'string' } as const
const both = (words: string) => ({ en: words, de: words })
const action = (title: string, more: object) => ({
  version: '1', title: both(title), words: { en: [], de: [] }, docs: 'https://docs.odd.example.test/api', right: 'records.read',
  input: { type: 'object', properties: { id: { ...text, title: 'Number' }, note: { ...text, title: 'Note' } } }, output: { type: 'object', properties: { ids: { type: 'array', items: text, title: 'Numbers' } } }, ...more,
})
const APP: AppDescription = AppDescriptionSchema.parse({
  ...ODD, fields_of: undefined, soap: { docs: 'https://docs.odd.example.test/soap', space: 'urn:odd', session: ['Session', 'id'] },
  sign_in: { program: { token_url: 'https://login.odd.example.test/token' } },
  actions: {
    'merge-records': action('Merge', { changes: true, undo: null, repeat: 'never', code: 'merge' }),
    'render-text': action('Render', { changes: false, code: 'render' }),
  },
})
const as = (value: unknown): Record<string, unknown> => value as Record<string, unknown>
const FUNCTIONS: AppFunctions = {
  odd: {
    async merge({ ask, input }) {
      const { value } = await ask({ method: 'POST', path: '/soap', as: 'soap', body: { merge: { note: '${input.note}', id: '${input.all}', left: '${input.gone}' } } }, { note: input.note!, all: [input.id!, 'r-2'], gone: null })
      const result = as(as(value).result)
      if (result.success !== 'true') throw new NotDone(`Odd Records says: ${String(as(result.errors).message)}`)
      return { ids: [result.id].flat() as string[] }
    },
    async render({ ask }) {
      await ask({ method: 'POST', path: '/soap', as: 'soap', body: { render: {} } })
      return { ids: [] }
    },
  },
}

const envelope = (inside: string) => `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="urn:odd" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${inside}</soapenv:Body></soapenv:Envelope>`
const fault = (code: string, words: string) => envelope(`<soapenv:Fault><faultcode>odd:${code}</faultcode><faultstring>${words}</faultstring></soapenv:Fault>`)
let got: Array<{ body: string; headers: Headers }> = []
let answers: Array<{ status?: number; body: string }> = []
let tokens = 0
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname.endsWith('/token')) return Response.json({ access_token: `token-&-${++tokens}`, token_type: 'Bearer', expires_in: 3600 })
    got.push({ body: await request.text(), headers: request.headers })
    const { status = 200, body } = answers.shift()!
    return new Response(body, { status, headers: { 'content-type': 'text/xml;charset=UTF-8' } })
  },
})
afterAll(() => server.stop(true))
beforeEach(() => { got = []; answers = []; tokens = 0 })
const connector = () => connectorTo({ odd: { settings: { app: 'odd', sign_in: { program: { client_id: 'c-1' } }, fields: { site: 'acme', mail: 'mia@acme.test' }, made_up: `http://127.0.0.1:${server.port}` }, secret: 's' } }, { apps: { odd: APP }, functions: FUNCTIONS, prepares: {}, fieldReaders: {} })
const done = (outcome: ToolOutcome) => (outcome.kind === 'done' ? outcome.output : outcome)
const merge = (input = {}) => connector().write(callOf('merge-records', { id: 'r-1', note: 'a < b & c', ...input }))

test('the token stands in the message and in no header, a list is the same element several times, and nothing of a value becomes a part of the message', async () => {
  answers = [{ body: envelope('<mergeResponse><result><id>r-9</id><success>true</success><errors xsi:nil="true"/></result></mergeResponse>') }]
  expect(done(await merge({ note: '</note><id>r-7</id>' }))).toEqual({ ids: ['r-9'] })
  expect(got).toHaveLength(1)
  expect(got[0]!.body).toContain('<soap:Header><Session xmlns="urn:odd"><id>token-&amp;-1</id></Session></soap:Header>')
  expect(got[0]!.body).toContain('<soap:Body><merge xmlns="urn:odd"><note>&lt;/note&gt;&lt;id&gt;r-7&lt;/id&gt;</note><id>r-1</id><id>r-2</id></merge></soap:Body>')
  expect(got[0]!.headers.get('authorization')).toBeNull()
  expect([got[0]!.headers.get('content-type'), got[0]!.headers.get('soapaction')]).toEqual(['text/xml; charset=utf-8', '""'])
})

test('an error of SOAP has the meaning that the code has everywhere in this system, and the words of the system stand beside it', async () => {
  answers = [{ status: 500, body: fault('LOCKED', 'Somebody else works on it') }]
  expect(await merge()).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('Somebody else works on it') })
  answers = [{ status: 500, body: fault('SPENT', 'No calls left') }]
  expect(await merge()).toMatchObject({ kind: 'refused', code: 'day_used_up' })
  answers = [{ status: 500, body: fault('NEW_ONE', 'token-&amp;-3 is no good') }]
  // with an unknown one nobody knows whether something was done
  const other = await merge()
  expect(other).toMatchObject({ kind: 'not_known', code: 'server_error' })
  expect(JSON.stringify(other)).not.toContain('token-&-3')
})

test('a token that is over is renewed, and the message goes once more with the new one', async () => {
  const wrong = { ...APP, refusals: { ...APP.refusals!, codes: { ...APP.refusals!.codes, INVALID_SESSION: 'sign_in_needed' as const } } }
  answers = [{ status: 500, body: fault('INVALID_SESSION', 'Session is over') }, { body: envelope('<mergeResponse><result><id>r-9</id><success>true</success></result></mergeResponse>') }]
  const again = connectorTo({ odd: { settings: { app: 'odd', sign_in: { program: { client_id: 'c-1' } }, fields: { site: 'acme', mail: 'mia@acme.test' }, made_up: `http://127.0.0.1:${server.port}` }, secret: 's' } }, { apps: { odd: wrong }, functions: FUNCTIONS, prepares: {}, fieldReaders: {} })
  expect(done(await again.write(callOf('merge-records', { id: 'r-1' })))).toEqual({ ids: ['r-9'] })
  expect(got.map(({ body }) => /<id>(token[^<]*)/.exec(body)?.[1])).toEqual(['token-&amp;-1', 'token-&amp;-2'])
})

test('a no inside of a good answer is one, and an answer that is no message, or that is lost, says nothing about what was done', async () => {
  answers = [{ body: envelope('<mergeResponse><result><success>false</success><errors><message>They are of two companies.</message></errors></result></mergeResponse>') }]
  expect(await merge()).toMatchObject({ kind: 'refused', message: expect.stringContaining('They are of two companies.') })
  answers = [{ body: '<html><body>Sign in</body></html>' }]
  expect((await merge()).kind).toBe('not_known')
  // a sign that XML cannot hold is told before anything leaves
  got = []
  expect(await merge({ note: 'a\u0007b' })).toMatchObject({ code: 'bad_input' })
  expect(got).toEqual([])
})

test('a read asks with a message too, and it is asked again when no answer comes', async () => {
  answers = [{ status: 503, body: '' }, { body: envelope('<renderResponse><result/></renderResponse>') }]
  expect(done(await connector().read(callOf('render-text')))).toEqual({ ids: [] })
  expect(got).toHaveLength(2)
})

test('a description says how its messages look, and a message names one call', () => {
  const problems = (change: (app: any) => void) => {
    const app = structuredClone(APP) as any
    change(app)
    return AppDescriptionSchema.safeParse(app).error?.issues.map(({ message }) => message) ?? []
  }
  const request = { method: 'POST', path: '/soap', as: 'soap', body: { render: {} } }
  expect(problems((app) => { delete app.actions['render-text'].code; app.actions['render-text'].request = request })).toEqual([])
  expect(problems((app) => { delete app.actions['render-text'].code; app.actions['render-text'].request = request; delete app.soap })).toEqual([expect.stringContaining('"soap"')])
  for (const wrong of [{ ...request, method: 'PUT' }, { ...request, body: 'x' }, { ...request, body: { a: 1, b: 2 } }, { ...request, body: ['a'] }]) expect(problems((app) => { delete app.actions['merge-records'].code; app.actions['merge-records'].request = wrong })).toEqual([expect.stringContaining('names one call')])
})
