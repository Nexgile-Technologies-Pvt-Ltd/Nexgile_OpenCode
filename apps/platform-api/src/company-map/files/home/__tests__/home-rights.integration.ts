/** Who may see and choose the home of the company map (USE-9): whoever reads the repository reads the whole map. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { whileShut } from '../../../../../test/helpers/shut-organisation.ts'
import { COMPANY_MAP_FLAG } from '../../../flag.ts'
import { putDrafts } from '../../../drafts.ts'
import { smallMap } from '../../__tests__/files-world.ts'
import { orderLooks } from '../jobs.ts'
import { FOLDER, homeWorld, REPO, type HomeWorld } from './home-world.ts'

setDefaultTimeout(60_000)
let h: HomeWorld
let token: string
beforeAll(async () => {
  h = await homeWorld('homeright')
  token = await h.token(h.owner, ['company_map:read', 'company_map:write', 'repos:read'])
  await smallMap(h)
}, 180_000)
afterAll(async () => { await h?.end() }, 60_000)
const status = async (call: ReturnType<HomeWorld['choose']>) => { const { status, body } = await call; return [status, body?.error?.code ?? null, body?.error?.details?.reason ?? null] }

describe('choosing a home', () => {
  test('takes somebody who may approve, and who may ask every source', async () => {
    // writes, and approves nothing
    expect(await h.ask(h.editor)).toEqual({ home: null, isHidden: false, mayChoose: false })
    expect(await status(h.choose({}, h.editor))).toEqual([403, 'forbidden', null])
    // does not write
    expect((await h.w.call(h.viewer, 'GET', h.home())).status).toBe(403)
    // approves, and may not ask the ERP
    await h.give(h.editor, ['company_map.approve'])
    expect(await h.ask(h.editor)).toEqual({ home: null, isHidden: false, mayChoose: false })
    const refused = await h.choose({}, h.editor)
    expect([refused.status, refused.body.error.message]).toEqual([403, 'Whoever reads the repository reads the whole map. Only somebody who may ask all of its sources decides on that.'])
    // and hears it before anybody looks for the repository, so they do not find out either which ones there are
    expect(await status(h.choose({ repositoryId: Bun.randomUUIDv7() }, h.editor))).toEqual([403, 'forbidden', null])
    expect(await h.audits('company_map.home_chosen')).toEqual([])
    await h.takeRights(h.editor)
    await h.give(h.editor, ['company_map.approve', 'data.manage'])
    expect(await h.ask(h.editor)).toEqual({ home: null, isHidden: false, mayChoose: true })
    await h.takeRights(h.editor)
    await h.give(h.editor, ['company_map.approve'])
  })

  test('another organisation has nothing of it, and a repository of another one is not there', async () => {
    const grace = h.c.members.B.owner
    expect((await h.w.call(grace, 'GET', h.home())).status).toBe(404)
    for (const [method, rest] of [['PUT', ''], ['POST', '/look'], ['DELETE', '']] as const) expect((await h.w.call(grace, method, h.home(rest), method === 'PUT' ? { repositoryId: h.repositoryId } : undefined)).status).toBe(404)
    expect(await status(h.choose({}, grace, h.c.orgB.id))).toEqual([404, 'not_found', null])
    expect(await status(h.choose({ repositoryId: Bun.randomUUIDv7() }))).toEqual([404, 'not_found', null])
  })

  test('where each person sees what they may read at the host: one that they may not read there is as one that nobody has', async () => {
    const goBy = async (by: 'list' | 'person') => {
      await h.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.repository_rights', ${{ enabled: by === 'person', percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = excluded.updated_at`
      await h.w.t.admin`insert into org_git_settings (org_id, repositories_by) values (${h.A}, ${by}) on conflict (org_id) do update set repositories_by = excluded.repositories_by`
      await h.w.deps.flags.refresh()
    }
    await goBy('person')
    try {
      expect(await status(h.choose())).toEqual([404, 'not_found', null])
      expect(await h.audits('company_map.home_chosen')).toEqual([])
    } finally { await goBy('list') }
  })

  test('no token does it, whatever it may', async () => {
    for (const [method, rest] of [['GET', ''], ['PUT', ''], ['POST', '/look'], ['DELETE', '']] as const) {
      const answer = await h.request(token, method, h.home(rest))
      expect([method, rest, answer.status >= 401 && answer.status <= 403]).toEqual([method, rest, true])
    }
  })

  test('names a branch that is there, and a folder that can be one', async () => {
    expect(await status(h.choose({ branch: 'not-there' }))).toEqual([404, 'not_found', 'no_ref'])
    for (const folder of ['../up', '/top', 'a//b', 'a/./b', 'x'.repeat(2_000), '.git/hooks', 'a\u0000b', 'a\\b']) expect([folder, (await h.choose({ folder })).status]).toEqual([folder, 400])
    for (const body of [{ repositoryId: 'no-uuid' }, { branch: '' }, { branch: 'x'.repeat(300) }, { colour: 'red' } as never]) expect((await h.choose(body)).status).toBe(400)
    expect(await h.ask()).toMatchObject({ home: null })
  })

  test('is written down, twice the same is one, and another place begins anew', async () => {
    await h.chosen()
    expect(await h.audits('company_map.home_chosen')).toEqual([{ repositoryId: h.repositoryId, again: false }])
    const { chosenAt } = await h.shown()
    h.w.clock.now += 60_000
    await h.chosen()
    expect((await h.shown()).chosenAt).toBe(chosenAt)
    expect(await h.audits('company_map.home_chosen')).toHaveLength(1)
    await h.inStep()

    await h.say('ontology/words/client.yaml', 'This waits.')
    await h.work()
    expect(await h.shown()).toMatchObject({ waits: 1, commit: expect.anything() })
    const other = 'another/folder'
    expect((await h.choose({ folder: other })).body).toMatchObject({ home: { folder: other, branch: 'main', commit: null, waits: 0, request: null } })
    expect(await h.audits('company_map.home_chosen')).toHaveLength(2)
    await h.work()
    // all of it goes there, and what somebody said in the other one still waits for an answer
    expect(h.person.folder(other, h.open()[0]!.head)).toEqual(await h.out())
    expect((await h.entry('word/client')).proposals).toHaveLength(1)
    // at the top of the repository, beside everything else
    await h.close(h.open()[0]!.number)
    await h.chosen({ folder: '' })
    expect(await h.shown()).toMatchObject({ folder: '', problem: null })
    expect(Object.keys(h.person.folder('', h.open().at(-1)!.head))).toContain('ontology/words/client.yaml')
    await h.close(h.open().at(-1)!.number)
    await h.chosen({ folder: FOLDER })
    // the same words wait there: for one question there is one answer
    const { proposals: [one], revision } = await h.entry('word/client')
    expect(await h.shown()).toMatchObject({ waits: 1 })
    await h.decide('word/client', { decision: 'turn_down', proposal: one!.digest, revision, note: '' }, h.admin)
    await h.later()
    await h.inStep()
  })
})

describe('whoever sees less', () => {
  test('is told that there is one, and not where', async () => {
    const answer = await h.w.call(h.editor, 'GET', h.home())
    expect(answer.body).toEqual({ home: null, isHidden: true, mayChoose: false })
    expect(answer.text).not.toContain(REPO)
    expect((await h.w.call(h.editor, 'POST', h.home('/look'))).status).toBe(404)
    // they approve, and decide nothing about what they do not see
    expect((await h.w.call(h.editor, 'DELETE', h.home())).status).toBe(403)
    await h.takeRights(h.editor)
    expect(await h.ask(h.owner)).toMatchObject({ home: { folder: FOLDER }, mayChoose: true })
    // somebody who writes and may ask every source sees all of it, and decides nothing
    await h.give(h.editor, ['data.manage'])
    expect(await h.ask(h.editor)).toMatchObject({ home: { folder: FOLDER }, mayChoose: false })
    expect((await h.w.call(h.editor, 'POST', h.home('/look'))).status).toBe(200)
    expect((await h.w.call(h.editor, 'DELETE', h.home())).status).toBe(403)
    await h.takeRights(h.editor)
  })

  test('a document that not everybody may open is in no file: neither its name nor a word of it, and it stays in the entry', async () => {
    const source = { kind: 'document' as const, ref: 'handbook.md', quote: 'All that the board keeps' }
    await h.inA((tx) => putDrafts({ audit: h.w.deps.auditSink, now: h.w.deps.now }, tx, { audit: { type: 'system', id: null }, meta: { requestId: null, ip: null, userAgent: null } }, { userId: h.editor.userId, standing: { role: 'owner' }, isPerson: false }, {
      from: 'map-agent', finds: [{ kind: 'word', content: { id: 'rest', title: 'Rest', description: 'All that the board keeps', stands_for: { thing: 'customer' }, source } }],
      documents: { 'handbook.md': Bun.randomUUIDv7() }, standing: { owner: 'role:sales-lead', valid: { from: '2026-05-01', until: null } }, writer: null,
    }))
    await h.approve('word/rest')
    await h.later()
    const file = () => h.folder(h.open()[0]?.head)['ontology/words/rest.yaml']!
    expect(file()).toContain('a document that you may not open')
    expect(JSON.stringify(h.folder(h.open()[0]!.head))).not.toMatch(/board|handbook/)
    expect(h.open()[0]!.body).not.toMatch(/board|handbook/)
    await h.merge(h.open()[0]!.number)
    await h.work()
    // that is no change by anybody
    expect(await h.shown()).toMatchObject({ waits: 0, problem: null })
    await h.later(16)
    expect(h.open()).toEqual([])
    // somebody changes the title there, and what the file does not show stays
    await h.push({ 'ontology/words/rest.yaml': file().replace('title: Rest', 'title: All the rest') })
    await h.work()
    const { proposals, revision } = await h.entry('word/rest')
    expect(proposals).toHaveLength(1)
    await h.decide('word/rest', { decision: 'take', proposal: proposals[0]!.digest, revision }, h.admin)
    await h.approve('word/rest', h.owner)
    const [{ content } = { content: {} as Record<string, unknown> }] = (await h.w.t.admin`select content from company_map_entries where org_id = ${h.A} and entry_id = 'rest'`) as unknown as Array<{ content: Record<string, unknown> }>
    expect([content.title, content.description, content.source]).toEqual(['All the rest', 'All that the board keeps', source])
    await h.later()
    expect(h.open()).toEqual([])
  })
})

describe('the other ways in', () => {
  test('one entry after the other can not be kept in code as long as a repository is the home', async () => {
    const path = h.path('/entries/word/client')
    const kept = await h.request(token, 'GET', path)
    expect(kept.status).toBe(200)
    for (const [method, body] of [['PUT', { content: { ...kept.body.content, description: 'From Terraform.' } }], ['DELETE', undefined]] as const) {
      const answer = await h.request(token, method, path, body && new TextEncoder().encode(JSON.stringify(body)), { 'content-type': 'application/json' })
      expect([method, answer.status, answer.body?.error?.details?.reason]).toEqual([method, 409, 'home'])
    }
  })

  test('without a home it works again, and everything that was there stays', async () => {
    const entries = (await h.list()).entries.length
    const pulls = h.pulls().length
    const saidByCode = async () => ((await h.request(token, 'GET', h.path('/entries'))).body.items as Array<{ id: string; saidAt: string | null }>).filter(({ saidAt }) => saidAt !== null)
    const kept = await saidByCode()
    expect((await h.w.call(h.admin, 'DELETE', h.home())).body).toEqual({ home: null, isHidden: false, mayChoose: true })
    expect((await h.w.call(h.admin, 'DELETE', h.home())).status).toBe(200)
    expect(await h.audits('company_map.home_left')).toEqual([{ repositoryId: h.repositoryId }])
    expect((await h.w.call(h.admin, 'POST', h.home('/look'))).status).toBe(404)
    // nobody says any more that a program keeps them: else the next one would take out what it does not know
    expect([kept.length > 0, await saidByCode()]).toEqual([true, []])
    await h.say('ontology/words/client.yaml', 'Nobody reads this.').catch(() => undefined)
    await h.approved('thing/customer', { description: 'Nobody writes this.' })
    await h.later(16)
    expect([(await h.list()).entries.length, h.pulls().length]).toEqual([entries, pulls])
    const path = h.path('/entries/thing/customer')
    const { body: { content } } = await h.request(token, 'GET', path)
    expect((await h.request(token, 'PUT', path, new TextEncoder().encode(JSON.stringify({ content: { ...content, description: 'From Terraform.' } })), { 'content-type': 'application/json' })).status).toBe(200)
  })
})

describe('a repository', () => {
  test('that is not connected any more is a problem that somebody sees', async () => {
    await h.chosen()
    await h.w.t.admin`update repositories set removed_at = now() where id = ${h.repositoryId}`
    await h.later(16)
    expect(((await h.w.t.admin`select problem from company_map_homes where org_id = ${h.A}`) as unknown as Array<{ problem: { code: string } }>)[0]!.problem.code).toBe('repository_removed')
    await h.w.t.admin`update repositories set removed_at = null where id = ${h.repositoryId}`
    await h.later(16)
    expect((await h.shown()).problem).toBeNull()
  })

  test('of an organisation without the map does not stand before the others, however long it is due', async () => {
    const [sql, B] = [h.w.t.admin, h.c.orgB.id]
    const copy = async (table: string, of: string, others: Record<string, unknown>) =>
      sql.unsafe(`insert into ${table} select (jsonb_populate_record(null::${table}, to_jsonb(s) || $1::text::jsonb)).* from ${table} s where ${of}`, [JSON.stringify({ org_id: B, ...others })])
    const [installation, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const [{ installation_id: first }] = (await sql`select installation_id from repositories where id = ${h.repositoryId}`) as unknown as [{ installation_id: string }]
    await copy('git_installations', `id = '${first}'`, { id: installation, external_id: '43' })
    await copy('repositories', `id = '${h.repositoryId}'`, { id: repository, installation_id: installation, external_id: '50002' })
    await copy('company_map_homes', `org_id = '${h.A}'`, { repository_id: repository, next_at: new Date(h.w.clock.now - 30 * 86_400_000), lease_until: null })
    await sql`update company_map_homes set next_at = ${new Date(h.w.clock.now)}, lease_until = null where org_id = ${h.A}`
    const ordered = async (isOn: (orgId: string) => boolean) => {
      await sql`delete from jobs where kind = 'company_map.home'`
      const count = await orderLooks({ ...h.env, isOn }, 1)
      return [count, ...((await sql`select org_id from jobs where kind = 'company_map.home'`) as unknown as Array<{ org_id: string }>).map(({ org_id }) => org_id)]
    }
    expect(await ordered(() => true)).toEqual([1, B])
    expect(await ordered((orgId) => orgId !== B)).toEqual([1, h.A])
    await sql`delete from git_installations where id = ${installation}`
    await sql`delete from company_map_homes where org_id = ${B}`
  })

  test('of an organisation without the map is left alone', async () => {
    const on = h.env.isOn
    // also the look that somebody asked for a moment before
    expect((await h.w.call(h.admin, 'POST', h.home('/look'))).status).toBe(200)
    h.env.isOn = () => false
    const before = (await h.shown()).lookedAt
    const asked = async () => (await h.w.t.admin`select asked_at::text as at from company_map_homes where org_id = ${h.A}`)[0]!.at as string | null
    const wanted = await asked()
    await h.push({ 'README.md': '# Nobody looks\n' })
    await h.later(20)
    // neither a push nor the clock orders a look
    expect([await asked(), await orderLooks(h.env)]).toEqual([wanted, 0])
    h.env.isOn = on
    expect((await h.shown()).lookedAt).toBe(before)
    await whileShut(h.w.t.admin, h.A, async () => expect(await orderLooks(h.env)).toBe(0))
    expect(await orderLooks(h.env)).toBe(1)
    await h.w.t.admin`update feature_flags set rules = ${{ enabled: false, percent: 0 }} where key = ${COMPANY_MAP_FLAG}`
    await h.w.deps.flags.refresh()
    for (const [method, rest] of [['GET', ''], ['PUT', ''], ['POST', '/look'], ['DELETE', '']] as const) expect([method, (await h.w.call(h.owner, method, h.home(rest), method === 'PUT' ? { repositoryId: h.repositoryId } : undefined)).status]).toEqual([method, 403])
  })
})
