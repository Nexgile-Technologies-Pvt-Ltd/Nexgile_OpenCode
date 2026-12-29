/**
 * Every ready project of the app store, from its signed release to its first answer in a trial (HST-2), with nothing made up but the place of the machines and the maker of the models: what a
 * person presses is all that is done here. The first project finds no trial; each of the others finds a trial that has the ones before it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { filesOfReady, READY_IDS, type ReadyId } from '@nexgile/agent-spec/app-store'
import { StudioProject, StudioRelease, StudioTrialOffer } from '@nexgile/platform-client'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { type Browser, type RealWorld, realWorld } from './real-world.ts'

/** Something that fits the schema: the first of several, and as little as it takes. */
function fitting(schema: any): unknown {
  if (schema.const !== undefined) return schema.const
  if (schema.enum) return schema.enum[0]
  const several = schema.anyOf ?? schema.oneOf
  if (several) return fitting(several[0])
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type
  if (type === 'object') return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([name, of]) => [name, fitting(of)]))
  if (type === 'array') return Array.from({ length: schema.minItems ?? 1 }, () => fitting(schema.items))
  if (type === 'integer' || type === 'number') return schema.minimum ?? 1
  if (type === 'boolean') return true
  if (schema.format === 'date') return '2027-05-03'
  if (schema.format === 'decimal' || schema.pattern) return '120.00'
  return 'An answer of the made-up model'.padEnd(schema.minLength ?? 0, '.').slice(0, schema.maxLength)
}
/** Every request that came to the maker of the models. */
let asked: any[] = []
function answer(request: any): object[] {
  asked.push(request)
  const system = typeof request.system === 'string' ? request.system : request.system.map(({ text }: any) => text).join('\n')
  const schema = JSON.parse(system.slice(system.indexOf('{', system.lastIndexOf('# Your answer'))))
  return [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1_000, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify(fitting(schema)) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 200 } },
    { type: 'message_stop' },
  ]
}

let all: RealWorld
let mine: Browser
beforeAll(async () => {
  all = await realWorld(answer)
  const { owner } = all.c.members.A
  expect((await all.app.call(owner, 'POST', `${all.studio}/signing/key`, { heldBy: 'studio', name: 'Acme releases', instead: null })).status).toBe(200)
  mine = all.browser(all.c.members.A.editor)
}, 60_000)
afterAll(() => all?.close())

const ok = ({ status, body, text }: Answer, expected = 200): any => {
  if (status !== expected) throw new Error(`${status} ${text.slice(0, 600)}`)
  return body
}
const decoder = new TextDecoder()
/** "Use it", ask for a release for tests, and sign it. */
async function released(id: ReadyId): Promise<{ projectId: string; release: StudioRelease }> {
  const { app, w, studio, c: { members: { A } } } = all
  const files = [...(await filesOfReady(id))].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))
  const { id: projectId } = StudioProject.parse(ok(await app.call(A.editor, 'POST', `${studio}/projects`, { title: id, files }), 201))
  const at = `${studio}/projects/${projectId}/releases`
  const { id: releaseId } = StudioRelease.parse(ok(await app.call(A.owner, 'POST', at, { version: 1, words: 'To try it.', forTests: true }), 201))
  const { key } = ok(await app.call(A.owner, 'GET', `${studio}/signing`))
  const release = StudioRelease.parse(ok(await app.call(await w.signIn(A.owner.email, { prompt: 'login' }), 'POST', `${at}/${releaseId}/sign`, { keyId: key.id })))
  return { projectId, release }
}
/** Where the answers of the made-up model bring a run to a person, and to whom. The others end by themselves. */
const ASKS: Partial<Record<ReadyId, { about: 'question' | 'approval'; role: string }>> = {
  'leave-request': { about: 'question', role: 'manager' }, 'it-tickets': { about: 'question', role: 'it-on-call' }, 'late-delivery': { about: 'question', role: 'planner' }, 'maker-reviewer': { about: 'approval', role: 'finance-lead' },
}
const times: Record<string, number> = {}
let calls = 0

