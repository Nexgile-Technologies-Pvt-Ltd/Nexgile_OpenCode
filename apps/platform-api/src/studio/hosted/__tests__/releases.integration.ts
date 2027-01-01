/**
 * A release in the trial (HST-2) on PostgreSQL through platform-api: who sends one, what is said before, what the machine is told, what happens when it does not answer, and that nothing goes
 * around the second person. The machine is made up (trials-world.ts); every-ready.integration.ts has the real program.
 * Run by `bun run test:platform studio/hosted` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filesOfReady, type ReadyId } from '@nexgile/agent-spec/app-store'
import { TRIAL_OBSTACLES, TRIAL_SYSTEMS } from '@nexgile/agent-spec/trial'
import { STUDIO_TRIAL_OBSTACLES, STUDIO_TRIAL_SYSTEMS, type StudioFileInput, StudioProject, StudioRelease, StudioTrialOffer } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import { addMember, type Answer, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { reportOf } from '../../releases/__tests__/releases-world.ts'
import { stepTrial } from '../jobs.ts'
import { sendToTrial } from '../releases.ts'
import { claimTrial, readTrial, setNext } from '../store.ts'
import { type TrialsWorld, trialsWorld } from './trials-world.ts'

setDefaultTimeout(60_000)

let t: TrialsWorld
let A: TrialsWorld['c']['members']['A']
let studio = ''
beforeAll(async () => {
  t = await trialsWorld()
  A = t.c.members.A
  studio = `/api/v1/orgs/${t.c.orgA.id}/studio`
  expect((await t.w.call(A.owner, 'POST', `${studio}/signing/key`, { heldBy: 'studio', name: 'Acme releases', instead: null })).status).toBe(200)
}, 120_000)
beforeEach(async () => {
  await t.clear()
  t.w.clock.now += 61_000
})
afterAll(() => t?.close(), 60_000)

const decoder = new TextDecoder()
type Change = (files: Map<string, string>) => void
const HEAD = 'agent-package.yaml'
const numbered = (text: string, version: string) => text.replace(/^version: .*$/m, `version: "${version}"`)
let made = 0
/** A ready project of the app store, with a number of its own: a number stands for one set of files for ever. */
async function project(id: ReadyId = 'leave-request', change: Change = () => {}, title = 'Leave'): Promise<string> {
  const texts = new Map([...(await filesOfReady(id))].map(([path, bytes]) => [path, decoder.decode(bytes)]))
  texts.set(HEAD, numbered(texts.get(HEAD)!, `1.0.${++made}`))
  change(texts)
  const files: StudioFileInput[] = [...texts].map(([path, content]) => ({ path, content }))
  const answer = await t.w.call(A.editor, 'POST', `${studio}/projects`, { title, files })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(answer.body).id
}
const of = (projectId: string, rest = '') => `${studio}/projects/${projectId}/releases${rest}`
const step = async (who: Person, path: string, body?: object, status = 200): Promise<StudioRelease> => {
  const answer = await t.w.call(who, 'POST', path, body)
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
  return StudioRelease.parse(answer.body)
}
const sign = async (projectId: string, releaseId: string) => {
  const { key } = (await t.w.call(A.owner, 'GET', `${studio}/signing`)).body as { key: { id: string } }
  // it asks for a sign-in of the last minutes
  return step(await t.w.signIn(A.owner.email, { prompt: 'login' }), of(projectId, `/${releaseId}/sign`), { keyId: key.id })
}
/** Signed for tests: that needs no second person, in a trial as everywhere. */
async function released(projectId: string, version = 1): Promise<StudioRelease> {
  const { id } = await step(A.owner, of(projectId), { version, words: 'To try it.', forTests: true }, 201)
  return sign(projectId, id)
}
const trialOf = (projectId: string, releaseId: string) => of(projectId, `/${releaseId}/trial`)
const offer = async (projectId: string, releaseId: string, who = A.editor): Promise<StudioTrialOffer> => {
  const answer = await t.w.call(who, 'GET', trialOf(projectId, releaseId))
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  return StudioTrialOffer.parse(answer.body)
}
const send = async (projectId: string, releaseId: string, who = A.editor): Promise<StudioTrialOffer> => {
  const answer = await t.w.call(who, 'POST', trialOf(projectId, releaseId), {})
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([201, expect.any(String)])
  return StudioTrialOffer.parse(answer.body)
}
const isSent = (projectId: string, releaseId: string) => async () => (await offer(projectId, releaseId)).sent?.state !== 'waiting'
const trialNow = async () => (await t.look()).trial!.id
/** Until the trial has said something for good about this release. */
const settle = async (projectId: string, releaseId: string) => t.run(await trialNow(), 'nothing', t.env, isSent(projectId, releaseId))
const errorOf = ({ status, body }: Answer) => [status, body.error?.code, body.error?.details?.reason]

