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
 * The CI job "Agents, kits" (.github/workflows/agents-kits.yml, started by hand) installs both and sets NEXGILE_KITS_REQUIRED, so that
 * a kit that is missing there fails and is not left out.
 */
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(180_000)

const EXAMPLES = join(import.meta.dir, '../../../../packages/agent-runtime/examples')
const KITS = [
  { name: 'LangGraph', folder: 'refund-clerk-langgraph', python: process.env.NEXGILE_KIT_LANGGRAPH_PYTHON, requestsForACall: 3 },
  { name: 'Microsoft Agent Framework', folder: 'refund-clerk-agent-framework', python: process.env.NEXGILE_KIT_AGENT_FRAMEWORK_PYTHON, requestsForACall: 1 },
].map((kit) => ({ ...kit, python: kit.python === '' ? undefined : kit.python }))
const GRANT = { package: 'refund-clerk', agent: 'refund-clerk', workflow: 'refunds-by-clerk' }
/** So many requests in a minute has a key at the second process of the installation. */
const MOST = 5

interface Answer { state?: string; code?: string; message?: string; approvalId?: string; output?: Record<string, unknown> | null; receipt?: string; text?: string }
interface Step { tool: string; input: Record<string, unknown> }

test('where both kits are asked for, both are there', () => {
  if (process.env.NEXGILE_KITS_REQUIRED) expect(KITS.filter(({ python }) => python === undefined).map(({ name }) => name)).toEqual([])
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

  /** What Ledgerly booked. */
  const booked = (): number => ledgerly.calls.filter(({ method, path, status }) => method === 'POST' && path === '/refunds' && status < 300).length
  const runsOf = async (caseId: string): Promise<Array<{ id: string; state: string }>> =>
    [...((await t.owner`
      select r.id, r.state from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
      where r.door_agent is not null and c.key = ${caseId} order by r.created_at, r.id`) as Array<{ id: string; state: string }>)]
  const refund = (invoiceId: string, amount: string): Step => ({ tool: 'book-refund', input: { invoiceId, amount, reason: 'broken' } })
  const read = (invoiceId: string): Step => ({ tool: 'get-invoice', input: { invoiceId } })

  /** Starts the agent as its own program, as a customer would, and gives what it printed: the answer of each tool, and its last words. */
  async function run(kit: (typeof KITS)[number], caseId: string, script: Step[], more: { key?: string; at?: Program } = {}): Promise<{ answers: Array<{ tool: string; answer: Answer }>; said: string; words: string }> {
    const file = join(t.folder, `script-${(scripts += 1)}.json`)
    writeFileSync(file, JSON.stringify(script))
    const child = Bun.spawn([kit.python!, join(EXAMPLES, kit.folder, 'agent.py'), '--case', caseId, '--script', file], {
      // the address of the program is of this machine: no proxy stands between the agent and the door
      env: { ...process.env, NEXGILE_DOOR_URL: `${(more.at ?? program).url}/api/v1/door/mcp`, NEXGILE_DOOR_KEY: more.key ?? key, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', PYTHONDONTWRITEBYTECODE: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, words, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    // the key is never in what the agent prints or in what its kit writes to the log
    expect(out + words).not.toContain(more.key ?? key)
    if (code !== 0) throw new Error(`The agent of ${kit.name} ended with ${code}:\n${words.slice(-3000)}`)
    const lines = out.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as { tool?: string; answer?: Answer; said?: string })
    return { answers: lines.filter((line) => line.tool !== undefined).map((line) => ({ tool: line.tool!, answer: line.answer! })), said: lines.find((line) => line.said !== undefined)?.said ?? '', words }
  }

  beforeAll(async () => {
    business = await startFakeBusiness({ port: 0 })
    ledgerly = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: Array.from({ length: 30 }, (_, n) => ({ id: `inv-${n + 1}`, customerId: 'cus-1', total: '900.00', description: 'Sofa' })) } })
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
        const { answers } = await run(kit, letter(5), [read(invoice(7)), read(invoice(7)), read(invoice(7)), read(invoice(7))], { at: small })
        // the hello of both kits is two requests. A call is one request with the Agent Framework, and three with the adapter of LangChain
        const went = Math.floor((MOST - 2) / kit.requestsForACall)
        expect([kit.name, answers.map(({ answer }) => answer.state ?? 'no answer of the door')]).toEqual([kit.name, [...Array.from({ length: went }, () => 'done'), ...Array.from({ length: 4 - went }, () => 'no answer of the door')]])
        // what the kit tells the model in place of the answer 429 says that the call failed, and has no word of the key
        for (const { answer } of answers.slice(went)) expect(answer.text).toMatch(/failed/i)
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
    })
  }
})
