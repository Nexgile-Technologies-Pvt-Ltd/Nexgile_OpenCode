/**
 * Connected Runtimes (docs/agents/connect-studio.md): the one-time code, the signature of each request, what a Runtime is told and what it
 * is not. A made-up Runtime signs its own requests here; what a real one does is in the scenarios of the tries.
 */
import type { StudioRuntime, StudioRuntimeList, StudioRuntimeMade, StudioRuntimeNumbers } from '@nexgile/platform-client'
import { MadeUpRuntime, TEST_AREA, type Sent, type Wrong } from '../../../apps/platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { admin, API, editor, nobody, owner, refusal, stranger, viewer, type Person } from '../people.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { atTheEnd, fixture, project, studio } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'runtimes', kind, priority, title, steps, expected, run })

const at = async (rest = '') => `${await studio()}/runtimes${rest}`
const clock = { get now() { return Date.now() } }
const service = { fetch: (url: string, init: RequestInit) => fetch(url.replace('http://api.test', API), { ...init, signal: init.signal ?? AbortSignal.timeout(60_000) }) }

let count = 0
async function made(name = `Made up ${process.pid}-${++count}`): Promise<StudioRuntimeMade> {
  const by = await admin(), one = await by.take<StudioRuntimeMade>(await at(), { method: 'POST', body: { name } })
  atTheEnd(async () => by.ask(await at(`/${one.runtime.id}`), { method: 'DELETE' }))
  return one
}
const shown = async (id: string, who: Promise<Person> = viewer()): Promise<StudioRuntime> => (await who).take(await at(`/${id}`))
async function connected(): Promise<MadeUpRuntime> {
  const { pairing } = await made(), program = new MadeUpRuntime(service, clock)
  same((await program.pair(pairing.code)).status, 200, 'pairing')
  await program.news()
  return program
}
/** Why the service did not take a request of a Runtime. */
const reasonOf = ({ status, body }: Sent): string => `${status} ${body?.error?.details?.reason ?? body?.error?.details?.[0]?.reason ?? body?.error?.code}`

