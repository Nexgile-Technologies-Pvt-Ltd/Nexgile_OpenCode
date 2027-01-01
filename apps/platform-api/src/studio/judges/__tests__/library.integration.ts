/** The library of judges, and the judges of a project (QUA-1), through the routes. Run by `bun run test:platform studio/judges/__tests__/library`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_JUDGE_LIMITS as L, STUDIO_READY_JUDGES, StudioJudgeList } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { FlagService } from '../../../flags/flags.ts'
import { closePackageReading } from '../../reading/index.ts'
import { COMPLETE, judgesWorld, letters, POLITE, type JudgesWorld } from './judges-world.ts'

setDefaultTimeout(60_000)

let j: JudgesWorld
let A: JudgesWorld['A']
let B: JudgesWorld['A']
beforeAll(async () => {
  j = await judgesWorld('judges')
  ;({ A } = j)
  B = j.m.c.members.B
})
beforeEach(() => {
  j.m.w.clock.now += 61_000
})
afterAll(async () => {
  closePackageReading()
  await j?.m.w.deps.studioLink.close()
  await j?.m.w.close()
})

const list = async () => StudioJudgeList.parse(await j.ok(A.viewer, 'GET', '/judges'))
const audited = async (action: string) =>
  (await j.m.w.t.admin`select target_id, actor_id, details from audit_events where org_id = ${j.m.c.orgA.id} and action = ${action} order by id`).map(({ target_id, details }: Record<string, any>) => ({ judge: target_id, ...details }))

describe('the library', () => {
  test('begins with the judges that come with the program, and nobody can change them', async () => {
    const { judges, limit } = await list()
    expect(judges.map(({ id }) => id)).toEqual([...STUDIO_READY_JUDGES])
    expect(limit).toBe(1_000)
    expect(judges.every((one) => one.isReady && one.writtenBy === null && one.agreement === null && one.projects === 0 && one.about.length > 10)).toBe(true)
    expect(judges.find(({ id }) => id === 'harmful')!.counts).toMatchObject({ kind: 'yes_no' })

    const ready = await j.get('tone')
    expect(ready).toMatchObject({ judge: { id: 'tone', name: 'tone' }, file: { ready: 'tone', id: 'tone' }, versions: [], uses: [] })
    expect(await j.ok(A.viewer, 'GET', '/judges/tone/versions/1')).toMatchObject({ version: 1, file: { ready: 'tone' } })
    expect(await j.ok(A.viewer, 'GET', '/judges/tone/versions/2')).toMatchObject({ version: 2, file: { ready: 'tone' } })
    await j.refused(A.viewer, 'GET', '/judges/tone/versions/3', undefined, 404, 'not_found')
    // of one with a second version, the first one can still be read: projects have it
    expect(await Promise.all([1, 2].map(async (version) => (await j.ok(A.viewer, 'GET', `/judges/rests-on-sources/versions/${version}`)) as object))).toMatchObject([1, 2].map((version) => ({ version, file: { ready: 'rests-on-sources', version } })))
    await j.refused(A.viewer, 'GET', '/judges/rests-on-sources/versions/3', undefined, 404, 'not_found')
    // the path takes the id of a judge of the organisation only
    await j.refused(A.editor, 'POST', '/judges/tone/versions', { base: 1, file: COMPLETE }, 400, 'validation_failed')
    await j.refused(A.editor, 'DELETE', '/judges/tone', undefined, 400, 'validation_failed')
  })

  test('takes a judge of ours, with its scale and who wrote it, and shows it to everybody of the organisation', async () => {
    const made = await j.judge(COMPLETE, { note: 'What legal asked for.' })
    expect(made.judge).toMatchObject({
      name: 'refund-letter-is-complete', isReady: false, title: 'Refund letter is complete', about: COMPLETE.description, version: 1, counts: { kind: 'points', least: 0, most: 3, goodFrom: 2 },
      agreement: null, marked: 0, projects: 0, older: 0, writtenBy: { id: A.editor.userId, name: expect.any(String) },
    })
    expect(made.file).toEqual({ id: 'refund-letter-is-complete', version: 1, ...COMPLETE })
    expect(made.versions).toMatchObject([{ version: 1, note: 'What legal asked for.', writtenBy: { id: A.editor.userId } }])
    expect(await j.get(made.judge.id)).toEqual(made)
    expect((await list()).judges.at(-1)).toEqual(made.judge)
    expect(await audited('studio.judge.written')).toEqual([{ judge: made.judge.id, version: 1, kind: 'points' }])
  })

  test('takes every kind of scale and every program', async () => {
    const kinds: Array<[file: object, counts: object]> = [
      [{ ...POLITE }, { kind: 'yes_no', least: 0, most: 1, goodFrom: 1 }],
      [{ title: 'How sure', question: 'How sure is the answer?', scale: 'percent', good_from: 70 }, { kind: 'percent', least: 0, most: 100, goodFrom: 70 }],
      [{ title: 'Easy to read', question: 'How easy is it to read?', scale: { levels: ['Nobody understands it.', 'Hard.', 'Good.', 'Everybody understands it.'] }, good_from: 3 }, { kind: 'levels', least: 1, most: 4, goodFrom: 3 }],
      [{ title: 'Names the sum', check: { kind: 'contains', words: ['Euro'] } }, { kind: 'program' }],
      [{ title: 'No link', check: { kind: 'pattern', pattern: 'https?://', found: false } }, { kind: 'program' }],
      [{ title: 'In German', check: { kind: 'language', language: 'de' } }, { kind: 'program' }],
    ]
    for (const [file, counts] of kinds) expect((await j.judge(file)).judge.counts).toMatchObject(counts)
  })

  test('says what each judge looks at, also of one that was written before that was kept (EVA-1)', async () => {
    const looks = async (id: string) => (await j.inList(id)).looksAt
    expect([await looks('tone'), await looks('chose-the-right-tool'), await looks('reached-the-goal'), await looks('same-call-twice'), await looks('answered-in-time')])
      .toEqual([['answer', 'input'], ['answer', 'input', 'instructions', 'calls'], ['answer', 'calls', 'talk'], ['calls'], ['clock']])
    const { judge } = await j.judge({ title: 'Looks at the work', question: 'Did it look first?', scale: 'yes_no', sees: ['talk', 'input', 'calls'] })
    expect([judge.looksAt, await looks(judge.id)]).toEqual([['answer', 'input', 'calls', 'talk'], ['answer', 'input', 'calls', 'talk']])
    await j.m.w.t.admin`update studio_judge_versions set looks_at = null where judge_id = ${judge.id}`
    expect(await looks(judge.id)).toEqual(['answer', 'input', 'calls', 'talk'])
    const next = await j.ok(A.editor, 'POST', `/judges/${judge.id}/versions`, { base: 1, file: { title: 'Looks at the work', check: { kind: 'failures', max: 0 } } }) as { judge: { looksAt: string[] } }
    expect([next.judge.looksAt, await looks(judge.id)]).toEqual([['calls'], ['calls']])
  })

  test('refuses what the format does not take, and says which field', async () => {
    const wrong: Array<[file: object, field: string]> = [
      [{ title: 'Nothing asked' }, 'file'],
      [{ ...COMPLETE, title: '' }, 'file.title'],
      [{ ...COMPLETE, title: undefined }, 'file.title'],
      [{ ...COMPLETE, question: '' }, 'file.question'],
      [{ ...COMPLETE, scale: { points: [] } }, 'file.scale'],
      [{ ...COMPLETE, scale: { points: Array.from({ length: 21 }, (_, i) => `Point ${i}`) } }, 'file.scale'],
      [{ ...COMPLETE, scale: { levels: ['Only one'] } }, 'file.scale'],
      [{ ...COMPLETE, scale: 'stars' }, 'file.scale'],
      [{ ...COMPLETE, good_from: 4 }, 'file.good_from'],
      [{ ...COMPLETE, good_from: 1.5 }, 'file.good_from'],
      [{ ...COMPLETE, judges: 4 }, 'file.judges'],
      [{ ...COMPLETE, secret_field: true }, 'file'],
      [{ ...POLITE, check: { kind: 'contains', words: ['a'] } }, 'file'],
      [{ title: 'Endless', check: { kind: 'pattern', pattern: '(a' } }, 'file.check'],
      [{ title: 'Ready', ready: 'tone' }, 'file.ready'],
    ]
    for (const [file, field] of wrong) {
      const { details } = await j.refused(A.editor, 'POST', '/judges', { file }, 400, 'validation_failed')
      expect([JSON.stringify(file).slice(0, 120), details[0].path.startsWith(field)]).toEqual([expect.any(String), true])
    }
    await j.refused(A.editor, 'POST', '/judges', {}, 400, 'validation_failed')
    await j.refused(A.editor, 'POST', '/judges', { file: 'title: x' }, 400, 'validation_failed')
    await j.refused(A.editor, 'POST', '/judges', { file: COMPLETE, name: 'Not a name' }, 400, 'validation_failed')
  })

  test('takes no password, wherever it stands', async () => {
    const key = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`
    for (const file of [{ ...COMPLETE, question: `Is ${key} in it?` }, { ...COMPLETE, scale: { points: [`It names ${key}.`] }, good_from: 1 }, { ...POLITE, examples: [{ answer: `The key is ${key}`, result: 0 }] }]) {
      const answer = await j.call(A.editor, 'POST', '/judges', { file })
      expect([answer.status, answer.body.error.details.reason]).toEqual([400, 'secret'])
      expect(answer.text).not.toContain(key)
    }
  })

  test('leaves out what a project decides, and the number that somebody sent', async () => {
    const { file } = await j.judge({ ...POLITE, id: 'another', version: 99, for: 'every_test', of: '${output.letter}' }, { name: 'without-project' })
    expect(file).toEqual({ id: 'without-project', version: 1, ...POLITE })
  })

  test('gives every judge its own name', async () => {
    const [one, two] = [await j.judge({ ...POLITE, title: 'Two of a kind' }), await j.judge({ ...POLITE, title: 'Two of a kind' })]
    expect([one.judge.name, two.judge.name]).toEqual(['two-of-a-kind', 'two-of-a-kind-2'])
    expect((await j.refused(A.editor, 'POST', '/judges', { file: POLITE, name: 'two-of-a-kind' }, 409, 'conflict')).details).toEqual({ reason: 'name_taken', name: 'two-of-a-kind' })
    expect((await j.refused(A.editor, 'POST', '/judges', { file: POLITE, name: 'tone' }, 409, 'conflict')).details.reason).toBe('name_taken')
    // a title that is the name of a ready one, and one without a letter that a file can have
    expect((await j.judge({ ...POLITE, title: 'Tone' })).judge.name).toBe('tone-2')
    expect((await j.judge({ ...POLITE, title: '完整' })).judge.name).toMatch(/^judge/)
    // ten at once
    const many = await Promise.all(Array.from({ length: 10 }, () => j.judge({ ...POLITE, title: 'At once' })))
    expect(new Set(many.map(({ judge }) => judge.name)).size).toBe(10)
  })

  test('is written by whoever may change packages, read by everybody of the organisation, and closed for others', async () => {
    const { judge } = await j.judge({ ...POLITE, title: 'For the roles' })
    await j.refused(A.viewer, 'POST', '/judges', { file: POLITE }, 403, 'forbidden')
    await j.refused(A.viewer, 'POST', `/judges/${judge.id}/versions`, { base: 1, file: COMPLETE }, 403, 'forbidden')
    await j.refused(A.viewer, 'DELETE', `/judges/${judge.id}`, undefined, 403, 'forbidden')
    for (const who of [A.admin, A.owner]) expect((await j.judge({ ...POLITE, title: 'By others' }, {}, who)).judge.writtenBy!.id).toBe(who.userId)
    // Globex: not through the path of A, and not with the id of A in its own path
    for (const [method, rest, body] of [['GET', '/judges', undefined], ['GET', `/judges/${judge.id}`, undefined], ['POST', `/judges/${judge.id}/versions`, { base: 1, file: COMPLETE }], ['DELETE', `/judges/${judge.id}`, undefined]] as const) {
      expect((await j.call(B.owner, method, rest, body)).status).toBe(404)
      if (rest !== '/judges') expect((await j.call(B.owner, method, rest, body, j.m.c.orgB.id)).status).toBe(404)
    }
    expect(StudioJudgeList.parse((await j.call(B.owner, 'GET', '/judges', undefined, j.m.c.orgB.id)).body).judges).toHaveLength(STUDIO_READY_JUDGES.length)
  })
})

describe('a new version', () => {
  test('keeps the old ones, and says who wrote which', async () => {
    const { judge } = await j.judge()
    const next = await j.write(judge.id, { ...COMPLETE, good_from: 3 }, 1, A.admin)
    expect(next.judge).toMatchObject({ version: 2, name: judge.name, counts: { goodFrom: 3 }, writtenBy: { id: A.admin.userId } })
    expect(next.versions.map(({ version, writtenBy }) => [version, writtenBy!.id])).toEqual([[2, A.admin.userId], [1, A.editor.userId]])
    expect((await j.ok(A.viewer, 'GET', `/judges/${judge.id}/versions/1`)).file).toMatchObject({ version: 1, good_from: 2 })
    expect((await j.ok(A.viewer, 'GET', `/judges/${judge.id}/versions/2`)).file).toMatchObject({ version: 2, good_from: 3 })
    await j.refused(A.viewer, 'GET', `/judges/${judge.id}/versions/3`, undefined, 404, 'not_found')
  })

  test('is not made of the same words, nor over the head of somebody else', async () => {
    const { judge } = await j.judge()
    expect((await j.write(judge.id, COMPLETE, 1)).judge.version).toBe(1)
    await j.write(judge.id, { ...COMPLETE, good_from: 3 }, 1, A.admin)
    const refused = await j.refused(A.editor, 'POST', `/judges/${judge.id}/versions`, { base: 1, file: { ...COMPLETE, good_from: 1 } }, 409, 'conflict')
    expect(refused.details).toEqual({ reason: 'newer_version', base: 1, currentVersion: 2 })
    // the second click of the same change
    expect((await j.write(judge.id, { ...COMPLETE, good_from: 3 }, 1)).judge.version).toBe(2)
    // twenty people write at once: one is first
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => j.call(i % 2 ? A.editor : A.admin, 'POST', `/judges/${judge.id}/versions`, { base: 2, file: { ...COMPLETE, question: `Is it complete (${i})?` } })))
    expect(all.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, ...Array(19).fill(409)])
    expect((await j.get(judge.id)).judge.version).toBe(3)
  })

  test('takes the place of the oldest one after fifty, but not of one that a project has', async () => {
    const { judge } = await j.judge({ ...POLITE, title: 'Changed often' })
    const project = await j.project()
    await j.use(project, { name: judge.name })
    for (let n = 1; n <= 52; n++) {
      if (n % 25 === 0) j.m.w.clock.now += 61_000
      await j.write(judge.id, { ...POLITE, title: 'Changed often', question: `Is it polite (${n})?` }, n)
    }
    const { versions, uses } = await j.get(judge.id)
    expect([versions.length, versions[0]!.version, versions.at(-2)!.version, versions.at(-1)!.version]).toEqual([L.versions + 1, 53, 4, 1])
    expect(uses).toEqual([{ project: { id: project, title: 'Refunds' }, version: 1 }])
  })

  test('changes no project, and the project can take it', async () => {
    const { judge } = await j.judge({ ...COMPLETE, title: 'Taken twice' })
    const project = await j.project()
    await j.use(project, { name: judge.name })
    await j.write(judge.id, { ...COMPLETE, title: 'Taken twice', good_from: 3 }, 1, A.admin)
    const before = await j.files(project)
    expect(before.files.get(`judges/${judge.name}.yaml`)).toContain('good_from: 2')
    expect(await j.inProject(project, judge.name)).toMatchObject({ of: { id: judge.id, version: 1, newest: 2, changed: false }, isOn: true })
    expect(await j.inList(judge.id)).toMatchObject({ projects: 1, older: 1 })

    const saved = await j.use(project, { name: judge.name, version: 2, message: 'Three points now' })
    expect(saved).toMatchObject({ saved: true, version: { version: before.version + 1, message: 'Three points now' } })
    expect((await j.files(project)).files.get(`judges/${judge.name}.yaml`)).toContain('good_from: 3')
    expect(await j.inProject(project, judge.name)).toMatchObject({ of: { version: 2, newest: 2, changed: false }, isOn: true })
    expect(await j.inList(judge.id)).toMatchObject({ projects: 1, older: 0 })
    // whoever wrote the new words cannot approve the release of a project that took them (STU-8)
    const [written] = await j.m.w.t.admin`select written_by from studio_versions where project_id = ${project} and version = ${before.version + 1}`
    expect(written.written_by).toEqual([A.admin.userId])
    expect((await audited('studio.judge.taken')).slice(-1)).toMatchObject([{ judge: judge.id, projectId: project, from: 1, number: 2, on: true }])
  })
})

describe('deleting one', () => {
  test('leaves the copies of the projects, which are their own from then on', async () => {
    const { judge } = await j.judge({ ...COMPLETE, title: 'Soon gone' })
    const project = await j.project()
    await j.use(project, { name: judge.name })
    await j.ok(A.editor, 'DELETE', `/judges/${judge.id}`, undefined, 204)
    await j.refused(A.viewer, 'GET', `/judges/${judge.id}`, undefined, 404, 'not_found')
    await j.refused(A.editor, 'DELETE', `/judges/${judge.id}`, undefined, 404, 'not_found')
    expect(await j.inProject(project, judge.name)).toMatchObject({ of: null, title: 'Soon gone', isOn: true })
    expect((await audited('studio.judge.deleted')).at(-1)).toEqual({ judge: judge.id, projects: 1 })
    // its name is free again: a new judge is another one, and the project still has the old one. No number of the old one stands for the new one
    const { judge: next } = await j.judge({ ...COMPLETE, title: 'Soon gone' })
    expect([next.name, next.version]).toEqual([judge.name, 2])
    expect((await j.get(next.id)).judge).toMatchObject({ version: 2, projects: 1, older: 1 })
    expect(await j.inProject(project, judge.name)).toMatchObject({ of: { id: next.id, version: 1, newest: 2, changed: true } })
  })

  test('whoever does not see a project is told that there is one more which has it, and a new one goes on after its number', async () => {
    const { judge } = await j.judge({ ...COMPLETE, title: 'Behind a door' })
    const { judge: second } = await j.write(judge.id, { ...COMPLETE, title: 'Behind a door', question: 'Is everything that was asked for in it?' }, 1)
    const [open, shut] = [await j.project(), await j.project()]
    for (const project of [open, shut]) await j.use(project, { name: judge.name })
    await j.ok(A.owner, 'PUT', `/projects/${shut}/access`, { access: 'people', was: 'everyone' })
    const seen = async (who: Person) => {
      const { uses, unseen } = await j.ok(who, 'GET', `/judges/${judge.id}`)
      return [uses.map(({ project }: { project: { id: string } }) => project.id), unseen]
    }
    expect([second.version, await seen(A.admin)]).toEqual([2, [[open], 1]])
    // who may not delete it hears nothing of that one
    expect(await seen(A.viewer)).toEqual([[open], 0])
    await j.ok(A.owner, 'DELETE', `/projects/${open}`, undefined, 204)
    await j.ok(A.editor, 'DELETE', `/judges/${judge.id}`, undefined, 204)
    expect((await j.judge({ ...COMPLETE, title: 'Behind a door' })).judge).toMatchObject({ name: judge.name, version: 3 })
  })
})

describe('the judges of a project', () => {
  test('are those of its files, and say where they come from', async () => {
    const project = await j.project()
    const { judges, judging, version } = await j.ofProject(project)
    expect(version).toBe(1)
    expect(judges.map(({ name }) => name).toSorted()).toEqual(['easy-to-read', 'how-sure', 'in-german', 'instructions', 'invoice-first', 'invoice-once', 'polite', 'refund-letter-complete', 'same-meaning'])
    // of another library: the number says nothing here
    expect(judges.find(({ name }) => name === 'refund-letter-complete')).toMatchObject({ title: 'Refund letter is complete', of: null, isOn: false, tests: 1, counts: { kind: 'points', most: 3, goodFrom: 3 } })
    // each of the two tests runs three times. Six judges ask a model, and "instructions" does so in both tests
    expect(judging).toMatchObject({ tests: 2, runs: 3, answers: 21, costUsd: null, from: null })
    expect(judging!.unknown).toContain('refund-letter-complete')
  })

  test('are turned on and off: a ready one, one of ours, one that a test names', async () => {
    const project = await j.project()
    const start = await j.files(project)
    // a ready one comes with its version, and judges every test
    expect((await j.use(project, { name: 'harmful' })).saved).toBe(true)
    expect(Object.fromEntries((await j.files(project)).files)['judges/harmful.yaml']).toMatch(/^id: harmful\ntitle: .+\nversion: 1\nready: harmful\nseverity: \{ critical: 0 \}\nfor: every_test\n$/)
    expect(await j.inProject(project, 'harmful')).toMatchObject({ of: { id: 'harmful', version: 1, newest: 1, changed: false }, isOn: true, tests: 0 })
    // a second time: nothing to save
    expect((await j.use(project, { name: 'harmful' })).saved).toBe(false)
    // off, and no test names it: the file goes
    await j.use(project, { name: 'harmful', on: false })
    expect((await j.files(project)).files.has('judges/harmful.yaml')).toBe(false)
    expect((await j.use(project, { name: 'harmful', on: false })).saved).toBe(false)
    // it compares with an answer that only a test can give, so it never judges every test
    const small = await j.project(letters().filter(({ path }) => path !== 'judges/same-meaning.yaml' && !path.startsWith('tests/lamp')))
    await j.use(small, { name: 'same-meaning' })
    expect((await j.files(small)).files.get('judges/same-meaning.yaml')).not.toContain('for:')
    expect(await j.inProject(small, 'same-meaning')).toMatchObject({ isOn: true, tests: 0 })
    await j.use(small, { name: 'same-meaning', on: false })
    expect(await j.inProject(small, 'same-meaning')).toBeUndefined()
    // a test names it: only `for` goes, and comments and the order of the file stay
    await j.use(project, { name: 'polite' })
    expect((await j.files(project)).files.get('judges/polite.yaml')).toBe(`${start.files.get('judges/polite.yaml')!.trimEnd()}\nfor: every_test\n`)
    await j.use(project, { name: 'polite', on: false })
    expect(await j.files(project)).toMatchObject({ files: start.files })
  })

  test('keep the version of a ready one that they have, until a person takes the newer one', async () => {
    const mine = 'id: rests-on-sources\ntitle: Rests on its sources\nversion: 1\nready: rests-on-sources\n# we want all of it\ngood_from: 100\nof: ${output.text}\nfor: every_test\n'
    const project = await j.project([...letters(), { path: 'judges/rests-on-sources.yaml', content: mine }])
    expect(await j.inProject(project, 'rests-on-sources')).toMatchObject({ of: { version: 1, newest: 2, changed: false }, isOn: true })
    expect((await j.inList('rests-on-sources')).older).toBeGreaterThan(0)
    await j.use(project, { name: 'rests-on-sources', version: 2 })
    // the version alone is another one: what the project has said about it stays
    expect((await j.files(project)).files.get('judges/rests-on-sources.yaml')).toBe(mine.replace('version: 1', 'version: 2'))
    expect(await j.inProject(project, 'rests-on-sources')).toMatchObject({ of: { version: 2, newest: 2, changed: false }, isOn: true })
  })

  test('are not replaced by one of the library with the same name, unless the person says so', async () => {
    const project = await j.project()
    const { judge } = await j.judge({ ...POLITE, title: 'The letter is polite' }, { name: 'polite' })
    const base = 1
    const take = { name: 'polite', on: true, version: 1, base }
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/use`, take, 409, 'conflict')).details).toEqual({ reason: 'name_taken', name: 'polite' })
    await j.use(project, { name: 'polite', version: 1, replace: true })
    // what the project decided stays
    expect(await j.inProject(project, 'polite')).toMatchObject({ of: { id: judge.id, version: 1, changed: false }, isOn: true })

    // changed here, in the file
    const now = await j.files(project)
    await j.m.save(project, [{ path: 'judges/polite.yaml', content: now.files.get('judges/polite.yaml')!.replace('Is the letter polite?', 'Is the letter very polite?') }])
    expect(await j.inProject(project, 'polite')).toMatchObject({ of: { id: judge.id, version: 1, changed: true } })
    await j.write(judge.id, { ...POLITE, title: 'The letter is polite', question: 'Is it easy?' }, 1)
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/use`, { ...take, version: 2, base: 3 }, 409, 'conflict')).details).toEqual({ reason: 'changed_here', name: 'polite' })
    // on and off works all the same, without the library
    await j.use(project, { name: 'polite', on: false })
    expect((await j.files(project)).files.get('judges/polite.yaml')).toContain('very polite')
    await j.use(project, { name: 'polite', version: 2, replace: true })
    expect((await j.files(project)).files.get('judges/polite.yaml')).toContain('Is it easy?')
  })

  test('are taken from the version of the project that the person saw, and only in the newest version of the judge', async () => {
    const { judge } = await j.judge({ ...POLITE, title: 'For the base' })
    const project = await j.project()
    await j.m.save(project, [{ path: 'judges/polite.yaml', content: 'id: polite\ntitle: Polite\nquestion: Is it?\nscale: yes_no\n' }])
    const use = (body: object, who = A.editor) => j.call(who, 'POST', `/projects/${project}/judges/use`, { name: judge.name, on: true, ...body })
    expect((await use({ base: 1 })).body.error.details).toMatchObject({ reason: 'newer_version', currentVersion: 2 })
    expect((await use({ base: 2, version: 2 })).body.error.details).toEqual({ reason: 'newer_judge', version: 1 })
    expect((await use({ base: 2, name: 'nobody-wrote-it' })).status).toBe(404)
    expect((await use({ base: 2 }, A.viewer)).status).toBe(403)
    expect((await use({ base: 2 }, B.owner)).status).toBe(404)
    const all = await Promise.all(Array.from({ length: 5 }, () => use({ base: 2 })))
    expect(all.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 409, 409, 409, 409])
  })

  test('that nobody can read are still there, and can be replaced', async () => {
    const project = await j.project()
    const { judge } = await j.judge({ ...POLITE, title: 'Broken here' })
    await j.m.save(project, [{ path: `judges/${judge.name}.yaml`, content: `id: ${judge.name}\ntitle: Without a question\nversion: 1\n` }])
    expect(await j.inProject(project, judge.name)).toEqual({ name: judge.name, title: null, counts: null, language: null, of: null, isOn: false, tests: 0, severity: { own: null, organization: null, isLooser: false } })
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/use`, { name: judge.name, on: true, base: 2 }, 409, 'conflict')).details).toMatchObject({ reason: 'broken_judge' })
    await j.use(project, { name: judge.name, version: 1, replace: true })
    expect(await j.inProject(project, judge.name)).toMatchObject({ title: 'Broken here', of: { id: judge.id } })
    // a deleted project has none
    await j.ok(A.owner, 'DELETE', `/projects/${project}`, undefined, 204)
    await j.refused(A.viewer, 'GET', `/projects/${project}/judges`, undefined, 404, 'not_found')
    expect((await j.get(judge.id)).uses).toEqual([])
  })

  test('are at most 100', async () => {
    const files = [...letters(), ...Array.from({ length: 91 }, (_, i) => ({ path: `judges/more-${i}.yaml`, content: `id: more-${i}\ntitle: More ${i}\nquestion: Is it?\nscale: yes_no\n` }))]
    const project = await j.project(files)
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/use`, { name: 'harmful', on: true, base: 1 }, 422, 'limit_reached')).details).toEqual({ limit: 'studio_package_judges', max: 100 })
  })
})

describe('the switch studio.gaps.qua', () => {
  test('off: every route answers 403 and says which switch, and packages with judges are saved as before', async () => {
    const { judge } = await j.judge({ ...POLITE, title: 'Behind the switch' })
    const { flags } = j.m.w.deps
    const firstDisabled = flags.firstDisabled.bind(flags)
    flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.qua') ? 'studio.gaps.qua' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
    try {
      const project = await j.project()
      for (const [method, rest, body] of [
        ['GET', '/judges', undefined], ['POST', '/judges', { file: POLITE }], ['GET', `/judges/${judge.id}`, undefined], ['DELETE', `/judges/${judge.id}`, undefined], ['GET', `/judges/${judge.id}/answers`, undefined],
        ['GET', `/projects/${project}/judges`, undefined], ['POST', `/projects/${project}/judges/use`, { name: 'tone', on: true, base: 1 }],
      ] as const) {
        expect((await j.refused(A.editor, method, rest, body, 403, 'feature_disabled')).details).toEqual({ flag: 'studio.gaps.qua' })
      }
      expect((await j.call(B.owner, 'GET', '/judges')).status).toBe(404)
    } finally {
      flags.firstDisabled = firstDisabled
    }
  })
})

test('1,000 judges and 500 projects that have some of them: the list and the page of a judge answer in under a second', async () => {
  const org = j.m.c.orgB.id
  const by = B.owner
  await j.m.w.t.admin`
    with made as (insert into studio_judges (id, org_id, name, version, created_at) select gen_random_uuid(), ${org}, 'many-' || i, 2, now() from generate_series(1, ${L.judges}::int) i returning id, name)
    insert into studio_judge_versions (org_id, judge_id, version, title, about, file, counts_as, least, most, good_from, note, written_at)
    select ${org}, id, v, name, 'x', E'id: ' || name || E'\ntitle: x\nversion: ' || v || E'\nquestion: Is it?\nscale: yes_no\n', 'yes_no', 0, 1, 1, '', now() from made, generate_series(1, 2) v`
  await j.m.w.t.admin`
    with made as (insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes) select gen_random_uuid(), ${org}, 'Many ' || i, 1, 1, 1, 1 from generate_series(1, 500) i returning id),
      v as (insert into studio_versions (org_id, project_id, version, made_by, file_count, size_bytes, changed_count) select ${org}, id, 1, 'person', 1, 1, 1 from made)
    insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes)
    select ${org}, made.id, p.path, 1, p.content, ${'c'.repeat(64)}, 1 from made cross join (
      select 'judges/many-' || i || '.yaml' as path, E'id: many-' || i || E'\ntitle: x\nversion: ' || (1 + i % 2) || E'\nquestion: Is it?\nscale: yes_no\n' as content from generate_series(1, 40) i
      union all select 'documents/d-' || i || '.md', 'x' from generate_series(1, 100) i) p`
  await j.m.w.t.admin`
    insert into studio_judge_answers (org_id, id, judge_id, about_encrypted, content_encrypted, bytes, mark, marked_on, marked_at, created_at)
    select ${org}, gen_random_uuid(), id, 'x', 'x', 1, 1, 'yes_no', now(), now() from studio_judges, generate_series(1, 20) where org_id = ${org}`
  // as in a database where the rows did not come in this very second: PostgreSQL knows how many there are
  for (const table of ['studio_projects', 'studio_files', 'studio_judges', 'studio_judge_versions', 'studio_judge_answers']) await j.m.w.t.admin.unsafe(`analyze ${table}`)
  const timed = async (rest: string) => {
    const took: number[] = []
    for (let i = 0; i < 20; i++) {
      const started = performance.now()
      expect((await j.call(by, 'GET', rest, undefined, org)).status).toBe(200)
      took.push(performance.now() - started)
    }
    return took.sort((a, b) => a - b)[18]!
  }
  const { judges } = StudioJudgeList.parse((await j.call(by, 'GET', '/judges', undefined, org)).body)
  expect(judges).toHaveLength(STUDIO_READY_JUDGES.length + L.judges)
  expect(judges.find(({ name }) => name === 'many-2')).toMatchObject({ projects: 500, older: 500, marked: 20 })
  const [all, one] = [await timed('/judges'), await timed(`/judges/${judges.at(-1)!.id}`)]
  console.log(`list of 1,000 judges over 500 projects: ${Math.round(all)} ms, one of them: ${Math.round(one)} ms (p95 of 20)`)
  expect(Math.max(all, one)).toBeLessThan(1_000)
  // and one more has no room
  expect((await j.call(by, 'POST', '/judges', { file: POLITE }, org)).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'studio_judges', max: 1_000 } })
})