test('the words of the page are the words of the machine', () => {
  expect([[...STUDIO_TRIAL_OBSTACLES], [...STUDIO_TRIAL_SYSTEMS]]).toEqual([[...TRIAL_OBSTACLES], [...TRIAL_SYSTEMS]])
})

describe('the normal way', () => {
  test('one press makes the trial, sends the release and says what became of it', async () => {
    const id = await project('it-tickets')
    const release = await released(id)
    const before = await offer(id, release.id)
    expect(before).toMatchObject({ trial: null, sent: null, replaces: null, refusal: null, maySend: true, plan: { systems: [{ name: 'desk', madeUp: 'servicenow' }], obstacles: [], models: ['main'] } })
    expect(before.plan.starts[0]!.example).not.toBeNull()

    const pressed = await send(id, release.id)
    expect(pressed).toMatchObject({ trial: { state: 'making' }, sent: { state: 'waiting', problem: null, activeAt: null } })
    t.says.push({ ok: true, systems: [{ name: 'desk', ok: true }] })
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'active', problem: null, answered: ['desk'], isReplaced: false, projectId: id, version: release.version, askedBy: { id: A.editor.userId }, forTests: true, approvedBy: null })
    // the machine hears the digest, who pressed, and the one key that signed it
    const { key } = (await t.w.call(A.owner, 'GET', `${studio}/signing`)).body as { key: { name: string; publicKey: string } }
    expect(t.sent).toEqual([{ machine: expect.any(String), digest: release.digest, keys: [{ name: key.name, publicKey: key.publicKey }], by: expect.any(String) }])
    // the page of the trial shows the same
    expect((await t.look(A.viewer)).release).toMatchObject({ releaseId: release.id, projectTitle: 'Leave', state: 'active' })
    for (const action of ['studio.trial.release_sent', 'studio.trial.release_active']) expect((await auditRows(t.w.t.admin, t.c.orgA.id, action)).at(-1)).toMatchObject({ details: { releaseId: release.id, digest: release.digest } })
  })

  test('pressed twice, also at the same moment and by two people: one trial, and it is sent once', async () => {
    const id = await project()
    const release = await released(id)
    await Promise.all([send(id, release.id), send(id, release.id, A.owner), send(id, release.id, A.admin)])
    await settle(id, release.id)
    expect(t.sent).toHaveLength(1)
    // it is there, so there is nothing to do
    await send(id, release.id)
    await stepTrial(t.env, await trialNow())
    expect(t.sent).toHaveLength(1)
    expect((await auditRows(t.w.t.admin, t.c.orgA.id, 'studio.trial.release_sent')).filter(({ details }) => details.releaseId === release.id)).toHaveLength(1)
  })

  test('a trial that sleeps wakes up for it, and one that works gets it at once', async () => {
    const id = await project()
    const [release, trial] = [await released(id), await t.ready()]
    await t.later(31 * 60_000)
    await t.run(trial, 'sleeping')
    expect((await offer(id, release.id)).trial).toMatchObject({ state: 'sleeping' })
    expect(await send(id, release.id)).toMatchObject({ trial: { state: 'waking' }, sent: { state: 'waiting' } })
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'active' })

    const next = await released(await project('offer', undefined, 'Offers'))
    const nextProject = (await t.w.t.admin`select project_id from studio_releases where id = ${next.id}`)[0].project_id as string
    await send(nextProject, next.id)
    // its job, with no minute between
    const began = t.w.clock.now
    await stepTrial(t.env, trial)
    expect((await offer(nextProject, next.id)).sent).toMatchObject({ state: 'active' })
    expect(t.w.clock.now).toBe(began)
  })

  test('a release that comes while a program works on the trial does not wait for the next look', async () => {
    const id = await project()
    const [release, trial, program] = [await released(id), await t.ready(), crypto.randomUUID()]
    const began = t.w.clock.now
    const nextLook = async () => (await t.w.t.admin`select next_at as at from studio_trials where id = ${trial}`)[0].at.getTime() as number
    await t.w.t.admin`update studio_trials set next_at = ${new Date(began)} where id = ${trial}`
    await claimTrial(t.w.t.db, program, new Date(began), trial)
    const later = () => t.w.t.db.withOrg(t.c.orgA.id, async (tx) => setNext(tx, program, (await readTrial(tx, trial))!, new Date(began + 60_000)))
    await later()
    expect(await nextLook()).toBe(began + 60_000)
    await send(id, release.id)
    await later()
    expect(await nextLook()).toBe(began)
  })

  test('nor does one that comes in the very moment in which the program writes down when it looks again', async () => {
    const id = await project()
    const [release, trial, program] = [await released(id), await t.ready(), crypto.randomUUID()]
    const [began, admin] = [new Date(t.w.clock.now), t.w.t.admin]
    await admin`update studio_trials set next_at = ${began} where id = ${trial}`
    await claimTrial(t.w.t.db, program, began, trial)
    await oneAfterTheOther(
      t.w,
      (tx) => tx`select from studio_trials where id = ${trial} for update`,
      () => t.w.t.db.withOrg(t.c.orgA.id, async (tx) => setNext(tx, program, (await readTrial(tx, trial))!, new Date(began.getTime() + 60_000))),
      // as `sendToTrial` does it
      async (tx) => {
        await tx`insert into studio_trial_releases (org_id, trial_id, release_id, project_id, asked_by, asked_at, next_at, plan) values (${t.c.orgA.id}, ${trial}, ${release.id}, ${id}, ${A.editor.userId}, ${began}, ${began}, '{}')`
        await tx`update studio_trials set next_at = least(next_at, ${began}) where id = ${trial}`
      },
    )
    expect((await admin`select next_at as at from studio_trials where id = ${trial}`)[0].at).toEqual(began)
  })

  test('a newer version takes the place of the active one, says so before, and the older one can come back', async () => {
    const id = await project()
    const first = await released(id)
    await send(id, first.id)
    await settle(id, first.id)
    const { version } = first
    const saved = await t.w.call(A.editor, 'POST', `${studio}/projects/${id}/versions`, { base: 1, files: [{ path: HEAD, content: numbered(decoder.decode((await filesOfReady('leave-request')).get(HEAD)), '9.0.0') }] })
    expect(saved.status).toBe(200)
    const second = await released(id, 2)
    expect(await offer(id, second.id)).toMatchObject({ replaces: version, sent: null })
    t.w.clock.now += 1_000
    await send(id, second.id)
    await settle(id, second.id)
    expect((await offer(id, first.id)).sent).toMatchObject({ state: 'active', isReplaced: true })
    expect(await offer(id, first.id)).toMatchObject({ replaces: '9.0.0' })
    expect((await t.look()).release).toMatchObject({ version: '9.0.0', isReplaced: false })
    t.w.clock.now += 1_000
    await send(id, first.id)
    await settle(id, first.id)
    expect((await offer(id, first.id)).sent).toMatchObject({ state: 'active', isReplaced: false })
    expect((await offer(id, second.id)).sent).toMatchObject({ isReplaced: true })
    expect(t.sent.map(({ digest }) => digest)).toEqual([first.digest, second.digest, first.digest])
  })
})

