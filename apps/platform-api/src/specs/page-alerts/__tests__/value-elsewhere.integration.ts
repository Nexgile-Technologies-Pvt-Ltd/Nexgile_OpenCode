/**
 * QAL-2 on PostgreSQL, through the real routes: a decision gave a rule another value, and other places still say the one it had.
 *
 * - The page of the rule says which value it was, which it is now, and where the old one still stands: other rules of the page, rules of
 *   other features on the same lines of the code, and the design of the feature. Not a number that means something else.
 * - It is gone when the places follow, when the rule says the old value again, and when lines are named for its new words.
 * - The rule keeps what it said when its code was read, also after a second change.
 * - Somebody with a part of the project hears nothing of the pages that they do not see; another organisation nothing at all.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { FeatureDesignList, FeatureRuleList, PageAlerts, ProjectWaitList, type PageAlert } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { materializeInTx } from '../../collab/materialize.ts'
import { syncFeatureRules } from '../../feature-rules.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let installation = ''
/** The repository of each project. */
const repositories = new Map<string, string>()
const P = {} as Record<'owner' | 'mia' | 'commenter' | 'viewer' | 'part' | 'outsider', Person>
const by = (who: Person = P.mia) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person = P.mia) => w.t.db.withOrg(A, fn, { userId: who.userId })

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 }, closed: ['specs.full_depth'] })
  c = await twoOrgs(w, 'elsewhere')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['mia', 'commenter', 'viewer', 'part'] as const) {
    P[who] = await w.signIn(uniqueEmail(who))
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  installation = Bun.randomUUIDv7()
  const now = new Date()
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '77', 'octo-org', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
}, 120_000)

afterAll(async () => {
  const logs = (w?.lines ?? []).join('\n')
  await w?.close()
  expect(logs).not.toContain('first reminder')
}, 60_000)

beforeEach(() => {
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

let keys = 0
async function newProject(): Promise<string> {
  const key = `VE${(++keys).toString(36).toUpperCase()}`
  const [repository, name, now] = [Bun.randomUUIDv7(), `octo-org/policies-${keys}`, new Date()]
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${A}, ${installation}, 'github', ${String(70_000 + keys)}, ${name}, 'main', true, ${`https://github.test/${name}`}, ${`https://github.test/${name}.git`}, ${now})`
  return inA(async (tx) => {
    const { id } = await createProject(tx, sctx, by(P.owner), { name: `Elsewhere ${key}`, key, visibility: 'private' })
    await putMember(tx, sctx, by(P.owner), id, P.mia.userId, 'editor')
    for (const role of ['commenter', 'viewer'] as const) await putMember(tx, sctx, by(P.owner), id, P[role].userId, role)
    repositories.set(id, (await connectRepository(tx, sctx, by(P.owner), id, { gitRepositoryId: repository })).id)
    return id
  }, P.owner)
}
/** Stores a text; its rules are read after it, as the co-editing service does. */
async function write(documentId: string, markdown: string): Promise<void> {
  await inA((tx) => materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId, markdown, actorUserId: P.mia.userId, maxBytes: 1_000_000 } as never))
  await inA((tx) => syncFeatureRules(tx, documentId, new Date(w.clock.now)))
}
const feature = async (p: string, title: string, rules: Record<string, string>): Promise<string> => {
  const { id } = await inA((tx) => createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: title.toLowerCase().replaceAll(' ', '-'), title } as never))
  await write(id, text(title, rules))
  return id
}
const design = async (p: string, featureId: string, title: string, inside: string): Promise<string> => {
  const { id } = await inA((tx) => createProjectDoc(tx, sctx, by(), p, { kind: 'system_design', name: title.toLowerCase().replaceAll(' ', '-'), title, scope: 'feature', featureId } as never))
  await write(id, `# ${title}\n\n## Overview\n\n${inside}\n`)
  return id
}
const text = (title: string, rules: Record<string, string>) => `# ${title}\n\n## Overview\n\nWhat it does.\n\n## Requirements\n\n${Object.entries(rules).map(([ref, words]) => `- **${ref}** ${words}`).join('\n')}\n`

/** Lines of the code that somebody named for these words of a rule. */
async function lines(p: string, documentId: string, ref: string, words: string, [from, to]: [number, number], path = 'cobol/REMIND.cbl'): Promise<void> {
  const [id, now] = [Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${p}, ${documentId}, ${ref}, ${words}, 'code', ${wordingKey(words)}, 'person', ${now}, ${now})`
  await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
    values (${id}, ${A}, ${p}, ${repositories.get(p)!}, 'octo-org/policies', ${path}, ${from}, ${to}, ${'a'.repeat(40)}, 'MOVE 14 TO WS-DAYS', 'checked', ${now})`
}

const path = (documentId: string, rest = '', orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/alerts${rest}`
async function elsewhere(documentId: string, who: Person = P.mia): Promise<Extract<PageAlert, { kind: 'value_elsewhere' }> | undefined> {
  const res = await w.call(who, 'GET', path(documentId))
  if (res.status !== 200) throw new Error(`answered ${res.status} ${res.text.slice(0, 400)}`)
  const list = PageAlerts.parse(res.body)
  expect(list.missing).toEqual([])
  return list.items.find((a) => a.kind === 'value_elsewhere') as never
}
const ruleOf = async (documentId: string, ref: string) => FeatureRuleList.parse((await w.call(P.mia, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/rules`)).body).items.find((r) => r.ref === ref)!

