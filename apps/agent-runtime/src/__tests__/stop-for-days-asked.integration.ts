/**
 * An agent of another platform has given ours a case over A2A, and ours is stopped and repaired meanwhile (#2215, docs/agents/stops.md#a-task-of-another-platform). The case goes on as a new run. Whoever
 * asked has canceled nothing: their task keeps its number, and each way in which they can hear of it tells them how it ends, and never that it was canceled.
 * The same for a message in a conversation is in asked-talks.integration.ts.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { asking, type AskedWorld, askedWorld, callerKey, serve } from './asked-world.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

/** It rests for a moment, so a stop meets it before its second step. Its result says which version has done it. */
const files = (says: string) => asking('rests', (text) => text.replace('steps:\n', 'steps:\n  - { id: rest, title: A short rest, kind: wait, for: 2s }\n').replace('deadline: 1d', `output: { told: "${says}: \${input.order}" }\ndeadline: 1d`), '${input.order}')

let w: AskedWorld
let receiver: Receiver
let ca = ''
let olga: TestCaller
let partner: TestCaller

beforeAll(async () => {
  const certificates = await testCertificates()
  ca = join(tmpdir(), `asked-${crypto.randomUUID()}.pem`)
  await writeFile(ca, certificates.ca)
  receiver = new Receiver(certificates.server)
  w = await askedWorld((text) => `${text}network: { insideHosts: [localhost], certificates: ["${ca}"] }\n`, files('wrong'), ['a2a', 'files', 'programs', 'flows'])
  const ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  olga = await addPerson(w.program, 'Olga', { finance: ['operator'] })
  partner = await callerKey(w.program)
  await serve(w.program, ['rests'], [partner])
  const { status, body } = await call(w.program, ada, 'POST', '/api/v1/areas/finance/webhooks/hosts', { host: receiver.host, secret: null, reason: 'For a test' })
  expect([status, body]).toEqual([201, expect.anything()])
})
afterAll(async () => {
  await w?.drop()
  await Promise.all([receiver?.stop(), rm(ca, { force: true })])
})

const rpc = async (method: string, params: unknown): Promise<{ result?: any; error?: any }> =>
  (await call(w.program, partner, 'POST', '/a2a/finance/rests', { jsonrpc: '2.0', id: 1, method, params }, { 'a2a-version': '1.0' })).body
