/**
 * The search for a secret (GTW-7). Six connections sign in with secrets from every place where one can lie. Ten runs call each of them,
 * with a step of the workflow and with an agent, and every time the system repeats what it was signed in with, in another kind of error.
 * Then the test looks for these secrets wherever the Runtime writes something down or sends something.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startReceiver, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { MadeUpServer, madeUpAws, madeUpAzure, madeUpVault, type MadeUpTool } from '@nexgile/agent-runtime/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { readTool } from '@nexgile/agent-spec/mcp'
import { addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { activate } from '../src/__tests__/orders.ts'
import { createInstallation, type TestInstallation } from '../src/__tests__/test-program.ts'
import { until } from '../src/__tests__/test-runs.ts'
import type { Program } from '../src/program.ts'
import { ROUTES } from '../src/routes/index.ts'

/** What stands in the middle of each secret. Around it are signs that each way of writing changes: whoever leaves a piece of it leaves this. */
const CORES = {
  stored: 'Kq7StoredByOlivia91', file: 'Kq7FromTheFile5520', environment: 'Kq7FromVariable883', vault: 'Kq7FromTheVault614', aws: 'Kq7FromTheCloud207', azure: 'Kq7FromKeyVault349',
  /** What a token service gives for the secret in `vault`. */
  token: 'Kq7AccessToken7721', model: 'Kq7KeyOfTheModel16',
}
const secretOf = (name: keyof typeof CORES): string => `p/+"${CORES[name]}"%&=`
/** The core as it is, in hexadecimal digits, and in base64 behind 0, 1 or 2 other bytes. */
const formsOf = (core: string): string[] => [core, Buffer.from(core).toString('hex'), ...[0, 1, 2].map((before) => Buffer.from(`${'x'.repeat(before)}${core}`).toString('base64').slice(before === 0 ? 0 : 4, -4).replace(/=+$/, ''))]
const FORMS = Object.entries(CORES).flatMap(([name, core]) => formsOf(core).map((form) => ({ name, form })))
const found = (text: string): string[] => [...new Set(FORMS.filter(({ form }) => text.includes(form)).map(({ name, form }) => `${name} as ${form}`))]

const HOW = ['as_text', 'as_json', 'not_known', 'in_a_field', 'wrong_shape', 'as_page', 'half', 'elsewhere', 'busy', 'large'] as const
type How = (typeof HOW)[number]
const WEB = ['stored', 'file', 'environment', 'vault', 'azure'] as const
const NAMES = [...WEB, 'aws'] as const
/** A word that is no secret and stands beside each: where it is found, a secret would have been found too. */
const wordOf = (how: string) => `Oddword-${how.replace('_', '-')}`

/** Everything that somebody who knows the secret could write. */
function repeats(secrets: string[], how: string): string {
  return [wordOf(how), ...secrets.flatMap((secret) => [secret, `Bearer ${secret}`, JSON.stringify({ secret }), encodeURIComponent(secret), Buffer.from(secret).toString('base64'), Buffer.from(secret).toString('base64url')])].join(' | ')
}

