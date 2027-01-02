/**
 * A program has begun a case over the REST API, or an agent of somebody else has with a tool, and our agent is stopped and repaired meanwhile (#2215,
 * docs/agents/programs.md#when-the-work-goes-on-as-a-new-run). The case goes on as a new run, of which the program has no number. Each way in which it can wait for the end
 * tells it how the work ends, and never that it was canceled: else it would do the work a second time, or nobody would.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { asking, type AskedWorld, askedWorld, tokenOf } from './asked-world.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { type LibraryError, type LibraryRun, type OwnLibrary, startLibrary } from './own-library.ts'
import { calls } from './programs-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)

const AREA = '/api/v1/areas/finance'
/** It rests for a moment, so a stop meets it before its second step. Its result says which version has done it. */
const files = (says: string) => ({
  ...asking('rests', (text) => text.replace('steps:\n', 'steps:\n  - { id: rest, title: A short rest, kind: wait, for: 1s }\n').replace('deadline: 1d', `output: { told: "${says}: \${input.order}" }\ndeadline: 1d`), '${input.order}'),
  ...asking('fails', (text) => text.replace('result: taken }', 'result: refused, state: failed }')),
})

let w: AskedWorld
let receiver: Receiver
let ca = ''
let ada: TestCaller
let olga: TestCaller
/** The program, and the library with its key. */
let erp: TestCaller
let finance: OwnLibrary
beforeAll(async () => {
  const certificates = await testCertificates()
  ca = join(tmpdir(), `programs-${crypto.randomUUID()}.pem`)
  await writeFile(ca, certificates.ca)
  receiver = new Receiver(certificates.server)
  w = await askedWorld((text) => `${text}network: { insideHosts: [localhost], certificates: ["${ca}"] }\n`, files('wrong'), ['files', 'programs', 'flows', 'budgets', 'settings'])
  ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  olga = await addPerson(w.program, 'Olga', { finance: ['operator'] })
  erp = await addKey(w.program, 'finance', 'operator')
  finance = startLibrary({ address: w.at('').replace(/\/a2a\/finance\/$/, ''), accessKey: tokenOf(erp), area: 'finance' })
  await calls(w.program, receiver)
  await calls(w.program, receiver, { asHost: true })
})
afterAll(async () => {
  finance?.end()
  await w?.drop()
  await Promise.all([receiver?.stop(), rm(ca, { force: true })])
})

const as = async (who: TestCaller, method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await call(w.program, who, method, `${AREA}${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const begin = (order: string): Promise<LibraryRun> => finance.start('rests', { order }, { key: order, webhook: { address: receiver.address(order) } })
const stop = async (waiting: number): Promise<string> => {
  const { stopId } = (await as(olga, 'POST', '/stops', { covers: 'area', form: 'pause', reason: 'It names a wrong discount.' })).stop
  await until('the cases wait', async () => (await as(olga, 'GET', `/stops/${stopId}/cases`)).counts.waiting === waiting)
  return stopId
}
const goOn = (stopId: string) => as(olga, 'DELETE', `/stops/${stopId}`, { reason: 'It is repaired.', waiting: 'today' })
/** What an address heard of the end of a run, of the run with which its work began. */
const heard = (path: string, run: string): Array<[string, string, string | undefined]> =>
  receiver.got.filter((one) => one.path.endsWith(`/${path}`)).map(({ body }) => body as any).filter(({ type, data }) => (type === 'run.done' || type === 'run.failed') && (data.run === run || data.firstRun === run)).map(({ type, data }) => [type, data.run, data.firstRun])
const state = async (who: TestCaller, run: string): Promise<any> => await as(who, 'GET', `/runs/${run}`)
/** All events of a run as a program reads them that asks for page after page. */
async function pages(run: string, limit = 500, from = 0): Promise<Array<{ number: number; type: string; name: string }>> {
  const all: Array<{ number: number; type: string; name: string }> = []
  for (let after = from; ;) {
    const { events, more } = await as(erp, 'GET', `/runs/${run}/events?after=${after}&limit=${limit}`)
    all.push(...events.map(({ number, event }: any) => ({ number, type: event.type, name: `${event.type} ${event.result ?? event.step ?? ''}` })))
    after = all.at(-1)?.number ?? after
    if (!more) return all
  }
}
/** What an open line says, to its end. */
async function line(path: string, signal: AbortSignal, after = 0, isEnd: (name: string, data: any) => boolean = () => false): Promise<Array<{ id: string; name: string; data: any }>> {
  const answer = await fetch(`${w.at('').replace('/a2a/finance/', '')}${AREA}${path}`, { signal, headers: { ...erp.headers, accept: 'text/event-stream', ...(after > 0 && { 'last-event-id': String(after) }) } })
  const all: Array<{ id: string; name: string; data: any }> = []
  let text = ''
  for await (const piece of answer.body!.pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) {
    text += piece
    const blocks = text.split('\n\n')
    text = blocks.pop()!
    for (const block of blocks) {
      const field = (name: string) => new RegExp(`^${name}: (.*)$`, 'm').exec(block)?.[1] ?? ''
      if (field('event') === 'alive' || field('data') === '') continue
      const one = { id: field('id'), name: field('event'), data: JSON.parse(field('data')) }
      all.push(one)
      if (isEnd(one.name, one.data)) return all
    }
  }
  return all
}
/** The tool with which an agent of somebody else asks how it stands. */
async function tool(run: string): Promise<any> {
  const { body } = await call(w.program, erp, 'POST', `${AREA}/workflows/orders/rests/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'state_of_run', arguments: { run } } }, { accept: 'application/json, text/event-stream' })
  return (typeof body === 'string' ? JSON.parse(/^data: (\{.*)$/m.exec(body)![1]!) : body).result.structuredContent
}

