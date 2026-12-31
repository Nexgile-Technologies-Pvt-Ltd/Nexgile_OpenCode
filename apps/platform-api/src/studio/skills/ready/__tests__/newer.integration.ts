/**
 * BLD-6 (#2205) on PostgreSQL through platform-api: a newer version of a ready skill for the copies of it, in projects and in the library, with what people changed there. "Minutes of a
 * meeting" has two versions, so nothing here is made up. Run by `bun run test:platform studio/skills/ready` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import { READY_SKILLS, readyCopyOf, type ReadySkill, type ReadySkillFiles } from '@nexgile/agent-spec/skills/ready'
import { StudioReadyNewer, StudioSaved, StudioSkill } from '@nexgile/platform-client'
import { auditRows } from '../../../../../test/helpers/audit-rows.ts'
import { byHand, errorOf } from '../../__tests__/skills-world.ts'
import { setReadyShelfForTests } from '../shelf.ts'
import { MINUTES, readyWorld, versionOf, type ReadyWorld } from './ready-world.ts'

setDefaultTimeout(120_000)

let s: ReadyWorld
beforeAll(async () => { s = await readyWorld('newer') }, 120_000)
beforeEach(() => s.clean())
afterAll(async () => {
  setReadyShelfForTests(null)
  await s?.close()
}, 60_000)

const reason = (answer: { body: unknown }) => errorOf(answer).details?.reason
const NEWEST = versionOf('meeting-minutes')
const SKILL = 'skills/meeting-minutes/SKILL.md'
const OLD = MINUTES.old.en['SKILL.md']!
const NEW = MINUTES.new.en['SKILL.md']!
const lines = (text: string) => text.split('\n')
/** A line that both versions have, and one that only the older one has. */
const both = lines(OLD).find((line) => line.startsWith('- ') && lines(NEW).includes(line))!
const headOf = (text: string) => valueOfFile(SKILL, bytesOfWords(text)) as { name: string; description: string; metadata: Record<string, string> }

/** A project that has the older version, with other words in its text. */
async function withOld(change: (text: string) => string = (text) => text, more: Record<string, string> = {}): Promise<string> {
  const project = await s.leave()
  await s.saveIn(project, { ...s.folderOf('meeting-minutes', MINUTES.old.en), [SKILL]: change(OLD), ...more })
  return project
}
const took = async (project: string, body = {}) => {
  const answer = await s.renew(project, 'meeting-minutes', body)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioSaved.parse(answer.body)
}