/** The business system. It knows the secret from the request, as every system does. */
function serve() {
  const calls: Array<{ how: string; method: string; by: string; sent: string }> = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, searchParams, origin } = new URL(request.url)
      if (pathname === '/token') return Response.json({ access_token: secretOf('token'), token_type: 'Bearer', expires_in: 3600, scope: repeats([decodeURIComponent(/client_secret=([^&]+)/.exec(await request.text())![1]!)], 'token') })
      const sent = request.headers.get('x-api-key') ?? request.headers.get('authorization')
      // the test of a connection first looks whether the address answers at all, without a key. Then it asks with the key and hears it back, as a run does
      if (sent === null) return new Response(null, { status: 401 })
      const secrets = [sent, sent.replace(/^(Bearer|Basic) /, ''), ...(sent.startsWith('Basic ') ? [atob(sent.slice(6)), atob(sent.slice(6)).replace('agents:', '')] : [])]
      const { how, by = '' } = (request.method === 'GET' ? { how: searchParams.get('how') ?? 'as_check' } : await request.json()) as { how: How; by?: string }
      const isFirst = !calls.some((one) => one.how === how && one.by === by && one.sent === sent)
      calls.push({ how, method: request.method, by, sent })
      const said = repeats(secrets, how)
      // whoever looks later hears the secret too, first in an error and then beside the order
      if (request.method === 'GET') return calls.filter((one) => one.how === how && one.method === 'GET').length === 1 ? new Response(said, { status: 500 }) : Response.json({ found: true, note: said })
      switch (how) {
        case 'as_text': return new Response(said, { status: 500, headers: { 'x-debug': secrets[0]! } })
        case 'as_json': return Response.json({ error: { message: said, details: { authorization: sent } } }, { status: 422 })
        case 'not_known': return new Response(said, { status: 401, headers: { 'www-authenticate': `Bearer error="${encodeURIComponent(sent)}"` } })
        case 'in_a_field': return Response.json({ id: 'o-1', note: said })
        case 'wrong_shape': return Response.json({ id: [said], [sent]: said, note: 7 })
        case 'as_page': return new Response(`<html><h1>${said}</h1></html>`, { headers: { 'content-type': 'text/html' } })
        case 'half': return new Response(`{"id":"o-1","note":${JSON.stringify(said).slice(0, -1)}`, { headers: { 'content-type': 'application/json' } })
        case 'elsewhere': return new Response(null, { status: 302, headers: { location: `${origin.replace('127.0.0.1', 'localhost')}/orders?key=${encodeURIComponent(sent)}` } })
        // the call of the agent is made again after a pause, and has to come to an end then
        case 'busy': return new Response(said, { status: isFirst ? 429 : 409 })
        case 'large': return Response.json({ id: 'o-1', note: `${said} `.repeat(Math.ceil(300_000 / said.length)) })
      }
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, calls, stop: () => server.stop(true) }
}

/** A model that uses each of its tools once, and then repeats all that it was told. */
function serveModel() {
  const heard: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const text = await request.text()
      heard.push(text)
      if (heard.length === 1) return new Response(JSON.stringify({ error: { message: repeats([request.headers.get('authorization')!.slice('Bearer '.length)], 'model') } }), { status: 500 })
      const { messages, tools } = JSON.parse(text) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> }
      const answers = messages.filter(({ role }) => role === 'tool').map(({ content }) => JSON.stringify(content))
      const how = /\border-(\w+)/.exec(text)![1]!
      const delta = answers.length > 0
        ? { content: JSON.stringify({ summary: answers.map((answer) => answer.slice(0, 2_500)).join(' ') }) }
        : { tool_calls: tools!.map(({ function: { name } }, index) => ({ index, id: `call_${index}`, type: 'function', function: { name, arguments: JSON.stringify({ order: `order-${how}`, how, by: 'agent' }) } })) }
      const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'repeats', ...value })}\n\n`
      return new Response(
        piece({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] }) + piece({ choices: [{ index: 0, delta: {}, finish_reason: answers.length > 0 ? 'stop' : 'tool_calls' }] })
          + piece({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }) + 'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  })
  return { url: `http://127.0.0.1:${server.port}/v1`, heard, stop: () => server.stop(true) }
}

const objects = (properties: string[]) => ({ type: 'object', properties: Object.fromEntries(properties.map((name) => [name, { type: 'string' }])), required: properties })
const POST: MadeUpTool = { name: 'post_order', description: 'Takes an order.', inputSchema: objects(['order', 'how']), annotations: { readOnlyHint: false } }
const LOOK: MadeUpTool = { name: 'look_at_order', description: 'Finds an order.', inputSchema: objects(['order', 'how']), annotations: { readOnlyHint: true } }
/** A tool server says what went wrong in its own words, with an error of the protocol or with one of the tool. */
const tools = new MadeUpServer({
  protocol: '2026-07-28',
  tools: [POST, LOOK],
  run(name, { how }) {
    const said = repeats([secretOf('aws')], String(how))
    if (name === 'look_at_order') return { result: { content: [], structuredContent: { found: true, note: said } } }
    if (how === 'in_a_field' || how === 'large') return { result: { content: [{ type: 'text', text: said }], structuredContent: { id: 'o-1', note: how === 'large' ? `${said} `.repeat(200) : said } } }
    if (how === 'wrong_shape') return { result: { content: [{ type: 'text', text: said }], structuredContent: { id: [said] } } }
    return how === 'as_json' || how === 'busy' ? { error: { code: -32_603, message: said, data: { said } } } : { result: { isError: true, content: [{ type: 'text', text: said }] } }
  },
})

