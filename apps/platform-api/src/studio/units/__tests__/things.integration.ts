/**
 * ORG-3 on PostgreSQL through platform-api: Runtimes, shared texts and entries of the app store that belong to a unit. Who sees and changes
 * them, which releases a Runtime hears of, and what does not go from one unit into another. Run by `bun run test:platform studio/units` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { contentOfReadySkill, readySkill } from '@nexgile/agent-spec/skills/ready'
import { StudioProject, StudioProjectOrigin, StudioProjectTexts, StudioReadySkillOne, StudioReadySkills, StudioRuntime, StudioRuntimeList, StudioSkill, StudioSkillList, StudioSkillsFound, StudioSkillsTaken, StudioSkillsTogether, StudioStoreEntry, StudioStoreList, StudioText, StudioTextList, StudioTryList, StudioUnitCloseLook, StudioUnitList } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { FILE } from '../../access/__tests__/access-world.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { below, MIT, openHosts, skill as textOf } from '../../skills/from/__tests__/open-world.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(120_000)

let s: UnitsWorld
let [olivia, adam, victor, erik, fiona, amir] = [] as Person[]
/** Europe with Finance below it, and Asia beside. Erik manages Europe, Fiona changes things in Finance, Amir manages Asia. */
let [europe, finance, asia] = ['', '', '']
beforeAll(async () => {
  s = await unitsWorld('units-things')
  ;({ owner: olivia, admin: adam, viewer: victor } = s.c.members.A)
  ;[erik, fiona, amir] = [await s.member('erik', 'editor'), await s.member('fiona', 'editor'), await s.member('amir', 'editor')]
})
afterAll(() => s?.close())
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
  europe = await s.unit('Europe', null, [[erik, 'manage']])
  finance = await s.unit('Finance', europe, [[fiona, 'change']])
  asia = await s.unit('Asia', null, [[amir, 'manage']])
})

const reasonOf = (answer: { status: number; body: any }) => [answer.status, answer.body?.error?.details?.reason ?? answer.body?.error?.code]
const approver = (who: Person, yes = true) => s.w.t.admin`update memberships set studio_approver = ${yes} where org_id = ${s.A} and user_id = ${who.userId}`

