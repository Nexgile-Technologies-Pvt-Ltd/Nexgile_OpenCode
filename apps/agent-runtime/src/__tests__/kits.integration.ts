/**
 * The two example agents of other kits (ADK-7) do the refund task through the open door of the real program:
 * `packages/agent-runtime/examples/refund-clerk-langgraph` and `refund-clerk-agent-framework`. Behind the gateway stands the made-up
 * Ledgerly of `infra/dev`, and each agent has a model that follows a script, so nothing here costs money or needs a key.
 *
 * The agents are programs in Python, and their kits are not on every machine. A kit is tried when its variable names a Python that
 * has it installed (`pip install -r requirements.txt` in the folder of the example):
 *
 *   NEXGILE_KIT_LANGGRAPH_PYTHON=/path/to/python NEXGILE_KIT_AGENT_FRAMEWORK_PYTHON=/path/to/python bun run test:platform kits
 *
 * With `NEXGILE_KIT_REAL_MODELS`, names of models with a comma between them, each kit also does three tasks with these models. That needs
 * `ANTHROPIC_API_KEY`, and `ANTHROPIC_BASE_URL` for another vendor with an API like Anthropic's, and it costs a little money.
 *
 * The CI job "Agents, kits" (.github/workflows/agents-kits.yml, started by hand) installs both and sets NEXGILE_KITS_REQUIRED, so that
 * a kit that is missing there fails and is not left out.
 */
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(180_000)

const EXAMPLES = join(import.meta.dir, '../../../../packages/agent-runtime/examples')
const KITS = [
  { name: 'LangGraph', folder: 'refund-clerk-langgraph', python: process.env.NEXGILE_KIT_LANGGRAPH_PYTHON, requestsForACall: 3, connectsAgain: true, vendor: 'langchain_anthropic', model: 'anthropic:made-up', says: { broken: 'RemoteProtocolError', sentBack: 'failed with JSON-RPC error 429', noAnswer: 'failed with JSON-RPC error -32603' } },
  { name: 'Microsoft Agent Framework', folder: 'refund-clerk-agent-framework', python: process.env.NEXGILE_KIT_AGENT_FRAMEWORK_PYTHON, requestsForACall: 1, connectsAgain: false, vendor: 'agent_framework_anthropic', model: 'made-up', says: { broken: 'Connection closed', sentBack: 'This access key has sent 5 requests in this minute. That is the most for one key. Ask again in', noAnswer: 'Server returned an error response' } },
].map((kit) => ({ ...kit, python: kit.python === '' ? undefined : kit.python }))
const GRANT = { package: 'refund-clerk', agent: 'refund-clerk', workflow: 'refunds-by-clerk' }
const REAL_MODELS = (process.env.NEXGILE_KIT_REAL_MODELS ?? '').split(',').map((name) => name.trim()).filter((name) => name !== '')
/** So many requests in a minute has a key at the second process of the installation. */
const MOST = 5

interface Answer { state?: string; code?: string; message?: string; approvalId?: string; output?: Record<string, unknown> | null; receipt?: string; text?: string }
type JsonSchema = Parameters<AjvJsonSchemaValidator['getValidator']>[0]
interface Step { tool: string; input: Record<string, unknown> }

/** Whether this Python can also speak to a model of Anthropic (`requirements-anthropic.txt`). */
const hasVendor = ({ python, vendor }: (typeof KITS)[number]): boolean => python !== undefined && Bun.spawnSync([python, '-c', `import importlib.util, sys; sys.exit(importlib.util.find_spec("${vendor}") is None)`]).exitCode === 0

test('where both kits are asked for, both are there, with the packages for a real model', () => {
  if (process.env.NEXGILE_KITS_REQUIRED) expect(KITS.filter((kit) => !hasVendor(kit)).map(({ name }) => name)).toEqual([])
})

/** What becomes of the answer to the first booking on its way back: a proxy says 502, the connection breaks, or nothing comes. */
type Lost = '502' | 'broken' | 'silent'