const FIRST = 'The first reminder goes out 14 days after the due date.'
const FEE = 'The reminder fee is added 14 days after the due date, with the first reminder.'
const REMINDERS = { 'REQ-PRL-001': 'A premium that is not paid is reminded of.', 'REQ-PRL-002': FIRST, 'REQ-PRL-003': 'A contract lapses 60 days after the due date.', 'REQ-PRL-011': FEE }

interface Asked {
  p: string
  reminders: string
  letters: string
  inside: string
}
/** Reminders with their design, and letters, whose rule rests on the lines beside those of the reminder. */
async function world(): Promise<Asked> {
  const p = await newProject()
  const reminders = await feature(p, 'Premium reminders', REMINDERS)
  const letters = await feature(p, 'Letters', { 'REQ-LET-001': 'A letter goes to the policy holder 14 days after the due date.', 'REQ-LET-002': 'A letter is kept for 14 years.' })
  const inside = await design(p, reminders, 'Premium reminders inside', 'The program REMIND adds 14 days to the due date and writes the letter.')
  await feature(p, 'Holidays', { 'REQ-HOL-001': 'A holiday is asked for 14 days before.' })
  await lines(p, reminders, 'REQ-PRL-002', FIRST, [40, 44])
  await lines(p, letters, 'REQ-LET-001', 'A letter goes to the policy holder 14 days after the due date.', [46, 50])
  await lines(p, letters, 'REQ-LET-002', 'A letter is kept for 14 years.', [46, 50])
  return { p, reminders, letters, inside }
}
const NOW_21 = FIRST.replace('14', '21')
const changed = (more: Record<string, string> = {}) => text('Premium reminders', { ...REMINDERS, 'REQ-PRL-002': NOW_21, ...more })

// ── the alert ───────────────────────────────────────────────────────────────