describe('Runtimes', () => {
  const made = async (name: string, unitId?: string | null) => (await s.ok(adam, 'POST', '/runtimes', { name, ...(unitId !== undefined && { unitId }) })) as { runtime: StudioRuntime; pairing: { code: string } }
  async function connected(name: string, unitId: string | null): Promise<MadeUpRuntime> {
    const { pairing } = await made(name, unitId)
    const program = new MadeUpRuntime(s.w, s.w.clock)
    expect((await program.pair(pairing.code)).status).toBe(200)
    await program.news()
    return program
  }
  const names = async (who: Person) => StudioRuntimeList.parse(await s.ok(who, 'GET', '/runtimes')).runtimes.map(({ name }) => name).sort()
  const heard = async (program: MadeUpRuntime) => ((await program.news()).releases?.releases ?? []).map((release) => release.package).sort()

  test('a Runtime of a unit is there for the people of the unit alone, with its numbers and its agents', async () => {
    const [ofAll, ofEurope, ofAsia] = [await connected('All', null), await connected('Europe', europe), await connected('Asia', asia)]
    for (const program of [ofAll, ofEurope, ofAsia]) {
      await program.numbers({ package: 'refunds', started: 3, done: 3, costUsd: '1.25' })
      await program.agents({ days: [{ runs: 3 }], areas: { finance: [{}] } })
    }
    expect([await names(victor), await names(fiona), await names(amir), await names(adam)]).toEqual([['All'], ['All', 'Europe'], ['All', 'Asia'], ['All', 'Asia', 'Europe']])
    expect(StudioRuntime.parse(await s.ok(fiona, 'GET', `/runtimes/${ofEurope.id}`)).unit).toEqual({ id: europe, name: 'Europe', may: 'look' })
    expect(StudioRuntime.parse(await s.ok(fiona, 'GET', `/runtimes/${ofAll.id}`)).unit).toBeUndefined()
    for (const rest of ['', '/numbers']) expect((await s.call(fiona, 'GET', `/runtimes/${ofAsia.id}${rest}`)).status).toBe(404)
    // a unit costs what its Runtimes and those below it do
    expect([(await s.look(europe)).costUsd, (await s.look(finance)).costUsd]).toEqual(['1.25', '0'])
    expect((await s.look(europe)).has.runtimes).toBe(1)
    // the role holds: a Runtime is managed by Owners and Admins, also in a unit that somebody else manages
    expect(reasonOf(await s.call(erik, 'PATCH', `/runtimes/${ofEurope.id}`, { name: 'Mine' }))).toEqual([403, 'forbidden'])
    expect(reasonOf(await s.call(erik, 'PUT', `/runtimes/${ofEurope.id}/unit`, { unitId: null, was: europe }))).toEqual([403, 'forbidden'])
    expect((await s.call(adam, 'PUT', `/runtimes/${ofEurope.id}/unit`, { unitId: finance, was: europe })).body).toEqual({ unit: { id: finance, name: 'Finance' } })
    expect([(await s.look(europe)).costUsd, (await s.look(finance)).costUsd]).toEqual(['1.25', '1.25'])
  })

  test('a Runtime hears of the releases of its unit, below and above it, and of nothing from beside; what is taken back reaches all of them', async () => {
    const projects: Record<string, string> = {}
    for (const [name, unitId] of [['of-all', null], ['of-europe', europe], ['of-finance', finance], ['of-asia', asia]] as const) {
      projects[name] = await s.project(name, olivia, { unitId })
      await s.release(projects[name], name)
    }
    const [ofAll, ofEurope, ofFinance, ofAsia] = [await connected('All', null), await connected('Europe', europe), await connected('Finance', finance), await connected('Asia', asia)]
    const all = ['of-all', 'of-asia', 'of-europe', 'of-finance']
    expect([await heard(ofAll), await heard(ofEurope), await heard(ofFinance), await heard(ofAsia)]).toEqual([all, ['of-all', 'of-europe', 'of-finance'], ['of-all', 'of-europe', 'of-finance'], ['of-all', 'of-asia']])
    // neither does it get the file of one that it does not hear of
    const digestOf = (name: string) => new Bun.CryptoHasher('sha256').update(name).digest('hex')
    expect([(await ofAsia.send('GET', `/releases/${digestOf('of-asia')}`)).status, (await ofAsia.send('GET', `/releases/${digestOf('of-europe')}`)).status]).toEqual([200, 404])
    // the project goes to Asia: the list is another one at once, although it is as long as before
    const known = (await ofAsia.news()).releases!.digest
    await s.ok(olivia, 'PUT', `/projects/${projects['of-asia']}/unit`, { unitId: europe, was: asia })
    await s.ok(olivia, 'PUT', `/projects/${projects['of-europe']}/unit`, { unitId: asia, was: europe })
    expect((await ofAsia.news({ releases: known })).releases!.releases.map((release) => release.package).sort()).toEqual(['of-all', 'of-europe'])
    // Asia may still work with what it had, so it hears when that is taken back
    await s.w.t.admin`update studio_releases set state = 'taken_back', taken_back_at = now(), taken_back_words = 'Wrong' where org_id = ${s.A} and package = 'of-asia'`
    const list = (await ofAsia.news({ releases: known })).releases!.releases
    expect(list.map((release) => [release.package, release.state]).sort()).toEqual([['of-all', 'published'], ['of-asia', 'taken_back'], ['of-europe', 'published']])
  })

  test('a draft is tried in a Runtime of its line, and not in one of another unit', async () => {
    const [ofEurope, ofAsia] = [await connected('Europe', europe), await connected('Asia', asia)]
    const inFinance = await s.project('Bills', olivia, { unitId: finance })
    const ofAll = await s.project('Travel', olivia)
    const start = (projectId: string, runtimeId: string, who = olivia) => s.call(who, 'POST', `/projects/${projectId}/tries`, { version: 1, runtimeId, area: 'try-out', start: { kind: 'workflow', id: 'pay' }, input: {}, models: [null] })
    expect(reasonOf(await start(inFinance, ofAsia.id))).toEqual([409, 'other_unit'])
    expect((await start(inFinance, ofEurope.id, fiona)).status).toBe(201)
    expect((await start(ofAll, ofAsia.id, amir)).status).toBe(201)
    // Fiona sees the project and not the Runtime, so she finds no try that names it
    expect(StudioTryList.parse(await s.ok(fiona, 'GET', `/projects/${ofAll}/tries`)).tries).toEqual([])
    expect(StudioTryList.parse(await s.ok(amir, 'GET', `/projects/${ofAll}/tries`)).tries).toHaveLength(1)
    // the same holds for a run of the tests, which the page of the releases asks for
    await s.w.t.admin`
      insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, created_by, order_encrypted, created_at, expires_at)
      select gen_random_uuid(), org_id, runtime_id, 'tests', link, area, project_id, 1, ${fiona.userId}, 'x', now(), now() + interval '1 hour' from studio_runtime_orders where project_id = ${ofAll}`
    const [{ id: run }] = await s.w.t.admin`select id from studio_runtime_orders where project_id = ${ofAll} and kind = 'tests'`
    const last = async (who: Person) => (await s.ok(who, 'GET', `/projects/${ofAll}/release`)).tests.last
    expect([await last(fiona), (await last(amir)).runtime.name]).toEqual([null, 'Asia'])
    const stop = (who: Person) => s.call(who, 'POST', `/projects/${ofAll}/test-runs/${run}/stop`)
    expect([(await stop(fiona)).status, (await stop(amir)).status]).toEqual([404, 200])
  })
})

