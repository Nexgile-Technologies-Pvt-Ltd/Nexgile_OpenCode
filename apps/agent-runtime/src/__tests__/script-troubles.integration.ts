/**
 * Steps with code (SBX-2) in the real program: the example "deliveries", in which a second script writes the letter of a claim and an action
 * sends it. The program is killed again and again, and no claim is lost or sent twice. And what a script made is checked like everything that
 * leaves the Runtime. The scripts run as processes of this machine behind the real service of the boxes.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(280_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/deliveries')
const AREA = '/api/v1/areas/finance'
const RUNS = 50
/** Deliveries that try something at the gateway. */
const [DEAR, TOO_DEAR, CARD, LONG, ACCOUNT] = [4000, 4001, 4002, 4003, 4004]
const VALUES: Record<number, string> = { [DEAR]: '30000.00', [TOO_DEAR]: '9000000.00' }

const LETTER = `
def run(input):
    number = int(input["deliveryId"][2:])
    text = f"Delivery {input['deliveryId']} came {input['days']} days late. We claim {input['claim']} EUR."
    if number == ${CARD}:
        text += " Card " + " ".join(["4111", "1111", "1111"] + [str(1000 + 111)])
    if number == ${ACCOUNT}:
        text += " IBAN DE89" + "3704" + "0044" + "0532" + "013000"
    if number == ${LONG}:
        text += "!" * 2000
    return {"text": text}
`
const LETTER_STEPS = `          - id: letter
            title: Write the letter
            kind: script
            language: python
            script: letter
            input: { type: object, properties: { deliveryId: { type: string }, days: { type: integer }, claim: { type: string, format: decimal } }, required: [deliveryId, days, claim] }
            with: { deliveryId: "\${input.deliveryId}", days: "\${steps.days-late.output.days}", claim: "\${steps.days-late.output.claim}" }
            output: { type: object, properties: { text: { type: string } }, required: [text] }
            on_failure: stop
          - id: send
            title: Send the claim
            kind: action
            action: send-claim
            with: { deliveryId: "\${input.deliveryId}", amount: "\${steps.days-late.output.claim}", text: "\${steps.letter.output.text}" }
            on_failure: stop
          - id: claim
`
const ACTION = `id: send-claim
title: Send a claim to the supplier
object: delivery
connection: shop
call: { method: POST, path: /claims }
input:
  type: object
  properties:
    deliveryId: { type: string, minLength: 1, maxLength: 40 }
    amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }
    text: { type: string, maxLength: 1000 }
  required: [deliveryId, amount, text]
output: { type: object, properties: { claimId: { type: string } }, required: [claimId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.deliveryId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-claim, expect: "\${output.status} == 'sent'" }
limit: { sum_of: "\${input.amount}", currency: EUR, max: "50000.00", per: day, for: agent }
approval: { when: "decimal(\${input.amount}) > 500", by: role:purchasing-lead, deadline: 48h, stand_in: role:finance-head }
state: approved
source: { kind: document, ref: purchasing.pdf, quote: Claims above 500 euros need a second person. }
owner: role:purchasing-lead
valid: { from: 2026-12-01, until: null }
`
const READ = `id: get-claim
title: Read the claim of a delivery
connection: shop
call: { method: GET, path: /claims }
input: { type: object, properties: { deliveryId: { type: string, minLength: 1, maxLength: 40 } }, required: [deliveryId] }
output: { type: object, properties: { claimId: { type: string }, status: { type: string, enum: [none, sent] } }, required: [status] }
state: approved
source: { kind: service, ref: shop, place: GET /claims }
owner: role:purchasing-lead
valid: { from: 2026-12-01, until: null }
`

const packageFiles = (): Map<string, Uint8Array> => {
  const text = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(EXAMPLE, file), 'utf8')]))
  const change = (path: string, from: string, to: string) => {
    if (text.get(path)!.split(from).length !== 2) throw new Error(`${path} has "${from}" not exactly once`)
    text.set(path, text.get(path)!.replace(from, () => to))
  }
  change('workflows/late-delivery.yaml', '          - id: claim\n', LETTER_STEPS)
  change('policies/deliveries.cedar', 'Action::"list-deliveries"]', 'Action::"list-deliveries", Action::"get-claim", Action::"send-claim"]')
  text.set('scripts/letter.py', LETTER.trimStart())
  text.set('ontology/actions/send-claim.yaml', ACTION)
  text.set('ontology/reads/get-claim.yaml', READ)
  return new Map([...text].map(([path, content]) => [path, new TextEncoder().encode(content)]))
}

