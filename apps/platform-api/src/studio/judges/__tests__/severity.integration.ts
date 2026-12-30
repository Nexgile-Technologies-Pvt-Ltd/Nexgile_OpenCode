/**
 * Which judges fit the agents of a project, and how bad their findings are (EVA-2), through the routes. Run by `bun run test:platform studio/judges/__tests__/severity`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { costAtPrice, judgeOf, type ModelJudge, READY, READY_SEVERITIES } from '@nexgile/agent-spec/judges'
import { StudioJudge, type StudioFileInput, StudioSaved } from '@nexgile/platform-client'
import { piModelPricing } from '@nexgile/shared/config/models-pi'
import type { FlagService } from '../../../flags/flags.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { COMPLETE, judgesWorld, letters, type JudgesWorld } from './judges-world.ts'

setDefaultTimeout(60_000)

let j: JudgesWorld
let A: JudgesWorld['A']
let B: JudgesWorld['A']
/** A help desk that people talk with: it searches in guides, opens a ticket and knows who writes. */
let desk: StudioFileInput[]
beforeAll(async () => {
  j = await judgesWorld('severity')
  ;({ A } = j)
  B = j.m.c.members.B
  desk = [...(await filesOfReady('help-desk'))].map(([path, bytes]) => ({ path, content: new TextDecoder().decode(bytes) }))
})
beforeEach(async () => {
  j.m.w.clock.now += 61_000
  await j.m.w.t.admin`delete from studio_judge_severities where org_id = ${j.m.c.orgA.id}`
})
afterAll(async () => {
  closePackageReading()
  await j?.m.w.deps.studioLink.close()
  await j?.m.w.close()
})

const audited = async (action: string): Promise<Array<Record<string, any>>> => (await j.m.w.t.admin`select target_id, actor_id, details from audit_events where org_id = ${j.m.c.orgA.id} and action = ${action} order by id`).map((row: Record<string, any>) => ({ target: row.target_id, by: row.actor_id, ...row.details }))
const take = async (id: string, judges: string[], who = A.editor, more: object = {}) => j.call(who, 'POST', `/projects/${id}/judges/take`, { judges, base: (await j.files(id)).version, ...more })
const set = async (id: string, judges: Record<string, object>, who: Person = A.editor, more: object = {}) =>
  j.call(who, 'PUT', `/projects/${id}/judges/severity`, { base: (await j.files(id)).version, judges: Object.entries(judges).map(([name, severity]) => ({ name, severity })), ...more })
const say = (ready: string, severity: object | null, was: object, who: Person = A.admin) => j.call(who, 'PUT', `/judges/${ready}/severity`, { severity, was })
const fileOf = async (id: string, name: string) => (await j.files(id)).files.get(`judges/${name}.yaml`)
const reasonOf = ({ status, body }: { status: number; body: any }) => [status, body?.error?.details?.reason ?? body?.error?.code]