describe('shared texts', () => {
  const WORDS = { title: 'House rules', description: 'When somebody asks about the house.', body: 'Close the door.' }
  const write = async (who: Person, unitId?: string | null, title = WORDS.title) => StudioText.parse(await s.ok(who, 'POST', '/texts', { ...WORDS, title, ...(unitId !== undefined && { unitId }) })).text
  const titles = async (who: Person) => StudioTextList.parse(await s.ok(who, 'GET', '/texts')).texts.map(({ title }) => title).sort()

  test('a text of a unit is read by its people and written by those who may change things there', async () => {
    const text = await write(erik)
    // Erik works in Europe alone, so his text belongs there
    expect(text.unit).toEqual({ id: europe, name: 'Europe', may: 'manage' })
    expect([await titles(fiona), await titles(amir), await titles(victor)]).toEqual([['House rules'], [], []])
    const change = (who: Person) => s.call(who, 'POST', `/texts/${text.id}/versions`, { ...WORDS, base: 1, body: 'Close the window.' })
    expect(reasonOf(await change(fiona))).toEqual([403, 'unit_right'])
    expect((await change(amir)).status).toBe(404)
    expect((await change(erik)).status).toBe(200)
    expect(reasonOf(await s.call(fiona, 'DELETE', `/texts/${text.id}`))).toEqual([403, 'unit_right'])
    expect(reasonOf(await s.call(fiona, 'PUT', `/texts/${text.id}/unit`, { unitId: finance, was: europe }))).toEqual([403, 'unit_right'])
    expect((await s.call(erik, 'PUT', `/texts/${text.id}/unit`, { unitId: finance, was: europe })).status).toBe(200)
    expect(StudioText.parse(await s.ok(fiona, 'GET', `/texts/${text.id}`)).text.unit).toEqual({ id: finance, name: 'Finance', may: 'change' })
    expect((await s.call(fiona, 'DELETE', `/texts/${text.id}`)).status).toBe(204)
    expect(reasonOf(await s.call(erik, 'POST', '/texts', { ...WORDS, unitId: asia }))).toEqual([404, 'not_found'])
  })

  test('two units may write a text of the same title, and neither hears of the other', async () => {
    const [one, two] = [await write(erik), await write(amir)]
    expect(one.name).not.toBe(two.name)
    expect([await titles(erik), await titles(amir), await titles(olivia)]).toEqual([['House rules'], ['House rules'], ['House rules', 'House rules']])
  })

  test('a project takes the texts of the whole organisation, of its unit and of those above, and of no other', async () => {
    const [ofAll, ofEurope, ofFinance, ofAsia] = [await write(olivia, null, 'All'), await write(erik, europe, 'Europe'), await write(fiona, finance, 'Finance'), await write(amir, asia, 'Asia')]
    for (const { id } of [ofAll, ofEurope, ofFinance, ofAsia]) await s.ok(adam, 'POST', `/skills/${id}/versions/1/decide`, { decision: 'approve' })
    const project = await s.project('Bills', olivia, { unitId: europe })
    const offered = async () => StudioProjectTexts.parse(await s.ok(olivia, 'GET', `/projects/${project}/texts`)).texts.map(({ text }) => text.title).sort()
    expect(await offered()).toEqual(['All', 'Europe'])
    let base = 1
    const take = async (textId: string) => s.call(olivia, 'POST', `/projects/${project}/texts/take`, { textId, version: 1, base, agents: [], message: '' })
    for (const { id } of [ofFinance, ofAsia]) expect(reasonOf(await take(id))).toEqual([409, 'other_unit'])
    for (const { id } of [ofAll, ofEurope]) {
      expect((await take(id)).status).toBe(200)
      base++
    }
    // the project goes to Asia with what it has: the text of Europe stays in it and is still named
    await s.ok(olivia, 'PUT', `/projects/${project}/unit`, { unitId: asia, was: europe })
    expect(await offered()).toEqual(['All', 'Asia', 'Europe'])
    // whoever is in Asia alone does not see that text, and the project has the skill
    expect(StudioProjectTexts.parse(await s.ok(amir, 'GET', `/projects/${project}/texts`)).texts.map(({ text }) => text.title).sort()).toEqual(['All', 'Asia'])
  })
})