const programs = new ProcessBoxes()
/** What the made-up shop got: each claim with the key that came with it, and how often it came. */
const claims = new Map<string, { claimId: string; deliveryId: string; amount: string; text: string; times: number }>()
let settings = ''
let boxes: Awaited<ReturnType<typeof answeringBoxes>>
let outside: Bun.Server<undefined>
let t: TestInstallation
let operator: TestCaller
let lead: TestCaller
let administrator: TestCaller

beforeAll(async () => {
  boxes = await answeringBoxes((asked) => programs.run(asked))
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, origin, searchParams } = new URL(request.url)
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${origin}/issuer`, authorization_endpoint: `${origin}/issuer/authorize`, token_endpoint: `${origin}/issuer/token`, jwks_uri: `${origin}/issuer/jwks` })
      if (pathname === '/shop/claims' && request.method === 'POST') {
        const key = request.headers.get('idempotency-key')!
        const claim = claims.get(key) ?? { ...((await request.json()) as { deliveryId: string; amount: string; text: string }), claimId: `C-${claims.size + 1}`, times: 0 }
        claims.set(key, { ...claim, times: claim.times + 1 })
        return Response.json({ claimId: claim.claimId })
      }
      if (pathname === '/shop/claims') {
        const claim = claims.values().find(({ deliveryId }) => deliveryId === searchParams.get('deliveryId'))
        return Response.json(claim ? { claimId: claim.claimId, status: 'sent' } : { status: 'none' })
      }
      if (pathname === '/shop/deliveries') return Response.json([{ deliveryId: 'D-1', due: '2027-02-01', came: '2027-02-09' }, { deliveryId: 'D-2', due: '2027-02-02', came: '2027-02-02' }])
      const number = Number(/^\/shop\/deliveries\/D-(\d+)$/.exec(pathname)?.[1])
      // four days late and more: each delivery has a claim of its own
      return Response.json({ deliveryId: `D-${number}`, supplier: 'Nordwind', due: '2027-03-01', came: `2027-03-${String(5 + (number % 20)).padStart(2, '0')}`, value: VALUES[number] ?? '1000.00' })
    },
  })
  const { origin } = outside.url
  t = await createInstallation((text) =>
    (settings = boxes.settings + withFeatures('sealed_box')(text)
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    content: { places: { from_outside: { iban: let_through }, to_system: { iban: refuse } } }\n    connections:\n      shop: { kind: http, settings: { url: "${origin}/shop", sign_in: none } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)),
  )
  Object.assign(t.env, boxes.env)
  const program = await t.start({ env: t.env, fetch: undefined })
  operator = await addPerson(program, 'Olga', { finance: ['operator'] })
  lead = await addPerson(program, 'Lea', { finance: ['purchasing-lead'] })
  administrator = await addPerson(program, 'Ada', { finance: ['administrator'] })
  expect((await callProgram(program, administrator, 'PUT', `${AREA}/box`, { isOn: true, reason: 'The scripts were read' })).status).toBe(200)
  const release = await installedRelease(program, { files: packageFiles(), version: '1.0.1' })
  await program.stop()
  const first = await startProcess(t, settings)
  await fine(first, operator, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'It is tested' })
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  await fine(first, administrator, 'PUT', `${AREA}/identities/workflow/deliveries/late-delivery`, { sponsor: operator.id, until: day, connections: { shop: 'shop' } })
  await killProcess(first)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await boxes?.stop()
})

const call = ({ url }: Pick<OwnProcess, 'url'>, person: TestCaller, method: string, path: string, body?: unknown) => callProgram({ url } as Program, person, method, path, body)
async function fine(program: OwnProcess, person: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(program, person, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const start = async (program: OwnProcess, delivery: number): Promise<string> => (await fine(program, operator, 'POST', `${AREA}/workflows/late-delivery/runs`, { input: { deliveryId: `D-${delivery}` } })).runId
const open = async () => ((await t.owner`select count(*)::int as open from runs where area_id = 'finance' and state not in ('done', 'failed', 'canceled')`) as Array<{ open: number }>)[0]!.open
const claimsOf = (delivery: number) => [...claims.values()].filter(({ deliveryId }) => deliveryId === `D-${delivery}`)

test(`${RUNS} cases with scripts and a program that is killed at a random moment: each claim is sent, and none twice`, async () => {
  const runs: string[] = []
  let interrupted = 0
  let program = await startProcess(t, settings)
  /** Another program takes the cases of one that is gone after ten seconds, and is killed in the middle of that too. */
  const naps = [...Array.from({ length: RUNS / 5 }, () => 100 + Math.random() * 900), 10_000 + Math.random() * 5_000]
  for (const nap of naps) {
    const more = Math.min(5, RUNS - runs.length)
    const numbers = Array.from({ length: more }, (_, at) => runs.length + at + 1)
    runs.push(...(await Promise.all(numbers.map((number) => start(program, number)))))
    await Bun.sleep(nap)
    await killProcess(program)
    interrupted += await open()
    program = await startProcess(t, settings)
  }
  await until('every case is over', async () => (await open()) === 0, 120_000)
  expect(runs).toHaveLength(RUNS)
  expect(interrupted).toBeGreaterThan(5)
  for (const [at, runId] of runs.entries()) {
    const run = await fine(program, operator, 'GET', `${AREA}/runs/${runId}`)
    const days = 4 + ((at + 1) % 20)
    expect([at, run.state, run.error ?? null]).toEqual([at, 'done', null])
    const { events } = await fine(program, operator, 'GET', `${AREA}/runs/${runId}/events`)
    const of = (type: string) => events.filter(({ event }: any) => event.type === type).map(({ event }: any) => event)
    expect(of('step.finished').map(({ step, result }: any) => `${step} ${result}`).toSorted()).toEqual(['before done', 'claim done', 'days-late done', 'delivery done', 'letter done', 'record done', 'send done', 'worth-it done'])
    expect(of('step.finished').find(({ step }: any) => step === 'days-late').output).toEqual({ days, claim: `${days * 5}.00` })
    // a script whose answer was lost with its program ran once more, and has one end in the record
    expect(of('code.ended')).toHaveLength(3)
    expect(claimsOf(at + 1).map(({ amount, text }) => [amount, text])).toEqual([[`${days * 5}.00`, `Delivery D-${at + 1} came ${days} days late. We claim ${days * 5}.00 EUR.`]])
    expect((await fine(program, operator, 'GET', `${AREA}/runs/${runId}/check`)).problem).toBeNull()
  }
  await killProcess(program)
  console.log(`${RUNS} cases, killed ${naps.length} times, ${interrupted} times a case was in the middle, ${programs.seen.length} programs for ${RUNS * 3} steps`)
})

test('the key of the service is changed while claims are written: nothing waits when it takes both, and a run whose key is refused goes on by itself with the right one', async () => {
  const [OLD, NEW] = [boxes.env.BOXES_KEY!, 'newer-key-of-a-test-0123456789abcdef']
  const withKey = (key: string) => startProcess({ ...t, env: { ...t.env, BOXES_KEY: key } }, settings)
  const isDone = async (program: OwnProcess, runId: string) => {
    await until(`${runId} is over`, async () => ['done', 'failed', 'canceled'].includes((await fine(program, operator, 'GET', `${AREA}/runs/${runId}`)).state), 60_000)
    const { state, error = null } = await fine(program, operator, 'GET', `${AREA}/runs/${runId}`)
    expect([state, error]).toEqual(['done', null])
  }
  let program = await withKey(OLD)
  try {
    // the service first, then the programs of the Runtime, and at the end the old one goes
    await boxes.takes(NEW, OLD)
    await isDone(program, await start(program, 61))
    await killProcess(program)
    program = await withKey(NEW)
    await isDone(program, await start(program, 62))
    await boxes.takes(NEW)
    await isDone(program, await start(program, 63))
    await killProcess(program)

    // a program that was forgotten
    program = await withKey(OLD)
    const waiting = await start(program, 64)
    const why = 'The service of the sealed boxes does not take the key of this Runtime.'
    await until('the page says why', async () => JSON.stringify(await fine(program, administrator, 'GET', `${AREA}/box`)).includes(why), 30_000)
    await Bun.sleep(3_000)
    expect([(await fine(program, operator, 'GET', `${AREA}/runs/${waiting}`)).state, claimsOf(64)]).toEqual([expect.not.stringMatching(/^(?:done|failed|canceled)$/), []])
    await killProcess(program)
    program = await withKey(NEW)
    await isDone(program, waiting)
    expect([61, 62, 63, 64].map((delivery) => claimsOf(delivery).map(({ times }) => times))).toEqual([[1], [1], [1], [1]])
  } finally {
    await killProcess(program)
    await boxes.takes(OLD)
  }
})

test('what a script wrote passes the gateway as everything else: the shape, the content checks, the approval and the limit', async () => {
  const program = await startProcess(t, settings)
  const end = async (runId: string) => {
    let run: any
    await until(`${runId} is over`, async () => ['done', 'failed', 'canceled'].includes((run = await fine(program, operator, 'GET', `${AREA}/runs/${runId}`)).state), 60_000)
    return run
  }
  // Too long for the field: nothing leaves
  const long = await end(await start(program, LONG))
  expect([long.state, long.error]).toEqual(['failed', { code: 'bad_input', step: 'send' }])
  // The number of an account that the script put together, so that nobody who reads the input sees it coming: this area lets none out
  const account = await end(await start(program, ACCOUNT))
  expect([account.state, account.error, claimsOf(ACCOUNT)]).toEqual(['failed', { code: 'content', step: 'send' }, []])
  // The number of a card has a sign in the case and in every table, and the action gets it back, as one that a business system gave
  const card = await start(program, CARD)
  expect((await end(card)).state).toBe('done')
  expect(claimsOf(CARD)[0]!.text).toEndWith(' Card 4111111111111111')
  const { events } = await fine(program, operator, 'GET', `${AREA}/runs/${card}/events`)
  expect(events.find(({ event }: any) => event.type === 'step.finished' && event.step === 'letter').event.output.text).toMatch(/We claim 30\.00 EUR\. Card \[card [^\]]+\]$/)
  const tables = (await t.owner`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`) as Array<{ name: string }>
  expect(tables.length).toBeGreaterThan(50)
  const holding = await Promise.all(tables.map(async ({ name }) => ((await t.owner.unsafe(`select count(*)::int as n from ${name} as r where r::text ~ '4111[ -]?1111'`)) as Array<{ n: number }>)[0]!.n > 0 ? [name] : []))
  expect(holding.flat()).toEqual([])
  // More than 500 euros: a second person is asked, and sees the letter as the script wrote it
  const saysYes = async (delivery: number, claim: string): Promise<any> => {
    const runId = await start(program, delivery)
    let asked: any
    await until('the lead is asked', async () => (asked = (await fine(program, lead, 'GET', `${AREA}/inbox`)).entries.find(({ kind }: any) => kind === 'approval')) !== undefined, 60_000)
    expect(claimsOf(delivery)).toEqual([])
    expect(JSON.stringify(await fine(program, lead, 'GET', `${AREA}/approvals/${asked.id}`))).toContain(`Delivery D-${delivery} came ${claim}`)
    await fine(program, lead, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })
    return end(runId)
  }
  expect((await saysYes(DEAR, '4 days late. We claim 600.00 EUR.')).state).toBe('done')
  expect(claimsOf(DEAR)).toHaveLength(1)
  // More than the day allows: not even with the yes of a person
  const tooDear = await saysYes(TOO_DEAR, '5 days late. We claim 225000.00 EUR.')
  expect([tooDear.state, tooDear.error, claimsOf(TOO_DEAR)]).toEqual(['failed', { code: 'over_limit', step: 'send' }, []])
  await killProcess(program)
})