const HEAD = 'state: approved\nsource: { kind: document, ref: orders.pdf }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n'
const INPUT = 'order: { type: string, maxLength: 100 }, how: { type: string, maxLength: 100 }'
async function files(): Promise<Record<string, string>> {
  const digest = async (tool: MadeUpTool) => (await readTool(tool))!.digest!
  const made: Record<string, string> = {
    'workflows/post.yaml': `id: post
title: Post an order everywhere
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 }, how: { type: string, maxLength: 100 } }, required: [order, how] }
steps:
${NAMES.map((name) => `  - { id: at-${name}, title: At ${name}, kind: action, action: post-${name}, with: { order: "\${input.order}", how: "\${input.how}", by: step }, on_failure: continue }\n`).join('')}  - { id: ask, title: Let the clerk do it, kind: agent, agent: clerk, with: { order: "\${input.order}", how: "\${input.how}" } }
  - { id: done, title: Done, kind: end, result: taken, message: "\${steps.ask.output.summary}" }
deadline: 30d
`,
    'tests/comes-back.yaml': 'id: comes-back\ntitle: An order\nworkflow: post\ninput: { order: "A-1", how: in_a_field }\nmust: true\nexpect: { result: taken }\n',
    'agents/clerk.yaml': `id: clerk
title: Posts orders
role: You post orders.
instructions: Post the order at each system and say what they answered.
model: main
mode: act
tools: [${NAMES.map((name) => `action:post-${name}`).join(', ')}]
input: { type: object, properties: { ${INPUT} }, required: [order, how] }
output: { type: object, properties: { summary: { type: string, maxLength: 100000 } }, required: [summary] }
budget: { money: { amount: "5.00", currency: USD } }
max_model_calls: 5
max_tool_calls: 10
timeout: 10m
`,
    'models.yaml': 'models:\n  main: { description: Repeats what it hears. }\n',
    'connections.yaml': `connections:\n${NAMES.map((name) => `  at-${name}: { kind: ${name === 'aws' ? 'mcp' : 'http'}, title: The system ${name}, access: itself }\n`).join('')}`,
    'ontology/objects/order.yaml': `id: order\ntitle: An order\nkey: [id]\nfields: { id: { type: string } }\n${HEAD}`,
    'policies/orders.cedar': 'permit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  }
  for (const name of NAMES) {
    const isTool = name === 'aws'
    // what cannot be taken back may only be the last one of a workflow
    for (const [id, title, by, effect] of [['post', 'Post', ', by: { type: string, enum: [step, agent] }', `reversible\nundo: drop-${name}`], ['drop', 'Drop', '', 'final\nundo: null']] as const) {
      made[`ontology/actions/${id}-${name}.yaml`] = `id: ${id}-${name}
title: ${title} an order at ${name}
object: order
connection: at-${name}
call: ${isTool ? `{ tool: post_order, digest: "${await digest(POST)}" }` : '{ method: POST, path: /orders, body: { order: "${input.order}", how: "${input.how}" } }'}
input: { type: object, properties: { ${INPUT}${by} }, required: [order, how${by && ', by'}] }
output: { type: object, properties: { id: { type: string }, note: { type: string, maxLength: 1000000 } }, required: [id] }
effect: ${effect}
key: ["\${input.order}"${by && ', "${input.by}"'}]
key_sent_as: none
check: { read: look-${name}, expect: "\${output.found}" }
limit: { max: none, reason: The system counts them itself }
approval: { when: never, reason: Everybody may post one }
${HEAD}`
    }
    made[`ontology/reads/look-${name}.yaml`] = `id: look-${name}
title: Look for an order at ${name}
connection: at-${name}
call: ${isTool ? `{ tool: look_at_order, digest: "${await digest(LOOK)}" }` : '{ method: GET, path: /orders, query: { order: "${input.order}", how: "${input.how}" } }'}
input: { type: object, properties: { ${INPUT} }, required: [order, how] }
output: { type: object, properties: { found: { type: boolean }, note: { type: string, maxLength: 1000000 } }, required: [found] }
${HEAD}`
  }
  return made
}

let system: ReturnType<typeof serve>
let model: ReturnType<typeof serveModel>
let [collector, receiver]: TestReceiver[] = []
let services: Array<{ close(): Promise<void> }> = []
let t: TestInstallation
let program: Program
let mighty: TestCaller
/** What the process itself prints, beside the log of the program. */
const printed: string[] = []
const spied = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => ({ name, own: console[name] }))
beforeAll(async () => {
  for (const { name } of spied) console[name] = (...parts: unknown[]) => void printed.push(Bun.inspect(parts))
  system = serve()
  model = serveModel()
  ;[collector, receiver] = [startReceiver(), startReceiver()]
  const [vault, aws, azure] = [madeUpVault(), madeUpAws(), madeUpAzure()]
  vault.secrets['finance/ledger']!.key = secretOf('vault')
  aws.secrets['finance/ledger'] = { SecretString: secretOf('aws') }
  azure.secrets['finance-ledger'] = secretOf('azure')
  tools.signIn = `Bearer ${secretOf('aws')}`
  await Promise.all([vault.service.open(), aws.service.open(), azure.service.open(), tools.open()])
  services = [vault.service, aws.service, azure.service, tools]
  const web = (signIn: string, secret: string) => `{ kind: http, settings: { url: "${system.url}", sign_in: ${signIn} }, secret: ${secret} }`
  t = await createInstallation((text) =>
    text.replace('areas:\n', `telemetry:
  record: { url: '${receiver!.url}' }
  openTelemetry: { url: '${collector!.url}' }
secrets:
  vault: { address: '${vault.service.url}', access: { token: { env: VAULT_TOKEN } } }
  aws: { region: eu-central-1, address: '${aws.service.url}', access: { accessKeyId: { env: AWS_ID }, secretAccessKey: { env: AWS_KEY } } }
  azure: { address: '${azure.service.url}', signInAddress: '${azure.service.url}', access: { tenant: tenant-1, clientId: client-1, secret: { env: AZURE_SECRET } } }
models:
  connections: { local: { kind: openai-compatible, address: '${model.url}', key: { env: MODEL_KEY } } }
  areas: { finance: { main: { connection: local, model: repeats, prices: { input: "1", output: "5" } } } }
areas:
`).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    forTests: true
    connections:
      at-stored: ${web('bearer', 'stored')}
      at-file: ${web('{ header: X-Api-Key }', '{ file: ./ledger-key }')}
      at-environment: ${web('{ basic: { user: agents } }', '{ env: LEDGER_KEY }')}
      at-vault: ${web(`{ oauth: { token_url: "${system.url}/token", client_id: agents, client_in: body } }`, '{ vault: kv/finance/ledger#key }')}
      at-azure: ${web('bearer', '{ azure: finance-ledger }')}
      at-aws: { kind: mcp, settings: { url: "${tools.url}", sign_in: bearer }, secret: { aws: finance/ledger } }
    roles:
      administrator: { people: [owner@acme.test] }
`),
  )
  await writeFile(join(t.folder, 'ledger-key'), `${secretOf('file')}\n`)
  program = await t.start({ env: { ...t.env, LEDGER_KEY: secretOf('environment'), VAULT_TOKEN: 't-root', AWS_ID: 'AKIAMADEUP', AWS_KEY: 'made-up', AZURE_SECRET: 'made-up-client-secret', MODEL_KEY: secretOf('model') } })
  mighty = await addPerson(program, 'Olivia', { finance: ['administrator', 'operator', 'auditor', 'builder', 'approver'] })
  await activate(program, await files())
}, 60_000)
afterAll(async () => {
  for (const { name, own } of spied) console[name] = own
  await t?.drop()
  await Promise.all([system?.stop(), model?.stop(), collector?.stop(), receiver?.stop(), ...services.map((service) => service.close())])
})

const get = async (path: string) => (await call(program, mighty, 'GET', path)).body
const AREA = '/api/v1/areas/finance'

test('S1 ten runs meet ten kinds of errors that repeat the secret: it is in no table, object, log, trace or answer, and no model hears it', async () => {
  expect(await call(program, mighty, 'PUT', `${AREA}/connections/at-stored/secret`, { value: secretOf('stored') })).toMatchObject({ status: 200 })
  // also with the content in the traces
  expect((await call(program, mighty, 'PUT', `${AREA}/telemetry/content`, { until: new Date(Date.now() + 86_400_000).toISOString(), reason: 'A search' })).status).toBe(204)

  const runs: string[] = []
  for (const how of HOW) {
    const { status, body } = await call(program, mighty, 'POST', `${AREA}/workflows/post/runs`, { input: { order: `order-${how}`, how } })
    expect([how, status, body]).toEqual([how, 201, { runId: expect.any(String), isNew: true }])
    runs.push(body.runId)
  }
  const states = new Map<string, unknown>()
  await until('the runs are over', async () => {
    for (const run of runs) states.set(run, (await get(`${AREA}/runs/${run}`)).state)
    return [...states.values()].every((state) => ['done', 'failed', 'canceled'].includes(String(state)))
  }, 60_000)
  // the agent of each run has heard of every system what became of its order
  expect([...states.values()]).toEqual(HOW.map(() => 'done'))
  for (const how of HOW) expect([how, system.calls.filter((one) => one.how === how && one.method === 'POST').length >= WEB.length * 2]).toEqual([how, true])
  await until('everything has left', async () => (await t.owner`select 1 from unsent_events limit 1`).length === 0)

  const places = new Map<string, string>()
  const tables = (await t.owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ schema: string; name: string }>
  for (const { schema, name } of tables) places.set(`table ${schema}.${name}`, ((await t.owner.unsafe(`select x::text as row from "${schema}"."${name}" x`)) as Array<{ row: string }>).map(({ row }) => row).join('\n'))
  // what is encrypted there and in the objects can be read through the API alone, by somebody with every role
  const of = async (run: string) => ({ run, release: (await get(`${AREA}/runs/${run}`)).release?.id as string | undefined })
  const known: Array<Record<string, string | undefined>> = [...(await Promise.all(runs.map(of))), { package: 'orders', workflow: 'post', connection: 'at-stored' }]
  const answered = new Set<string>()
  for (const { id, method, path } of ROUTES) {
    if (method !== 'GET') continue
    for (const values of known) {
      const names = [...path.matchAll(/:(\w+)/g)].map(([, name]) => name!).filter((name) => name !== 'area')
      if (names.length === 0 ? values !== known[0] : names.some((name) => values[name] === undefined)) continue
      const { status, body } = await call(program, mighty, 'GET', path.replaceAll(/:(\w+)/g, (_, name: string) => (name === 'area' ? 'finance' : values[name]!)))
      if (status === 200) answered.add(id)
      places.set(`answer ${id} ${values.run ?? ''}`, typeof body === 'string' ? body : JSON.stringify(body))
    }
  }
  for (const id of ['runs.list', 'runs.get', 'runs.events', 'runs.export', 'troubles.list', 'connections.list', 'tools.list_changes', 'releases.list', 'inbox.list', 'api.describe']) expect([id, answered.has(id)]).toEqual([id, true])
  await program.stop()
  for (const file of await readdir(join(t.folder, 'objects'), { recursive: true, withFileTypes: true })) if (file.isFile()) places.set(`objects ${file.name}`, (await readFile(join(file.parentPath, file.name))).toString('latin1'))
  places.set('log', JSON.stringify(t.lines))
  places.set('printed', printed.join('\n'))
  for (const { path, body } of collector!.got) places.set(`collector ${path}`, (places.get(`collector ${path}`) ?? '') + body)
  places.set('stream of the record', receiver!.got.map(({ body }) => body).join('\n'))
  places.set('model', model.heard.join('\n'))

  // the same search finds what stood beside the secrets, so it looks in the right places
  const where = (word: string) => [...places].filter(([, text]) => text.includes(word)).map(([place]) => place.split(' ').slice(0, 2).join(' '))
  for (const how of ['in_a_field', 'large']) expect(where(wordOf(how))).toEqual(expect.arrayContaining(['answer runs.events', 'answer runs.export', 'collector /in/v1/traces', 'model']))
  expect(where(wordOf('as_json'))).toEqual(expect.arrayContaining(['answer runs.events', 'model']))
  // what a system said about an action is content of the case: the stream tells that an action failed, and not in which words
  expect(where(wordOf('as_json'))).not.toContain('stream of')
  expect(where(runs[HOW.indexOf('as_json')]!)).toContain('stream of')
  expect(where(wordOf('large')).filter((place) => place.startsWith('objects')).length).toBeGreaterThan(0)
  expect(where(wordOf('as_json'))).toEqual(expect.arrayContaining(['table public.action_attempts', 'table agent_engine_dbos.operation_outputs']))
  for (const core of Object.values(CORES)) expect(found(`x ${Buffer.from(`Bearer ${core}`).toString('base64')}`)).toHaveLength(1)

  expect([...places].flatMap(([place, text]) => found(text).map((form) => `${place}: ${form}`))).toEqual([])
  // nor the beginning of one, where a text was cut. A shorter piece stands by chance in what is encrypted
  const beginnings = Object.values(CORES).map((core) => core.slice(0, 6))
  expect([...places].filter(([, text]) => beginnings.some((beginning) => text.includes(beginning))).map(([place]) => place)).toEqual([])
}, 120_000)
