/**
 * LRN-2 (#1931) on PostgreSQL through platform-api's routes: how often the skills of a project are used.
 *
 * - 200 pieces of work of four months (chats of two people, runs of an automation, agent jobs, test runs) with one to three skills each: the
 *   numbers equal what was seeded, per skill, month and way; asked again, a piece of work counts once.
 * - The migration counts the answers from before it to the same numbers.
 * - A renamed skill, a deleted one, a copy added again and a new version keep their uses; 0 and 12,000 uses; the months move on.
 * - Who sees it: every role of the project; nobody of another organisation, outside the project or with a role on a part of it.
 *   A private chat counts, and nothing of it is in an answer.
 * - The reasons of the ratings. The suggestion. `changedHere`. What is forgotten.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SkillList, SkillUseList, SkillUses, SKILL_REASON_MAX_CHARS, type SkillSummary } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { recordChosenSkill, recordSkillUse } from '../../agent-chat/skills.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { forgetSkillUses, SKILL_USE_DAYS } from '../keep.ts'
import { recordJobUses, recordUses } from '../record.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'part' | 'stranger' | 'outsider', Person>
const run = Date.now().toString(36)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'suse')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer', 'part', 'stranger'] as const) {
    P[who] = await w.signIn(`suse-${who}-${run}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

beforeEach(() => {
  w.clock.now += 3_601_000
})

const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
let keys = 0
async function aProject(name = 'Used skills'): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, owner, { name, key: `SU${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'LRN-2', visibility: 'private' })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
    return project.id
  })
}

const skillsPath = (projectId: string) => `/api/v1/orgs/${A}/spec-projects/${projectId}/skills`
async function ok(answer: ReturnType<typeof w.call>, status = 200) {
  const res = await answer
  if (res.status !== status) throw new Error(`answered ${res.status} ${res.text}`)
  return res.body
}
const usesOf = async (projectId: string, who: Person = P.viewer) => SkillUseList.parse(await ok(w.call(who, 'GET', `${skillsPath(projectId)}/uses`)))
const pageOf = async (projectId: string, id: string, who: Person = P.viewer) => SkillUses.parse(await ok(w.call(who, 'GET', `${skillsPath(projectId)}/${id}/uses`)))
const rowOf = (list: SkillUseList, id: string) => list.items.find((r) => r.skill.id === id)
const skillsOf = async (projectId: string) => SkillList.parse(await ok(w.call(P.viewer, 'GET', skillsPath(projectId)))).items
const builtin = async (projectId: string, source: string): Promise<SkillSummary> => (await skillsOf(projectId)).find((s) => s.source === `builtin/${source}`)!
const addSkill = async (projectId: string, name: string, title: string) =>
  (await ok(w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/documents`, { kind: 'skill', name, title, description: `Use it for ${title}.`, category: 'general' }), 201)).id as string

/** The first second of a month: `back` 0 is the current one. */
const monthStart = (back: number, now = new Date(w.clock.now)) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))

/** An answer that began at `at`, whose agent had these skills: the first one chosen, the others read. */
async function answer(projectId: string, who: Person, skillIds: readonly string[], at: Date, extra: { automationId?: string; status?: string; title?: string } = {}) {
  const chatId = crypto.randomUUID()
  const messageId = crypto.randomUUID()
  await w.t.admin`
    insert into spec_agent_chats (id, org_id, project_id, user_id, title, automation_id, automation_message_id, created_at)
    values (${chatId}, ${A}, ${projectId}, ${who.userId}, ${extra.title ?? 'A chat'}, ${extra.automationId ?? null}, ${extra.automationId ? messageId : null}, ${at})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at) values (${messageId}, ${A}, ${chatId}, 'agent', '', 'streaming', ${at})`
  await inA(async (tx) => {
    // the prompt of an automation's run names its skill
    if (extra.automationId) await recordUses(tx, { projectId, way: 'automation', useId: messageId, automationId: extra.automationId, at }, skillIds.slice(0, 1))
    if (skillIds[0]) await recordChosenSkill(tx, { chatId, messageId }, skillIds[0])
    for (const id of skillIds) await recordSkillUse(tx, { chatId, messageId }, id)
  })
  await w.t.admin`update spec_agent_chat_messages set status = ${extra.status ?? 'done'}, finished_at = ${at} where id = ${messageId}`
  return { chatId, messageId }
}

