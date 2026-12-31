/**
 * BLD-6 (#2205) on PostgreSQL through platform-api: the ready skills, from the look at them to their way into the library and into projects, with the rules that hold for every other skill.
 * Run by `bun run test:platform studio/skills/ready` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { CALLS_FOR_SKILLS } from '@nexgile/agent-spec/skills'
import { READY_SKILLS, readyCopyOf, type ReadyFiles } from '@nexgile/agent-spec/skills/ready'
import { ORG_ROLES, StudioReadyReaders, StudioReadySkills, type StudioReadyTakeInto } from '@nexgile/platform-client'
import { auditRows } from '../../../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { errorOf } from '../../__tests__/skills-world.ts'
import { MINUTES, readyWorld, type ReadyWorld } from './ready-world.ts'

setDefaultTimeout(120_000)

let s: ReadyWorld
beforeAll(async () => { s = await readyWorld('ready') }, 120_000)
beforeEach(() => s.clean())
afterAll(() => s?.close(), 60_000)

const reason = (answer: { body: unknown }) => errorOf(answer).details?.reason
const AGENT = 'agents/request-reader.yaml'
const agentIn = async (projectId: string, path = AGENT) => valueOfFile(path, bytesOfWords((await s.filesIn(projectId))[path]!)) as { skills?: string[]; always_read?: string[]; max_tool_calls?: number }
const newest = (id: string) => READY_SKILLS.find((one) => one.id === id)!.version

describe('looking at them', () => {
  test('all of them stand there for every member, in both languages and with what they need, and nothing says that somebody has measured them', async () => {
    for (const role of ORG_ROLES) {
      const answer = await s.w.call(s.c.members.A[role as keyof typeof s.c.members.A], 'GET', `${s.base}/ready-skills`)
      expect([role, answer.status]).toEqual([role, 200])
      expect(StudioReadySkills.parse(answer.body).skills.map(({ id }) => id)).toEqual(READY_SKILLS.map(({ id }) => id))
    }
    const skills = await s.ready()
    const excel = skills.find(({ id }) => id === 'excel-files')!
    expect(excel).toMatchObject({ needs: { writes: ['xlsx'], sees: false, tables: false, sources: false }, cases: 10, words: { en: { title: 'Excel files' }, de: { title: 'Excel-Dateien' } }, measured: null, library: 0, projects: 0, older: 0 })
    expect(skills.filter(({ programs }) => programs.length > 0).length).toBe(10)
  })

  test('one with all of its files, its programs marked, its ten cases, and what was new in each version', async () => {
    const { skill, changes, files, cases, copies } = await s.one('reading-invoices')
    expect(skill.programs).toEqual(['scripts/check_sums.py'])
    for (const language of ['en', 'de'] as const) {
      expect(files[language][0]!.path).toBe('SKILL.md')
      expect(files[language].filter(({ isProgram, runsIn }) => isProgram && runsIn === 'python').map(({ path }) => path)).toEqual(['scripts/check_sums.py'])
      expect(files[language].every(({ content, sizeBytes }) => Buffer.byteLength(content) === sizeBytes)).toBe(true)
    }
    expect(files.en.map(({ path }) => path).sort()).toEqual(files.de.map(({ path }) => path).sort())
    expect(cases).toHaveLength(10)
    expect(changes[0]!.version).toBe(skill.version)
    expect(copies).toEqual([])
    const nothing = await s.w.call(s.c.members.A.editor, 'GET', `${s.base}/ready-skills/no-such-skill`)
    expect([nothing.status, reason(nothing)]).toEqual([404, 'no_ready_skill'])
  })

  test('while the library is closed nothing of it is there', async () => {
    const project = await s.leave()
    await s.flag(false)
    const { editor } = s.c.members.A
    const { version } = READY_SKILLS[0]!
    for (const [method, path, body] of [
      ['GET', '/ready-skills'], ['GET', '/ready-skills/summaries'], ['POST', '/ready-skills/summaries/take', { version, language: 'en' }], ['POST', '/ready-skills/summaries/try', { language: 'en' }],
      ['GET', `/projects/${project}/ready-skills`], ['GET', `/projects/${project}/ready-readers`], ['POST', `/projects/${project}/ready-skills`, { readyId: 'summaries', version, language: 'en', base: 1 }],
      ['GET', `/projects/${project}/ready-skills/summaries`], ['POST', `/projects/${project}/ready-skills/summaries`, { newest: version, base: 1 }],
    ] as const) {
      const answer = await s.w.call(editor, method, `${s.base}${path}`, body)
      expect([path, answer.status, errorOf(answer).code]).toEqual([path, 403, 'feature_disabled'])
    }
  })
})

describe('into the library', () => {
  test('it waits for somebody else, says where it comes from, and no project can take it before', async () => {
    const taken = await s.takenIn('meeting-minutes', { language: 'de', note: 'For our department.' })
    expect(taken.skill).toMatchObject({ name: 'meeting-minutes', title: 'Protokoll einer Besprechung', version: null, waiting: 1, source: 'ready', ready: { id: 'meeting-minutes', version: newest('meeting-minutes'), language: 'de', newer: null } })
    expect(taken.shown).toMatchObject({ state: 'waits', note: 'For our department.', mayDecide: 'no_right', notices: [], source: { kind: 'ready', id: 'meeting-minutes', version: newest('meeting-minutes'), language: 'de' } })
    const { files } = await s.one('meeting-minutes')
    expect(taken.shown.text).toBe(files.de[0]!.content)
    expect(taken.shown.list.map(({ path, sha256 }) => ({ path, sha256 }))).toEqual(files.de.map(({ path, sha256 }) => ({ path, sha256 })))
    const project = await s.leave()
    expect(reason(await s.take(project, taken.skill.id))).toBe('not_approved')
    expect(reason(await s.decide(taken.skill.id, 1, {}, s.c.members.A.editor))).toBeUndefined()
    await s.approved(taken.skill.id, 1)
    await s.took(project, taken.skill.id)
    expect(Object.keys(await s.folderIn(project, 'meeting-minutes')).sort()).toEqual(files.de.map(({ path }) => path).sort())
    const row = (await auditRows(s.w.t.admin, s.A, 'studio.text.written')).at(-1)
    expect(row!.details).toMatchObject({ from: 'ready', ready: `meeting-minutes ${newest('meeting-minutes')} de`, waits: true })
  })

  test('nobody approves their own, also an Admin who took it', async () => {
    const taken = await s.takenIn('summaries', {}, s.c.members.A.admin)
    expect(reason(await s.decide(taken.skill.id, 1, {}, s.c.members.A.admin))).toBe('own_work')
  })

  test('a press twice is one skill, and a name that is there already is refused with who has it', async () => {
    const [one, other] = await Promise.all([s.takeIn('summaries'), s.takeIn('summaries')])
    expect([one.status, other.status].sort()).toEqual([201, 201])
    expect((await s.list()).length).toBe(1)
    const taken = await s.takeIn('summaries', { title: 'Another one' })
    expect([taken.status, reason(taken), errorOf(taken).details?.name]).toEqual([409, 'name_taken', 'summaries'])
    const named = await s.takenIn('summaries', { title: 'Another one', name: 'our-summaries' })
    expect(named.skill).toMatchObject({ name: 'our-summaries', ready: { id: 'summaries' } })
    expect(valueOfFile('skills/our-summaries/SKILL.md', bytesOfWords(named.shown.text))).toMatchObject({ name: 'our-summaries' })
    // the same press of somebody else is not the one of before: they hear that it is there
    expect(reason(await s.takeIn('summaries', {}, s.other))).toBe('name_taken')
  })

  test('whoever takes it answers for it, or whom they name', async () => {
    const [own, named] = [await s.takenIn('summaries'), await s.takenIn('translation', { owner: { role: 'Office' } })]
    expect([own.skill.owner, named.skill.owner]).toMatchObject([{ person: { id: s.c.members.A.editor.userId } }, { role: 'Office' }])
  })

  test('refused: a version that is not there any more, a wrong name, a viewer, and another organisation', async () => {
    const { editor, viewer } = s.c.members.A
    const old = await s.takeIn('meeting-minutes', { version: '1.0' })
    expect([old.status, reason(old), errorOf(old).details?.version]).toEqual([409, 'newer_ready', newest('meeting-minutes')])
    for (const body of [{ name: 'Not A Name' }, { language: 'fr' as 'en' }, { version: 'x' }, { more: 1 } as object]) expect([JSON.stringify(body), (await s.takeIn('summaries', body, editor)).status]).toEqual([JSON.stringify(body), 400])
    expect((await s.takeIn('summaries', {}, viewer)).status).toBe(403)
    expect((await s.takeIn('summaries', {}, s.c.members.B.owner)).status).toBe(404)
    expect(await s.list()).toEqual([])
  })
})

describe('into a project', () => {
  test('its folder stands in the project, the chosen agents read it, and the package is right', async () => {
    const project = await s.leave()
    // it reads a message and fills in a form, so it may call no tool: with a skill that it opens it may
    expect((await agentIn(project)).max_tool_calls).toBe(0)
    const saved = await s.tookInto(project, 'meeting-minutes', { agents: ['request-reader'], message: 'Minutes for the team' })
    expect(saved.version).toMatchObject({ version: 2, message: 'Minutes for the team', madeBy: 'person' })
    const files = await s.folderIn(project, 'meeting-minutes')
    const { files: shown } = await s.one('meeting-minutes')
    expect(files).toEqual(Object.fromEntries(shown.en.map(({ path, content }) => [path, content])))
    expect(await agentIn(project)).toMatchObject({ skills: expect.arrayContaining(['meeting-minutes']), max_tool_calls: CALLS_FOR_SKILLS })
    const all = await s.filesIn(project)
    expect(checkPackage(new Map(Object.entries(all).map(([path, content]) => [path, bytesOfWords(content)])))).toMatchObject({ ok: true })
    const row = (await auditRows(s.w.t.admin, s.A, 'studio.ready_skill.taken')).at(-1)
    expect(row).toMatchObject({ target_id: project, details: { skill: `meeting-minutes ${newest('meeting-minutes')} en`, from: null, version: 2, agents: 1 } })
    expect(await s.copiesIn(project)).toEqual([{ name: 'meeting-minutes', readyId: 'meeting-minutes', version: newest('meeting-minutes'), language: 'en', newer: null, own: null }])
  })

  test('read always, with another name, and beside the same skill in the other language', async () => {
    const project = await s.leave()
    await s.tookInto(project, 'summaries', { always: ['request-reader'], agents: ['request-reader'] })
    await s.tookInto(project, 'summaries', { language: 'de', name: 'zusammenfassungen' })
    const { always_read: always, skills } = await agentIn(project)
    expect([always, skills?.includes('summaries') ?? false]).toEqual([['summaries'], false])
    expect((await s.copiesIn(project)).map(({ name, language }) => [name, language])).toEqual([['summaries', 'en'], ['zusammenfassungen', 'de']])
    expect((await auditRows(s.w.t.admin, s.A, 'studio.ready_skill.taken')).at(-2)!.details).toMatchObject({ agents: 1, always: 1 })
  })

  test('two people at once: one of them gets it in, and the other hears that a newer version is there', async () => {
    const project = await s.leave()
    const answers = await Promise.all([s.takeInto(project, 'summaries', { base: 1 }), s.takeInto(project, 'translation', { base: 1 }, s.other)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(reason(answers.find(({ status }) => status === 409)!)).toBe('newer_version')
    const again = await s.takeInto(project, 'summaries', { base: 2 })
    expect(again.status === 200 || reason(again) === 'name_taken').toBe(true)
  })

  test('a skill of the project with this name stays as it is', async () => {
    const project = await s.leave()
    await s.saveIn(project, { 'skills/summaries/SKILL.md': '---\nname: summaries\ndescription: Our own.\n---\n\nOurs.\n' })
    const refused = await s.takeInto(project, 'summaries')
    expect([refused.status, reason(refused)]).toEqual([409, 'name_taken'])
    expect(await s.folderIn(project, 'summaries')).toEqual({ 'SKILL.md': '---\nname: summaries\ndescription: Our own.\n---\n\nOurs.\n' })
  })

  test('nothing half is written: an agent that is not there or that nobody can read, a wrong version, and each role without the right', async () => {
    const project = await s.leave()
    const before = await s.filesIn(project)
    const refusals: Array<[Partial<StudioReadyTakeInto>, number, string]> = [[{ agents: ['nobody'] }, 400, 'no_agent'], [{ version: '9.9' }, 409, 'newer_ready'], [{ readyId: 'nothing' }, 404, 'no_ready_skill'], [{ name: 'UPPER' }, 400, '']]
    for (const [body, status, why] of refusals) {
      const answer = await s.takeInto(project, 'summaries', body)
      expect([JSON.stringify(body), answer.status, reason(answer) ?? '']).toEqual([JSON.stringify(body), status, why])
    }
    expect((await s.takeInto(project, 'summaries', {}, s.c.members.A.viewer)).status).toBe(403)
    expect((await s.takeInto(project, 'summaries', {}, s.c.members.B.owner)).status).toBe(404)
    expect(await s.filesIn(project)).toEqual(before)
    await s.saveIn(project, { [AGENT]: `${before[AGENT]}\nskills: summaries\n` })
    const broken = await s.takeInto(project, 'summaries', { agents: ['request-reader'] })
    expect(reason(broken)).toBe('broken_agent')
    expect(await s.copiesIn(project)).toEqual([])
  })

  test('the limits of a package hold: so many skills, and so many that an agent always reads', async () => {
    const project = await s.leave()
    const own = (at: number) => [`skills/own-${at}/SKILL.md`, `---\nname: own-${at}\ndescription: Number ${at}.\n---\n\nDo it.\n`]
    const there = Object.keys(await s.filesIn(project)).filter((path) => path.endsWith('/SKILL.md')).length
    await s.saveIn(project, Object.fromEntries(Array.from({ length: PACKAGE_LIMITS.skills - there }, (_, at) => own(at))))
    const full = await s.takeInto(project, 'summaries')
    expect([full.status, errorOf(full).code, errorOf(full).details?.limit]).toEqual([422, 'limit_reached', 'studio_package_skills'])

    const other = await s.leave()
    const many = Array.from({ length: PACKAGE_LIMITS.alwaysRead }, (_, at) => own(at))
    await s.saveIn(other, { ...Object.fromEntries(many), [AGENT]: `${(await s.filesIn(other))[AGENT]}\nalways_read: [${many.map((_, at) => `own-${at}`).join(', ')}]\n` })
    const always = await s.takeInto(other, 'summaries', { always: ['request-reader'] })
    expect([always.status, errorOf(always).details]).toEqual([422, { limit: 'studio_always_read', max: PACKAGE_LIMITS.alwaysRead, file: AGENT }])
    expect((await s.takeInto(other, 'summaries', { agents: ['request-reader'] })).status).toBe(200)
  })

  test('a lock and a protected branch refuse it like every other change', async () => {
    const project = await s.leave()
    const { owner } = s.c.members.A
    const lock = await s.w.call(owner, 'POST', `${s.base}/projects/${project}/locks`, { path: '', reason: 'Audit' })
    expect(lock.status).toBe(201)
    const locked = await s.takeInto(project, 'summaries')
    expect([locked.status, reason(locked)]).toEqual([409, 'locked'])
    await s.w.t.admin`delete from studio_project_locks where org_id = ${s.A}`
    const branch = await s.w.call(owner, 'POST', `${s.base}/projects/${project}/branches`, { name: 'release', version: 1 })
    expect([branch.status, branch.text.slice(0, 300)]).toEqual([201, expect.any(String)])
    const { branches } = (await s.w.call(owner, 'GET', `${s.base}/projects/${project}/branches`)).body as { branches: Array<{ id: string; name: string }> }
    const { id: projectId } = branches.find(({ name }) => name === 'release')!
    await s.w.t.admin`update studio_branches set is_protected = true where org_id = ${s.A}`
    // that nobody may change it is said first: another press would not help
    for (const body of [{}, { base: 99 }]) {
      const refused = await s.takeInto(projectId, 'summaries', body)
      expect([refused.status, reason(refused)]).toEqual([409, 'protected'])
    }
    expect(await s.copiesIn(projectId)).toEqual([])
  })

  test('who could read it, and what each agent can do beside it', async () => {
    const { helper, asker, leader } = {
      helper: 'id: helper\ntitle: Helper\nrole: You help.\ninstructions: Help.\nmodel: main\nmode: read\ntools: [read:handbook]\nskills: [summaries]\nwrite_files: { kinds: [docx, xlsx] }\noutput: { type: object, properties: { answer: { type: string } } }\nbudget: { money: { amount: "0.10", currency: EUR } }\nmax_model_calls: 3\n',
      leader: 'id: leader\ntitle: Leader\nrole: You lead.\ninstructions: Lead.\nmodel: main\nmode: read\ntools: []\nteam: { agents: [helper], tools: [read:handbook] }\noutput: { type: object, properties: { answer: { type: string } } }\nbudget: { money: { amount: "0.10", currency: EUR } }\nmax_model_calls: 3\n',
      asker: 'id: asker\ntitle: Asker\nrole: You ask.\ninstructions: Ask.\nmodel: main\nmode: read\ntools: [read:figures]\nalways_read: [summaries]\nskills: [summaries, translation]\noutput: { type: object, properties: { answer: { type: string } } }\nbudget: { money: { amount: "0.10", currency: EUR } }\nmax_model_calls: 3\n',
    }
    const project = await s.leave([
      { path: 'agents/helper.yaml', content: helper }, { path: 'agents/asker.yaml', content: asker }, { path: 'agents/leader.yaml', content: leader }, { path: 'agents/draft.yaml', content: '[]\n' },
      { path: 'ontology/reads/handbook.yaml', content: 'id: handbook\nconnection: documents\ncall: { search: "${input.question}" }\n' }, { path: 'ontology/reads/figures.yaml', content: 'id: figures\nconnection: figures\ncall: { question: { objects: [order] } }\n' },
      { path: 'skills/summaries/SKILL.md', content: '---\nname: summaries\ndescription: x\n---\n\nx\n' },
    ])
    const readers = async (who: Person) => StudioReadyReaders.parse((await s.w.call(who, 'GET', `${s.base}/projects/${project}/ready-readers`)).body)
    expect(await readers(s.c.members.A.editor)).toEqual({
      version: 1, names: ['summaries'], mayChange: true,
      agents: [
        { id: 'asker', title: 'Asker', always: ['summaries'], whenNeeded: ['translation'], writes: [], tables: true, sources: false, callsTools: true },
        { id: 'helper', title: 'Helper', always: [], whenNeeded: ['summaries'], writes: ['docx', 'xlsx'], tables: false, sources: true, callsTools: true },
        { id: 'leader', title: 'Leader', always: [], whenNeeded: [], writes: [], tables: false, sources: true, callsTools: true },
      ],
    })
    expect((await readers(s.c.members.A.viewer)).mayChange).toBe(false)
  })
})

describe('trying one', () => {
  test('a small project with the skill and its ten cases, that is right as it is; whoever presses again gets the same one', async () => {
    const first = await s.tried('reading-invoices', 'de')
    expect([first.agent, first.wasThere, first.project.title]).toEqual(['helper', false, 'Ausprobieren: Rechnungen lesen'])
    const files = await s.filesIn(first.project.id, s.c.members.A.editor)
    expect(Object.keys(files).filter((path) => path.startsWith('tests/'))).toHaveLength(10)
    expect(checkPackage(new Map(Object.entries(files).map(([path, content]) => [path, bytesOfWords(content)])))).toMatchObject({ ok: true })
    const again = await s.tried('reading-invoices', 'de')
    expect([again.project.id, again.wasThere]).toEqual([first.project.id, true])
    expect((await s.tried('reading-invoices', 'en')).project.id).not.toBe(first.project.id)
    // a project of another person is theirs
    const theirs = await s.tried('reading-invoices', 'de', s.other)
    expect(theirs.wasThere).toBe(false)
    // also when they opened it for everybody
    await s.w.t.admin`update studio_projects set access = 'everyone' where id = ${theirs.project.id}`
    expect((await s.tried('reading-invoices', 'de')).project.id).toBe(first.project.id)
    // and one that is deleted is gone
    expect((await s.w.call(s.c.members.A.editor, 'DELETE', `${s.base}/projects/${first.project.id}`)).status).toBeLessThan(300)
    const next = await s.tried('reading-invoices', 'de')
    expect(next.wasThere).toBe(false)
    // without the skill in it, or with an older version of it, there is nothing to try there
    await s.saveIn(next.project.id, {}, Object.keys(await s.filesIn(next.project.id)).filter((path) => path.startsWith('skills/')))
    expect((await s.tried('reading-invoices', 'de')).wasThere).toBe(false)
  })

  test('two presses at the same moment make one project, which only the person sees', async () => {
    const [one, other] = await Promise.all([s.tried('summaries', 'en'), s.tried('summaries', 'en')])
    expect(one.project.id).toBe(other.project.id)
    expect((await s.w.call(s.other, 'GET', `${s.base}/projects/${one.project.id}`)).status).toBe(404)
    expect((await s.w.call(s.c.members.A.viewer, 'POST', `${s.base}/ready-skills/summaries/try`, { language: 'en' })).status).toBe(403)
  })
})

describe('where copies stand', () => {
  test('the page counts them in the library and in projects, those of an older version too, and names them for whoever may see them', async () => {
    await s.takenIn('meeting-minutes', { title: 'Minutes of ours' })
    const [open, shut] = [await s.leave(), await s.leave()]
    await s.saveIn(open, s.folderOf('meeting-minutes', MINUTES.old.en))
    await s.saveIn(shut, s.folderOf('minutes', { ...MINUTES.old.de, 'SKILL.md': MINUTES.old.de['SKILL.md']!.replace('name: meeting-minutes', 'name: minutes') }))
    await s.w.t.admin`update studio_projects set access = 'people' where id = ${shut}`
    const { editor, viewer } = s.c.members.A
    const counts = async (who: Person) => { const { library, projects, older } = (await s.ready(who)).find(({ id }) => id === 'meeting-minutes')!; return [library, projects, older] }
    expect(await counts(editor)).toEqual([1, 2, 2])
    expect(await counts(viewer)).toEqual([1, 1, 1])
    const { copies } = await s.one('meeting-minutes', editor)
    expect(copies.map(({ in: where, name, version, newer, own, language, mayChange }) => [where, name, version, newer, own, language, mayChange])).toEqual([
      ['project', 'meeting-minutes', '1.0', newest('meeting-minutes'), 0, 'en', true], ['project', 'minutes', '1.0', newest('meeting-minutes'), 0, 'de', true], ['library', 'meeting-minutes', newest('meeting-minutes'), null, 0, 'en', true],
    ])
    const seen = (await s.one('meeting-minutes', viewer)).copies
    expect(seen.map(({ id, mayChange }) => [id === shut, mayChange])).toEqual([[false, false], [false, false]])
    expect((await s.one('meeting-minutes', s.c.members.B.owner, s.B)).copies).toEqual([])
  })
})

test('every ready skill comes into a project in both languages, and the package stays right', async () => {
  const project = await s.leave()
  let base = 1
  for (const { id } of READY_SKILLS) {
    for (const language of ['en', 'de'] as const) base = (await s.tookInto(project, id, { base, language, name: `${id}-${language}` })).version.version
    s.w.clock.now += 5_000
  }
  const files = await s.filesIn(project)
  const report = checkPackage(new Map(Object.entries(files).map(([path, content]) => [path, bytesOfWords(content)])))
  expect(report.ok).toBe(true)
  expect(await s.copiesIn(project)).toHaveLength(READY_SKILLS.length * 2)
  const text: ReadyFiles = await s.folderIn(project, 'summaries-de')
  expect(readyCopyOf(text['SKILL.md']!)).toEqual({ id: 'summaries', version: newest('summaries'), language: 'de' })
})