describe('in a project', () => {
  test('is offered with what is new in it, and nothing changes before somebody takes it', async () => {
    const project = await withOld()
    expect(await s.copiesIn(project)).toEqual([{ name: 'meeting-minutes', readyId: 'meeting-minutes', version: '1.0', language: 'en', newer: NEWEST, own: 0 }])
    const newer = await s.compare(project, 'meeting-minutes')
    expect(newer).toMatchObject({ readyId: 'meeting-minutes', version: '1.0', newest: NEWEST, language: 'en', base: 2, own: 'none' })
    expect(newer.changes.map(({ version }) => version)).toEqual([NEWEST])
    expect(newer.files.map(({ path, change, own }) => [path, change, own])).toEqual([['SKILL.md', 'changed', 'none']])
    expect(newer.files[0]).toMatchObject({ before: OLD, after: NEW, kept: null })
    expect((await s.folderIn(project, 'meeting-minutes'))['SKILL.md']).toBe(OLD)
    const saved = await took(project, { message: 'The new part' })
    expect(saved.version).toMatchObject({ version: 3, message: 'The new part' })
    expect(await s.folderIn(project, 'meeting-minutes')).toEqual({ ...MINUTES.new.en })
    expect(await s.copiesIn(project)).toMatchObject([{ version: NEWEST, newer: null }])
    expect((await auditRows(s.w.t.admin, s.A, 'studio.ready_skill.taken')).at(-1)!.details).toEqual({ skill: `meeting-minutes ${NEWEST} en`, from: '1.0', version: 3, agents: 0 })
    const none = await s.renew(project, 'meeting-minutes')
    expect([none.status, reason(none)]).toEqual([404, 'no_newer'])
  })

  test('own changes in other places stay: a sentence, a file more, a file less, and the head', async () => {
    const own = '- Our department also writes down who was late.'
    const project = await withOld((text) => text.replace(both, `${both}\n${own}`).replace(/^description: .*$/m, 'description: Our own words for when it is read.'), { 'skills/meeting-minutes/references/ours.md': '# Ours\n' })
    const gone = Object.keys(MINUTES.old.en).find((path) => path !== 'SKILL.md')!
    await s.saveIn(project, {}, [`skills/meeting-minutes/${gone}`])
    expect(await s.copiesIn(project)).toMatchObject([{ own: 4, newer: NEWEST }])
    expect((await s.compare(project, 'meeting-minutes')).own).toBe('apart')
    await took(project)
    const files = await s.folderIn(project, 'meeting-minutes')
    expect(files['references/ours.md']).toBe('# Ours\n')
    expect(gone in files).toBe(false)
    expect(files['SKILL.md']).toContain(own)
    expect(headOf(files['SKILL.md']!)).toMatchObject({ description: 'Our own words for when it is read.' })
    for (const line of lines(NEW).filter((one) => !lines(OLD).includes(one) && !one.includes('nexgile-skill'))) expect(files['SKILL.md']).toContain(line)
    expect(readyCopyOf(files['SKILL.md']!)).toEqual({ id: 'meeting-minutes', version: NEWEST, language: 'en' })
    // the changes are still theirs, and the next version will find them again
    expect((await s.one('meeting-minutes')).copies.find(({ id }) => id === project)).toMatchObject({ version: NEWEST, newer: null, own: 4 })
  })

  test('the same place on both sides: nothing is lost before the person has said which one counts, and either way it is the newest version then', async () => {
    // a second version that changes a line which the person changed too
    const real = READY_SKILLS.find(({ id }) => id === 'meeting-minutes')!
    const next: ReadySkill = { ...real, version: '2.0', changes: [{ version: '2.0', what: 'Another rule' }, ...real.changes] }
    const now = (files: Readonly<Record<string, string>>) => ({ ...files, 'SKILL.md': files['SKILL.md']!.replace(both, '- The service says it in another way now.').replace(`meeting-minutes ${NEWEST}`, 'meeting-minutes 2.0') })
    const content: ReadySkillFiles = { files: { en: now(MINUTES.new.en), de: MINUTES.new.de }, before: { '1.0': MINUTES.old, [NEWEST]: MINUTES.new }, cases: [] }
    setReadyShelfForTests({ skills: [next], content: () => Promise.resolve(content) })
    try {
      for (const side of ['own', 'new'] as const) {
        const project = await withOld((text) => text.replace(both, '- We say it in our own way.'))
        const newer = await s.compare(project, 'meeting-minutes')
        expect(newer.own).toBe('against')
        const [file] = newer.files
        expect([file!.own, file!.kept?.includes('- We say it in our own way.'), file!.after?.includes('- The service says it in another way now.')]).toEqual(['against', true, true])
        const open = await s.renew(project, 'meeting-minutes', { newest: '2.0' })
        expect([open.status, reason(open), errorOf(open).details?.files]).toEqual([409, 'own_changes', ['SKILL.md']])
        expect((await s.folderIn(project, 'meeting-minutes'))['SKILL.md']).toContain('- We say it in our own way.')
        await took(project, { newest: '2.0', choices: [{ path: 'SKILL.md', side }] })
        const text = (await s.folderIn(project, 'meeting-minutes'))['SKILL.md']!
        expect([text.includes('- We say it in our own way.'), text.includes('- The service says it in another way now.')]).toEqual([side === 'own', side === 'new'])
        // what the other versions brought is there in any case
        expect(text).toContain(lines(NEW).find((line) => !lines(OLD).includes(line) && line.startsWith('## '))!)
        expect(readyCopyOf(text)!.version).toBe('2.0')
        expect((await s.copiesIn(project))[0]).toMatchObject({ version: '2.0', newer: null })
      }
    } finally {
      setReadyShelfForTests(null)
    }
  })

  test('under another name, and in German: the name stays, and so does the language', async () => {
    const project = await s.leave()
    await s.saveIn(project, s.folderOf('protokolle', { ...MINUTES.old.de, 'SKILL.md': MINUTES.old.de['SKILL.md']!.replace('name: meeting-minutes', 'name: protokolle') }))
    expect(await s.copiesIn(project)).toMatchObject([{ name: 'protokolle', language: 'de', own: 0, newer: NEWEST }])
    expect((await s.renew(project, 'protokolle')).status).toBe(200)
    const text = (await s.folderIn(project, 'protokolle'))['SKILL.md']!
    expect(headOf(text)).toMatchObject({ name: 'protokolle', metadata: { 'nexgile-skill': `meeting-minutes ${NEWEST} de` } })
    expect(text.replace('name: protokolle', 'name: meeting-minutes')).toBe(MINUTES.new.de['SKILL.md']!)
  })

  test('a way back to an old version of the project offers it again, and a branch has copies of its own', async () => {
    const project = await withOld()
    await took(project)
    const { editor } = s.c.members.A
    const back = await s.w.call(editor, 'POST', `${s.base}/projects/${project}/versions/2/restore`, { base: 3 })
    expect([back.status, back.text.slice(0, 200)]).toEqual([200, expect.any(String)])
    expect(await s.copiesIn(project)).toMatchObject([{ version: '1.0', newer: NEWEST }])
    const branch = await s.w.call(editor, 'POST', `${s.base}/projects/${project}/branches`, { name: 'try-it', version: 4 })
    expect(branch.status).toBe(201)
    const { branches } = (await s.w.call(editor, 'GET', `${s.base}/projects/${project}/branches`)).body as { branches: Array<{ id: string; name: string }> }
    const other = branches.find(({ name }) => name === 'try-it')!.id
    await took(other)
    expect([await s.copiesIn(other), await s.copiesIn(project)]).toMatchObject([[{ version: NEWEST }], [{ version: '1.0' }]])
    // the page counts the project once, and not its branch
    expect((await s.ready()).find(({ id }) => id === 'meeting-minutes')).toMatchObject({ projects: 1, older: 1 })
    expect((await s.one('meeting-minutes')).copies.map(({ id }) => id)).toEqual([project])
  })

  test('nobody is offered anything for a skill of their own, for an unknown version, and for one that nobody can read', async () => {
    const heads = ['meeting-minutes 9.9 en', 'no-such-skill 1.0 en', 'meeting-minutes 1.0 fr', 'meeting-minutes']
    const project = await s.leave()
    await s.saveIn(project, Object.fromEntries(heads.map((said, at) => [`skills/own-${at}/SKILL.md`, `---\nname: own-${at}\ndescription: x\nmetadata:\n  nexgile-skill: ${said}\n---\n\nx\n`])))
    await s.saveIn(project, { 'skills/plain/SKILL.md': `---\nname: plain\ndescription: x\n---\n\nmetadata:\n  nexgile-skill: meeting-minutes 1.0 en\n` })
    expect((await s.copiesIn(project)).map(({ name, newer }) => [name, newer])).toEqual([['own-0', null], ['own-1', null]])
    // one of a newer service: how much is different nobody can say here
    expect((await s.one('meeting-minutes')).copies.map(({ name, version, newer, own }) => [name, version, newer, own])).toEqual([['own-0', '9.9', null, null]])
    const whys: Array<[string, number, string]> = [['own-0', 404, 'no_newer'], ['own-2', 409, 'no_copy'], ['plain', 409, 'no_copy'], ['not-there', 404, 'no_skill']]
    for (const [name, status, why] of whys) {
      const answer = await s.renew(project, name)
      expect([name, answer.status, reason(answer)]).toEqual([name, status, why])
    }
  })

  test('refused: an old base, a version that nobody saw, a viewer, another organisation, a lock', async () => {
    const project = await withOld()
    const { viewer, owner } = s.c.members.A
    const cases: Array<[object, number, string]> = [[{ base: 1 }, 409, 'newer_version'], [{ newest: '1.0' }, 409, 'newer_ready']]
    for (const [body, status, why] of cases) {
      const answer = await s.renew(project, 'meeting-minutes', body)
      expect([JSON.stringify(body), answer.status, reason(answer)]).toEqual([JSON.stringify(body), status, why])
    }
    expect((await s.renew(project, 'meeting-minutes', {}, viewer)).status).toBe(403)
    expect((await s.w.call(s.c.members.B.owner, 'GET', `${s.base}/projects/${project}/ready-skills/meeting-minutes`)).status).toBe(404)
    expect((await s.w.call(owner, 'POST', `${s.base}/projects/${project}/locks`, { path: SKILL, reason: 'Audit' })).status).toBe(201)
    expect(reason(await s.renew(project, 'meeting-minutes'))).toBe('locked')
    await s.w.t.admin`delete from studio_project_locks where org_id = ${s.A}`
    expect((await s.folderIn(project, 'meeting-minutes'))['SKILL.md']).toBe(OLD)
  })

  test('two people press at once: one version comes in, and the other one hears why', async () => {
    const project = await withOld()
    const answers = await Promise.all([s.renew(project, 'meeting-minutes', { base: 2 }), s.renew(project, 'meeting-minutes', { base: 2 }, s.other)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(reason(answers.find(({ status }) => status === 409)!)).toBe('newer_version')
    expect((await s.w.call(s.other, 'GET', `${s.base}/projects/${project}`)).body).toMatchObject({ version: 3 })
  })
})

describe('what comes in is right', () => {
  /** A shelf with a version after the newest one. `between` runs once, after the copy was read and before anything is written. */
  const withNext = async (change: (files: Record<string, string>) => Record<string, string>, work: () => Promise<void>, between: () => Promise<unknown> = () => Promise.resolve()) => {
    const real = READY_SKILLS.find(({ id }) => id === 'meeting-minutes')!
    const now = change({ ...MINUTES.new.en, 'SKILL.md': NEW.replace(`meeting-minutes ${NEWEST}`, 'meeting-minutes 2.0') })
    const content: ReadySkillFiles = { files: { en: now, de: MINUTES.new.de }, before: { '1.0': MINUTES.old, [NEWEST]: MINUTES.new }, cases: [] }
    let left: (() => Promise<unknown>) | null = between
    setReadyShelfForTests({
      skills: [{ ...real, version: '2.0', changes: [{ version: '2.0', what: 'Another one' }, ...real.changes] }],
      content: async () => { const run = left; left = null; await run?.(); return content },
    })
    try { await work() } finally { setReadyShelfForTests(null) }
  }
  const gone = Object.keys(MINUTES.old.en).find((path) => path !== 'SKILL.md')!

  test('a file that the newer version does not have any more goes, and one that came with it is there', async () => {
    const project = await withOld()
    await withNext(({ [gone]: _, ...files }) => ({ ...files, 'references/new.md': '# New\n' }), async () => {
      expect((await s.compare(project, 'meeting-minutes')).files.map(({ path, change }) => [path, change])).toEqual(expect.arrayContaining([[gone, 'gone'], ['references/new.md', 'new']]))
      await took(project, { newest: '2.0' })
      const files = await s.folderIn(project, 'meeting-minutes')
      expect([gone in files, files['references/new.md']]).toEqual([false, '# New\n'])
    })
  })

  test('who writes in the project between the look and the press is not joined by chance: the person looks again', async () => {
    const project = await withOld()
    let answer: Awaited<ReturnType<ReadyWorld['renew']>> | undefined
    await withNext((files) => files, async () => { answer = await s.renew(project, 'meeting-minutes', { newest: '2.0' }) }, () => s.saveIn(project, { 'documents/meanwhile.md': '---\nid: meanwhile\ntitle: Meanwhile\n---\n\nx\n' }))
    expect([answer!.status, reason(answer!), errorOf(answer!).details?.currentVersion]).toEqual([409, 'newer_version', 3])
    expect((await s.folderIn(project, 'meeting-minutes'))['SKILL.md']).toBe(OLD)
  })

  test('an own head stays, also in the lines beside the one with the version, and it is the newest version all the same', async () => {
    const project = await withOld((text) => text.replace('author: Nexgile', 'author: Our office'))
    const newer = await s.compare(project, 'meeting-minutes')
    await took(project, newer.own === 'against' ? { choices: [{ path: 'SKILL.md', side: 'own' }] } : {})
    expect(headOf((await s.folderIn(project, 'meeting-minutes'))['SKILL.md']!).metadata).toEqual({ author: 'Our office', 'nexgile-skill': `meeting-minutes ${NEWEST} en` })
  })

  test('a copy whose head somebody broke is not renewed into something that no agent can read', async () => {
    const project = await withOld((text) => text.replace(/^description: .*\n/m, ''))
    const answer = await s.renew(project, 'meeting-minutes')
    expect([answer.status, reason(answer), (errorOf(answer).details?.mistakes as Array<{ file: string }>)[0]?.file]).toEqual([400, 'skill', 'SKILL.md'])
    expect((await s.copiesIn(project))[0]).toMatchObject({ version: '1.0' })
  })
})

describe('in the library', () => {
  const folder = (text = OLD) => byHand({ ...MINUTES.old.en, 'SKILL.md': text })

  test('it is the next version, waits for somebody else again, and own changes stay', async () => {
    const own = '- Our department also writes down who was late.'
    const { skill } = await s.open({ title: 'Minutes', name: 'meeting-minutes', given: folder(OLD.replace(both, `${both}\n${own}`)) })
    expect((await s.list()).find(({ id }) => id === skill.id)!.ready).toEqual({ id: 'meeting-minutes', version: '1.0', language: 'en', newer: NEWEST })
    const newer = StudioReadyNewer.parse((await s.compareIn(skill.id)).body)
    expect(newer).toMatchObject({ version: '1.0', newest: NEWEST, base: 1, own: 'apart', title: 'Minutes' })
    const answer = await s.renewIn(skill.id, { note: 'New' })
    expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    const next = StudioSkill.parse(answer.body)
    expect(next.skill).toMatchObject({ version: 1, waiting: 2, ready: { version: NEWEST, newer: null } })
    expect(next.shown).toMatchObject({ version: 2, state: 'waits', note: 'New', source: { kind: 'ready', version: NEWEST } })
    expect(next.shown.text).toContain(own)
    expect(reason(await s.renewIn(skill.id, { base: 2 }))).toBe('no_newer')
    // whoever refuses it has the old one again, and can be offered the newer one again
    expect((await s.decide(skill.id, 2, { decision: 'refuse', reason: 'Not yet' })).status).toBe(200)
    expect((await s.get(skill.id)).skill.ready).toMatchObject({ version: '1.0', newer: NEWEST })
    expect((await s.ready()).find(({ id }) => id === 'meeting-minutes')).toMatchObject({ library: 1, older: 1 })
  })

  test('a project that took it from the library gets the newer one from there, and is not offered it twice', async () => {
    const { skill } = await s.open({ title: 'Minutes', name: 'meeting-minutes', given: folder() })
    const project = await s.leave()
    await s.took(project, skill.id)
    expect(await s.copiesIn(project)).toMatchObject([{ name: 'meeting-minutes', version: '1.0', newer: null }])
    expect(reason(await s.renew(project, 'meeting-minutes'))).toBe('comes_from_elsewhere')
    expect((await s.ready()).find(({ id }) => id === 'meeting-minutes')).toMatchObject({ library: 1, projects: 1, older: 1 })
    // once the library lets it go, it is offered in the project
    expect((await s.w.call(s.c.members.A.editor, 'DELETE', `${s.base}/texts/${skill.id}`)).status).toBe(204)
    expect(await s.copiesIn(project)).toMatchObject([{ newer: NEWEST }])
    await took(project)
  })

  test('a project that had a skill of the library with this name takes the ready one as its own', async () => {
    const { skill } = await s.open({ title: 'Summaries of ours', name: 'summaries', given: byHand({ 'SKILL.md': '---\nname: summaries\ndescription: x\n---\n\nx\n' }) })
    const project = await s.leave()
    await s.took(project, skill.id)
    await s.saveIn(project, {}, ['skills/summaries/SKILL.md'])
    await s.tookInto(project, 'summaries')
    expect(await s.has(project, skill.id)).toBe('own')
    expect(await s.copiesIn(project)).toMatchObject([{ name: 'summaries', readyId: 'summaries' }])
  })

  test('one that follows a repository gets its newer versions from there', async () => {
    const { skill } = await s.open({ title: 'Minutes', name: 'meeting-minutes', given: folder() })
    const source = Bun.randomUUIDv7()
    await s.w.t.admin`insert into studio_skill_sources (id, org_id, address, name, next_at) values (${source}, ${s.A}, 'https://git.example.org/acme/skills', 'acme/skills', now() + interval '1 day')`
    await s.w.t.admin`insert into studio_skill_follows (org_id, text_id, source_id, ref_kind, folder) values (${s.A}, ${skill.id}, ${source}, 'default', 'minutes')`
    expect((await s.get(skill.id)).skill.ready).toMatchObject({ version: '1.0', newer: null })
    expect(reason(await s.renewIn(skill.id))).toBe('comes_from_elsewhere')
    expect((await s.ready()).find(({ id }) => id === 'meeting-minutes')).toMatchObject({ library: 1, older: 0 })
    await s.w.t.admin`delete from studio_skill_sources where org_id = ${s.A}`
  })

  test('refused: no copy, an old base, a viewer, another organisation', async () => {
    const plain = await s.open()
    expect(reason(await s.compareIn(plain.skill.id))).toBe('no_copy')
    const { skill } = await s.open({ title: 'Minutes', name: 'meeting-minutes', given: folder() })
    expect(reason(await s.renewIn(skill.id, { base: 2 }))).toBe('newer_version')
    expect(reason(await s.renewIn(skill.id, { newest: '1.0' }))).toBe('newer_ready')
    expect((await s.renewIn(skill.id, {}, s.c.members.A.viewer)).status).toBe(403)
    expect((await s.renewIn(skill.id, {}, s.c.members.B.owner)).status).toBe(404)
    const twice = await Promise.all([s.renewIn(skill.id), s.renewIn(skill.id, {}, s.other)])
    expect(twice.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await s.get(skill.id)).versions).toHaveLength(2)
  })
})

test('one skill in two projects: a change in one of them is seen in this one only', async () => {
  const [first, second] = [await withOld(), await withOld()]
  await s.saveIn(first, { [SKILL]: OLD.replace(both, `${both}\n- Only here.`) })
  const copies = (await s.one('meeting-minutes')).copies
  expect(copies.map(({ id, own }) => [id, own]).sort()).toEqual([[first, 1], [second, 0]].sort())
  await took(second)
  expect((await s.folderIn(first, 'meeting-minutes'))['SKILL.md']).toContain('- Only here.')
  expect((await s.copiesIn(first))[0]).toMatchObject({ version: '1.0', own: 1 })
})