describe('skills', () => {
  const HOUSE = '---\nname: house-rules\ndescription: When somebody asks about the house.\n---\n\nClose the door.\n'
  const zip = (content = HOUSE) => ({ kind: 'zip' as const, name: 'house-rules.zip', files: [{ path: 'SKILL.md', content }] })
  const make = (who: Person, body: Record<string, unknown> = {}) => s.call(who, 'POST', '/skills', { title: 'House rules', given: zip(), ...body })
  const decide = (who: Person, id: string) => s.call(who, 'POST', `/skills/${id}/versions/1/decide`, { decision: 'approve' })
  const seenBy = async (who: Person) => StudioSkillList.parse(await s.ok(who, 'GET', '/skills')).skills.map(({ title }) => title)

  test('a skill of a unit is written by those who may change things there, and approved by those who may release there', async () => {
    const { skill } = StudioSkill.parse((await make(erik)).body)
    expect(skill.unit).toEqual({ id: europe, name: 'Europe', may: 'manage' })
    expect([await seenBy(fiona), await seenBy(amir), await seenBy(victor)]).toEqual([['House rules'], [], []])
    await approver(fiona)
    await approver(amir)
    try {
      const shown = StudioSkill.parse(await s.ok(fiona, 'GET', `/skills/${skill.id}`))
      expect([shown.mayChange, shown.shown.mayDecide]).toEqual([false, 'no_right'])
      expect(reasonOf(await decide(fiona, skill.id))).toEqual([403, 'unit_right'])
      expect(reasonOf(await s.call(fiona, 'POST', `/skills/${skill.id}/versions`, { base: 1, given: zip() }))).toEqual([403, 'unit_right'])
      expect(reasonOf(await s.call(fiona, 'PATCH', `/skills/${skill.id}`, { owner: null }))).toEqual([403, 'unit_right'])
      for (const answer of [
        await decide(amir, skill.id), await s.call(amir, 'GET', `/skills/${skill.id}`), await s.call(amir, 'GET', `/skills/${skill.id}/versions/1/file?path=SKILL.md`),
        await s.call(amir, 'POST', `/skills/${skill.id}/versions`, { base: 1, given: zip() }), await s.call(amir, 'PATCH', `/skills/${skill.id}`, { owner: null }),
      ]) expect(answer.status).toBe(404)
    } finally {
      await approver(fiona, false)
      await approver(amir, false)
    }
    expect((await decide(adam, skill.id)).status).toBe(200)
  })

  test('a ready skill goes into the unit of who takes it, and its newer version is offered to those who may change it there', async () => {
    const [version, { files, before }] = [readySkill('meeting-minutes').version, await contentOfReadySkill('meeting-minutes')]
    const taken = StudioSkill.parse(await s.ok(erik, 'POST', '/ready-skills/translation/take', { version: readySkill('translation').version, language: 'en' }))
    expect(taken.skill.unit).toEqual({ id: europe, name: 'Europe', may: 'manage' })
    const { skill } = StudioSkill.parse((await make(erik, { title: 'Minutes', given: { kind: 'zip', name: 'a.zip', files: Object.entries(before['1.0']!.en).map(([path, content]) => ({ path, content })) } })).body)
    const older = async (who: Person) => StudioReadySkills.parse(await s.ok(who, 'GET', '/ready-skills')).skills.find(({ id }) => id === 'meeting-minutes')!.older
    expect([await older(erik), await older(fiona), await older(amir)]).toEqual([1, 1, 0])
    const copies = async (who: Person) => StudioReadySkillOne.parse(await s.ok(who, 'GET', '/ready-skills/meeting-minutes')).copies.map(({ mayChange }) => mayChange)
    expect([await copies(erik), await copies(fiona), await copies(amir)]).toEqual([[true], [false], []])
    const both = (who: Person) => Promise.all([s.call(who, 'GET', `/skills/${skill.id}/ready`), s.call(who, 'POST', `/skills/${skill.id}/ready`, { newest: version, base: 1 })])
    expect((await both(fiona)).map(reasonOf)).toEqual([[403, 'unit_right'], [403, 'unit_right']])
    expect((await both(amir)).map(({ status }) => status)).toEqual([404, 404])
    const next = StudioSkill.parse(await s.ok(erik, 'POST', `/skills/${skill.id}/ready`, { newest: version, base: 1 }))
    expect([next.skill.unit?.id, next.shown.text]).toEqual([europe, files.en['SKILL.md']!])
  })

  test('the name of a skill that the person does not see is taken, and nothing else is said of it', async () => {
    expect((await make(erik)).status).toBe(201)
    const answer = await make(amir)
    expect([answer.status, (answer.body as any).error.details]).toEqual([409, { reason: 'name_taken', name: 'house-rules' }])
    expect((await make(amir, { name: 'house-rules-asia' })).status).toBe(201)
    expect([await seenBy(erik), await seenBy(amir)]).toEqual([['House rules'], ['House rules']])
  })
})

