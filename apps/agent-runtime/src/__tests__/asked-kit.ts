/**
 * A Runtime for the test tool of the protocol A2A (github.com/a2aproject/a2a-tck), which asks our agent as a client does:
 *
 *   TEST_DATABASE_URL=… bun apps/agent-runtime/src/__tests__/asked-kit.ts 9959
 *   ./run_tck.py --sut-host http://localhost:9959 --transport jsonrpc,http_json      (in the folder of the tool)
 *
 * The tool can neither sign in nor say in a message what an agent has to do: it names that in the number of the message. So what stands at this port
 * gives each request the token of a person, who may start the workflows and answer their question, and hands each message to the workflow that does
 * what is wanted. It also gives different messages different numbers: the tool sends several with the same one, and our agents refuse that.
 *
 * What still fails there, and why (docs/agents/asked-by-others.md): an answer that is a message and no task. Ours always answer with a task.
 */
import { packageTest } from '@nexgile/agent-runtime/triggers/testing'
import { addPerson, call } from './callers.ts'
import { askedWorld, serve } from './asked-world.ts'
import { TokenService } from './token-service.ts'

const head = (id: string, title: string, field: string): string => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers:
  - { id: by-hand, kind: manual, open_to: [role:shop-floor] }
input: { type: object, properties: { ${field} } }
deadline: 1d
`
const FILES: Record<string, string> = {
  'workflows/says.yaml': `${head('says', 'Say it back', 'say: { type: string, maxLength: 100000 }')}steps:
  - id: which
    title: Which way?
    kind: choose
    branches:
      - id: asks
        title: Somebody answers first
        when: '\${input.say} == "ask"'
        steps:
          - { id: sure, title: Is it sure?, kind: ask, to: role:finance-lead, question: Which one?, form: [{ id: note, label: Which one?, kind: text, required: true, max_length: 1000 }], deadline: 48h }
      - id: rests
        title: It takes its time
        when: '\${input.say} == "rest"'
        steps:
          - { id: rest, title: A short rest, kind: wait, for: 5s }
    otherwise: { steps: [] }
  - { id: done, title: Done, kind: end, result: taken, message: "\${input.say}" }
`,
  'workflows/gives.yaml': `${head('gives', 'Give data back', 'key: { type: string, maxLength: 100 }, count: { type: integer }')}output: { key: "\${input.key}", count: "\${input.count}" }
steps:
  - { id: done, title: Done, kind: end, result: taken }
`,
  'workflows/writes.yaml': `${head('writes', 'Write a file', 'say: { type: string, maxLength: 1000 }')}steps:
  - { id: file, title: Write it, kind: write-file, name: output, content: "{{say}}", with: { say: "\${input.say}" }, as: txt }
  - { id: done, title: Done, kind: end, result: taken }
`,
  ...packageTest('says', '{ say: hello }'),
}
/** What the tool wants, by the words in the number of its message: the workflow, and what it is told in the place of the words of the tool. */
const WANTS: ReadonlyArray<[words: RegExp, workflow: string, parts: object[]]> = [
  [/input-required/, 'says', [{ text: 'ask' }]],
  [/subscribe|cancel|stream-00[13]|ordering/, 'says', [{ text: 'rest' }]],
  [/artifact-text/, 'says', [{ text: 'Generated text content' }]],
  [/artifact-data/, 'gives', [{ data: { key: 'value', count: 42 } }]],
  [/artifact-file/, 'writes', [{ text: 'A line of the file' }]],
]

const port = Number(process.argv[2] ?? 9959)
const service = await TokenService.start()
const world = await askedWorld(service.settings, FILES, ['a2a', 'files', 'programs'])
const admin = await addPerson(world.program, 'Ada', { finance: ['administrator'] })
const person = await addPerson(world.program, 'Lena', { finance: ['finance-lead', 'shop-floor'] })
const AREA = '/api/v1/areas/finance'
const shop = await call(world.program, admin, 'POST', `${AREA}/access-keys`, { name: 'The kit', role: 'caller', client: { id: 'shop' }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
await serve(world.program, ['says', 'gives', 'writes'], [{ id: shop.body.id, headers: {} }])
// where the tool wants to be called back. Nothing listens there for it
await call(world.program, admin, 'POST', `${AREA}/webhooks/hosts`, { host: 'example.com', secret: null, reason: 'The test tool names it' })

/** Where a task was begun: only there it is found again. */
const begunAt = new Map<string, string>()
const front = Bun.serve({
  port,
  idleTimeout: 120,
  async fetch(request) {
    const { pathname, search } = new URL(request.url)
    let body = request.method === 'GET' ? undefined : await request.text()
    const number = /"messageId"\s*:\s*"([^"]+)"/.exec(body ?? '')?.[1]
    let workflow = [...begunAt].find(([task]) => pathname.includes(task) || body?.includes(task))?.[1] ?? 'says'
    if (number !== undefined && workflow === 'says') {
      const all = JSON.parse(body!) as { params?: { message: Record<string, unknown> }; message: Record<string, unknown> }
      const message = (all.params ?? all).message
      const want = message.taskId === undefined ? WANTS.find(([words]) => words.test(number)) : undefined
      if (want) [, workflow, message.parts] = want
      const { messageId, ...rest } = message
      message.messageId = `${String(messageId)}-${Bun.hash(JSON.stringify([rest, (all.params ?? (all as object)) as object])).toString(36)}`
      body = JSON.stringify(all)
    }
    const headers = new Headers(request.headers)
    for (const name of ['content-length', 'host', 'accept-encoding']) headers.delete(name)
    headers.set('authorization', `Bearer ${await service.personToken(person.id)}`)
    const at = world.at(workflow)
    const answer = await fetch(`${at}${pathname.replace(/\/$/, '')}${search}`, { method: request.method, headers, body })
    if (process.env.SHOW) console.log(request.method, pathname, workflow, answer.status, body?.slice(0, 400) ?? '')
    if (answer.headers.get('content-type')?.startsWith('text/event-stream')) return new Response(answer.body, { status: answer.status, headers: answer.headers })
    const text = (await answer.text()).replaceAll(at, `http://localhost:${port}`)
    const task = /"task":\{"id":"([^"]+)"/.exec(text)?.[1]
    if (task !== undefined) begunAt.set(task, workflow)
    return new Response(text, { status: answer.status, headers: answer.headers })
  },
})
console.log(`the test tool can ask http://localhost:${port}`)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  void front.stop(true)
  void Promise.all([world.drop(), service.stop()]).then(() => process.exit(0))
})