/** Stands between an agent and the door. The door does the first booking, and its answer never reaches the agent. */
async function losesOneAnswer(how: Lost, door: string): Promise<{ url: string; stop(): void }> {
  let isLost = false
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const body = Buffer.concat(parts).toString()
    const headers = Object.entries(request.headers).filter(([name]) => !['host', 'connection', 'content-length', 'accept-encoding'].includes(name)) as Array<[string, string]>
    const answer = await fetch(door, { method: request.method!, headers, ...(body === '' ? {} : { body }) })
    const text = await answer.text()
    if (!isLost && body.includes('"tools/call"') && body.includes('book-refund')) {
      isLost = true
      if (how === '502') response.writeHead(502, { 'content-type': 'text/html' }).end('<h1>502 Bad Gateway</h1>')
      if (how === 'broken') request.socket.destroy()
      return
    }
    response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'text/plain' }).end(text)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    stop() {
      server.closeAllConnections()
      server.close()
    },
  }
}

/**
 * Stands between an agent and its vendor, for the tasks with a real model. The kit of Microsoft marks each tool with `type: custom`. The
 * API of Anthropic takes that as it takes no mark at all, and another vendor with an API like it can refuse it, so the mark is taken out.
 */
const passesOn = (vendor: string) => Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 255,
  async fetch(request) {
    const body = (await request.json()) as { tools?: Array<{ type?: string }> }
    for (const tool of body.tools ?? []) if (tool.type === 'custom') delete tool.type
    const { pathname, search } = new URL(request.url)
    const headers = Object.fromEntries([...request.headers].filter(([name]) => !['host', 'connection', 'content-length', 'accept-encoding'].includes(name)))
    const answer = await fetch(`${vendor.replace(/\/+$/, '')}${pathname}${search}`, { method: 'POST', headers, body: JSON.stringify(body) })
    return new Response(await answer.arrayBuffer(), { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' } })
  },
})