const pairing: Scenario[] = [
  row('RUN-001', 'Function', 'P0', 'From the code to a connected Runtime', 'The Admin connects a Runtime and gets a code. A program uses it and tells how it is.', 'The page says waiting, then connected with its version, its areas and what it takes. The code is shown once.', async () => {
    const { runtime, pairing: { code } } = await made('Werk Süd 工厂')
    same([runtime.state, runtime.areas.length], ['waiting', 0], 'before the code is used')
    must(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/.test(code), 'the code has another form')
    const program = new MadeUpRuntime(service, clock)
    same((await program.pair(code)).status, 200, 'pairing')
    await program.news()
    const now = await shown(runtime.id)
    same([now.state, now.version, now.areas.map(({ id, isTest }) => [id, isTest]), now.takes], ['connected', '1.2.0', [['finance', false], ['try-out', true]], ['releases', 'try', 'tests']], 'what the page shows')
    must(!JSON.stringify(now).includes(code) && !JSON.stringify(now).includes(program.publicKey), 'the page shows the code or the key')
    return `${now.name}: connected`
  }),
  row('RUN-002', 'Security', 'P0', 'A code works once', 'Two programs use one code at the same moment. A third uses it later. Use an old code after a new one was made, and codes that nobody made.', 'One program is paired. All others get the same answer, which does not say why.', async () => {
    const one = await made()
    const both = await Promise.all([1, 2].map(() => new MadeUpRuntime(service, clock).pair(one.pairing.code)))
    same(both.map(({ status }) => status).sort(), [200, 400], 'two at once')
    const other = await made()
    await (await admin()).take(await at(`/${other.runtime.id}/code`), { method: 'POST' })
    const answers = [both.find(({ status }) => status === 400)!]
    for (const code of [one.pairing.code, other.pairing.code, 'AAAA-BBBB-CCCC-DDDD']) answers.push(await new MadeUpRuntime(service, clock).pair(code))
    same([...new Set(answers.map(reasonOf))], ['400 code_invalid'], 'the refusals')
    same([...new Set(answers.map(({ body }) => body.error.message))].length, 1, 'different sentences')
    return `${answers.length} refusals with the same words`
  }),
  row('RUN-003', 'Security', 'P0', 'Requests that are not from this Runtime', 'Send a request with another key, a changed body, path and method, without a signature, with an old time, with a time from tomorrow, and the same one twice.', 'Each is refused with 401. A right one after them works.', async () => {
    const program = await connected(), other = new MadeUpRuntime(service, clock)
    const wrongs: Array<[string, Wrong, string]> = [
      ['another key', { key: other.keys.privateKey }, 'signature_invalid'], ['another body', { signed: { body: '{}' } }, 'signature_invalid'], ['another path', { signed: { path: '/numbers' } }, 'signature_invalid'],
      ['another method', { signed: { method: 'GET' } }, 'signature_invalid'], ['no signature', { headers: { 'x-nexgile-signature': null } }, ''], ['a time of an hour ago', { time: Date.now() - 3_600_000 }, 'clock'],
      ['a time from tomorrow', { time: Date.now() + 86_400_000 }, 'clock'], ['another Runtime', { id: crypto.randomUUID() }, 'runtime_unknown'],
    ]
    for (const [what, wrong, reason] of wrongs) {
      const answer = await program.ask({}, wrong)
      must(answer.status === 401 && (reason === '' || reasonOf(answer) === `401 ${reason}`), `${what}: ${reasonOf(answer)}`)
    }
    const nonce = crypto.randomUUID().replaceAll('-', '')
    const twice = await Promise.all([program.ask({}, { nonce }), program.ask({}, { nonce })])
    same(twice.map(({ status }) => status).sort(), [200, 401], 'the same request twice')
    same((await program.ask()).status, 200, 'a right request')
    return `${wrongs.length + 1} refusals`
  }),
  row('RUN-004', 'Security', 'P0', 'Taking a key back works at once', 'A Runtime has a question open that waits for news. The Admin takes its key back. Then the Runtime asks again. Pair another program in its place.', 'The open question ends with 401 within seconds. The numbers stay. The new program works, the old one does not.', async () => {
    const program = await connected()
    await program.numbers({ started: 5, done: 5, costUsd: '0.10' })
    const { releases } = await program.news()
    // a release of another scenario is news too, and the program asks again at once
    const waits = async (digest: string | null): Promise<Sent> => {
      const answer = await program.ask({ wait: true, releases: digest })
      return answer.status === 200 ? waits(answer.body.releases?.digest ?? digest) : answer
    }
    const started = performance.now(), open = waits(releases?.digest ?? null)
    await Bun.sleep(700)
    same((await (await admin()).take<StudioRuntime>(await at(`/${program.id}/take-back`), { method: 'POST' })).state, 'taken_back', 'the state')
    const ended = await open, ms = Math.round(performance.now() - started)
    must(ended.status === 401 && ms < 8_000, `the open question answered ${ended.status} after ${ms} ms`)
    same((await program.ask()).status, 401, 'asking again')
    const { code } = await (await admin()).take<{ code: string }>(await at(`/${program.id}/code`), { method: 'POST' })
    const next = new MadeUpRuntime(service, clock)
    same([(await next.pair(code)).status, next.id, (await next.ask()).status, reasonOf(await program.ask())], [200, program.id, 200, '401 signature_invalid'], 'the program in its place')
    same((await (await viewer()).take<StudioRuntimeNumbers>(await at(`/${program.id}/numbers`))).days[0]?.started, 5, 'the numbers')
    return `the open question ended after ${ms} ms`
  }),
]