describe('a value that a rule has no more', () => {
  test('is named with the places that still say it, and not one that means something else', async () => {
    const { reminders, letters, inside } = await world()
    expect(await elsewhere(reminders)).toBeUndefined()
    await write(reminders, changed())
    expect(await elsewhere(reminders)).toMatchObject({
      rule: 'REQ-PRL-002',
      was: '14 days',
      now: '21 days',
      others: 0,
      count: 3,
      mayAct: true,
      places: [
        { on: 'rule', name: 'REQ-PRL-011', page: 'premium-reminders' },
        { on: 'design', name: 'Premium reminders inside', page: 'premium-reminders-inside' },
        { on: 'rule', name: 'REQ-LET-001', page: 'letters' },
      ],
    })
    // it is said where the value changed, once
    expect(await elsewhere(letters)).toBeUndefined()
    expect(await elsewhere(inside)).toBeUndefined()
  })

  test('is over place by place when they follow, and when the rule says the old value again', async () => {
    const { reminders, letters, inside } = await world()
    await write(reminders, changed())
    await write(reminders, changed({ 'REQ-PRL-011': FEE.replace('14', '21') }))
    expect(await elsewhere(reminders)).toMatchObject({ count: 2 })
    await write(inside, '# Premium reminders inside\n\n## Overview\n\nThe program REMIND adds 21 days to the due date and writes the letter.\n')
    expect(await elsewhere(reminders)).toMatchObject({ count: 1, places: [{ name: 'REQ-LET-001' }] })
    await write(letters, text('Letters', { 'REQ-LET-001': 'A letter goes to the policy holder 21 days after the due date.', 'REQ-LET-002': 'A letter is kept for 14 years.' }))
    expect(await elsewhere(reminders)).toBeUndefined()

    const other = await world()
    await write(other.reminders, changed())
    expect(await elsewhere(other.reminders)).toMatchObject({ count: 3 })
    await write(other.reminders, text('Premium reminders', REMINDERS))
    expect(await elsewhere(other.reminders)).toBeUndefined()
  })

  test('is over when somebody built it: lines are named for the new words', async () => {
    const { p, reminders } = await world()
    await write(reminders, changed())
    expect(await elsewhere(reminders)).toBeDefined()
    await lines(p, reminders, 'REQ-PRL-002', NOW_21, [40, 44])
    expect(await elsewhere(reminders)).toBeUndefined()
    expect((await ruleOf(reminders, 'REQ-PRL-002')).certainty?.evidence.readText).toBeNull()
  })

  test('a rule whose code nobody read is a text that somebody works on: nothing is said', async () => {
    const { reminders } = await world()
    await write(reminders, text('Premium reminders', { ...REMINDERS, 'REQ-PRL-003': 'A contract lapses 90 days after the due date.' }))
    expect(await elsewhere(reminders)).toBeUndefined()
  })

  test('two changed rules: the last is said, and how many more there are; the number is of the places of both', async () => {
    const { p, reminders } = await world()
    await lines(p, reminders, 'REQ-PRL-003', REMINDERS['REQ-PRL-003'], [80, 82])
    await write(reminders, changed({ 'REQ-PRL-004': 'A lapsed contract is told to the agent 60 days after the due date.' }))
    expect(await elsewhere(reminders)).toMatchObject({ count: 3, others: 0 })
    w.clock.now += 61_000
    await write(reminders, changed({ 'REQ-PRL-003': 'A contract lapses 90 days after the due date.', 'REQ-PRL-004': 'A lapsed contract is told to the agent 60 days after the due date.' }))
    expect(await elsewhere(reminders)).toMatchObject({ rule: 'REQ-PRL-003', was: '60 days', now: '90 days', others: 1, count: 4, places: [{ name: 'REQ-PRL-004' }] })
  })

  test('a deleted feature and a retired design are no places', async () => {
    const { reminders, letters, inside } = await world()
    await write(reminders, changed())
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${letters}`
    await w.t.admin`update spec_documents set retired_at = now() where id = ${inside}`
    expect(await elsewhere(reminders)).toMatchObject({ count: 1, places: [{ name: 'REQ-PRL-011' }] })
  })

  test('waits on the home of the project, and "Not now" holds until another place says it', async () => {
    const { p, reminders } = await world()
    await write(reminders, changed())
    const waits = async () => {
      const res = await w.call(P.mia, 'GET', `/api/v1/orgs/${A}/spec-projects/${p}/waits`)
      if (res.status !== 200) throw new Error(`${res.status} ${res.text.slice(0, 300)}`)
      return ProjectWaitList.parse(res.body).items.filter((i) => i.kind === 'page_alert' && i.alert === 'value_elsewhere')
    }
    expect(await elsewhere(reminders)).toBeDefined()
    expect(await waits()).toMatchObject([{ count: 3 }])
    const answered = await w.call(P.mia, 'PUT', path(reminders, '/value_elsewhere'), { answer: 'later' })
    expect([answered.status, PageAlerts.parse(answered.body).hidden]).toMatchObject([200, [{ kind: 'value_elsewhere', reason: 'later' }]])
    expect(await elsewhere(reminders)).toBeUndefined()
    expect(await waits()).toEqual([])
    await write(reminders, changed({ 'REQ-PRL-012': 'The agent hears of it 14 days after the due date.' }))
    expect(await elsewhere(reminders)).toMatchObject({ count: 4 })
  })
})

describe('beside the panel of a changed value (SOU-3)', () => {
  test('a value whose places are in the panel is no card of the page; the home names it, and after taking it back the card is there', async () => {
    const real = w.deps.flags.isEnabled.bind(w.deps.flags)
    const { p, reminders } = await world()
    await write(reminders, changed())
    const id = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`insert into value_changes (id, org_id, project_id, kind, was, now, change_key, facts, document_id, origins, how, decided_by, decided_at, state, meaning, more, created_at, updated_at)
      values (${id}, ${A}, ${p}, 'value', 'two weeks', '21 days', ${id}, '{}'::jsonb, ${reminders}, '[]'::jsonb, 'typed', ${P.mia.userId}, ${now}, 'open', 'said', 0, ${now}, ${now})`
    expect(await elsewhere(reminders)).toBeDefined()
    try {
      w.deps.flags.isEnabled = ((key: string, ctx: never) => key === 'specs.full_depth' || real(key as never, ctx)) as typeof w.deps.flags.isEnabled
      expect(await elsewhere(reminders)).toBeUndefined()
      const waits = ProjectWaitList.parse((await w.call(P.mia, 'GET', `/api/v1/orgs/${A}/spec-projects/${p}/waits`)).body)
      expect(waits.items.filter((i) => i.kind === 'page_alert' && i.alert === 'value_elsewhere')).toMatchObject([{ count: 3 }])
      // another value of the page is no part of it
      await w.t.admin`update value_changes set now = '28 days' where id = ${id}`
      expect(await elsewhere(reminders)).toMatchObject({ was: '14 days', now: '21 days' })
      await w.t.admin`update value_changes set now = '21 days', state = 'back' where id = ${id}`
      expect(await elsewhere(reminders)).toMatchObject({ count: 3 })
    } finally {
      w.deps.flags.isEnabled = real
    }
  })
})

describe('what the code still does', () => {
  test('a rule keeps what it said when its code was read, through a second change and back', async () => {
    const { reminders } = await world()
    const read = async () => (await ruleOf(reminders, 'REQ-PRL-002')).certainty?.evidence
    expect(await read()).toMatchObject({ pieces: 1, earlierWording: 0, readText: null })
    await write(reminders, changed())
    expect(await read()).toMatchObject({ pieces: 1, earlierWording: 1, readText: FIRST })
    await write(reminders, changed({ 'REQ-PRL-002': FIRST.replace('14', '28') }))
    expect(await read()).toMatchObject({ earlierWording: 1, readText: FIRST })
    expect(await elsewhere(reminders)).toMatchObject({ was: '14 days', now: '28 days' })
    await write(reminders, text('Premium reminders', REMINDERS))
    expect(await read()).toMatchObject({ earlierWording: 0, readText: null })
  })

  test('a design that still says the old value is not said to be up to date', async () => {
    const { p, reminders, inside } = await world()
    const designOf = async () => FeatureDesignList.parse((await w.call(P.mia, 'GET', `/api/v1/orgs/${A}/spec-projects/${p}/feature-designs?featureId=${reminders}`)).body).items[0]
    expect(await designOf()).toMatchObject({ state: 'up_to_date', oldValue: null })
    await write(reminders, changed())
    expect(await designOf()).toMatchObject({ state: 'up_to_date', oldValue: { rule: 'REQ-PRL-002', was: '14 days', now: '21 days' } })
    await write(inside, '# Premium reminders inside\n\n## Overview\n\nThe program REMIND adds 21 days to the due date and writes the letter.\n')
    expect(await designOf()).toMatchObject({ oldValue: null })
  })

  test('other words with the same values say nothing about other places', async () => {
    const { reminders } = await world()
    await write(reminders, changed({ 'REQ-PRL-002': '14 days after the due date the first reminder is sent.' }))
    expect(await elsewhere(reminders)).toBeUndefined()
    expect((await ruleOf(reminders, 'REQ-PRL-002')).certainty?.evidence.readText).toBe(FIRST)
  })
})

describe('who hears of it', () => {
  test('whoever may suggest does something about it; a Viewer reads it and may tell somebody; another organisation finds nothing', async () => {
    const { reminders } = await world()
    await write(reminders, changed())
    for (const who of [P.owner, P.commenter]) expect(await elsewhere(reminders, who)).toMatchObject({ mayAct: true })
    expect(await elsewhere(reminders, P.viewer)).toMatchObject({ count: 3, mayAct: false })
    expect((await w.call(P.viewer, 'POST', path(reminders, '/value_elsewhere/tell'))).status).toBe(200)
    expect((await w.call(P.outsider, 'GET', path(reminders))).status).toBe(404)
  })

  test('somebody with a part of the project hears of the places on their page, and not of the others', async () => {
    const { p, reminders } = await world()
    await write(reminders, changed())
    await elsewhere(reminders)
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/area-members/${P.part.userId}`, { role: 'viewer', documentIds: [reminders] })).status).toBe(200)
    expect(await elsewhere(reminders, P.part)).toMatchObject({ count: 1, places: [{ on: 'rule', name: 'REQ-PRL-011' }] })
  })
})