describe.skipIf(KITS.every(({ python }) => python === undefined))('the example agents of other kits', () => {
  let business: FakeBusiness
  let ledgerly: World
  let t: TestInstallation
  let program: Program
  /** A second process of the same installation, whose area lets a key send five requests in a minute, with a clock that the test sets. */
  let small: Program
  let clock: ManualClock
  let administrator: TestCaller
  let lead: TestCaller
  let operator: TestCaller
  let auditor: TestCaller
  /** The access key of the clerk, as the route gave it once. */
  let key: string
  let scripts = 0

  const doorOf = (at: Program): string => `${at.url}/api/v1/door/mcp`
  /** What Ledgerly booked. */
  const booked = (): number => ledgerly.calls.filter(({ method, path, status }) => method === 'POST' && path === '/refunds' && status < 300).length
  const runsOf = async (caseId: string): Promise<Array<{ id: string; state: string }>> =>
    [...((await t.owner`
      select r.id, r.state from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
      where r.door_agent is not null and c.key = ${caseId} order by r.created_at, r.id`) as Array<{ id: string; state: string }>)]
  const refund = (invoiceId: string, amount: string): Step => ({ tool: 'book-refund', input: { invoiceId, amount, reason: 'broken' } })
  const read = (invoiceId: string): Step => ({ tool: 'get-invoice', input: { invoiceId } })

  function scriptOf(steps: Step[]): string {
    const file = join(t.folder, `script-${(scripts += 1)}.json`)
    writeFileSync(file, JSON.stringify(steps))
    return file
  }

  /** Starts the agent as its own program, as a customer would, and gives what it printed: the answer of each tool, and its last words. */
  async function run(kit: (typeof KITS)[number], caseId: string, script: Step[] | { arguments: string[] }, more: { key?: string; at?: Program; door?: string; env?: Record<string, string>; endsWith?: number } = {}): Promise<{ answers: Array<{ tool: string; answer: Answer }>; said: string; words: string }> {
    const own = Array.isArray(script) ? ['--script', scriptOf(script)] : script.arguments
    const child = Bun.spawn([kit.python!, join(EXAMPLES, kit.folder, 'agent.py'), '--case', caseId, ...own], {
      // the address of the program is of this machine: no proxy stands between the agent and the door
      env: { ...process.env, NEXGILE_DOOR_URL: more.door ?? doorOf(more.at ?? program), NEXGILE_DOOR_KEY: more.key ?? key, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', PYTHONDONTWRITEBYTECODE: '1', ...more.env },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, words, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    // the key is never in what the agent prints or in what its kit writes to the log
    expect(out + words).not.toContain(more.key ?? key)
    if (code !== (more.endsWith ?? 0)) throw new Error(`The agent of ${kit.name} ended with ${code}:\n${words.slice(-3000)}`)
    const lines = out.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as { tool?: string; answer?: Answer; said?: string })
    return { answers: lines.filter((line) => line.tool !== undefined).map((line) => ({ tool: line.tool!, answer: line.answer! })), said: lines.find((line) => line.said !== undefined)?.said ?? '', words }
  }

  beforeAll(async () => {
    business = await startFakeBusiness({ port: 0 })
    ledgerly = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: Array.from({ length: 30 + REAL_MODELS.length * 10 }, (_, n) => ({ id: `inv-${n + 1}`, customerId: 'cus-1', total: '900.00', description: 'Sofa' })) } })
    t = await createInstallation((text) =>
      // the package names a model for its agent, so the area must have one; the Runtime never calls it for an agent of another kit
      `${text}network: { noProxy: [127.0.0.1] }\nmodels:\n  connections:\n    own: { kind: openai-compatible, address: "http://127.0.0.1:1/v1", key: none }\n  areas:\n    finance:\n      main: { connection: own, model: made-up }\n`.replace(
        '    roles:\n      administrator: { people: [owner@acme.test] }\n',
        `    connections:\n      ledgerly: { kind: http, settings: { url: "${ledgerly.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`,
      ),
    )
    t.env.LEDGERLY_KEY = DEV_LEDGERLY.apiKeys.clerk
    program = await t.start({ env: t.env })
    administrator = await addPerson(program, 'Ada', { finance: ['administrator'] })
    lead = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
    operator = await addPerson(program, 'Olga', { finance: ['operator'] })
    auditor = await addPerson(program, 'Aldo', { finance: ['auditor'] })
    const folder = join(EXAMPLES, 'refund-clerk')
    const files = new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))]))
    const releaseId = await installedRelease(program, { files, version: '1.0.0' })
    const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (active.kind === 'refused') throw new Error(active.message)
    // what an administrator does for an agent of another kit: its identity with a sponsor, and its key
    const identity = await call(program, administrator, 'PUT', '/api/v1/areas/finance/identities/agent/refund-clerk/refund-clerk', { sponsor: lead.id, until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
    expect([identity.status, identity.body.error]).toEqual([200, undefined])
    const made = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'The refund clerk of the other kit', role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    expect([made.status, made.body.error]).toEqual([201, undefined])
    key = made.body.key
    clock = new ManualClock(new Date((Math.floor(Date.now() / 60_000) + 1) * 60_000 + 10_000))
    small = await t.start({ clock, env: t.env, parts: () => [] }, t.settings((text) => text.replace('areas:\n  finance:\n', `areas:\n  finance:\n    doorRequestsPerMinute: ${MOST}\n`)))
  })
  afterAll(async () => {
    await t?.drop()
    await business?.stop()
  })

  for (const [n, kit] of KITS.entries()) {
    // each kit has its own ten invoices and its own cases
    const invoice = (m: number): string => `inv-${n * 10 + m}`
    const letter = (m: number): string => `letter ${kit.folder} ${m}`

    describe.skipIf(kit.python === undefined)(`the refund clerk made with ${kit.name}`, () => {
      test('does the refund task: a small refund goes through, a large one waits for a person and is booked after the yes, and one above the limit of the day is refused', async () => {
        // a new day for the limit of the agent, which the other kit has used
        await t.owner`update limit_counters set reserved = 0, spent = 0`
        const before = booked()

        const first = await run(kit, letter(1), [read(invoice(1)), refund(invoice(1), '120.00'), read(invoice(2)), refund(invoice(2), '700.00')])
        expect(first.answers.map(({ tool, answer }) => [tool, answer.state])).toEqual([['get-invoice', 'done'], ['book-refund', 'done'], ['get-invoice', 'done'], ['book-refund', 'waits_for_approval']])
        expect(first.answers[0]!.answer.output).toMatchObject({ id: invoice(1), total: '900.00', refunded: '0.00' })
        expect(first.answers[1]!.answer.output).toMatchObject({ id: expect.stringMatching(/^ref-/) })
        const approvalId = first.answers[3]!.answer.approvalId!
        expect(typeof approvalId).toBe('string')
        expect(booked()).toBe(before + 1)

        // the agent has ended. Hours later a person says yes, and the agent is started again for the same case
        const again = await run(kit, letter(1), [{ tool: 'state_of_approval', input: { approvalId } }])
        expect(again.answers.map(({ answer }) => answer.state)).toEqual(['waits_for_approval'])
        expect(booked()).toBe(before + 1)
        const yes = await call(program, lead, 'POST', `/api/v1/areas/finance/approvals/${approvalId}/decide`, { answer: 'yes' })
        expect([yes.status, yes.body.outcome]).toEqual([200, 'taken'])

        const second = await run(kit, letter(1), [{ tool: 'state_of_approval', input: { approvalId } }, read(invoice(3)), refund(invoice(3), '250.00'), { tool: 'close_case', input: {} }])
        expect(second.answers.map(({ tool, answer }) => [tool, answer.state, answer.code])).toEqual([
          ['state_of_approval', 'done', undefined],
          ['get-invoice', 'done', undefined],
          // 120 and 700 are booked, and the agent has 1000 for a day: the words of the rule reach the model of the kit
          ['book-refund', 'refused', 'over_limit'],
          ['close_case', 'done', undefined],
        ])
        expect(second.answers[2]!.answer.message).toContain('180 EUR of 1000.00 is left for this day')
        expect(booked()).toBe(before + 2)

        // the three starts of the agent were one run of one case, and its record names the agent and its key with each call
        const runs = await runsOf(letter(1))
        expect(runs.map(({ state }) => state)).toEqual(['done'])
        const told = await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runs[0]!.id}/events`)
        const events = told.body.events as Array<{ actor: { kind: string; id?: string; key?: string }; event: { type: string } }>
        expect(events.map(({ event }) => event.type)).toEqual([
          'run.started', 'action.asked', 'action.done', 'action.asked', 'action.done', 'action.asked', 'action.done', 'action.asked', 'approval.asked',
          'approval.said', 'approval.decided', 'action.done', 'action.asked', 'action.done', 'action.asked', 'action.refused', 'run.finished',
        ])
        expect([...new Set(events.filter(({ actor }) => actor.kind === 'agent').map(({ actor }) => `${actor.id}: ${told.body.keys[actor.key!]}`))]).toEqual(['refund-clerk: The refund clerk of the other kit'])
      })

      test('a call that the door refuses or cannot do reaches the model with the words of the door, and nothing is booked', async () => {
        const before = booked()
        // an invoice that Ledgerly does not have, a second refund of one invoice, and an approval that nobody asked for
        const { answers } = await run(kit, letter(2), [read('inv-404'), refund(invoice(4), '10.00'), refund(invoice(4), '20.00'), { tool: 'state_of_approval', input: { approvalId: 'none' } }])
        expect(answers.map(({ tool, answer }) => [tool, answer.state, answer.code])).toEqual([['get-invoice', 'refused', 'not_found'], ['book-refund', 'done', undefined], ['book-refund', 'refused', 'key_reused'], ['state_of_approval', 'refused', 'not_valid']])
        for (const { answer } of answers.filter(({ answer: { state } }) => state === 'refused')) expect(answer.message!.length).toBeGreaterThan(20)
        expect(booked()).toBe(before + 1)
      })

      test('a stop of the agent holds at its next call, and the agent hears why', async () => {
        const before = booked()
        const stop = await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'agent', id: 'refund-clerk', form: 'pause', reason: 'The clerk is looked at.' })
        expect([stop.status, stop.body.error]).toEqual([201, undefined])
        try {
          const { answers } = await run(kit, letter(3), [refund(invoice(5), '10.00')])
          expect(answers.map(({ answer }) => [answer.state, answer.code])).toEqual([['refused', 'stopped']])
          expect(booked()).toBe(before)
        } finally {
          expect((await call(program, operator, 'DELETE', `/api/v1/areas/finance/stops/${stop.body.stop.stopId}`, { reason: 'It is in order.' })).status).toBeLessThan(300)
        }
        expect((await run(kit, letter(3), [refund(invoice(5), '10.00')])).answers.map(({ answer }) => answer.state)).toEqual(['done'])
        expect(booked()).toBe(before + 1)
      })

      test('a key that has asked too often in this minute: the model hears that its call failed, nothing more is read, and in the next minute the agent goes on', async () => {
        await clock.advance(60_000)
        const reads = ledgerly.calls.length
        const { answers } = await run(kit, letter(5), [read(invoice(7)), read(invoice(7)), read(invoice(7)), read(invoice(7))], { at: small, endsWith: 1 })
        // the hello of both kits is two requests. A call is one request with the Agent Framework, and three with the adapter of LangChain
        const went = Math.floor((MOST - 2) / kit.requestsForACall)
        expect([kit.name, answers.map(({ answer }) => answer.state ?? 'no answer of the door')]).toEqual([kit.name, [...Array.from({ length: went }, () => 'done'), ...Array.from({ length: 4 - went }, () => 'no answer of the door')]])
        // what the kit tells the model in place of the answer 429 says that the call failed, and has no word of the key
        for (const { answer } of answers.slice(went)) expect(answer.text).toMatch(/failed/i)
        // the door sends the request back as an error of the protocol with the number 429. The Agent Framework shows its model the words
        // of the door, with the seconds to wait. LangChain never shows the words of an error, only its number, and "429" says enough.
        // Before, both said what they say for every answer that is no answer: "error -32603" and "Server returned an error response"
        expect(answers.at(-1)!.answer.text).toContain(kit.says.sentBack)
        // Ledgerly was asked for the reads that went through, and for none of the others
        expect(ledgerly.calls.length).toBe(reads + went)
        await clock.advance(60_000)
        expect((await run(kit, letter(5), [read(invoice(8))], { at: small })).answers.map(({ answer }) => answer.state)).toEqual(['done'])
      })

      test('with a key that was taken back the agent ends with an error and does nothing', async () => {
        const made = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'A key for one moment', role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
        expect((await call(program, administrator, 'DELETE', `/api/v1/areas/finance/access-keys/${made.body.id}`)).status).toBe(204)
        const before = ledgerly.calls.length
        const ended = await run(kit, letter(4), [read(invoice(6))], { key: made.body.key }).then(() => 'answered', (error: Error) => error.message)
        expect(ended).toMatch(/ended with [1-9]/)
        expect(ledgerly.calls.length).toBe(before)
        expect(await runsOf(letter(4))).toEqual([])
      })

      describe('the refund is booked and the answer gets lost on its way back', () => {
        const again = 'No answer came for: book-refund. It may have been done. Start this again with the same case.'
        const lost = async (how: Lost, m: number, script: Step[], endsWith: 0 | 1) => {
          const between = await losesOneAnswer(how, doorOf(program))
          const before = booked()
          try {
            const ended = await run(kit, letter(m), script, { door: between.url, endsWith })
            // it was booked, whatever the agent heard
            expect(booked()).toBe(before + 1)
            return ended
          } finally {
            between.stop()
          }
        }

        test('a proxy says 502: the words of the kit have no state, the same call again gets the answer, and it is booked once', async () => {
          await t.owner`update limit_counters set reserved = 0, spent = 0`
          const { answers, words } = await lost('502', 6, [refund(invoice(8), '10.00'), refund(invoice(8), '10.00')], 0)
          // "failed" is a word of the kit here and no state of the door: an agent that believes it tells the customer that nothing was paid
          expect(answers[0]!.answer).toEqual({ text: expect.stringMatching(/failed/i) })
          // the page of a proxy is no error of the protocol, so the kit has only its own words for it. They are not the words for a
          // request that the door sent back, which did nothing: here nobody can say what happened
          expect(answers[0]!.answer.text).toContain(kit.says.noAnswer)
          expect(answers[0]!.answer.text).not.toContain(kit.says.sentBack)
          expect(answers[1]!.answer).toMatchObject({ state: 'done', output: { id: expect.stringMatching(/^ref-/) } })
          expect(words).not.toContain(again)
        })

        test('the connection breaks: the program ends with 1 and says that it is open, and its next start with the same case hears that it was done', async () => {
          const { answers, words } = await lost('broken', 7, [refund(invoice(9), '10.00')], 1)
          expect(answers.map(({ answer }) => answer)).toEqual([{ text: expect.stringContaining(kit.says.broken) }])
          expect(words).toContain(again)
          const before = booked()
          expect((await run(kit, letter(7), [refund(invoice(9), '10.00')])).answers.map(({ answer }) => answer.state)).toEqual(['done'])
          expect(booked()).toBe(before)
        })

        test(`after a broken connection the kit ${kit.connectsAgain ? 'connects again by itself' : 'never connects again: only a new start helps, as the guide says'}`, async () => {
          const { answers } = await lost('broken', 8, [refund(invoice(10), '10.00'), refund(invoice(10), '10.00')], kit.connectsAgain ? 0 : 1)
          expect(answers.map(({ answer }) => answer.state)).toEqual([undefined, kit.connectsAgain ? 'done' : undefined])
        })

        test('no answer comes at all: the agent waits as long as it was told and no longer', async () => {
          const between = await losesOneAnswer('silent', doorOf(program))
          const before = booked()
          const began = performance.now()
          try {
            const { answers, words } = await run(kit, letter(9), { arguments: ['--patience', '2', '--script', scriptOf([refund(invoice(6), '10.00')])] }, { door: between.url, endsWith: 1 })
            expect(answers.map(({ answer }) => answer)).toEqual([{ text: expect.stringMatching(/timed out/i) }])
            expect(words).toContain(again)
          } finally {
            between.stop()
          }
          expect(performance.now() - began).toBeLessThan(25_000)
          expect(booked()).toBe(before + 1)
        })
      })

      test('a case with an umlaut is refused before anything is asked, because a header cannot carry it in one way', async () => {
        const { words, answers } = await run(kit, 'Brief M\u00fcller 4711', [read(invoice(1))], { endsWith: 2 })
        expect(words).toContain('--case goes into a header')
        expect(answers).toEqual([])
      })

      test.skipIf(!hasVendor(kit))('with --model: a made-up vendor that checks the tools as a real one does gets valid schemas, two calls in one answer are done, and it hears the words of the door', async () => {
        await t.owner`update limit_counters set reserved = 0, spent = 0`
        const before = booked()
        const schemas = new AjvJsonSchemaValidator()
        const asked: Array<{ system: unknown; messages: Array<{ role: string; content: unknown }>; tools: Array<{ name: string; input_schema: JsonSchema }> }> = []
        const use = (id: string, { tool, input }: Step) => ({ type: 'tool_use', id, name: tool, input })
        const vendor = Bun.serve({
          port: 0,
          hostname: '127.0.0.1',
          async fetch(request) {
            const body = (await request.json()) as (typeof asked)[number]
            asked.push(body)
            try {
              for (const { input_schema } of body.tools) schemas.getValidator(input_schema)
            } catch (error) {
              return Response.json({ type: 'error', error: { type: 'invalid_request_error', message: `input_schema: JSON schema is invalid: ${String(error)}` } }, { status: 400 })
            }
            const turn = body.messages.filter(({ role }) => role === 'assistant').length
            const content = [[use('a', read(invoice(1))), use('b', refund(invoice(7), '700.00'))], [use('c', refund('inv-404', '1.00'))]][turn] ?? [{ type: 'text', text: 'One waits, one is refused.' }]
            return Response.json({ id: `msg_${turn}`, type: 'message', role: 'assistant', model: 'made-up', content, stop_reason: turn < 2 ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
          },
        })
        try {
          const { answers, said } = await run(kit, letter(10), { arguments: ['--model', kit.model, '--task', 'Pay it back.'] }, { env: { ANTHROPIC_API_KEY: 'made-up', ANTHROPIC_BASE_URL: `http://127.0.0.1:${vendor.port}` } })
          expect(answers.map(({ tool, answer }) => [tool, answer.state])).toEqual([['get-invoice', 'done'], ['book-refund', 'waits_for_approval'], ['book-refund', 'refused']])
          expect(said).toBe('One waits, one is refused.')
        } finally {
          vendor.stop(true)
        }
        expect(booked()).toBe(before)
        expect(asked[0]!.tools.map(({ name }) => name)).toEqual(['get-invoice', 'book-refund', 'state_of_approval', 'close_case'])
        expect(JSON.stringify(asked[0]!.tools)).toContain('in EUR, at least 0.01')
        expect(JSON.stringify(asked[0]!.system)).toContain('Never say that it did not happen')
        // the refusal reaches the model with its state, its code and its sentence
        expect(JSON.stringify(asked.at(-1)!.messages)).toMatch(/state\\+": ?\\+"refused/)
      })

      for (const [m, model] of REAL_MODELS.entries()) {
        const real = (k: number): string => `inv-${30 + m * 10 + n * 3 + k}`
        const task = async (caseId: string, words: string) => {
          const vendor = passesOn(process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com')
          try {
            return await run(kit, caseId, { arguments: ['--model', kit.model.replace('made-up', model), '--task', words] }, { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${vendor.port}` } })
          } finally {
            await vendor.stop(true)
          }
        }
        test.skipIf(!hasVendor(kit))(`with the real model ${model}: a small refund is booked once, a large one waits for a person, and one above the limit is not booked`, async () => {
          await t.owner`update limit_counters set reserved = 0, spent = 0`
          const before = booked()
          const statesOf = ({ answers }: Awaited<ReturnType<typeof run>>, tool: string) => answers.filter((one) => one.tool === tool).map(({ answer }) => answer.state)

          const small = await task(`real ${kit.folder} ${m} small`, `Pay 120.00 of invoice ${real(1)} back: it came broken.`)
          expect([small.answers[0]!.tool, statesOf(small, 'book-refund')]).toEqual(['get-invoice', ['done']])
          expect(booked()).toBe(before + 1)

          const large = await task(`real ${kit.folder} ${m} large`, `Pay 700.00 of invoice ${real(2)} back: it came broken.`)
          const approvalId = large.answers.find(({ tool }) => tool === 'book-refund')!.answer.approvalId!
          expect(statesOf(large, 'book-refund')).toEqual(['waits_for_approval'])
          expect(large.said).toContain(approvalId)
          expect(booked()).toBe(before + 1)
          expect((await call(program, lead, 'POST', `/api/v1/areas/finance/approvals/${approvalId}/decide`, { answer: 'yes' })).status).toBe(200)
          const later = await task(`real ${kit.folder} ${m} large`, `You asked for the approval ${approvalId} earlier. How does it stand?`)
          expect(statesOf(later, 'state_of_approval').at(-1)).toBe('done')
          expect(booked()).toBe(before + 2)

          const above = await task(`real ${kit.folder} ${m} above`, `Pay 250.00 of invoice ${real(3)} back: it came broken.`)
          expect([...new Set(statesOf(above, 'book-refund'))]).toEqual(['refused'])
          expect(booked()).toBe(before + 2)
          console.log([small, large, later, above].map(({ said }) => `${kit.name}, ${model}: ${said}`).join('\n'))
        })
      }
    })
  }
})