const asOlga = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await call(w.program, olga, method, `/api/v1/areas/finance${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const begin = async (order: string): Promise<any> => {
  const { result, error } = await rpc('SendMessage', {
    message: { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ data: { order } }] }, configuration: { returnImmediately: true, taskPushNotificationConfig: { url: receiver.address(order) } },
  })
  if (!result) throw new Error(JSON.stringify(error))
  return result.task
}
const taskOf = async (id: string): Promise<any> => (await rpc('GetTask', { id })).result
const told = (task: any): unknown => task.artifacts?.flatMap(({ parts }: any) => parts).find(({ data }: any) => data)?.data
const stop = async (waiting: number): Promise<string> => {
  const { stopId } = (await asOlga('POST', '/stops', { covers: 'area', form: 'pause', reason: 'It names a wrong discount.' })).stop
  await until('the cases wait', async () => (await asOlga('GET', `/stops/${stopId}/cases`)).counts.waiting === waiting)
  return stopId
}
/** All that the receiver heard of this task, one after the other. */
const heard = (order: string): string[] => receiver.got.filter(({ path }) => path.endsWith(`/${order}`)).map(({ body }) => ((body as any).task ?? (body as any).statusUpdate).status.state)
/** What an open line says, to its end. */
async function line(id: string, signal: AbortSignal): Promise<string[]> {
  const answer = await fetch(w.at('rests'), { method: 'POST', signal, headers: { ...partner.headers, 'content-type': 'application/json', 'a2a-version': '1.0' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SubscribeToTask', params: { id } }) })
  return [...(await answer.text()).matchAll(/"state":"([A-Z_]+)"/g)].map(([, state]) => state!)
}

test('a task goes on with the same number, ends with the result of the repaired version, and nobody hears that it was canceled', async () => {
  const [one, two] = [await begin('A-1'), await begin('A-2')]
  const id = await stop(2)
  const lines = [one, two].map((task) => line(task.id, AbortSignal.timeout(50_000)))
  await activate(w.program, files('repaired'))
  // each look while it moves
  const seen = new Set<string>()
  let isOver = false
  const looks = (async () => {
    while (!isOver) for (const { id: task } of [one, two]) seen.add((await taskOf(task)).status.state)
  })()
  await asOlga('DELETE', `/stops/${id}`, { reason: 'It is repaired.', waiting: 'today' })
  for (const [n, { id: task }] of [one, two].entries()) {
    await until('its end', async () => (await taskOf(task)).status.state === 'TASK_STATE_COMPLETED')
    expect(told(await taskOf(task))).toEqual({ told: `repaired: A-${n + 1}` })
  }
  isOver = true
  await looks
  expect([...seen].filter((state) => !['TASK_STATE_WORKING', 'TASK_STATE_SUBMITTED', 'TASK_STATE_COMPLETED'].includes(state))).toEqual([])
  for (const states of await Promise.all(lines)) {
    expect(states.at(-1)).toBe('TASK_STATE_COMPLETED')
    expect(states).not.toContain('TASK_STATE_CANCELED')
  }
  await until('both calls back', () => ['A-1', 'A-2'].every((order) => heard(order).includes('TASK_STATE_COMPLETED')))
  for (const order of ['A-1', 'A-2']) expect(heard(order).filter((state) => state === 'TASK_STATE_CANCELED' || state === 'TASK_STATE_COMPLETED')).toEqual(['TASK_STATE_COMPLETED'])
  // in their list each stands once, and the one that did the work is another run
  const { tasks, totalSize } = (await rpc('ListTasks', { status: 'TASK_STATE_COMPLETED' })).result
  expect([totalSize, tasks.map((task: any) => task.id).toSorted()]).toEqual([2, [one.id, two.id].toSorted()])
  expect((await rpc('ListTasks', { status: 'TASK_STATE_CANCELED' })).result.totalSize).toBe(0)
  expect((await asOlga('GET', `/runs/${one.id}`)).state).toBe('canceled')
})

test('who cancels such a task afterwards ends the run that does its work now, and one that somebody has done by hand is canceled', async () => {
  const [goes, byHand] = [await begin('B-1'), await begin('B-2')]
  const id = await stop(2)
  await activate(w.program, files('again'))
  await asOlga('POST', `/stops/${id}/cases/by-hand`, { runs: [byHand.id], reason: 'Mia has called them.' })
  await until('it has ended', async () => (await taskOf(byHand.id)).status.state === 'TASK_STATE_CANCELED')
  // it waits on, as a new run
  await asOlga('POST', `/stops/${id}/cases/go`, { list: 'waiting', runs: [goes.id], release: 'today', passes: false, reason: 'They need their whole time again.' })
  await until('the new run waits', async () => ((await asOlga('GET', `/stops/${id}/cases`)).cases as Array<{ run: string }>).some(({ run }) => run !== goes.id))
  expect((await taskOf(goes.id)).status.state).toBe('TASK_STATE_WORKING')
  expect((await rpc('CancelTask', { id: goes.id })).result.status.state).toBe('TASK_STATE_CANCELED')
  await until('nothing waits any more', async () => (await asOlga('GET', `/stops/${id}/cases`)).counts.waiting === 0)
  await asOlga('DELETE', `/stops/${id}`, { reason: 'It is repaired.', waiting: 'today' })
  expect((await taskOf(goes.id)).status.state).toBe('TASK_STATE_CANCELED')
})