describe('skills from an address', () => {
  const ADDRESS = 'https://github.com/acme/house'
  let open: Awaited<ReturnType<typeof openHosts>>
  beforeAll(async () => { open = await openHosts(s.w.clock) })
  afterAll(() => open?.close())
  beforeEach(async () => {
    for (const table of ['studio_skill_sources', 'studio_skill_addresses']) await s.w.t.admin.unsafe(`delete from ${table} where org_id = '${s.A}'`)
    open.hosts.add('github.com', 'acme/house', { LICENSE: MIT, ...below('house', { 'SKILL.md': textOf('house-rules') }), ...below('garden', { 'SKILL.md': textOf('garden-rules') }) })
    await s.ok(olivia, 'PUT', '/skill-addresses', { base: 0, rule: 'all', reason: 'For the test.' })
  })
  const look = async (who: Person) => StudioSkillsFound.parse(await s.ok(who, 'POST', '/skills/look', { address: ADDRESS }))
  const take = async (who: Person, skills: Array<Record<string, unknown>>) => {
    const { ref, commit } = await look(who)
    return s.call(who, 'POST', '/skills/take', { from: { kind: 'address', address: ADDRESS }, ref, commit, skills: skills.map((one) => ({ title: 'Rules', ...one })) })
  }
  const BOTH = [{ folder: 'house' }, { folder: 'garden' }]
  const taken = async (who: Person) => StudioSkillsTaken.parse((await take(who, BOTH)).body).skills.map(({ id }) => id) as [string, string]

  test('come into the unit of whoever takes them, and nobody else hears that the unit has them', async () => {
    const [house] = await taken(erik)
    expect(StudioSkill.parse(await s.ok(erik, 'GET', `/skills/${house}`)).skill).toMatchObject({ unit: { id: europe }, follows: { repository: 'acme/house' } })
    const hasOf = async (who: Person) => (await look(who)).skills.map(({ name, has }) => [name, has?.id ?? null])
    expect([(await hasOf(erik)).at(-1), await hasOf(amir)]).toEqual([['house-rules', house], [['garden-rules', null], ['house-rules', null]]])
    // the same files under the same name, which says no more than that the name is taken
    const same = await take(amir, BOTH)
    expect([same.status, (same.body as any).error.details]).toEqual([409, { reason: 'name_taken', name: 'house-rules', folder: 'house' }])
  })

  test('are changed, compared and decided about by those who may do it in the unit', async () => {
    const [house, garden] = await taken(erik)
    await approver(amir)
    await approver(fiona)
    try {
      const decide = (who: Person, ids: string[]) => s.call(who, 'POST', '/skills/decide', { decision: 'approve', skills: ids.map((id) => ({ id, version: 1 })) })
      for (const [who, status] of [[fiona, 403], [amir, 404]] as const) {
        const answers = [
          await take(who, [{ folder: 'garden', name: 'other-rules' }, { folder: 'house', version: { id: house, base: 1 } }]), await decide(who, [house]), await s.call(who, 'GET', `/skills/${house}/newer`),
          await s.call(who, 'POST', `/skills/${house}/newer`, { base: 1, commit: 'a'.repeat(40) }), await s.call(who, 'POST', `/skills/${house}/look`), await s.call(who, 'PATCH', `/skills/${house}`, { source: { do: 'stop' } }),
        ]
        expect([status, ...answers.map((answer) => answer.status)]).toEqual([status, ...answers.map(() => status)])
      }
      expect((await s.call(amir, 'GET', `/skills/${house}/together`)).status).toBe(404)
      // of those that came in together, each one sees the ones of their own units, and decides about no other
      await s.ok(olivia, 'PUT', `/texts/${garden}/unit`, { unitId: asia, was: europe })
      const together = async (who: Person, id: string) => StudioSkillsTogether.parse(await s.ok(who, 'GET', `/skills/${id}/together`)).skills.map((one) => one.id)
      expect([await together(erik, house), await together(amir, garden), (await together(adam, house)).sort()]).toEqual([[house], [garden], [house, garden].sort()])
      const both = await decide(amir, [garden, house])
      expect([both.status, (both.body as any).error.details.at]).toEqual([404, 1])
      expect(JSON.stringify(both.body)).not.toContain(house)
      expect(StudioSkill.parse(await s.ok(amir, 'GET', `/skills/${garden}`)).skill.version).toBeNull()
      expect((await decide(adam, [garden, house])).status).toBe(200)
    } finally {
      await approver(amir, false)
      await approver(fiona, false)
    }
  })
})

