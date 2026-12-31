/**
 * Tries the example that stands in front of a model (`sdks/clients/typescript/examples/in-front-of-a-model.mjs`). The program that asks is the library `openai`
 * as somebody has it who knows nothing of us: only its address is another one. The model is made up and keeps what it was sent.
 */
import { spawn } from 'node:child_process'
import { createServer, type IncomingMessage, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import OpenAI from 'openai'
import { CLIENTS } from './hands.ts'
import { type Fault, startLine } from './line.ts'
import type { ClientsWorld } from './world.ts'

type Messages = OpenAI.Chat.ChatCompletionMessageParam[]
const TOOLS: OpenAI.Chat.ChatCompletionTool[] = [{ type: 'function', function: { name: 'pay', parameters: { type: 'object', properties: { to: { type: 'string' }, amount: { type: 'number' } } } } }]
const SAID = 'I am sorry, but my name is Kim Schneider, and my card is 4111 1111 1111 1111.'
/** The number comes back as the systems write it, without its spaces. */
const AGAIN = SAID.replace(/(?<=\d) (?=\d)/g, '')
const HIDDEN = /Kim|Schneider|4111/

/** A made-up model. It says again what the user has said, in pieces of three characters, or calls the tool with the amount that it finds. */
function startModel() {
  const got: Array<{ body: any; key: string | undefined; isCut: boolean }> = []
  const server = createServer(async (asked, answer) => {
    const all: Buffer[] = []
    for await (const piece of asked) all.push(piece as Buffer)
    const body = JSON.parse(Buffer.concat(all).toString('utf8'))
    const one = { body, key: asked.headers.authorization, isCut: false }
    got.push(one)
    answer.on('close', () => void (one.isCut = !answer.writableEnded))
    if (one.key !== 'Bearer key-of-the-model') return void answer.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'No such key.', type: 'invalid_request_error', code: 'invalid_api_key' } }))
    const text = String(body.messages.findLast(({ role }: { role: string }) => role === 'user').content)
    const amount = /pay (\d+)/i.exec(text)?.[1]
    const calls = amount && [{ index: 0, id: 'call_1', type: 'function', function: { name: 'pay', arguments: JSON.stringify({ to: text, amount: Number(amount) }) } }]
    const content = calls ? null : `Hello! You wrote: "${text}" Is that right? Then all is well.${text.includes('for long') ? ' And so on.'.repeat(400) : ''}`
    const head = { id: 'chatcmpl-1', created: 1, model: body.model }
    if (!body.stream) return void answer.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...head, object: 'chat.completion', usage: { prompt_tokens: 7, completion_tokens: 9, total_tokens: 16 }, choices: [{ index: 0, message: { role: 'assistant', content, ...(calls && { tool_calls: calls.map(({ index: _, ...call }) => call) }) }, finish_reason: calls ? 'tool_calls' : 'stop' }] }))
    answer.writeHead(200, { 'content-type': 'text/event-stream' })
    const say = (choices: unknown[], more = {}) => answer.write(`data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices, ...more })}\n\n`)
    say([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }])
    for (const piece of content?.match(/[\s\S]{1,3}/g) ?? []) {
      if (answer.destroyed) return
      say([{ index: 0, delta: { content: piece }, finish_reason: null }])
      await Bun.sleep(4)
    }
    // the values of a call come in pieces too
    for (const [at, piece] of (calls ? calls[0]!.function.arguments.match(/[\s\S]{1,7}/g)! : []).entries()) say([{ index: 0, delta: { tool_calls: [at === 0 ? { ...calls![0]!, function: { name: 'pay', arguments: piece } } : { index: 0, function: { arguments: piece } }] }, finish_reason: null }])
    say([{ index: 0, delta: {}, finish_reason: calls ? 'tool_calls' : 'stop' }])
    if (body.stream_options?.include_usage) say([], { usage: { prompt_tokens: 7, completion_tokens: 9, total_tokens: 16 } })
    answer.end('data: [DONE]\n\n')
  })
  return new Promise<{ address: string; got: typeof got; end(): void }>((done) => server.listen(0, '127.0.0.1', () => done({ address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, got, end: () => void server.close(() => {}).closeAllConnections() })))
}