/** Somebody in the trial, and what its Console asks. */
async function inTrial(browser: Browser, to: string) {
  const page = await browser.open(to)
  expect([page.status, page.address.slice(new URL(page.address).origin.length)]).toEqual([200, to])
  const { origin } = new URL(page.address)
  const ask = async (path: string, body?: object, expected = 200) => {
    const init = body && { method: 'POST', body: JSON.stringify(body) }
    const { status, text } = await browser.go(`${origin}/api/v1/areas/trial${path}`, { ...init, headers: { accept: 'application/json', 'content-type': 'application/json', origin } })
    if (status !== expected) throw new Error(`${path} ${status} ${text}`)
    return JSON.parse(text)
  }
  /** Until it ends, or waits for somebody. */
  const settled = async (runId: string, isAnswered = false) => {
    for (let turn = 0; turn < 400; turn++) {
      const run = await ask(`/runs/${runId}`)
      if (!['queued', 'running', ...(isAnswered ? ['waiting'] : [])].includes(run.state)) return run
      await Bun.sleep(50)
    }
    throw new Error(`the run ${runId} does not settle`)
  }
  return { ask, settled }
}

test.each([...READY_IDS])('%s', async (id) => {
  const { app, studio, c: { members: { A } }, until } = all
  const { projectId, release } = await released(id)
  const trial = `${studio}/projects/${projectId}/releases/${release.id}/trial`
  asked = []
  const began = performance.now()
  // the one press
  const { plan, trial: made } = StudioTrialOffer.parse(ok(await app.call(A.editor, 'POST', trial, {}), 201))
  expect(plan.obstacles).toEqual([])
  await until(made!.id, (look) => look.release?.releaseId === release.id && look.release.state !== 'waiting', 60_000)
  const { sent } = StudioTrialOffer.parse(ok(await app.call(A.editor, 'GET', trial)))
  expect(sent).toMatchObject({ state: 'active', problem: null, answered: plan.systems.map(({ name }) => name).sort() })

  // "Open the start form": the page has the example filled in
  const { workflow, trigger, example: first } = plan.starts[0]!
  const start = `${sent!.package}.${workflow}.${trigger}`
  const { ask, settled } = await inTrial(mine, `/areas/trial/starts/${start}?example=${first!.id}`)
  const form = await ask(`/starts/${start}/form`)
  const { input } = form.examples.find((one: any) => one.id === first!.id)

  // "Start"
  const { runId } = await ask(`/workflows/${workflow}/runs`, { input, package: sent!.package, trigger, ...(form.needsPerson && { inMyName: true }) }, 201)
  const run = await settled(runId)
  times[id] = Math.round(performance.now() - began)
  calls += asked.length
  expect(asked.length).toBeGreaterThan(0)
  expect(run).toMatchObject(id in ASKS ? { state: 'waiting', error: null, waitsFor: [ASKS[id]!] } : { state: 'done', error: null, waitsFor: [] })
  expect(times[id]).toBeLessThan(60_000)

  if (ASKS[id]?.about !== 'approval') return
  // the content checks hold in a trial as everywhere: the maker of the models gets no bank account, neither that of the letter nor that of the made-up system
  expect(JSON.stringify(input)).toContain('DE02 1203')
  expect(JSON.stringify(asked)).toContain('[iban 1 ')
  expect(JSON.stringify(asked).replaceAll(' ', '')).not.toContain('DE021203')
  // and so does an approval: nothing is changed before a yes, whoever started the case cannot give it, and somebody else can
  const approval = run.waitsFor[0].id
  const changes = async () => (await ask(`/runs/${runId}/events`)).events.filter(({ event }: any) => event.type === 'action.done' && event.requestKey === 'change').length
  expect(await changes()).toBe(0)
  expect(await ask(`/approvals/${approval}/decide`, { answer: 'yes' })).toMatchObject({ outcome: 'refused', problem: { code: 'own' } })
  const other = await inTrial(all.browser(A.owner), '/areas/trial/inbox')
  expect(await other.ask(`/approvals/${approval}/decide`, { answer: 'yes' })).toMatchObject({ outcome: 'taken' })
  expect(await other.settled(runId, true)).toMatchObject({ state: 'done', error: null })
  expect(await changes()).toBe(1)
}, 120_000)

test('each call of a model counts for the limit of the trial', async () => {
  console.log(Object.entries(times).map(([id, ms]) => `${id} ${ms} ms`).join(', '))
  // 1,000 tokens in and 200 out, for 2 and 10 US dollars a million
  expect(Number((await all.look()).trial!.spentUsd)).toBeCloseTo(calls * (0.002 + 0.002), 6)
})