describe('the app store', () => {
  const ABOUT = { title: 'Bills', description: 'Pays bills as we do it.', area: 'finance' }
  /** A ready project that has no mistake, so that the store takes it. */
  const packageOf = async (unitId: string | null, who = olivia, more: Record<string, unknown> = {}) => StudioProject.parse(await s.ok(olivia, 'POST', '/store/use', { from: { ready: 'leave-request' }, title: 'Leave', unitId, ...more })).id
  const putIn = (who: Person, projectId: string, more: Record<string, unknown> = {}) => s.call(who, 'POST', '/store', { ...ABOUT, projectId, version: 1, ...more })
  const shown = async (who: Person) => StudioStoreList.parse(await s.ok(who, 'GET', '/store')).entries.map(({ newest, open }) => [(newest ?? open)!.title, newest ? 'approved' : open!.state])
  const decide = (who: Person, id: string, number = 1) => s.call(who, 'POST', `/store/${id}/versions/${number}/decide`, { decision: 'approve' })

  test('what a unit puts in is for the unit, and an approver needs the right to release there', async () => {
    const project = await packageOf(europe)
    // Fiona sees the project from below and changes nothing in Europe
    expect(reasonOf(await putIn(fiona, project))).toEqual([403, 'unit_right'])
    const entry = StudioStoreEntry.parse((await putIn(erik, project)).body)
    expect(entry.unit).toEqual({ id: europe, name: 'Europe', may: 'manage' })
    await approver(amir)
    await approver(fiona)
    try {
      expect((await decide(amir, entry.id)).status).toBe(404)
      // an approver of the organisation who only looks here does not even see what waits
      expect((await decide(fiona, entry.id)).status).toBe(404)
      expect(await shown(fiona)).toEqual([])
      expect((await decide(adam, entry.id)).status).toBe(200)
      expect(await shown(fiona)).toEqual([['Bills', 'approved']])
      for (const [method, rest] of [['POST', '/withdraw'], ['DELETE', '']] as const) expect(reasonOf(await s.call(fiona, method, `/store/${entry.id}${rest}`))).toEqual([403, 'unit_right'])
      expect(reasonOf(await s.call(fiona, 'PUT', `/store/${entry.id}/unit`, { unitId: finance, was: europe }))).toEqual([403, 'unit_right'])
    } finally {
      await approver(amir, false)
      await approver(fiona, false)
    }
    expect([await shown(amir), await shown(victor)]).toEqual([[], []])
    for (const rest of ['/versions/1/package', '/compare?from=1&to=1']) expect((await s.call(amir, 'GET', `/store/${entry.id}${rest}`)).status).toBe(404)
    // for everybody, when somebody says so
    expect((await s.call(adam, 'PUT', `/store/${entry.id}/unit`, { unitId: null, was: europe })).status).toBe(200)
    expect([await shown(amir), await shown(victor)]).toEqual([[['Bills', 'approved']], [['Bills', 'approved']]])
  })

  test('what brings a project of a unit to more people is for whoever manages it, who says so', async () => {
    const forAll = StudioStoreEntry.parse((await putIn(olivia, await packageOf(null))).body)
    expect((await decide(adam, forAll.id)).status).toBe(200)
    const project = await packageOf(europe)
    const version = (who: Person, more = {}) => putIn(who, project, { entryId: forAll.id, title: 'Bills of Europe', ...more })
    expect(reasonOf(await version(fiona, { ofPrivate: true }))).toEqual([403, 'project_right'])
    const refused = await version(erik)
    expect(reasonOf(refused)).toEqual([409, 'private_project'])
    expect(refused.body.error.message).toContain('Everybody in the organisation')
    expect((await version(erik, { ofPrivate: true })).status).toBe(201)
    // an entry of a unit below is for fewer people, and asks nothing
    const below = StudioStoreEntry.parse((await putIn(olivia, await packageOf(finance))).body)
    expect((await putIn(olivia, project, { entryId: below.id })).status).toBe(201)
  })

  test('a project that is made from an entry belongs where its maker works, or where the entry is', async () => {
    const entry = StudioStoreEntry.parse((await putIn(erik, await packageOf(europe))).body)
    await decide(adam, entry.id)
    const use = (who: Person, more = {}) => s.call(who, 'POST', '/store/use', { from: { entryId: entry.id, number: 1 }, title: 'Ours', ...more })
    expect([(await use(fiona)).body.unit.name, (await use(olivia)).body.unit.name, (await use(erik)).body.unit.name]).toEqual(['Finance', 'Europe', 'Europe'])
    expect((await use(olivia, { unitId: null })).body.unit).toBeUndefined()
    // somebody who only looks has no place for it
    const lena = await s.member('lena', 'editor')
    await s.give(europe, lena, 'look')
    expect(reasonOf(await use(lena))).toEqual([400, 'which_unit'])
    // a project that goes to another unit no longer says from what it was made to those who do not see that
    const made = StudioProject.parse((await use(olivia)).body)
    await s.ok(olivia, 'PUT', `/projects/${made.id}/unit`, { unitId: asia, was: europe })
    expect(StudioProjectOrigin.parse(await s.ok(amir, 'GET', `/projects/${made.id}/store`))).toEqual({ origin: null })
    expect(StudioProjectOrigin.parse(await s.ok(olivia, 'GET', `/projects/${made.id}/store`)).origin).toMatchObject({ entryId: entry.id })
  })
})

