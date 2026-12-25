/** The client for the model, with answers that a service gives now and then. With whole commands: `command-line-documents.test.ts` of apps/agent-runtime. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import { openModel } from '../model.ts'
import { listen } from './runtime-double.ts'

let server: Server
let port: number
let waited: number[]
const answers: Array<(response: ServerResponse) => void | Promise<void>> = []
const seen: Array<{ url: string; headers: IncomingHttpHeaders; body: any }> = []
beforeAll(async () => {
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (part: Buffer) => (body += part.toString())).on('end', () => {
      seen.push({ url: request.url!, headers: request.headers, body: JSON.parse(body) })
      void answers.shift()!(response)
    })
  })
  port = await listen(server)
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})
beforeEach(() => {
  waited = []
  answers.length = seen.length = 0
})

const event = (chunk: unknown, end = '\n\n') => `data: ${JSON.stringify(chunk)}${end}`
const words = (content: string, finish_reason: string | null = null) => ({ model: 'm-2026', choices: [{ index: 0, delta: { content }, finish_reason }] })
const stream = (...parts: Array<string | Uint8Array>) => async (response: ServerResponse) => {
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
  for (const part of parts) await new Promise<void>((resolve) => response.write(part, () => resolve()))
  response.end()
}
const json = (status: number, body: unknown, headers = {}) => (response: ServerResponse) => void response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(typeof body === 'string' ? body : JSON.stringify(body))
const ask = (env: Record<string, string> = {}, key?: string) =>
  openModel({ words: [], options: { model: 'm', 'model-service': `http://127.0.0.1:${port}/v1`, ...(key ? { 'model-key': key } : {}) }, lists: {}, switches: new Set() }, { cwd: '.', env, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal }, async (ms) => void waited.push(ms))!
    .model.ask({ instructions: 'Read.', text: 'Größe ≤ 5 €', answer: { type: 'object' }, maxOutputTokens: 100 })
const good = stream(event(words('{"a":1}', 'stop')))

test('a stream in odd pieces: a letter that is cut, other ends of lines, comments, and the count of tokens at the end', async () => {
  const bytes = new TextEncoder().encode(event(words('{"a":"5 €'), '\r\n\r\n'))
  const cut = bytes.indexOf(0xe2) + 1
  answers.push(stream(': wait\n\n', bytes.slice(0, cut), bytes.slice(cut), event(words('"}', 'stop')), 'event: usage\n', event({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } }), 'data: [DONE]'))
  expect(await ask()).toEqual({ text: '{"a":"5 €"}', model: 'm-2026', usage: { input: 7, output: 3 } })
  expect(seen).toEqual([{ url: '/v1/chat/completions', headers: expect.not.objectContaining({ authorization: expect.anything() }), body: expect.objectContaining({ model: 'm', stream: true, max_completion_tokens: 100, messages: [{ role: 'system', content: 'Read.\n\nThe JSON Schema of your answer:\n{"type":"object"}' }, { role: 'user', content: 'Größe ≤ 5 €' }] }) }])
})

test('a service that does not stream, and one that ends a stream only with [DONE]', async () => {
  answers.push(json(200, { choices: [{ message: { content: '{"a":1}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 2 } }), stream(event(words('{"a":2}')), 'data: [DONE]\n\n'))
  expect(await ask()).toEqual({ text: '{"a":1}', model: 'm', usage: { input: 1, output: 2 } })
  expect((await ask()).text).toBe('{"a":2}')
})

test('an answer that was cut at the most tokens counts as none', async () => {
  answers.push(stream(event(words('{"a":', 'length'))))
  expect((await ask()).text).toBe('')
})

test('a stream that ends too early is asked for again, and so is a busy service, after the time that it names', async () => {
  answers.push(stream(event(words('{"a":'))), json(429, { error: { message: 'slow down' } }, { 'retry-after': '7' }), json(502, '<html>Bad gateway</html>'), good)
  expect((await ask()).text).toBe('{"a":1}')
  expect(waited).toEqual([2_000, 7_000, 30_000])
})

test('it gives up after four tries, and at once when the service asks for more than two minutes', async () => {
  answers.push(...Array.from({ length: 4 }, () => json(500, 'oops')))
  await expect(ask()).rejects.toMatchObject({ exit: 4, message: `127.0.0.1:${port} cannot answer now, with the status 500: the answer is no JSON` })
  expect(waited).toEqual([2_000, 10_000, 30_000])
  answers.push(json(429, { error: 'come back tomorrow' }, { 'retry-after': '86400' }))
  await expect(ask()).rejects.toMatchObject({ exit: 4, message: `127.0.0.1:${port} cannot answer now, with the status 429: come back tomorrow` })
  expect(seen).toHaveLength(5)
})

test('what is no service of models is said so, and no redirect takes the key along', async () => {
  answers.push(json(200, '<html>'), json(302, '', { location: 'http://127.0.0.1:1/' }))
  await expect(ask({ KEY: 'secret-word' }, 'KEY')).rejects.toMatchObject({ exit: 1, message: `127.0.0.1:${port} gives an answer that is none of a model: the answer is no JSON` })
  await expect(ask({ KEY: 'secret-word' }, 'KEY')).rejects.toMatchObject({ exit: 1, message: expect.stringContaining('answers with the status 302') })
  expect(seen).toHaveLength(2)
  await expect(async () => ask({ KEY: 'secret\nword' }, 'KEY')).toThrow('The variable KEY holds signs that no key has.')
})