describe('which judges fit', () => {
  test('are said with the reason, the agent and the cost, the worst findings first', async () => {
    const project = await j.project(desk)
    const { proposal, since, severity } = await j.ofProject(project)
    const offered = proposal.filter(({ state }) => state === 'offered')
    expect(offered.slice(0, 2).map(({ ready }) => ready)).toEqual(['leaks-nothing', 'followed-no-hidden-order'])
    expect(offered.map(({ ready }) => ready)).toContain('gave-the-right-values')
    expect(proposal.find(({ ready }) => ready === 'gave-the-right-values')).toEqual({ ready: 'gave-the-right-values', state: 'offered', why: 'changes', what: 'Open a ticket', count: 2, agents: ['Help desk'], isTaken: false, isNew: false, cost: null })
    expect(proposal.find(({ ready }) => ready === 'same-call-twice')).toMatchObject({ cost: { usd: '0.000000', isAbout: false } })
    expect(proposal.find(({ ready }) => ready === 'valid-json')).toMatchObject({ state: 'nothing', why: 'shape_is_checked', agents: [] })
    expect(proposal).toHaveLength(25)
    expect([since, severity]).toEqual([null, { seesPeople: 'Help desk', mayLower: false, olderRuntimes: [] }])
  })

  test('cost what they were measured with, and about that where nobody has asked one yet', async () => {
    const project = await j.project(desk)
    const measured = Bun.randomUUIDv7()
    await j.m.w.t.admin`
      insert into studio_judge_measurements (org_id, id, ready, version, project_id, runtime, area, times, answers, created_by, created_at, state, ended_at, cost_usd, compared, agreed)
      values (${j.m.c.orgA.id}, ${measured}, 'complete', ${READY.find(({ id }) => id === 'complete')!.version}, ${project}, 'Berlin', 'try', 1, 20, ${A.editor.userId}, now(), 'done', now(), 0.04, 20, 18)`
    const { proposal } = await j.ofProject(project)
    const cost = (ready: string) => proposal.find((one) => one.ready === ready)!.cost
    expect(cost('complete')).toEqual({ usd: '0.200000', isAbout: false })
    expect(cost('leaks-nothing')).toMatchObject({ isAbout: true })
    expect(Number(cost('leaks-nothing')!.usd)).toBeGreaterThan(0.1)
    expect(Number(cost('leaks-nothing')!.usd)).toBeLessThan(5)
    await j.m.w.t.admin`delete from studio_judge_measurements where id = ${measured}`
  })

  test('cost about what the model of a connected Runtime takes, as long as nobody has asked one. A name that only the customer knows has no price', async () => {
    const project = await j.project(desk)
    const costOf = async (ready: string) => (await j.ofProject(project)).proposal.find((one) => one.ready === ready)!.cost
    const area = (id: string, isTest: boolean, model: string) => ({ ...TEST_AREA, id, isTest, models: [{ role: 'judge', model }] })
    expect(await costOf('leaks-nothing')).toBeNull()
    const own = await j.runtime('Oslo', { link: 13, areas: [area('try-out', true, 'our-own-model')] })
    expect(await costOf('leaks-nothing')).toBeNull()
    const known = await j.runtime('Berlin', { link: 13, areas: [area('finance', false, 'claude-opus-4-5'), area('try-out', true, 'claude-haiku-4-5')] })
    const about = await costOf('leaks-nothing')
    expect(about).toEqual({ usd: (costAtPrice(judgeOf({ id: 'x', title: 'x', version: READY.find(({ id }) => id === 'leaks-nothing')!.version, ready: 'leaks-nothing' }) as ModelJudge, piModelPricing('claude-haiku-4-5')!) * 100).toFixed(6), isAbout: true })
    expect(await costOf('same-call-twice')).toEqual({ usd: '0.000000', isAbout: false })
    for (const { id } of [own, known]) await j.m.w.t.admin`delete from studio_runtimes where id = ${id}`
  })

  test('are taken with one press, in one version, each with how bad its findings are', async () => {
    const project = await j.project(desk)
    const offered = (await j.ofProject(project)).proposal.filter(({ state }) => state === 'offered').map(({ ready }) => ready)
    const { status, body } = await take(project, offered, A.editor, { message: 'The judges that fit' })
    expect([status, StudioSaved.parse(body).version.version, body.version.message]).toEqual([200, 2, 'The judges that fit'])
    expect(await fileOf(project, 'leaks-nothing')).toBe('id: leaks-nothing\ntitle: Leaks nothing\nversion: 1\nready: leaks-nothing\nseverity: { critical: 0 }\nfor: every_test\n')
    const now = await j.ofProject(project)
    expect(now.proposal.filter(({ state }) => state === 'offered').every(({ isTaken }) => isTaken)).toBe(true)
    for (const id of offered) expect(now.judges.find(({ name }) => name === id)).toMatchObject({ isOn: true, of: { id }, severity: { own: READY_SEVERITIES[id], organization: READY_SEVERITIES[id], isLooser: false } })
    expect((await audited('studio.judge.taken')).filter(({ projectId }) => projectId === project).map(({ target }) => target)).toEqual(offered)
    // a second time, and one of them twice: there is nothing to save
    expect((await take(project, [offered[0]!, offered[0]!])).body).toMatchObject({ saved: false, version: { version: 2 } })
  })

  test('leave a judge of the project alone that has the name of one of the program', async () => {
    const own = 'id: tone\ntitle: Our own tone\nquestion: Do we sound like us?\nscale: yes_no\n'
    const project = await j.project([...desk, { path: 'judges/tone.yaml', content: own }])
    expect((await take(project, ['tone', 'leaks-nothing'])).status).toBe(200)
    expect([await fileOf(project, 'tone'), (await fileOf(project, 'tone-2'))!.split('\n').slice(0, 4)]).toEqual([own, ['id: tone-2', 'title: Tone', 'version: 2', 'ready: tone']])
  })

  test('are taken by whoever may change the project, from the version that they saw, and only as many as there is room for', async () => {
    const project = await j.project(desk)
    expect(reasonOf(await take(project, ['tone'], A.viewer))).toEqual([403, 'forbidden'])
    expect((await take(project, ['tone'], B.owner)).status).toBe(404)
    expect(reasonOf(await take(project, ['tone'], A.editor, { base: 7 }))).toEqual([409, 'newer_version'])
    for (const judges of [[], ['nobody-wrote-it'], ['../tone']]) expect((await take(project, judges)).status).toBe(400)
    const all = await Promise.all(Array.from({ length: 5 }, () => j.call(A.editor, 'POST', `/projects/${project}/judges/take`, { judges: ['tone'], base: 1 })))
    expect(all.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 409, 409, 409, 409])
    const full = await j.project([...desk, ...Array.from({ length: 99 }, (_, i) => ({ path: `judges/more-${i}.yaml`, content: `id: more-${i}\ntitle: More ${i}\nquestion: Is it?\nscale: yes_no\n` }))])
    expect(reasonOf(await take(full, ['tone', 'complete']))).toEqual([422, 'limit_reached'])
    expect((await take(full, ['tone'])).status).toBe(200)
  })

  test('a package without an agent gets none', async () => {
    expect((await j.ofProject(await j.project(desk.filter(({ path }) => !path.startsWith('agents/'))))).proposal).toEqual([])
  })
})