test('everything of a unit moves up when it closes', async () => {
  await s.ok(olivia, 'POST', '/projects', { title: 'P', files: [FILE], unitId: finance })
  await s.ok(adam, 'POST', '/runtimes', { name: 'R', unitId: finance })
  await s.ok(fiona, 'POST', '/texts', { title: 'T', description: 'Always.', body: 'T' })
  await s.w.t.admin`insert into studio_store_entries (id, org_id, last_number, unit_id) values (${Bun.randomUUIDv7()}, ${s.A}, 0, ${finance})`
  expect(StudioUnitCloseLook.parse(await s.ok(erik, 'GET', `/units/${finance}/close`)).has).toEqual({ units: 0, projects: 1, runtimes: 1, texts: 1, storeEntries: 1 })
  expect((await s.call(erik, 'POST', `/units/${finance}/close`, { projects: 'up', saw: 1 })).status).toBe(204)
  expect((await s.look(europe)).has).toEqual({ units: 0, projects: 1, runtimes: 1, texts: 1, storeEntries: 1 })
  expect((await s.call(olivia, 'POST', `/units/${europe}/close`, { projects: 'up', saw: 1 })).status).toBe(204)
  expect(StudioRuntimeList.parse(await s.ok(victor, 'GET', '/runtimes')).runtimes.map(({ name, unit }) => [name, unit])).toEqual([['R', undefined]])
  expect((await s.w.t.admin`select 1 from org_unit_people where org_id = ${s.A} and unit_id in (${europe}, ${finance})`)).toHaveLength(0)
})