test('a program that waits for a case gets the result of the repaired version, in each way in which it can wait', async () => {
  const [one, two] = [await begin('A-1'), await begin('A-2')]
  const id = await stop(2)
  const lines = [one, two].map((run) => line(`/runs/${run.id}/events`, AbortSignal.timeout(60_000)))
  let ends = 0
  const area = line('/events', AbortSignal.timeout(60_000), 0, (name) => name === 'run.done' && (ends += 1) === 2)
  const results = [one, two].map((run) => run.result({ limitMs: 60_000 }))
  await activate(w.program, files('repaired'))
  // each look while it moves
  const [seen, said] = [new Set<string>(), new Set<string>()]
  let isOver = false
  const looks = (async () => {
    while (!isOver) for (const run of [one, two]) {
      seen.add((await state(erp, run.id)).state)
      said.add((await tool(run.id)).state)
    }
  })()
  await goOn(id)
  expect((await Promise.all(results)).map(({ output }: any) => output)).toEqual([{ told: 'repaired: A-1' }, { told: 'repaired: A-2' }])
  isOver = true
  await looks
  expect([...seen].filter((state) => !['queued', 'running', 'waiting', 'paused', 'done'].includes(state))).toEqual([])
  expect([...said].filter((state) => state !== 'working' && state !== 'done')).toEqual([])

  const next = new Map<string, string>()
  for (const [n, run] of [one, two].entries()) {
    // whoever comes later with the number that they have, or begins the same case again
    const now = await state(erp, run.id)
    expect([now.state, now.repeats.run, now.id === run.id]).toEqual(['done', run.id, false])
    next.set(run.id, now.id)
    expect((await finance.run(run.id).result({ limitMs: 20_000 })).output).toEqual({ told: `repaired: A-${n + 1}` })
    expect(await tool(run.id)).toMatchObject({ state: 'done', run: run.id, output: { told: `repaired: A-${n + 1}` } })
    for (const [again, leadsTo] of [[await begin(`A-${n + 1}`), run.id], [await finance.start('rests', { order: `A-${n + 1}` }), now.id]] as const) expect([again.isNew, again.id]).toEqual([false, leadsTo])
    // a person sees both as they are
    const before = await state(olga, run.id)
    expect([before.id, before.state, before.error.code, before.repeatedBy.map(({ id }: any) => id)]).toEqual([run.id, 'canceled', 'goes_on_as_new', [now.id]])
  }

  for (const [n, events] of (await Promise.all(lines)).entries()) {
    const run = [one, two][n]!.id
    expect(events.map(({ id }) => Number(id))).toEqual(events.map((_, index) => index + 1))
    expect(events.map(({ data }) => data.number)).toEqual(events.map((_, index) => index + 1))
    expect(events.filter(({ name }) => name === 'run.done' || name === 'run.failed' || name === 'run.goes_on').map(({ name, data }) => [name, data.run, data.firstRun])).toEqual([['run.done', next.get(run), run]])
    expect([...new Set(events.map(({ data }) => data.run))]).toEqual([run, next.get(run)!])
    // the same as JSON, page by page, and from each place on
    const all = await pages(run)
    expect(all.map(({ number }) => number)).toEqual(events.map((_, index) => index + 1))
    expect(await pages(run, 1)).toEqual(all)
    for (const { number } of all) expect((await pages(run, 3, number)).map((one) => one.number)).toEqual(all.slice(number).map((one) => one.number))
    const cut = events.findIndex(({ data }) => data.run !== run)
    for (const after of [cut - 1, cut, cut + 1, events.length - 1]) expect((await line(`/runs/${run}/events`, AbortSignal.timeout(10_000), after)).map(({ id }) => Number(id))).toEqual(events.slice(after).map(({ id }) => Number(id)))
    for (const [after, of] of [[0, undefined], [all.length - 1, next.get(run)]] as const) expect((await as(erp, 'GET', `/runs/${run}/events?after=${after}`)).run).toBe(of)
    const nothing = await fetch(`${w.at('').replace('/a2a/finance/', '')}${AREA}/runs/${run}/events`, { headers: { ...erp.headers, accept: 'text/event-stream', 'last-event-id': String(events.length) } })
    expect(nothing.status).toBe(204)
  }

  const ofArea = (await area).filter(({ name }) => name === 'run.done' || name === 'run.failed' || name === 'run.goes_on')
  for (const { id: run } of [one, two]) expect(ofArea.filter(({ data }) => data.run === run || data.firstRun === run).map(({ name, data }) => [name, data.run])).toEqual([['run.goes_on', run], ['run.done', next.get(run)]])

  await until('all calls', () => [one, two].every(({ id: run }, n) => heard('agents', run).length > 0 && heard(`A-${n + 1}`, run).length > 0))
  await Bun.sleep(500)
  for (const [n, { id: run }] of [one, two].entries()) for (const path of ['agents', `A-${n + 1}`]) expect(heard(path, run)).toEqual([['run.done', next.get(run)!, run]])
})