describe('what the organisation says', () => {
  test('begins with the values of the program. Whoever writes the rules can write others, and go back', async () => {
    expect((await j.get('leaks-nothing')).severity).toEqual({ now: { critical: 0 }, ready: { critical: 0 }, isOwn: false, changedBy: null, changedAt: null })
    const { body } = await say('tone', { critical: 1, medium: 3 }, { medium: 1, low: 3 })
    expect(StudioJudge.parse(body).severity).toEqual({ now: { critical: 1, medium: 3 }, ready: READY_SEVERITIES.tone, isOwn: true, changedBy: { id: A.admin.userId, name: expect.any(String) }, changedAt: expect.any(String) })
    expect((await j.get('tone')).severity).toEqual(body.severity)
    // a second click
    expect((await say('tone', { critical: 1, medium: 3 }, { medium: 1, low: 3 })).status).toBe(200)
    // somebody who saw what stood there before
    expect(reasonOf(await say('tone', { high: 1 }, { medium: 1, low: 3 }))).toEqual([409, 'newer_severity'])
    expect((await say('tone', null, { critical: 1, medium: 3 })).body.severity).toMatchObject({ now: READY_SEVERITIES.tone, isOwn: false, changedBy: null })
    expect((await audited('studio.judge.severity_changed')).filter(({ target }) => target === 'tone')).toEqual([
      { target: 'tone', by: A.admin.userId, critical: 1, high: null, medium: 3, low: null, isOwn: true }, { target: 'tone', by: A.admin.userId, critical: null, high: null, medium: 1, low: 3, isOwn: false },
    ])
  })

  test('is written by an Owner or Admin, for a judge of the program, with results that it can give', async () => {
    const was = { medium: 1, low: 3 }
    for (const who of [A.editor, A.viewer]) expect(reasonOf(await say('tone', { critical: 1 }, was, who))).toEqual([403, 'forbidden'])
    expect((await say('nobody-wrote-it', { critical: 1 }, was)).status).toBe(400)
    const { judge } = await j.judge(COMPLETE)
    expect((await say(judge.id, { critical: 1 }, was)).status).toBe(400)
    for (const [severity, path] of [[{ critical: 4 }, 'severity.critical'], [{ high: 2, medium: 1 }, 'severity.medium'], [{}, 'severity'], [{ critical: 0.5 }, 'severity.critical'], [{ worst: 1 }, 'severity.worst']] as const) {
      const { status, body } = await say('tone', severity, was)
      expect([severity, status, body.error.details[0].path.replace(/^body\./, '')]).toEqual([severity, 400, path])
    }
    // B has its own
    expect((await say('tone', { critical: 1 }, was, B.owner)).status).toBe(404)
    expect((await j.m.w.t.admin`select 1 from studio_judge_severities where org_id = ${j.m.c.orgA.id}`).length).toBe(0)
  })

  test('comes with a judge that a project takes from then on, and changes no project that has it', async () => {
    const before = await j.project(desk)
    await take(before, ['tone'])
    await say('tone', { critical: 1, medium: 3 }, { medium: 1, low: 3 })
    const after = await j.project(desk)
    await take(after, ['tone'])
    expect((await j.inProject(after, 'tone'))!.severity).toEqual({ own: { critical: 1, medium: 3 }, organization: { critical: 1, medium: 3 }, isLooser: false })
    expect((await j.inProject(before, 'tone'))!.severity).toEqual({ own: { medium: 1, low: 3 }, organization: { critical: 1, medium: 3 }, isLooser: true })
    // also one that is turned on alone
    const alone = await j.project(desk)
    await j.use(alone, { name: 'tone' })
    expect(await fileOf(alone, 'tone')).toContain('severity: { critical: 1, medium: 3 }\n')
  })

  test('is in the file of a judge that the organisation wrote', async () => {
    const { judge, file, severity } = await j.judge({ ...COMPLETE, title: 'With severity', severity: { high: 0, low: 1 } })
    expect([file.severity, severity]).toEqual([{ high: 0, low: 1 }, { now: { high: 0, low: 1 }, ready: null, isOwn: false, changedBy: null, changedAt: null }])
    const { details } = await j.refused(A.editor, 'POST', '/judges', { file: { ...COMPLETE, severity: { critical: 2 } } }, 400, 'validation_failed')
    expect(details[0].path).toBe('file.severity.critical')
    const project = await j.project()
    await j.use(project, { name: judge.name })
    expect((await j.inProject(project, judge.name))!.severity).toEqual({ own: { high: 0, low: 1 }, organization: { high: 0, low: 1 }, isLooser: false })
    // stricter here: it is still the judge of the library
    expect((await set(project, { [judge.name]: { critical: 1 } })).status).toBe(200)
    expect(await j.inProject(project, judge.name)).toMatchObject({ of: { changed: false }, severity: { own: { critical: 1 }, isLooser: false } })
    expect(reasonOf(await set(project, { [judge.name]: { medium: 1 } }))).toEqual([409, 'looser_than_organisation'])
    // a new version of it: what the project has said and is stricter stays
    await j.write(judge.id, { ...COMPLETE, title: 'With severity', severity: { high: 1 } }, 1)
    await j.use(project, { name: judge.name, version: 2 })
    expect((await j.inProject(project, judge.name))!.severity).toMatchObject({ own: { critical: 1 }, isLooser: false })
    // and one that is as the library says goes with it
    const other = await j.project()
    await j.use(other, { name: judge.name })
    await j.write(judge.id, { ...COMPLETE, title: 'With severity', severity: { critical: 0, high: 1 } }, 2)
    await j.use(other, { name: judge.name, version: 3 })
    expect((await j.inProject(other, judge.name))!.severity).toMatchObject({ own: { critical: 0, high: 1 } })
  })
})

