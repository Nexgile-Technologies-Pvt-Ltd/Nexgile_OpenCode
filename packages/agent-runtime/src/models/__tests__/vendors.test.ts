/** Each kind of connection against a made-up server with the shape of its vendor: what goes well, and what goes wrong. */
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { ModelAnswer } from '../../contracts/index.ts'
import { MADE_UP_VERSION, startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { isClaudeKind, KINDS, makeClient, MARKER, modelAt, PRICES, REFUND_TOOL, request, settingsOf, type Kind } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

const answered = (answer: ModelAnswer): Extract<ModelAnswer, { kind: 'answer' }> => {
  if (answer.kind !== 'answer') throw new Error(`${answer.code}: ${answer.message}`)
  return answer
}
const failed = (answer: ModelAnswer): Extract<ModelAnswer, { kind: 'failed' }> => {
  if (answer.kind !== 'failed') throw new Error('it answered')
  return answer
}
const modelRequests = () => vendors.seen.filter(one => !one.path.startsWith('/token'))

describe.each([...KINDS])('%s', (kind: Kind) => {
  const make = (more: Record<string, unknown> = {}) => makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES, ...more } }))
  const version = kind.startsWith('bedrock') ? null : MADE_UP_VERSION

  test('an answer in pieces, with its numbers, its cost and the exact version', async () => {
    vendors.plan({ kind: 'text', text: ['Good ', 'morning, ', 'Zoë 👋'] })
    const { client } = make()
    const answer = answered(await client.call(request()))
    expect(answer.message.text).toBe('Good morning, Zoë 👋')
    expect(answer.message.toolCalls).toEqual([])
    expect(answer.ended).toBe('finished')
    expect(answer.model).toEqual({ connection: kind, model: modelAt(kind), version })
    expect(answer.usage).toEqual({ input: 600, output: 25, cacheRead: 400, cacheWrite: 0, estimated: false })
    // 600 × 3.00 + 400 × 0.30 + 25 × 15.00 = 2,295 millionths
    expect(answer.costUsd).toBe('0.002295')
    expect(answer.tries).toEqual([{ connection: kind, model: modelAt(kind), failure: null }])
    expect(JSON.parse(JSON.stringify(answer))).toEqual(answer)
  })

  test('the request says who asks, what was said, and how long the answer may be', async () => {
    const { client } = make()
    await client.call(request({ tools: [REFUND_TOOL] }))
    const [sent] = modelRequests()
    const body = JSON.stringify(sent!.body)
    expect(body).toContain('You answer in one sentence.')
    expect(body).toContain('Say hello.')
    expect(body).toContain('get-invoice')
    expect(body).toMatch(/"(max_tokens|max_completion_tokens|max_output_tokens|maxTokens|maxOutputTokens)":1000/)
    expect(body).not.toContain(MARKER)
    expect(sent!.path).not.toContain(MARKER)
    const { authorization = '' } = sent!.headers
    const isGoogle = authorization === 'Bearer made-up-google-token' && sent!.headers['x-goog-api-key'] === undefined
    const sentKey = {
      chat: authorization === `Bearer sk-${MARKER}-chat`,
      responses: authorization === `Bearer sk-${MARKER}-chat`,
      anthropic: sent!.headers['x-api-key'] === `sk-ant-${MARKER}-claude` && authorization === '',
      azure: sent!.headers['api-key'] === `${MARKER}-azure`,
      'azure-token': authorization === 'Bearer made-up-azure-token' && sent!.headers['api-key'] === undefined,
      'azure-chat': sent!.headers['api-key'] === `${MARKER}-azure` && authorization === '',
      'azure-claude': sent!.headers['api-key'] === `${MARKER}-azure` && sent!.headers['x-api-key'] === undefined,
      bedrock: authorization === `Bearer ${MARKER}-bedrock`,
      'bedrock-keys': authorization.startsWith(`AWS4-HMAC-SHA256 Credential=AKIA${MARKER}/`) && authorization.includes('/eu-central-1/bedrock/'),
      vertex: isGoogle,
      'vertex-claude': isGoogle && sent!.headers['x-api-key'] === undefined,
      'vertex-mistral': isGoogle,
      'vertex-llama': isGoogle,
    }[kind]
    expect(sentKey).toBe(true)
  })

  test('a model that thinks first has room for that beside its whole answer', async () => {
    const { client } = make({ thinking: 'medium', maxOutputTokens: 100_000 })
    await client.call(request())
    // Amazon's API says nothing of thinking for a model that it does not know
    expect(JSON.stringify(modelRequests()[0]!.body)).toContain(`${kind.startsWith('bedrock') ? '"maxTokens":1000' : '9192'}`)
    // Never more than the model can write, and never less than was asked for
    vendors.reset()
    await make({ thinking: 'high', maxOutputTokens: 2_000 }).client.call(request())
    await make({ thinking: 'high', maxOutputTokens: 500 }).client.call(request())
    const most = modelRequests().map(({ body }) => Number(/"(?:max_tokens|max_completion_tokens|max_output_tokens|maxTokens|maxOutputTokens)":(\d+)/.exec(JSON.stringify(body))![1]))
    expect(most).toEqual(kind.startsWith('bedrock') ? [1_000, 1_000] : isClaudeKind(kind) ? [2_000, 500] : [2_000, 1_000])
  })

  test('a request can say that its answer is needed at once: then the model does not think first, and has no more room than was asked for', async () => {
    const { client } = make({ thinking: 'medium', maxOutputTokens: 100_000 })
    await client.call(request({ thinks: false, maxOutputTokens: 32 }))
    await make({ thinking: 'off', maxOutputTokens: 100_000 }).client.call(request({ maxOutputTokens: 32 }))
    const [asked, never] = modelRequests().map(({ body }) => body)
    expect(asked).toEqual(never)
  })

  test('a call of a tool, and its result in the next request', async () => {
    vendors.plan({ kind: 'tool', name: 'get-invoice', input: '{"invoiceId":"INV-1"}' }, { kind: 'text', text: ['Done.'] })
    const { client } = make()
    const first = answered(await client.call(request({ tools: [REFUND_TOOL] })))
    expect(first.ended).toBe('tool_calls')
    expect(first.message.toolCalls).toHaveLength(1)
    const [call] = first.message.toolCalls
    expect(call).toMatchObject({ name: 'get-invoice', input: { invoiceId: 'INV-1' } })

    // As after a restart: what was kept is only JSON
    const kept = JSON.parse(JSON.stringify(first.message)) as typeof first.message
    const second = await client.call(
      request({ tools: [REFUND_TOOL], messages: [{ role: 'user', text: 'Say hello.' }, kept, { role: 'tool', callId: call!.callId, name: 'get-invoice', text: 'invoice INV-1: 80.00 EUR', isError: false }] }),
    )
    expect(answered(second).message.text).toBe('Done.')
    const body = JSON.stringify(modelRequests()[1]!.body)
    expect(body).toContain('INV-1: 80.00 EUR')
    expect(body).toContain('get-invoice')
    expect(body).not.toMatch(/"none"/i)

    // the last answer of a step: the tools are still there, and none may be called
    vendors.plan({ kind: 'text', text: ['Done.'] })
    await client.call(request({ mayCall: false, tools: [REFUND_TOOL], messages: [{ role: 'user', text: 'Say hello.' }, kept, { role: 'tool', callId: call!.callId, name: 'get-invoice', text: 'paid', isError: false }] }))
    const last = JSON.stringify(modelRequests()[2]!.body)
    expect(last).toContain('Reads one invoice.')
    expect(/"tool_?choice":(?:"none"|\{"type":"none"\})|"mode":"NONE"/i.test(last)).toBe(!kind.startsWith('bedrock'))
    // nobody says it of a request without tools: some vendors refuse that
    vendors.plan({ kind: 'text', text: ['Done.'] })
    await client.call(request({ mayCall: false }))
    expect(JSON.stringify(modelRequests()[3]!.body)).not.toMatch(/"none"/i)
  })

  test('an answer that is cut at its longest length says so', async () => {
    vendors.plan({ kind: 'text', ended: 'length' })
    expect(answered(await make().client.call(request())).ended).toBe('length')
  })

  test('401: the signs of the key that a vendor shows are not in the message either', async () => {
    const shown = ['chat', 'claude', 'azure', 'bedrock', 'secret=']
    vendors.plan({ kind: 'error', status: 401, code: 'invalid_api_key', message: `Your api key: ${shown.map(end => `****${end.slice(-4)}`).join(' or ')} is invalid, was it sk-MA***chat, ${MARKER.slice(0, 4)}…zure or ${MARKER.slice(0, 4)}...rock?` })
    const { message } = failed(await make().client.call(request()))
    const own = { chat: 'chat', responses: 'chat', anthropic: 'aude', azure: 'zure', 'azure-token': null, 'azure-chat': 'zure', 'azure-claude': 'zure', bedrock: 'rock', 'bedrock-keys': 'ret=', vertex: null, 'vertex-claude': null, 'vertex-mistral': null, 'vertex-llama': null }[kind]
    if (own === null) return
    expect(message).toContain('[secret]')
    expect(message.includes(`*${own}`)).toBe(kind === 'bedrock-keys')
  })

  test('401: no repeat, no reserve, a notice for the operator, and the key is not in the message', async () => {
    vendors.plan({ kind: 'error', status: 401, code: 'invalid_api_key', message: `Incorrect API key provided: sk-${MARKER}-chat sk-ant-${MARKER}-claude ${MARKER}-azure ${MARKER}-bedrock ${MARKER}/aws+secret= made-up-google-token made-up-azure-token` })
    const { client, notices } = make()
    const answer = failed(await client.call(request()))
    expect(answer.code).toBe('not_allowed')
    expect(answer.costUsd).toBe('0')
    expect(answer.usage).toBeNull()
    expect(answer.tries).toHaveLength(1)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ areaId: 'finance', code: 'not_allowed', about: { connection: kind, model: modelAt(kind) } })
    const own = { chat: `sk-${MARKER}-chat`, responses: `sk-${MARKER}-chat`, anthropic: `sk-ant-${MARKER}-claude`, azure: `${MARKER}-azure`, 'azure-token': 'made-up-azure-token', 'azure-chat': `${MARKER}-azure`, 'azure-claude': `${MARKER}-azure`, bedrock: `${MARKER}-bedrock`, 'bedrock-keys': `${MARKER}/aws+secret=`, vertex: 'made-up-google-token', 'vertex-claude': 'made-up-google-token', 'vertex-mistral': 'made-up-google-token', 'vertex-llama': 'made-up-google-token' }[kind]
    expect(answer.message).toContain('Incorrect API key provided')
    expect(JSON.stringify([answer, notices])).not.toContain(own)
  })

  describe('an error that repeats the question', () => {
    // The words say what an error could say: a token, a model that is gone, a filter
    const letter = 'I am Zoë "Zo" Example.\nMy token has expired, the model has been retired, and the content filter of my machine <M-20> is old. Refund INV-10420, please.'
    const asked = () => request({
      awaySince: new Date(Date.parse('2027-01-31T08:00:00.000Z')),
      messages: [
        { role: 'user', text: `<data-input>\n${JSON.stringify({ letter }, null, 2)}\n</data-input>` },
        { role: 'assistant', text: '', toolCalls: [{ callId: 'call_1', name: 'get-invoice', input: { invoiceId: 'INV-10420' } }], vendor: null },
        { role: 'tool', callId: 'call_1', name: 'get-invoice', text: 'invoice INV-10420 of Zoë Example, Lime Street 5 in Leipzig, 80.00 EUR', isError: false },
      ],
      tools: [REFUND_TOOL],
    })
    /** The request as this kind sends it. */
    const sent = async (): Promise<string> => {
      vendors.reset()
      await make().client.call(asked())
      return JSON.stringify(modelRequests()[0]!.body)
    }
    const OF_THE_QUESTION = /Zo[eë\\&]|Example|expired|retired|10420|Lime|Leipzig|M-20/
    const HTML: Record<string, string> = { '"': '&quot;', '<': '&lt;', '>': '&gt;', 'ë': '&#235;' }
    const ways: Array<[string, (body: string) => string]> = [
      ['as it was sent', body => body],
      ['as JSON in JSON', body => JSON.stringify([{ type: 'missing', input: body }])],
      ['with every sign that is not English as a number', body => body.replaceAll('ë', '\\u00eb')],
      ['as a page', body => `<p>${body.replaceAll(/["<>ë]/g, sign => HTML[sign]!)}</p>`],
      ['a piece from its middle', body => body.slice(body.indexOf('I am Zo') + 5, body.indexOf('has been retired') + 11)],
      ['the end of a result', () => 'the text is "Lime Street 5 in Leipzig, 80.00'],
      ['one number', () => 'Unknown item inv-10420!'],
    ]

    test.each(ways)('%s: the operators read what happened and nothing of the question, and the record has it whole', async (_, write) => {
      const words = write(await sent())
      for (const [status, code, says] of [[401, 'not_allowed', 'The key or the role'], [404, 'bad_request', null], [500, 'server_error', 'has not answered since']] as const) {
        vendors.reset()
        const plan = { kind: 'error', status, message: `Cannot read it: ${words}` } as const
        vendors.plan(plan, plan, plan)
        const { client, notices } = make()
        const answer = failed(await client.call(asked()))
        expect([status, answer.code]).toEqual([status, code])
        expect(answer.message).toContain('Cannot read it: ')
        expect(notices.map(({ message }) => message)).toEqual(says === null ? [] : [expect.stringContaining(kind === 'azure-token' && status === 401 ? 'does not take the sign-in of the identity' : says)])
        for (const { message } of notices) {
          expect(message).toContain('Its answer repeats a part of the question, so it is not shown here.')
          expect(message).not.toMatch(OF_THE_QUESTION)
        }
      }
    })

    test('the vendor says itself that the model is gone: that counts, beside the question', async () => {
      const body = await sent()
      vendors.reset()
      vendors.plan({ kind: 'error', status: 404, message: `model_not_found for ${body}` })
      const { client, notices } = make()
      expect(failed(await client.call(asked())).code).toBe('model_gone')
      expect(notices).toHaveLength(1)
      expect(JSON.stringify(notices)).not.toMatch(OF_THE_QUESTION)
    })

    test('words of the vendor that only sound like the letter stay for the operators', async () => {
      const said = 'Your token has no access to this model. Your credit balance is too low.'
      vendors.plan({ kind: 'error', status: 403, message: said })
      const { client, notices } = make()
      expect(failed(await client.call(asked())).code).toBe('not_allowed')
      expect(notices[0]!.message).toContain(said)
    })
  })

  test('429: waits as long as the vendor asks, and then the answer comes', async () => {
    vendors.plan({ kind: 'error', status: 429, code: 'rate_limit_error', headers: { 'retry-after': '7' } })
    const { client, clock } = make()
    const answer = answered(await client.call(request()))
    expect(answer.tries.map(one => one.failure)).toEqual(['rate_limited', null])
    // Pi does not hand on the headers of an error from Bedrock
    expect(clock.waits).toEqual([kind.startsWith('bedrock') ? 1_000 : 7_000])
  })

  test('429 three times: the caller hears it, with the time that the vendor asks for', async () => {
    const plan = { kind: 'error', status: 429, headers: { 'retry-after': '3' } } as const
    vendors.plan(plan, plan, plan)
    const answer = failed(await make().client.call(request()))
    expect(answer.code).toBe('rate_limited')
    expect(answer.retryAfterMs).toBe(kind.startsWith('bedrock') ? null : 3_000)
    expect(answer.costUsd).toBe('0')
    expect(modelRequests()).toHaveLength(3)
  })

  test('500, then 503, then an answer', async () => {
    vendors.plan({ kind: 'error', status: 500 }, { kind: 'error', status: 503 })
    const { client, clock } = make()
    const answer = answered(await client.call(request()))
    expect(answer.tries.map(one => one.failure)).toEqual(['server_error', 'server_error', null])
    expect(clock.waits).toEqual([1_000, 4_000])
  })

  test('a stream that breaks: no repeat, and the most that it can have cost', async () => {
    vendors.plan({ kind: 'broken' })
    const { client } = make()
    const answer = failed(await client.call(request()))
    expect(answer.code).toBe('broken_answer')
    expect(answer.usage).toMatchObject({ output: 1_000, estimated: true })
    expect(Number(answer.costUsd)).toBeGreaterThanOrEqual(0.015)
    expect(modelRequests()).toHaveLength(1)
  })

  test('the connection closes without an answer: repeated', async () => {
    vendors.plan({ kind: 'hang_up' })
    const answer = answered(await make().client.call(request()))
    expect(answer.tries.map(one => one.failure)).toEqual(['no_connection', null])
  })

  test('the filter of the vendor', async () => {
    vendors.plan({ kind: 'filtered' })
    const answer = failed(await make().client.call(request()))
    expect(answer.code).toBe('filtered')
    expect(modelRequests()).toHaveLength(1)
  })

  test('a model that the vendor took away', async () => {
    const noDeployment = { status: 404, code: 'DeploymentNotFound', message: 'The API deployment for this resource does not exist.' }
    const notAtGoogle = { status: 404, code: 'NOT_FOUND', message: 'Publisher Model `projects/p/locations/l/publishers/google/models/made-up-1` was not found.' }
    const said = {
      chat: { status: 404, code: 'model_not_found', message: 'The model `made-up-1` does not exist or you do not have access to it.' },
      responses: { status: 404, code: 'model_not_found', message: 'The model `made-up-1` does not exist or you do not have access to it.' },
      anthropic: { status: 404, code: 'not_found_error', message: 'model: made-up-1' },
      azure: noDeployment,
      'azure-token': noDeployment,
      'azure-chat': noDeployment,
      'azure-claude': noDeployment,
      bedrock: { status: 404, code: 'ResourceNotFoundException', message: 'This model version has reached the end of its life.' },
      'bedrock-keys': { status: 400, code: 'ValidationException', message: 'The provided model identifier is invalid.' },
      vertex: notAtGoogle,
      'vertex-claude': notAtGoogle,
      'vertex-mistral': notAtGoogle,
      'vertex-llama': notAtGoogle,
    }[kind]
    vendors.plan({ kind: 'error', ...said }, { kind: 'error', ...said })
    const { client, notices } = make()
    const answer = failed(await client.call(request()))
    expect(answer.code).toBe('model_gone')
    expect(answer.message).toContain(kind.startsWith('azure') ? `no deployment with the name "made-up-1"` : kind.startsWith('vertex') ? 'enable it in the Model Garden' : 'Choose another model in the settings')
    expect(answer.tries).toHaveLength(1)
    await client.call(request())
    // The operator hears it once and not with every call
    expect(notices.map(one => one.code)).toEqual(['model_gone'])
  })

  test('an answer without numbers counts as the most that is possible', async () => {
    vendors.plan({ kind: 'text', usage: null })
    const { client } = make()
    const highest = await client.highestCost(request())
    const answer = answered(await client.call(request()))
    expect(answer.usage).toMatchObject({ output: 1_000, cacheRead: 0, estimated: true })
    expect(answer.usage.input).toBeGreaterThan(1_000)
    expect(highest.kind === 'cost' && Number(highest.usd) >= Number(answer.costUsd)).toBe(true)
  })

  test('a name with a slash, a colon and a dot arrives as it is', async () => {
    const name = 'maker/made-up.v2:1'
    const { client } = make({ model: name })
    const answer = answered(await client.call(request()))
    expect(answer.model.model).toBe(name)
    const [sent] = modelRequests()
    if (kind.startsWith('bedrock')) expect(decodeURIComponent(sent!.path)).toBe(`/model/${name}/converse-stream`)
    else if (kind.startsWith('vertex')) {
      // a maker that nobody knows here is asked in the form that most have
      expect([sent!.path, sent!.body.model]).toEqual(['/v1/projects/made-up-project/locations/europe-west4/endpoints/openapi/chat/completions', name])
    }
    else expect(sent!.body.model).toBe(name)
  })

  test('a cancel ends the call at the vendor', async () => {
    vendors.plan({ kind: 'text', text: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], pauseMs: 200 })
    const { client } = make()
    const stop = new AbortController()
    const started = Date.now()
    const call = client.call(request(), stop.signal)
    setTimeout(() => stop.abort(new Error('the run was canceled')), 150)
    expect(await call.catch((error: Error) => error.message)).toBe('the run was canceled')
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})

// The AWS SDK reads frames whose length stands before them, and sends by itself
describe.each(KINDS.filter(kind => !kind.startsWith('bedrock')))('%s, when its answer is wrong', (kind: Kind) => {
  const make = () => makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES } }))

  test('an answer without an end is not read into the memory', async () => {
    vendors.plan({ kind: 'endless' })
    const { client } = make()
    const answer = failed(await client.call(request()))
    expect(answer.code).toBe('broken_answer')
    expect(answer.message).toContain('more than 11 MB')
    // Some of it waits in between
    expect(vendors.endlessBytes).toBeLessThan(40_000_000)
  })

  test('a piece that cannot be read is not written to the log with its words', async () => {
    const spies = (['error', 'warn', 'log', 'info', 'debug'] as const).map(name => spyOn(console, name).mockImplementation(() => {}))
    try {
      vendors.plan({ kind: 'no_json', text: 'Ada Example has no card' })
      const { client } = make()
      expect(failed(await client.call(request())).code).toBe('broken_answer')
      expect(JSON.stringify(spies.flatMap(spy => spy.mock.calls))).not.toContain('Ada')
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })
})