test('two repairs: the number of the first run leads to the third one', async () => {
  const run = await begin('B-1')
  const result = run.result({ limitMs: 60_000 })
  const first = await stop(1)
  await activate(w.program, files('better'))
  // it goes on as a new run, and waits on at the same stop
  await as(olga, 'POST', `/stops/${first}/cases/go`, { list: 'waiting', runs: [run.id], release: 'today', passes: false, reason: 'It needs its whole time again.' })
  let second = ''
  await until('the second run waits', async () => {
    const [held] = (await as(olga, 'GET', `/stops/${first}/cases`)).cases
    return held !== undefined && held.run !== run.id && (second = held.run) !== ''
  })
  expect(['running', 'waiting', 'paused']).toContain((await state(erp, run.id)).state)
  await activate(w.program, files('best'))
  await goOn(first)
  expect((await result).output).toEqual({ told: 'best: B-1' })
  const third = (await state(erp, run.id)).id
  expect(new Set([run.id, second, third]).size).toBe(3)
  const all = await pages(run.id)
  expect(all.map(({ number }) => number)).toEqual(all.map((_, index) => index + 1))
  expect(all.filter(({ type }) => type === 'run.finished').map(({ name }) => name)).toEqual(['run.finished done'])
  for (const { number } of all) expect((await pages(run.id, 2, number)).map((one) => one.number)).toEqual(all.slice(number).map((one) => one.number))
  // whoever has the number of the second one hears the same end
  expect((await finance.run(second).result({ limitMs: 20_000 })).output).toEqual({ told: 'best: B-1' })
  await until('its call', () => heard('B-1', run.id).length > 0)
  expect(heard('B-1', run.id)).toEqual([['run.done', third, run.id]])
})