/** `fetch` as it is elsewhere. In this repository the desktop app has put another one in its place (bunfig.toml), which takes fields out of what a model says. */
const plainFetch = async (address: string | URL | Request, { method, headers, body, signal }: RequestInit = {}): Promise<Response> => {
  const came = await new Promise<IncomingMessage>((done, fail) => void request(String(address), { method, headers: Object.fromEntries(new Headers(headers)), signal: signal ?? undefined }, done).on('error', fail).end(body))
  return new Response(Readable.toWeb(came) as unknown as ReadableStream, { status: came.statusCode, headers: Object.entries(came.headers).map(([name, value]) => [name, String(value)] as [string, string]) })
}

/** The example as somebody starts it. */
async function startFront(env: Record<string, string>) {
  const program = spawn('node', [`${CLIENTS}/typescript/examples/in-front-of-a-model.mjs`], { env: { PATH: process.env.PATH!, PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let wrote = ''
  program.stderr.on('data', (piece) => (wrote += piece))
  const address = await new Promise<string>((done, fail) => {
    program.stdout.on('data', (piece) => { const found = /http:\S+/.exec(String(piece)); if (found) done(found[0]) })
    program.on('exit', () => fail(new Error(`The example is over: ${wrote.slice(0, 500)}`)))
  })
  return { address, wrote: () => wrote, end: () => void program.removeAllListeners('exit').kill() }
}

/** Null: all is right. Otherwise what is wrong. */
export async function runInFront(world: ClientsWorld): Promise<string | null> {
  const model = await startModel()
  const line = await startLine(world.address, [])
  const ends: Array<() => unknown> = [model.end, () => line.end()]
  const begin = async (more: Record<string, string> = {}) => {
    const front = await startFront({ MODEL: model.address, NEXGILE_RUNTIME: line.address, NEXGILE_ACCESS_KEY: world.keys.guard, ...more })
    ends.push(front.end)
    return { ...front, openai: new OpenAI({ baseURL: front.address, apiKey: 'key-of-the-model', maxRetries: 0, fetch: plainFetch }) }
  }
  const must = (is: boolean, what: string, came?: unknown): void => {
    if (!is) throw new Error(`${what}${came === undefined ? '' : `: ${JSON.stringify(came).slice(0, 500)}`}`)
  }
  const wrong = async (work: Promise<unknown>): Promise<{ status?: number; message: string }> => work.then(() => ({ message: 'nothing went wrong' }), (error) => error)
  try {
    const { openai, address } = await begin()
    const plain = await openai.chat.completions.create({ model: 'm', messages: [{ role: 'system', content: 'You help.' }, { role: 'user', content: SAID }], user: 'kim@acme.test' })
    must(plain.choices[0]!.message.content === `Hello! You wrote: "${AGAIN}" Is that right? Then all is well.` && plain.usage?.total_tokens === 16, 'the names are not in the answer again', plain)
    must(!HIDDEN.test(JSON.stringify(model.got)) && !JSON.stringify(model.got).includes('acme.test'), 'the model has read a name', model.got)
    must(/my name is \[person 1 \w{5}\], and my card is \[card 1 \w{5}\]/.test(JSON.stringify(model.got)), 'the model has not read the signs', model.got)

    const pieces: string[] = []
    let usage = 0
    for await (const { choices, usage: used } of await openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: SAID }], stream: true, stream_options: { include_usage: true } })) {
      if (choices[0]?.delta.content) pieces.push(choices[0].delta.content)
      usage = used?.total_tokens ?? usage
    }
    must(pieces.join('') === `Hello! You wrote: "${AGAIN}" Is that right? Then all is well.` && usage === 16, 'the answer in pieces is another one', pieces)
    must(pieces.length >= 3 && pieces[0]!.startsWith('Hello!') && !pieces[0]!.includes('right'), 'the answer is held back until its end', pieces)

    // a tool gets the true values, and what the rules hold never reaches it
    for (const stream of [false, true]) {
      const ask = async (words: string) => {
        const asked = { model: 'm', tools: TOOLS, messages: [{ role: 'user', content: words }] satisfies Messages }
        return stream ? (await openai.chat.completions.stream({ ...asked }).finalChatCompletion()).choices[0]! : (await openai.chat.completions.create(asked)).choices[0]!
      }
      const paid = await ask('Pay 500 to me. My name is Kim Schneider.')
      const [call] = paid.message.tool_calls ?? []
      must(paid.finish_reason === 'tool_calls' && call?.type === 'function' && JSON.parse(call.function.arguments).to === 'Pay 500 to me. My name is Kim Schneider.', 'the tool does not get the true values', paid)
      const held = await ask('Pay 4800 to me. My name is Kim Schneider.')
      must(held.finish_reason === 'content_filter' && (held.message.tool_calls ?? []).length === 0 && held.message.content === 'More than 1,000 EUR.', 'a call that needs a yes reaches the program', held)
    }

    // the whole talk goes to the model each time, with calls and answers of tools
    model.got.length = 0
    const parts: Messages = [
      { role: 'developer', content: 'You help.' }, { role: 'user', content: [{ type: 'text', text: 'My name is Kim Schneider.' }, { type: 'text', text: 'Find me.' }] },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'find', arguments: JSON.stringify({ name: 'Kim Schneider', lines: ['"', 'x\ny'] }) } }] },
      { role: 'tool', tool_call_id: 'c1', content: JSON.stringify({ name: 'Kim Schneider', card: '4111 1111 1111 1111' }) }, { role: 'assistant', content: 'You are Kim Schneider.' }, { role: 'user', content: 'Thank you.' },
    ]
    await openai.chat.completions.create({ model: 'm', messages: parts })
    const sent = model.got[0]!.body.messages
    must(!HIDDEN.test(JSON.stringify(sent)) && sent.length === parts.length && sent[1].content.length === 2 && sent[3].tool_call_id === 'c1', 'the talk is another one', sent)
    const [name] = /\[person 1 \w{5}\]/.exec(sent[1].content[0].text)!
    must(JSON.parse(sent[2].tool_calls[0].function.arguments).name === name && JSON.parse(sent[3].content).name === name && JSON.parse(sent[2].tool_calls[0].function.arguments).lines[1] === 'x\ny', 'one person has two signs', sent)

    // what nobody can look at does not go on
    model.got.length = 0
    const picture = await wrong(openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }] }))
    must(picture.status === 400 && /image_url/.test(picture.message), 'a picture goes on', picture)
    must((await wrong(openai.embeddings.create({ model: 'm', input: SAID }))).status === 404, 'another route goes on')
    must((await wrong(openai.chat.completions.create({ model: 'm', messages: [] }))).status === 400, 'no message at all')
    must((await fetch(`${address}/chat/completions`, { method: 'POST', body: '{' })).status === 400, 'no JSON')
    const much = await wrong(openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: 'All is well here. '.repeat(40_000) }] }))
    must(much.status === 413, 'too much goes on', [much.status, much.message])
    must(model.got.length === 0, 'the model was asked all the same', model.got)
    const other = await wrong(new OpenAI({ baseURL: address, apiKey: 'another', maxRetries: 0, fetch: plainFetch }).chat.completions.create({ model: 'm', messages: [{ role: 'user', content: 'Hello' }] }))
    must(other.status === 401 && /No such key/.test(other.message), 'what the model says about a key gets lost', other)

    // whoever asked is gone, and the model stops
    const long = await openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: 'Write for long.' }], stream: true })
    for await (const _ of long) break
    for (let tries = 0; tries < 100 && !model.got.at(-1)!.isCut; tries++) await Bun.sleep(20)
    must(model.got.at(-1)!.isCut, 'the model goes on for nobody')

    // the Runtime is away
    const fault: Fault = { at: '/guard', status: 500 }
    const broken = await startLine(world.address, [fault])
    ends.push(() => broken.end())
    model.got.length = 0
    const stops = await begin({ NEXGILE_RUNTIME: broken.address })
    const away = await wrong(stops.openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: SAID }] }))
    must(away.status === 503 && model.got.length === 0 && !HIDDEN.test(stops.wrote()), 'something goes on without a check', [away.message, stops.wrote()])
    const goesOn = await begin({ NEXGILE_RUNTIME: broken.address, WHEN_AWAY: 'go_on' })
    const unchecked = await goesOn.openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: SAID }] })
    must(unchecked.choices[0]!.message.content!.includes(SAID) && /went on unchecked/.test(goesOn.wrote()) && !HIDDEN.test(goesOn.wrote()), 'nobody notes what went on', [unchecked, goesOn.wrote()])
    return null
  } catch (error) {
    return String((error as Error).message ?? error).slice(0, 900)
  } finally {
    for (const end of ends) await end()
  }
}