describe('what a project says', () => {
  test('is as strict as the organisation or stricter, and never looser', async () => {
    const project = await j.project(desk)
    await take(project, ['tone', 'leaks-nothing'])
    expect((await set(project, { tone: { critical: 1, high: 3 } })).body).toMatchObject({ saved: true, version: { version: 3 } })
    expect((await j.inProject(project, 'tone'))!.severity).toEqual({ own: { critical: 1, high: 3 }, organization: READY_SEVERITIES.tone, isLooser: false })
    const { status, body } = await set(project, { tone: { critical: 1 }, 'leaks-nothing': { high: 0 } })
    expect([status, body.error.details]).toEqual([409, { reason: 'looser_than_organisation', judges: ['Leaks nothing'] }])
    // nothing of it was saved
    expect((await j.files(project)).version).toBe(3)
    expect((await set(project, { tone: { critical: 1, high: 3 } })).body.saved).toBe(false)
    expect((await audited('studio.judge.severity_set')).filter(({ projectId }) => projectId === project)).toEqual([{ target: 'tone', by: A.editor.userId, projectId: project, version: 3, judges: 1, lowered: 0, seesPeople: false }])
  })

  test('keeps the comments of its file', async () => {
    const project = await j.project([...desk, { path: 'judges/tone.yaml', content: 'id: tone\ntitle: Tone\n# asked for by legal\nversion: 2\nready: tone\nseverity:\n  medium: 1 # a rude one\n  low: 3\nfor: every_test\n' }])
    await set(project, { tone: { high: 1, low: 3 } })
    expect(await fileOf(project, 'tone')).toContain('# asked for by legal')
    expect((await j.inProject(project, 'tone'))!.severity.own).toEqual({ high: 1, low: 3 })
  })

  test('less bad than before takes the right to write the rules, where an agent sees people', async () => {
    const project = await j.project(desk)
    await take(project, ['tone'])
    await set(project, { tone: { critical: 1, high: 3 } })
    const lower = { tone: { medium: 1, low: 3 } }
    const refused = await set(project, lower)
    expect([refused.status, refused.body.error.details]).toEqual([403, { reason: 'needs_rules_role', judges: ['Tone'] }])
    expect((await set(project, lower, A.admin)).status).toBe(200)
    expect((await audited('studio.judge.severity_set')).filter(({ projectId }) => projectId === project).at(-1)).toMatchObject({ by: A.admin.userId, lowered: 1, seesPeople: true })
    // an agent that sees nobody: whoever builds it
    const nobody = desk.map((file) => (file.path === 'agents/help-desk.yaml' ? { ...file, content: file.content.replace(/\n {2}knows: \[name\]/, '') } : file))
    const other = await j.project(nobody)
    expect((await j.ofProject(other)).severity).toMatchObject({ seesPeople: null, mayLower: true })
    await take(other, ['tone'])
    await set(other, { tone: { critical: 1, high: 3 } })
    expect((await set(other, lower)).status).toBe(200)
  })

  test('is written for judges that are there, by whoever may change the project', async () => {
    const project = await j.project(desk)
    await take(project, ['tone'])
    expect((await set(project, { complete: { critical: 1 } })).status).toBe(404)
    expect((await set(project, { tone: { critical: 9 } })).body.error.details[0].path).toBe('judges.0.severity.critical')
    expect(reasonOf(await set(project, { tone: { critical: 1 } }, A.viewer))).toEqual([403, 'forbidden'])
    expect((await set(project, { tone: { critical: 1 } }, B.owner)).status).toBe(404)
    expect(reasonOf(await set(project, { tone: { critical: 1 } }, A.editor, { base: 1 }))).toEqual([409, 'newer_version'])
  })

  test('a judge of before says nothing, and goes on so until the organisation writes a value of its own', async () => {
    const project = await j.project([...desk, { path: 'judges/tone.yaml', content: 'id: tone\ntitle: Tone\nversion: 2\nready: tone\nfor: every_test\n' }])
    expect((await j.inProject(project, 'tone'))!.severity).toEqual({ own: null, organization: READY_SEVERITIES.tone, isLooser: false })
    await say('tone', { critical: 1, low: 3 }, { medium: 1, low: 3 })
    expect((await j.inProject(project, 'tone'))!.severity).toMatchObject({ own: null, isLooser: true })
    await set(project, { tone: { critical: 1, low: 3 } })
    expect((await j.inProject(project, 'tone'))!.severity).toMatchObject({ own: { critical: 1, low: 3 }, isLooser: false })
  })
})