const rights: Scenario[] = [
  row('RUN-011', 'Security', 'P0', 'Who may connect a Runtime', 'Editor and viewer try to connect, rename, make a code, take a key back and remove. Globex and somebody without a session try everything.', '403 inside the organisation, 404 for Globex, 401 or 403 without a session. Everybody of the organisation sees the list.', async () => {
    const { runtime: { id } } = await made(), changes: Array<[string, string, unknown?]> = [['POST', '', { name: 'Mine' }], ['PATCH', `/${id}`, { name: 'Mine' }], ['POST', `/${id}/code`], ['POST', `/${id}/take-back`], ['DELETE', `/${id}`]]
    for (const [method, rest, body] of changes) {
      const ask = { method, ...(body !== undefined && { body }) }
      for (const who of [editor(), viewer()]) refusal(await (await who).ask(await at(rest), ask), 403, `${method} ${rest}`)
      refusal(await (await stranger()).ask(await at(rest), ask), 404, `Globex ${method}`)
      refusal(await nobody().ask(await at(rest), ask), [401, 403], `nobody ${method}`)
    }
    for (const rest of ['', `/${id}`, `/${id}/numbers`]) {
      must((await (await viewer()).ask(await at(rest))).status === 200, `a viewer does not see ${rest}`)
      refusal(await (await stranger()).ask(await at(rest)), 404, `Globex ${rest}`)
      refusal(await nobody().ask(await at(rest)), 401, `nobody ${rest}`)
    }
    const { orgId } = (await stranger()).org('globex-dev')
    refusal(await (await stranger()).ask(`/api/v1/orgs/${orgId}/studio/runtimes/${id}`), [403, 404], 'through the own organisation')
    return '27 requests refused'
  }),
  row('RUN-012', 'Negative', 'P1', 'Names that are none', 'Connect Runtimes called nothing, blanks, 101 characters, with a line break and with a hidden direction sign. Then one with 100 characters and one with HTML.', 'The first five are refused. The others are shown as they are.', async () => {
    for (const name of ['', '   ', 'x'.repeat(101), 'a\nb', 'a\u202Eb', null, 7]) refusal(await (await admin()).ask(await at(), { method: 'POST', body: { name } }), 400, short(name))
    for (const name of ['ü'.repeat(100), '<img src=x onerror=alert(1)>']) same((await made(name)).runtime.name, name, 'the name')
    return '7 refused, 2 taken'
  }),
  row('RUN-013', 'Data integrity', 'P1', 'Removing a Runtime', 'Remove a connected Runtime that told numbers. It asks again. Ask for its page.', 'It is not known any more, its page and its numbers are gone, and the others are untouched.', async () => {
    const [gone, stays] = [await connected(), await connected()]
    await gone.numbers({ started: 1 })
    same((await (await admin()).ask(await at(`/${gone.id}`), { method: 'DELETE' })).status, 204, 'removing')
    same(reasonOf(await gone.ask()), '401 runtime_unknown', 'its next request')
    for (const rest of [`/${gone.id}`, `/${gone.id}/numbers`]) refusal(await (await viewer()).ask(await at(rest)), 404, rest)
    same((await stays.ask()).status, 200, 'the other one')
    return 'gone, and the other one works on'
  }),
]