test('with the switch off nobody changes a unit, and what is there stays where it is', async () => {
  const id = await s.project('Bills', olivia, { unitId: europe })
  await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: false }}::jsonb, now(), 'test')`
  await s.w.deps.flags.refresh()
  try {
    for (const [method, path, body] of [['GET', '/units'], ['POST', '/units', { name: 'New', parentId: null }], ['PUT', `/projects/${id}/unit`, { unitId: null, was: europe }]] as const) {
      expect(reasonOf(await s.call(olivia, method, path, body))).toEqual([403, 'feature_disabled'])
    }
    expect((await s.call(amir, 'GET', `/projects/${id}`)).status).toBe(404)
    expect((await s.call(fiona, 'GET', `/projects/${id}`)).status).toBe(200)
    // Fiona goes on in her unit
    expect(StudioProject.parse(await s.ok(fiona, 'POST', '/projects', { title: 'More', files: [] })).unit!.name).toBe('Finance')
  } finally {
    await s.w.t.admin`delete from feature_flags where key = 'studio.gaps.org'`
    await s.w.deps.flags.refresh()
  }
})

test('with 500 units every page asks the database as often as with none, or once more, and answers within a second', async () => {
  const { deps } = s.w
  const db = deps.db
  let asked: string[] = []
  const counting = Object.create(db, {
    withOrg: {
      value: ((orgId, fn, options) => db.withOrg(orgId, (tx) => fn(Object.create(tx, {
        named: { value: (name: string) => { asked.push(name); return tx.named(name) } },
      }) as typeof tx), options)) as typeof db.withOrg,
    },
  }) as typeof db
  const id = await s.project('Bills', olivia)
  const times: number[] = []
  /** The queries of each page that the web app opens, for an Owner and for somebody of one unit. */
  const askedBy = async (pages: string[]): Promise<Record<string, string[]>> => {
    const by: Record<string, string[]> = {}
    for (const [name, who] of [['Olivia', olivia], ['Erik', erik]] as const) {
      for (const page of pages) {
        await s.ok(who, 'GET', page)
        asked = []
        const began = performance.now()
        await s.ok(who, 'GET', page)
        times.push(performance.now() - began)
        by[`${name} ${page}`] = [...asked]
      }
    }
    return by
  }
  const pages = ['', '/projects', `/projects/${id}`, '/texts', '/skills', '/runtimes', '/store', '/agents', '/registry']
  deps.db = counting
  try {
    const few = await askedBy(['/units', `/units/${europe}`, `/units/${europe}/people?which=administrators`, `/units/${europe}/people`])
    await s.w.t.admin`delete from org_units where org_id = ${s.A}`
    const none = await askedBy(pages)
    europe = await s.unit('Europe', null, [[erik, 'manage']])
    await s.w.t.admin`
      with top as (insert into org_units (id, org_id, parent_id, path, name) select id, ${s.A}, null, array[id], 'Part ' || n from (select gen_random_uuid() as id, n from generate_series(1, 24) n) x returning id)
      insert into org_units (id, org_id, parent_id, path, name) select id, ${s.A}, top, array[top, id], 'Office ' || n from (select gen_random_uuid() as id, t.id as top, n from (select id from top union all select ${europe}::uuid) t, generate_series(1, 19) n) x`
    expect((await s.w.t.admin`select count(*)::int as n from org_units where org_id = ${s.A}`)[0].n).toBe(500)
    await s.w.t.admin`
      insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, unit_id)
      select gen_random_uuid(), org_id, 'Project of ' || name, 1, 0, 0, 0, id from org_units where org_id = ${s.A}`
    const many = await askedBy(pages)
    for (const [page, names] of Object.entries(none)) expect({ page, asked: many[page]!.slice(0, names.length + 1) }).toEqual({ page, asked: many[page]! })
    times.length = 0
    const ofUnits = await askedBy(['/units', `/units/${europe}`, `/units/${europe}/people?which=administrators`, `/units/${europe}/people`])
    expect(Object.values(ofUnits)).toEqual(Object.values(few))
    expect(StudioUnitList.parse(await s.ok(olivia, 'GET', '/units')).units).toHaveLength(500)
    expect(StudioUnitList.parse(await s.ok(erik, 'GET', '/units')).units).toHaveLength(20)
    expect(Math.max(...times)).toBeLessThan(1_000)
  } finally {
    deps.db = db
  }
})