test('an operator repeats a case that has failed: the address that its program has named hears how it ends this time, and of which run that is', async () => {
  const run = await finance.start('fails', { order: 'D-1' }, { webhook: { address: receiver.address('D-1') } })
  await until('it has failed', () => heard('D-1', run.id).length === 1)
  const { runId } = await as(olga, 'POST', `/runs/${run.id}/repeat`, { step: 'done', reason: 'The shop has asked for it.' })
  await until('its second end', () => heard('D-1', run.id).length === 2)
  expect(heard('D-1', run.id)).toEqual([['run.failed', run.id, undefined], ['run.failed', runId, run.id]])
  // it is another case of work for the program: the number of the first run says how that one ended
  expect((await state(erp, run.id)).id).toBe(run.id)
})

test('between two runs a case is in the list of its stop, its program hears nothing, and once somebody has done it by hand it hears that it was canceled', async () => {
  await activate(w.program, files('wrong'))
  const [one, two] = [await begin('C-1'), await begin('C-2')]
  const id = await stop(2)
  const line2 = line(`/runs/${two.id}/events`, AbortSignal.timeout(60_000))
  // so many have begun today already that only one more may
  await activate(w.program, files('once more'))
  const budget = (runs: number, replaces: number | null) => as(ada, 'PUT', '/settings/budgets.cases', { value: { for: 'area', per: 'day', runs, atEnd: 'refuse', says: 'Enough for today.' }, replaces, reason: 'Not more today.' })
  const { number } = await budget(1_000, null)
  await budget(Number((await as(olga, 'GET', '/budgets')).budgets[0].all.used) + 1, number)
  await as(olga, 'POST', `/stops/${id}/cases/go`, { list: 'waiting', runs: [one.id], release: 'today', passes: true, reason: 'This one first.' })
  expect((await one.result({ limitMs: 30_000 })).output).toEqual({ told: 'once more: C-1' })
  await as(olga, 'POST', `/stops/${id}/cases/go`, { list: 'waiting', runs: [two.id], release: 'today', passes: true, reason: 'This one too.' })
  let held: any
  await until('there is no budget for it', async () => (held = (await as(olga, 'GET', `/stops/${id}/cases`)).cases[0])?.said?.problem === 'budget_over')
  expect([held.run, held.said.state, held.deadline]).toEqual([two.id, 'on_its_way', null])
  expect((await state(olga, two.id)).state).toBe('canceled')
  expect([(await state(erp, two.id)).state, (await state(erp, two.id)).error, (await tool(two.id)).state]).toEqual(['paused', null, 'working'])
  expect((await pages(two.id)).filter(({ type }) => type === 'run.finished')).toEqual([])
  expect([heard('C-2', two.id), heard('agents', two.id)]).toEqual([[], []])
  // the stop is taken away: it is still there, because this case has not gone on
  await goOn(id)
  expect((await as(olga, 'GET', `/stops/${id}/cases`)).counts.waiting).toBe(1)

  expect((await as(olga, 'POST', `/stops/${id}/cases/by-hand`, { runs: [two.id], reason: 'Mia has called them.' })).ended).toBe(1)
  expect((await state(erp, two.id)).state).toBe('canceled')
  await until('both calls', () => heard('C-2', two.id).length > 0 && heard('agents', two.id).length > 0)
  for (const path of ['C-2', 'agents']) expect(heard(path, two.id)).toEqual([['run.failed', two.id, undefined]])
  expect((await line2).filter(({ name }) => name.startsWith('run.') && name !== 'run.stopped' && name !== 'run.started').map(({ name, data }) => [name, data.result, data.code])).toEqual([['run.failed', 'canceled', 'canceled'], ['run.settled', undefined, undefined]])
  expect((await as(olga, 'GET', `/stops/${id}/cases`)).counts.waiting).toBe(0)
  expect(await finance.run(two.id).result({ limitMs: 20_000 }).catch(({ said }: LibraryError) => [said.name, said.state])).toEqual(['RunFailed', 'canceled'])
})