async function anAutomation(projectId: string, name: string): Promise<string> {
  const id = crypto.randomUUID()
  await w.t.admin`
    insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions)
    values (${id}, ${A}, ${projectId}, ${name}, ${P.owner.userId}, now(), '{"type":"schedule"}'::jsonb, '{"type":"agent_prompt"}'::jsonb, '{}'::jsonb, '{}'::jsonb)`
  return id
}

type Way = 'chat' | 'automation' | 'job' | 'test'

describe('counting', () => {
  test('200 pieces of work of four months: the numbers equal what was seeded; the migration counts the answers to the same numbers', async () => {
    const [p, other] = [await aProject(), await aProject('Another one')]
    const ids = [await addSkill(p, 'one', 'One'), await addSkill(p, 'two', 'Two'), await addSkill(p, 'three', 'Three'), (await builtin(p, 'review-design')).id]
    const elsewhere = await addSkill(other, 'one', 'One')
    const automations = [await anAutomation(p, 'Every morning'), await anAutomation(p, 'After a push')]
    const people = [P.owner, P.editor, P.viewer]
    const seeded: Array<{ way: Way; back: number; skills: string[]; person: string | null }> = []
    for (let i = 0; i < 200; i++) {
      const way: Way = i % 10 < 6 ? 'chat' : i % 10 < 8 ? 'automation' : i % 10 === 8 ? 'job' : 'test'
      const back = [0, 0, 1, 2, 11][i % 5]!
      const at = new Date(monthStart(back).getTime() + (i % 3) * 1000)
      const skills = ids.filter((_, n) => (i + n) % 3 !== 0 || n === i % 4)
      const who = people[i % 3]!
      seeded.push({ way, back, skills, person: way === 'automation' ? null : who.userId })
      if (way === 'chat' || way === 'automation') {
        // a stopped or failed answer had the skill too
        await answer(p, who, skills, at, { status: ['done', 'done', 'canceled', 'failed'][i % 4]!, ...(way === 'automation' ? { automationId: automations[i % 2]! } : {}) })
      } else {
        const id = crypto.randomUUID()
        // twice: an attempt that is repeated is the same piece of work
        for (let n = 0; n < 2; n++) {
          await inA((tx) =>
            way === 'job'
              ? recordJobUses(tx, { id, projectId: p, automationId: null, source: 'person', requestedBy: who.userId, createdAt: at }, skills)
              : recordUses(tx, { projectId: p, way: 'test', useId: id, userId: who.userId, at }, skills),
          )
        }
      }
    }
    // neither a skill of another project nor work of another project is counted here
    await answer(p, P.owner, [elsewhere], monthStart(0))
    await answer(other, P.owner, [elsewhere], monthStart(0))

    const check = async () => {
      const list = await usesOf(p)
      expect(list.months).toHaveLength(12)
      expect(list.months.at(-1)).toBe(monthStart(0).toISOString().slice(0, 7))
      for (const id of ids) {
        const mine = seeded.filter((s) => s.skills.includes(id))
        const row = rowOf(list, id)!
        expect(row.uses).toEqual(list.months.map((_, at) => mine.filter((s) => 11 - s.back === at).length))
        expect(row.people).toBe(new Set(mine.filter((s) => s.back === 0 && s.person).map((s) => s.person)).size)
        const page = await pageOf(p, id)
        expect(page.months.map((m) => m.month)).toEqual(list.months)
        page.months.forEach((m, at) => {
          const then = mine.filter((s) => 11 - s.back === at)
          expect(m).toEqual({
            month: list.months[at]!,
            chat: then.filter((s) => s.way === 'chat').length,
            automation: then.filter((s) => s.way === 'automation').length,
            job: then.filter((s) => s.way === 'job').length,
            test: then.filter((s) => s.way === 'test').length,
            people: new Set(then.flatMap((s) => s.person ?? [])).size,
          })
        })
        expect(page.automations.reduce((n, a) => n + a.uses, 0)).toBe(mine.filter((s) => s.way === 'automation').length)
        expect(page.automations.map((a) => a.name).toSorted()).toEqual(['After a push', 'Every morning'])
      }
      expect(rowOf(list, elsewhere)).toBeUndefined()
      expect(rowOf(await usesOf(other), elsewhere)!.uses.at(-1)).toBe(1)
    }
    expect(seeded).toHaveLength(200)
    await check()

    // what the migration does with the answers from before it
    await w.t.admin`delete from spec_skill_uses where org_id = ${A} and way in ('chat', 'automation')`
    const sql = await Bun.file(new URL('../../../../../../packages/db/migrations/0480_skill_uses.sql', import.meta.url)).text()
    await w.t.admin.unsafe(sql.slice(sql.indexOf('insert into spec_skill_uses'), sql.indexOf('create index spec_skill_uses_project_idx')))
    await check()
  }, 180_000)

  test('two at the same moment count one use each, and the same answer once', async () => {
    const p = await aProject()
    const id = await addSkill(p, 'busy', 'Busy')
    await Promise.all(Array.from({ length: 8 }, (_, n) => answer(p, n % 2 ? P.editor : P.owner, [id], monthStart(0))))
    const at = monthStart(0)
    const useId = crypto.randomUUID()
    await Promise.all(Array.from({ length: 6 }, () => inA((tx) => recordUses(tx, { projectId: p, way: 'job', useId, userId: P.owner.userId, at }, [id]))))
    const row = rowOf(await usesOf(p), id)!
    expect([row.uses.at(-1), row.people]).toEqual([9, 2])
  })

  test('0 uses and 12,000 uses; a use before the twelve months is in no number; the months move on', async () => {
    const p = await aProject()
    const [never, often] = [await addSkill(p, 'never', 'Never'), await addSkill(p, 'often', 'Often')]
    await w.t.admin`
      insert into spec_skill_uses (org_id, project_id, skill_id, way, use_id, user_id, used_at)
      select ${A}, ${p}, ${often}, 'chat', gen_random_uuid(), ${P.owner.userId}, ${monthStart(0)}::timestamptz + make_interval(secs => i / 1000.0) from generate_series(1, 12000) i`
    await inA((tx) => recordUses(tx, { projectId: p, way: 'job', useId: crypto.randomUUID(), at: new Date(monthStart(11).getTime() - 1) }, [often]))
    await inA((tx) => recordUses(tx, { projectId: p, way: 'job', useId: crypto.randomUUID(), at: monthStart(11) }, [often]))
    const list = await usesOf(p)
    expect(rowOf(list, never)).toEqual({ skill: { id: never, name: 'never', title: 'Never', deleted: false }, uses: Array(12).fill(0), people: 0, up: 0, down: 0 })
    expect(rowOf(list, often)!.uses).toEqual([1, ...Array(10).fill(0), 12_000])
    // nor in the number of an automation, and one that used it only before is not named
    const [long, nowadays] = [await anAutomation(p, 'Long ago'), await anAutomation(p, 'Nowadays')]
    for (const [automationId, at] of [[long, -1], [nowadays, -1], [nowadays, 0]] as const) {
      await inA((tx) => recordUses(tx, { projectId: p, way: 'automation', automationId, useId: crypto.randomUUID(), at: new Date(monthStart(11).getTime() + at) }, [often]))
    }
    expect((await pageOf(p, often)).automations).toEqual([{ id: nowadays, name: 'Nowadays', uses: 1 }])
    const before = w.clock.now
    w.clock.now = monthStart(-1).getTime()
    try {
      // on the first days of a month the next one is so far away that the session is over by then
      const later = await w.signIn(P.viewer.email)
      expect(rowOf(await usesOf(p, later), often)!.uses).toEqual([...Array(10).fill(0), 12_000, 0])
    } finally {
      w.clock.now = before
    }
  })

  test('nothing is lost: a renamed skill, a deleted one, a copy that is added again, and one for good', async () => {
    const p = await aProject()
    const mine = await addSkill(p, 'first-name', 'First name')
    const copy = await builtin(p, 'groom-themes')
    for (const id of [mine, copy.id]) for (let n = 0; n < 3; n++) await answer(p, P.owner, [id], monthStart(1))
    await ok(w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/documents/${mine}`, { name: 'second-name', title: 'Second name' }))
    expect(rowOf(await usesOf(p), mine)).toMatchObject({ skill: { name: 'second-name', title: 'Second name', deleted: false }, uses: [...Array(10).fill(0), 3, 0] })

    for (const id of [mine, copy.id]) await ok(w.call(P.owner, 'DELETE', `${skillsPath(p)}/${id}`), 204)
    const gone = await usesOf(p)
    expect(gone.items.filter((r) => r.skill.deleted).map((r) => [r.skill.title, r.uses.at(-2)])).toEqual([[copy.title, 3], ['Second name', 3]])
    expect((await w.call(P.owner, 'GET', `${skillsPath(p)}/${mine}/uses`)).status).toBe(404)

    // added again it goes on with the uses of the one before
    const again = (await ok(w.call(P.owner, 'POST', `${skillsPath(p)}/builtin`, { source: 'builtin/groom-themes' }), 201)) as SkillSummary
    expect(again.id).not.toBe(copy.id)
    await answer(p, P.owner, [again.id], monthStart(0))
    const now = await usesOf(p)
    expect(rowOf(now, copy.id)).toBeUndefined()
    expect(rowOf(now, again.id)!.uses).toEqual([...Array(10).fill(0), 3, 1])
    expect((await pageOf(p, again.id)).months.slice(-2).map((m) => m.chat)).toEqual([3, 1])

    // deleted for good: a row without a name
    await w.t.admin`delete from spec_documents where id = ${mine}`
    expect(rowOf(await usesOf(p), mine)).toMatchObject({ skill: { id: mine, name: null, title: null, deleted: true } })
    // the chat and the person are gone too: the use stays, without the person
    await w.t.admin`delete from spec_agent_chats where org_id = ${A} and project_id = ${p}`
    expect(rowOf(await usesOf(p), again.id)!.uses.at(-1)).toBe(1)
  })
})

describe('who sees it', () => {
  test('every role of the project; not the outside, another organisation, another project or somebody signed out; a private chat is a number only', async () => {
    const [p, other] = [await aProject(), await aProject('Not this one')]
    const id = await addSkill(p, 'seen', 'Seen')
    const chat = await answer(p, P.editor, [id], monthStart(0), { title: `Secret plans ${run}` })
    for (const who of [P.owner, P.admin, P.editor, P.commenter, P.viewer]) {
      const [list, page] = [await w.call(who, 'GET', `${skillsPath(p)}/uses`), await w.call(who, 'GET', `${skillsPath(p)}/${id}/uses`)]
      expect([list.status, page.status, rowOf(SkillUseList.parse(list.body), id)!.uses.at(-1), SkillUses.parse(page.body).months.at(-1)!.chat]).toEqual([200, 200, 1, 1])
      for (const word of ['Secret plans', chat.chatId, chat.messageId, P.editor.userId, 'suse-editor']) expect([word, (list.text + page.text).includes(word)]).toEqual([word, false])
    }
    for (const path of [`${skillsPath(p)}/uses`, `${skillsPath(p)}/${id}/uses`]) {
      expect((await w.call(P.stranger, 'GET', path)).status).toBe(404)
      expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)
      expect((await w.call(P.outsider, 'GET', path.replace(A, c.orgB.id))).status).toBe(404)
      expect((await w.call(null, 'GET', path)).status).toBe(401)
    }
    // of another project, no skill, nonsense
    expect((await w.call(P.owner, 'GET', `${skillsPath(other)}/${id}/uses`)).status).toBe(404)
    const product = (await ok(w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${p}/documents`, { kind: 'product', name: 'product', title: 'Product' }), 201)).id
    expect((await w.call(P.owner, 'GET', `${skillsPath(p)}/${product}/uses`)).status).toBe(404)
    expect((await w.call(P.owner, 'GET', `${skillsPath(p)}/${crypto.randomUUID()}/uses`)).status).toBe(404)
    expect((await w.call(P.owner, 'GET', `${skillsPath(p)}/not-an-id/uses`)).status).toBe(400)
  })

  test('a role on a part of the project gives neither the skills nor their numbers', async () => {
    const p = await aProject()
    const id = await addSkill(p, 'whole', 'Whole')
    const feature = (await ok(w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${p}/documents`, { kind: 'feature', name: 'shipping', title: 'Shipping' }), 201)).id
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${p}, ${P.part.userId}, 'editor', now(), now())`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${p}, ${P.part.userId}, ${feature})`
    for (const path of [skillsPath(p), `${skillsPath(p)}/uses`, `${skillsPath(p)}/${id}/uses`]) expect((await w.call(P.part, 'GET', path)).status).toBe(404)
  })
})

describe('ratings, suggestion, own copies', () => {
  test('ratings of twelve months with the reasons that people wrote, newest first; none of a page that was deleted', async () => {
    const p = await aProject()
    const id = await addSkill(p, 'rated', 'Rated')
    const spec = await inA((tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, p, { name: 'Rated', type: 'feature', markdown: { requirements: '# Requirements\n\nRated.\n' } }))
    const requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
    const feature = (await ok(w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${p}/documents`, { kind: 'feature', name: 'shipping', title: 'Shipping' }), 201)).id
    const rate = async (rating: 'up' | 'down', said: string[], at: Date, documentId = requirements) => {
      const thread = crypto.randomUUID()
      await w.t.admin`
        insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, created_by, resolved_by, resolved_at, agent_rating, rated_by, rated_at, rated_skill_ids)
        values (${thread}, ${A}, ${p}, ${documentId}, '{"type":"document"}'::text::jsonb, 'resolved', ${P.owner.userId}, ${P.owner.userId}, ${at}, ${rating}, ${P.owner.userId}, ${at}, ${`{${id}}`}::uuid[])`
      await w.t.admin`insert into spec_comments (id, org_id, thread_id, author_user_id, source, body) values (${crypto.randomUUID()}, ${A}, ${thread}, ${P.owner.userId}, 'agent', 'What the agent asked')`
      for (const body of said) await w.t.admin`insert into spec_comments (id, org_id, thread_id, author_user_id, source, body) values (${crypto.randomUUID()}, ${A}, ${thread}, ${P.owner.userId}, 'person', ${body})`
      return thread
    }
    const [m0, m1] = [monthStart(0), monthStart(1)]
    const good = await rate('up', ['First', `**It found** the missing rule, @[Olivia Owner](user:${P.owner.userId}).\n\nMore of it.`], m0)
    await rate('up', [], m1)
    await rate('up', ['👍'], m1)
    const long = await rate('down', ['Schön 🙂 '.repeat(300)], new Date(m1.getTime() + 1000), feature)
    await rate('down', ['A year ago'], new Date(monthStart(11).getTime() - 1))
    const list = await usesOf(p)
    expect(rowOf(list, id)).toMatchObject({ up: 3, down: 1 })
    const { ratings } = await pageOf(p, id)
    expect([ratings.up, ratings.down, ratings.reasons.map((r) => [r.threadId, r.rating, r.document.documentId, r.document.specSlug, r.document.name])]).toEqual([3, 1, [[good, 'up', requirements, 'rated', null], [long, 'down', feature, null, 'shipping']]])
    expect(ratings.reasons[0]).toMatchObject({ text: 'It found the missing rule, @Olivia Owner.', at: m0.toISOString() })
    expect([...ratings.reasons[1]!.text].length).toBeLessThanOrEqual(SKILL_REASON_MAX_CHARS)
    expect(ratings.reasons[1]!.text).toMatch(/^(Schön 🙂 )+(Schön|Schön 🙂)…$/u)
    // a page that was deleted says nothing any more; its rating still counts
    await ok(w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/documents/${feature}`), 204)
    const later = (await pageOf(p, id)).ratings
    expect([later.up, later.down, later.reasons.map((r) => r.threadId)]).toEqual([3, 1, [good]])
  })

  test('the suggestion: a skill nobody used, with what the project has for it; none once it was used', async () => {
    const p = await aProject()
    expect((await usesOf(p)).suggestion).toBeNull()
    const pages: string[] = []
    for (let i = 0; i < 5; i++) pages.push((await ok(w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${p}/documents`, { kind: 'feature', name: `page-${i}`, title: `Page ${i}` }), 201)).id)
    for (let i = 0; i < 4; i++) await w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_document_id) values (${crypto.randomUUID()}, ${A}, ${p}, ${pages[i]!}, 0, 'document', 'page', ${pages[i + 1]!})`
    const contradictions = await builtin(p, 'find-contradictions')
    expect((await usesOf(p)).suggestion).toEqual({ skillId: contradictions.id, fact: 'linked_pages', count: 5 })
    await answer(p, P.owner, [contradictions.id], monthStart(3))
    expect((await usesOf(p)).suggestion).toBeNull()
    for (let i = 0; i < 5; i++) await ok(w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${p}/feedback`, { title: `Report ${i}`, body: 'It is slow.' }), 201)
    expect((await usesOf(p)).suggestion).toMatchObject({ skillId: (await builtin(p, 'triage-feedback')).id, fact: 'new_feedback', count: 5 })
  })

  test('changedHere: a copy with other words, at this version and at an older one; not a skill of the project itself', async () => {
    const p = await aProject()
    const own = await addSkill(p, 'own', 'Own')
    const [same, other, older, olderChanged] = [await builtin(p, 'groom-themes'), await builtin(p, 'review-design'), await builtin(p, 'get-started'), await builtin(p, 'triage-feedback')]
    const add = (id: string) => w.t.admin`update spec_documents set markdown = markdown || ${'\n- We also look at the calendar.\n'} where id = ${id}`
    await add(other.id)
    // copies of the version before, whose words stand in their history only, after those of one that they had before that
    for (const s of [older, olderChanged]) {
      await w.t.admin`
        insert into spec_document_versions select (jsonb_populate_record(v, jsonb_build_object('id', gen_random_uuid(), 'name', 'Built-in version 0', 'markdown', 'Something else.', 'created_at', v.created_at - interval '1 day'))).*
        from spec_document_versions v where v.document_id = ${s.id}`
      await w.t.admin`
        update spec_document_versions set kind = 'import', name = ${`Built-in version ${s.sourceVersion! - 1}`}, markdown = markdown || ${'\nSo it was.\n'}
        where document_id = ${s.id} and name is distinct from 'Built-in version 0'`
      await w.t.admin`update spec_documents set skill_source_version = ${s.sourceVersion! - 1}, markdown = markdown || ${'\nSo it was.\n'} where id = ${s.id}`
    }
    await add(olderChanged.id)
    const state = async () => {
      const skills = await skillsOf(p)
      return Object.fromEntries([own, same.id, other.id, older.id, olderChanged.id].map((id) => [id, skills.find((s) => s.id === id)!.changedHere]))
    }
    expect(await state()).toEqual({ [own]: undefined, [same.id]: false, [other.id]: true, [older.id]: false, [olderChanged.id]: true })
    // what the editor alone writes differently is no change; a renamed copy neither
    await w.t.admin`update spec_documents set markdown = replace(markdown, E'\n- ', E'\n* ') || E'\n\n' where id = ${same.id}`
    await ok(w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/documents/${same.id}`, { name: 'our-themes' }))
    expect((await state())[same.id]).toBe(false)
  })

  test('what is older than 400 days is forgotten, and nothing else', async () => {
    const p = await aProject()
    const id = await addSkill(p, 'old', 'Old')
    const now = w.clock.now
    for (const days of [SKILL_USE_DAYS + 1, SKILL_USE_DAYS - 1, 1]) await inA((tx) => recordUses(tx, { projectId: p, way: 'job', useId: crypto.randomUUID(), at: new Date(now - days * 86_400_000) }, [id]))
    expect(await forgetSkillUses(w.t.db, now)).toBe(1)
    expect(await forgetSkillUses(w.t.db, now)).toBe(0)
    expect(((await w.t.admin`select count(*)::int as n from spec_skill_uses where skill_id = ${id}`) as Array<{ n: number }>)[0]!.n).toBe(2)
  })
})