const told: Scenario[] = [
  row('RUN-021', 'Data integrity', 'P0', 'Numbers are never counted twice', 'Tell the numbers of a day three times, with more runs each time, and two packages in one request. Then a cost that is a word, a cost with too many digits, half a run, a negative number and a day that is none.', 'The newest numbers hold. The wrong ones are refused and change nothing.', async () => {
    const program = await connected(), day = new Date().toISOString().slice(0, 10)
    for (const started of [1, 4, 9]) same((await program.numbers({ day, started, done: started, costUsd: '0.123456' }, { day, package: 'letters', started: 2, failed: 2 })).status, 200, 'telling')
    for (const wrong of [{ started: -1 }, { day: '2027-02-30' }, { costUsd: 'free' }, { costUsd: '0.1000000000000001' }, { started: 1.5 }]) same((await program.numbers(wrong)).status, 400, short(wrong))
    const { days, packages } = await (await viewer()).take<StudioRuntimeNumbers>(await at(`/${program.id}/numbers?days=7`))
    same([days.length, days[0]!.started, days[0]!.failed, days[0]!.costUsd], [1, 11, 2, '0.123456'], 'the day')
    same(packages.map((one) => [one.package, one.started]), [['refunds', 9], ['letters', 2]], 'the packages')
    for (const query of ['days=0', 'days=401', 'days=x']) refusal(await (await viewer()).ask(await at(`/${program.id}/numbers?${query}`)), 400, query)
    return '3 times told, 11 runs'
  }),
  row('RUN-022', 'Security', 'P0', 'A Runtime cannot send texts where ids belong', 'Tell an area whose id is a sentence with a name, a trouble with a text, a field that nobody knows with a letter of a customer, and 1 MB.', 'A sentence in the place of an id is refused, the unknown field is left out, and nothing of it is on the page or in the answer.', async () => {
    const program = await connected(), secret = 'Henrietta Oakhollow wants her money back'
    for (const over of [{ areas: [{ ...TEST_AREA, id: secret }] }, { health: { ready: true, parts: [secret], troubles: [] } }, { health: { ready: true, parts: [], troubles: [{ code: secret, count: 1 }] } }]) {
      const answer = await program.ask(over)
      same(answer.status, 400, short(over, 60))
      must(!JSON.stringify(answer.body).includes('Henrietta'), 'the answer repeats the text')
    }
    same((await program.ask({ letter: secret })).status, 200, 'an unknown field')
    const large = await program.send('POST', '/ask', JSON.stringify({ x: 'x'.repeat(1_100_000) }))
    must(large.status === 413 || large.status === 400, `1.1 MB answered ${large.status}`)
    must(!JSON.stringify(await shown(program.id)).includes('Henrietta'), 'the page shows the text')
    return '3 texts refused, 1 left out'
  }),
  row('RUN-023', 'Isolation', 'P0', 'A Runtime hears only its own orders', 'Start a try in one Runtime. Another Runtime of the organisation asks for orders, for the draft of this try, and answers it.', 'Only the right one gets it. The other one gets no draft, and its answer changes nothing.', async () => {
    const [mine, other] = [await connected(), await connected()], { id } = await project(fixture('refund'))
    const { tries: [one] } = await (await owner()).take<{ tries: Array<{ id: string }> }>(`${await studio()}/projects/${id}/tries`, { method: 'POST', body: { runtimeId: mine.id, area: 'try-out', version: 1, models: [null], start: { kind: 'workflow', id: 'refund' }, input: { invoiceId: 'inv-1', letter: 'x' } } })
    same((await other.news()).orders.length, 0, 'orders of the other one')
    const [order] = (await mine.news()).orders
    must(order, 'the right Runtime gets no order')
    must((await other.package(order.id)).status >= 400, 'the other one gets the draft')
    await other.answer(order.id, { state: 'done', result: {} })
    same((await mine.package(order.id)).status, 200, 'the draft for the right one')
    const { try: { state } } = await (await viewer()).take<{ try: { state: string } }>(`${await studio()}/projects/${id}/tries/${one!.id}`)
    must(['waiting', 'running'].includes(state), `the answer of the other one made it ${state}`)
    return `the try is ${state}`
  }),
  row('RUN-024', 'Resilience', 'P1', 'A Runtime with a wrong clock', 'Tell that the clock of the server is ten minutes behind, and that of another one three seconds.', 'The page shows the ten minutes and says nothing about the three seconds.', async () => {
    const program = await connected()
    same((await program.ask({ clockBehindMs: 600_000 })).status, 200, 'telling')
    const behind = (await shown(program.id)).clockBehindMs
    must(behind !== null && Math.abs(behind - 600_000) < 5_000, `the page says ${behind}`)
    await program.ask({ clockBehindMs: 3_000 })
    same((await shown(program.id)).clockBehindMs, null, 'three seconds')
    return `${behind} ms behind`
  }),
  row('RUN-025', 'Function', 'P1', 'The Runtimes of the organisation', 'Read the list as viewer.', 'The Runtime of the scenarios is there, connected, with its areas for tests and their models. No key and no address is in the answer.', async () => {
    const { runtimes, limit } = await (await viewer()).take<StudioRuntimeList>(await at())
    const real = runtimes.find(({ name }) => name === 'Scenarios')
    must(real?.state === 'connected' && real.health?.ready, `it is ${real?.state}`)
    must(real.areas.filter(({ isTest }) => isTest).every(({ models }) => models.length > 0), 'an area for tests names no models')
    must(!/https?:\/\/|sk-|BEGIN/.test(JSON.stringify(real)), 'an address or a key is in the answer')
    return `${runtimes.length} of ${limit}; ${real.areas.length} areas`
  }),
]

export default [...pairing, ...rights, ...told]