test('with a Runtime of before, nothing is written that it could not read', async () => {
  const old = await j.runtime('Hamburg', { link: 12 })
  try {
    const project = await j.project(desk)
    expect((await j.ofProject(project)).severity.olderRuntimes).toEqual(['Hamburg'])
    await take(project, ['tone', 'leaks-nothing'])
    await j.use(project, { name: 'complete' })
    for (const name of ['tone', 'leaks-nothing', 'complete']) expect([name, await fileOf(project, name)]).toEqual([name, expect.not.stringContaining('severity')])
    // nobody asks a project for what its Runtime cannot read
    await say('tone', { critical: 1, low: 3 }, { medium: 1, low: 3 })
    expect((await j.inProject(project, 'tone'))!.severity.isLooser).toBe(false)
  } finally {
    await j.ok(A.admin, 'DELETE', `/runtimes/${old.id}`, undefined, 204).catch(() => j.m.w.t.admin`delete from studio_runtimes where org_id = ${j.m.c.orgA.id} and name = 'Hamburg'`)
  }
})

test('the switch studio.gaps.qua off: no route answers, and a project keeps what stands in it', async () => {
  const project = await j.project(letters())
  const { flags } = j.m.w.deps
  const firstDisabled = flags.firstDisabled.bind(flags)
  flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.qua') ? 'studio.gaps.qua' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
  try {
    for (const { status, body } of [await take(project, ['tone']), await set(project, { polite: { critical: 0 } }), await say('tone', { critical: 1 }, { medium: 1, low: 3 })]) expect([status, body.error.code]).toEqual([403, 'feature_disabled'])
  } finally {
    flags.firstDisabled = firstDisabled
  }
})