describe('nothing goes around the rules', () => {
  test('the second person is asked as always: only what was signed is sent', async () => {
    const id = await project()
    for (const entry of ['rule/count-days', 'rule/leave']) {
      const path = `${studio}/projects/${id}/map/entries/${entry}`
      const { digest, revision } = (await t.w.call(A.admin, 'GET', path)).body as { digest: string; revision: number }
      expect((await t.w.call(A.admin, 'POST', path, { decision: 'approve', seen: digest, revision })).status).toBe(200)
    }
    const { version } = StudioProject.parse((await t.w.call(A.editor, 'GET', `${studio}/projects/${id}`)).body)
    const { files } = (await t.w.call(A.editor, 'GET', `${studio}/projects/${id}/versions/${version}/package`)).body as { files: Array<{ path: string; content: string }> }
    const report = await reportOf(new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)])), { at: new Date(t.w.clock.now - 3_600_000) })
    expect((await t.w.call(A.editor, 'POST', `${studio}/projects/${id}/test-reports`, { content: Buffer.from(report).toString('base64') })).status).toBe(201)
    const asked = await step(A.editor, of(id), { version, words: 'For the real work.' }, 201)
    const refused = async () => {
      expect(await offer(id, asked.id)).toMatchObject({ refusal: 'not_signed', trial: null })
      expect(errorOf(await t.w.call(A.owner, 'POST', trialOf(id, asked.id), {}))).toEqual([409, 'conflict', 'not_signed'])
    }
    await refused()
    // whoever wrote it cannot approve it
    const { report: { id: reportId } } = (await t.w.call(A.admin, 'GET', of(id, `/${asked.id}`))).body as { report: { id: string } }
    expect((await t.w.call(A.editor, 'POST', of(id, `/${asked.id}/approve`), { words: 'Yes.', report: reportId })).status).toBe(403)
    await refused()
    await step(await t.w.signIn(A.admin.email, { prompt: 'login' }), of(id, `/${asked.id}/approve`), { words: 'I read every change and the tests.', report: reportId })
    await refused()
    expect((await t.look()).trial).toBeNull()
    await sign(id, asked.id)
    await send(id, asked.id)
    await settle(id, asked.id)
    expect((await t.look()).release).toMatchObject({ approvedBy: { id: A.admin.userId }, forTests: false, state: 'active' })
    // one that is taken back is not sent any more, and the page says it of the one that is there
    await step(A.owner, of(id, `/${asked.id}/take-back`), { words: 'It is wrong.' })
    expect(await offer(id, asked.id)).toMatchObject({ refusal: 'not_signed', sent: { isTakenBack: true } })
  })

  test('what no trial can have is said before, and nothing is made', async () => {
    const id = await project('leave-request', (files) => void files.set('connections.yaml', 'connections:\n  rules: { title: The rules, kind: knowledge, base: rules, access: itself }\n  erp: { title: Orders, kind: http, access: itself }\n'))
    const release = await released(id)
    expect(await offer(id, release.id)).toMatchObject({ refusal: 'cannot', plan: { obstacles: ['knowledge_base'], systems: [{ name: 'erp', title: 'Orders', madeUp: null }] } })
    expect(errorOf(await t.w.call(A.editor, 'POST', trialOf(id, release.id), {}))).toEqual([409, 'conflict', 'cannot'])
    expect((await t.look()).trial).toBeNull()
  })

  test('at the limit of money, in the middle of the end, and with no trial left it says why', async () => {
    const id = await project()
    const release = await released(id)
    const trial = await t.ready()
    await t.w.t.admin`update studio_trials set spent_usd = limit_usd where id = ${trial}`
    expect((await offer(id, release.id)).refusal).toBe('at_limit')
    expect(errorOf(await t.w.call(A.editor, 'POST', trialOf(id, release.id), {}))).toEqual([409, 'conflict', 'at_limit'])
    expect((await t.w.call(A.owner, 'POST', `${studio}/trial/end`, { trialId: trial })).status).toBe(200)
    expect((await offer(id, release.id)).refusal).toBe('ending')
    expect(errorOf(await t.w.call(A.editor, 'POST', trialOf(id, release.id), {}))).toEqual([409, 'conflict', 'ending'])
    await t.run(trial, 'ended')
    await t.w.t.admin`insert into studio_trials (id, org_id, label, place, state, created_at, ends_at, limit_usd, state_at, ready_at, ended_at, ended_why, proof)
      select gen_random_uuid(), org_id, 'a' || n || substr(label, 3), place, state, created_at, ends_at, limit_usd, state_at, ready_at, ended_at, ended_why, proof from studio_trials, generate_series(1, 2) n where id = ${trial}`
    expect((await offer(id, release.id)).refusal).toBe('none_left')
    expect((await t.w.call(A.editor, 'POST', trialOf(id, release.id), {})).status).toBe(422)
  })

  test('who only reads sees it and sends nothing; another organisation gets 404; a wrong body 400; without the switch there is nothing', async () => {
    const id = await project()
    const release = await released(id)
    expect((await offer(id, release.id, A.viewer)).maySend).toBe(false)
    expect((await t.w.call(A.viewer, 'POST', trialOf(id, release.id), {})).status).toBe(403)
    const grace = t.c.members.B.owner
    for (const method of ['GET', 'POST']) {
      const body = method === 'POST' ? {} : undefined
      expect((await t.w.call(grace, method, trialOf(id, release.id), body)).status).toBe(404)
      expect((await t.w.call(null, method, trialOf(id, release.id), body)).status).toBe(401)
      // their own organisation, with our numbers
      expect((await t.w.call(grace, method, trialOf(id, release.id).replace(t.c.orgA.id, t.c.orgB.id), body)).status).toBe(404)
      expect((await t.w.call(A.editor, method, trialOf(id, crypto.randomUUID()), body)).status).toBe(404)
    }
    for (const body of [{ trialId: 'x' }, [], 'x', null]) expect((await t.w.call(A.editor, 'POST', trialOf(id, release.id), body)).status).toBe(400)
    const source = staticFlagSource()
    source.rows.set('studio.enabled', { enabled: true, percent: 100 })
    const flags = new FlagService({ env: 'test', source, logger: t.w.deps.logger })
    await flags.start()
    const off = t.w.app({ deps: { flags } })
    for (const method of ['GET', 'POST']) expect(errorOf(await off.call(A.owner, method, trialOf(id, release.id), method === 'POST' ? {} : undefined)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect((await t.look()).trial).toBeNull()
  })

  test('a project of a few people is shut to the others, also on the page of the trial', async () => {
    const id = await project()
    const release = await released(id)
    await send(id, release.id)
    await settle(id, release.id)
    const eve = await t.w.signIn(uniqueEmail('trial-eve'))
    await addMember(t.w, t.c.orgA.id, eve, 'editor')
    expect((await t.look(eve)).release).toMatchObject({ releaseId: release.id })
    await t.w.t.admin`update studio_projects set access = 'people' where id = ${id}`
    expect((await t.look(eve)).release).toBeNull()
    expect((await t.w.call(eve, 'GET', trialOf(id, release.id))).status).toBe(404)
    expect((await t.w.call(eve, 'POST', trialOf(id, release.id), {})).status).toBe(404)
    expect((await t.look(A.editor)).release).toMatchObject({ releaseId: release.id })
    // whoever may only look at the project looks, whatever their role in the organisation is
    expect((await t.w.call(A.editor, 'POST', `${studio}/projects/${id}/access/people`, { kind: 'person', id: eve.userId, may: 'look' })).status).toBe(200)
    expect(await offer(id, release.id, eve)).toMatchObject({ maySend: false, sent: { releaseId: release.id } })
    expect(errorOf(await t.w.call(eve, 'POST', trialOf(id, release.id), {}))).toEqual([403, 'forbidden', 'project_right'])
  })

  test('nothing is sent from a project that was deleted', async () => {
    const id = await project()
    const release = await released(id)
    await step(A.owner, of(id, `/${release.id}/take-back`), { words: 'Not needed.' })
    expect((await t.w.call(A.owner, 'DELETE', `${studio}/projects/${id}`)).status).toBe(204)
    for (const method of ['GET', 'POST']) expect(errorOf(await t.w.call(A.owner, method, trialOf(id, release.id), method === 'POST' ? {} : undefined))).toEqual([404, 'not_found', 'project_deleted'])
    expect((await t.look()).trial).toBeNull()
  })

  test('who may not use the trial sends nothing there, whatever a route lets through', async () => {
    const nothing = {} as never
    await expect(sendToTrial(nothing, nothing, nothing, { use: false, manage: true, operate: true }, crypto.randomUUID(), crypto.randomUUID())).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('when something fails', () => {
  test('a machine that does not answer is asked again, then the page says it, and another press goes on', async () => {
    const id = await project()
    const release = await released(id)
    t.says.push('silent', { ok: false, why: 'not_there', message: 'x' }, { ok: false, why: 'failed', message: 'x' }, 'silent', 'silent')
    await send(id, release.id)
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'failed', problem: 'away', said: null, activeAt: null })
    expect(t.sent).toHaveLength(5)
    // the trial itself is well
    expect((await t.look()).trial).toMatchObject({ state: 'ready', problem: null })
    expect((await send(id, release.id)).sent).toMatchObject({ state: 'waiting', problem: null })
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'active' })
  })

  test('what the Runtime refuses is not tried again, and its words are shown', async () => {
    const id = await project()
    const release = await released(id)
    t.says.push({ ok: false, why: 'refused', message: 'Nobody here trusts the key <b>that</b> signed it.' })
    await send(id, release.id)
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'failed', problem: 'refused', said: 'Nobody here trusts the key <b>that</b> signed it.' })
    expect(t.sent).toHaveLength(1)
  })

  test('a made-up system that does not answer: the release is active, the step says which, and it goes on from there', async () => {
    const id = await project('it-tickets')
    const release = await released(id)
    for (let i = 0; i < 5; i++) t.says.push({ ok: true, systems: [{ name: 'desk', ok: false }] })
    await send(id, release.id)
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'failed', problem: 'systems', activeAt: expect.any(String), answered: [] })
    t.says.push({ ok: true, systems: [{ name: 'desk', ok: true }] })
    await send(id, release.id)
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'active', problem: null, answered: ['desk'], ownData: [] })
  })

  test('a made-up system that could not hold the data of the test cases has answered, and the step says which it is', async () => {
    const id = await project('it-tickets')
    const release = await released(id)
    t.says.push({ ok: true, systems: [{ name: 'desk', ok: true, ownData: true }] })
    await send(id, release.id)
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'active', problem: null, answered: ['desk'], ownData: ['desk'] })
    // one that does not answer is said to be silent, and nothing else
    const other = await project('it-tickets')
    const next = await released(other)
    for (let i = 0; i < 5; i++) t.says.push({ ok: true, systems: [{ name: 'desk', ok: false, ownData: true }] })
    await send(other, next.id)
    await settle(other, next.id)
    expect((await offer(other, next.id)).sent).toMatchObject({ state: 'failed', problem: 'systems', answered: [], ownData: [] })
  })

  test('the program that sends it is stopped in the middle: the next one sends it, and nothing is there twice', async () => {
    const id = await project()
    const release = await released(id)
    const trial = await t.ready()
    await send(id, release.id)
    const broken = t.another({ audit: { record: () => Promise.reject(new Error('stopped')) } as never })
    await stepTrial(broken, trial).catch(() => {})
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'waiting' })
    await settle(id, release.id)
    expect((await offer(id, release.id)).sent).toMatchObject({ state: 'active' })
    expect(t.sent.length).toBeGreaterThan(1)
    expect(await t.w.t.admin`select 1 from studio_trial_releases where release_id = ${release.id}`).toHaveLength(1)
  })

  test('at the end of the trial nothing of what was sent is left', async () => {
    const id = await project()
    const release = await released(id)
    await send(id, release.id)
    await settle(id, release.id)
    const trial = await trialNow()
    expect((await t.w.call(A.owner, 'POST', `${studio}/trial/end`, { trialId: trial })).status).toBe(200)
    await t.run(trial, 'ended')
    expect(await t.w.t.admin`select 1 from studio_trial_releases`).toHaveLength(0)
    expect((await t.look()).release).toBeNull()
    expect(await offer(id, release.id)).toMatchObject({ trial: null, sent: null, refusal: null })
  })
})
