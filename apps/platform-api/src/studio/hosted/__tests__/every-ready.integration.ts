/**
 * Every ready project of the app store, from its signed release to its first answer in a trial (HST-2), with nothing made up but the place of the machines and the maker of the models: what a
 * person presses is all that is done here. The first project finds no trial; each of the others finds a trial that has the ones before it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { filesOfReady, READY_IDS, type ReadyId } from '@nexgile/agent-spec/app-store'
import { StudioProject, StudioRelease, StudioTrialOffer } from '@nexgile/platform-client'
import { answerMessages, MADE_UP_USAGE } from '../../../../../../infra/dev/made-up-messages.ts'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { type Browser, type RealWorld, realWorld } from './real-world.ts'

/** Every request that came to the maker of the models. */
let asked: unknown[] = []

let all: RealWorld
let mine: Browser
beforeAll(async () => {
  all = await realWorld((headers, body) => {
    asked.push(body)
    return answerMessages(headers, body)
  })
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
  'leave-request': { about: 'question', role: 'manager' }, 'it-tickets': { about: 'question', role: 'it-on-call' }, 'late-delivery': { about: 'question', role: 'planner' }, 'set-up-project': { about: 'approval', role: 'project-lead' }, 'maker-reviewer': { about: 'approval', role: 'finance-lead' },
  // for one industry (LIB-4)
  'incoming-claims': { about: 'question', role: 'claims-clerk' },
  'car-claim': { about: 'question', role: 'claims-clerk' }, 'contract-answers': { about: 'question', role: 'service-team' },
  appointment: { about: 'question', role: 'practice-team' }, 'plain-letter': { about: 'question', role: 'doctor' }, 'bill-check': { about: 'question', role: 'billing-team' },
  'machine-stop': { about: 'question', role: 'mechanic' }, 'bad-parts': { about: 'question', role: 'quality-lead' }, 'shift-handover': { about: 'question', role: 'shift-lead' },
  'open-invoice': { about: 'question', role: 'finance-team' }, 'product-text': { about: 'question', role: 'shop-team' }, 'answer-review': { about: 'question', role: 'service-lead' },
  'application-complete': { about: 'question', role: 'official' }, 'citizen-questions': { about: 'question', role: 'official' }, 'street-damage': { about: 'question', role: 'workshop-team' }, 'office-documents': { about: 'question', role: 'lawyer' },
}
/** Here several answers of one round wait at once, for whoever is of this role. Whoever has started the round may read them too, because an agent wrote them. */
const SEVERAL: Partial<Record<ReadyId, string>> = { 'answer-comments': 'service-team' }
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

test('one whose agent works at a shell is not offered for a trial, and says why', async () => {
  const { projectId, release } = await released('repair-mistake')
  const trial = `${all.studio}/projects/${projectId}/releases/${release.id}/trial`
  const { app, c: { members: { A } } } = all
  expect(StudioTrialOffer.parse(ok(await app.call(A.editor, 'GET', trial)))).toMatchObject({ refusal: 'cannot', sent: null, plan: { obstacles: ['code'] } })
  expect((await app.call(A.editor, 'POST', trial, {})).status).toBe(409)
}, 60_000)

test.each(READY_IDS.filter((id) => id !== 'repair-mistake'))('%s', async (id) => {
  const { app, studio, c: { members: { A } }, until } = all
  const { projectId, release } = await released(id)
  const trial = `${studio}/projects/${projectId}/releases/${release.id}/trial`
  asked = []
  const began = performance.now()
  // the one press
  const { plan } = StudioTrialOffer.parse(ok(await app.call(A.editor, 'POST', trial, {}), 201))
  expect(plan.obstacles).toEqual([])
  await until((await all.look()).trial!.id, (look) => look.release?.releaseId === release.id && look.release.state !== 'waiting', 60_000)
  const { sent } = StudioTrialOffer.parse(ok(await app.call(A.editor, 'GET', trial)))
  expect(sent).toMatchObject({ state: 'active', problem: null, answered: plan.systems.filter(({ madeUp }) => madeUp !== null).map(({ name }) => name).sort(), ownData: [] })

  // "Open the chat": people talk with an agent of this project, and start nothing
  if (plan.starts.length === 0) {
    const { agent } = plan.chats[0]!
    const { ask, settled } = await inTrial(mine, `/work/trial/chat/new/${sent!.package}/${agent}`)
    // the knowledge base that the project names is there with its documents, and anybody can search in it
    const { bases } = await ask('/knowledge-bases')
    expect(bases.map((one: any) => one.state)).toEqual(plan.systems.filter(({ madeUp }) => madeUp === 'knowledge').map(() => 'ready'))
    const { run: runId } = await ask('/conversations', { package: sent!.package, agent, text: 'How do I get into the office network from home?' }, 201)
    expect(await settled(runId)).toMatchObject({ state: 'done', error: null })
    times[id] = Math.round(performance.now() - began)
    calls += asked.length
    expect(asked.length).toBeGreaterThan(0)
    return
  }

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
  const actionsDone = async (step: RegExp) => (await ask(`/runs/${runId}/events`)).events.filter(({ event }: any) => event.type === 'action.done' && step.test(event.requestKey)).length
  const role = SEVERAL[id]
  if (role !== undefined) {
    const { state, waitsFor } = run as { state: string; waitsFor: Array<{ id: string; about: string; role: string }> }
    expect([state, waitsFor.length > 1, new Set(waitsFor.map((one) => `${one.about} ${one.role}`))]).toEqual(['waiting', true, new Set([`approval ${role}`])])
    expect(await actionsDone(/-answer/)).toBe(0)
    // one of them goes out in a made-up system, and the others do not
    for (const [at, { id: approval }] of waitsFor.entries()) expect(await ask(`/approvals/${approval}/decide`, at === 0 ? { answer: 'yes' } : { answer: 'no', reason: 'Not like this' })).toMatchObject({ outcome: 'taken' })
    expect(await settled(runId, true)).toMatchObject({ state: 'done', error: null })
    return expect(await actionsDone(/-answer/)).toBe(1)
  }
  expect(run).toMatchObject(id in ASKS ? { state: 'waiting', error: null, waitsFor: [ASKS[id]!] } : { state: 'done', error: null, waitsFor: [] })
  expect(times[id]).toBeLessThan(60_000)

  if (ASKS[id]?.about !== 'approval') return
  // the content checks hold in a trial as everywhere: the maker of the models gets no bank account, neither that of the letter nor that of the made-up system
  if (id === 'maker-reviewer') {
    expect(JSON.stringify(input)).toContain('DE02 1203')
    expect(JSON.stringify(asked)).toContain('[iban 1 ')
    expect(JSON.stringify(asked).replaceAll(' ', '')).not.toContain('DE021203')
  }
  // and so does an approval: nothing is changed before a yes, whoever started the case cannot give it, and somebody else can
  const approval = run.waitsFor[0].id
  const step = id === 'maker-reviewer' ? /^change$/ : /^in-(?:asana|trello)-too$/
  expect(await actionsDone(step)).toBe(0)
  expect(await ask(`/approvals/${approval}/decide`, { answer: 'yes' })).toMatchObject({ outcome: 'refused', problem: { code: 'own' } })
  const other = await inTrial(all.browser(A.owner), '/areas/trial/inbox')
  expect(await other.ask(`/approvals/${approval}/decide`, { answer: 'yes' })).toMatchObject({ outcome: 'taken' })
  expect(await other.settled(runId, true)).toMatchObject({ state: 'done', error: null })
  expect(await actionsDone(step)).toBe(1)
}, 120_000)

test('each call of a model counts for the limit of the trial', async () => {
  console.log(Object.entries(times).map(([id, ms]) => `${id} ${ms} ms`).join(', '))
  // 2 and 10 US dollars for a million
  expect(Number((await all.look()).trial!.spentUsd)).toBeCloseTo((calls * (MADE_UP_USAGE.input_tokens * 2 + MADE_UP_USAGE.output_tokens * 10)) / 1e6, 6)
})
