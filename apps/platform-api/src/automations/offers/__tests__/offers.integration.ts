/**
 * SWI-1 on PostgreSQL, through the routes: an automation is offered at the moment when it would have helped.
 *
 * - The four moments, each from the rows that such a moment leaves, and what **Switch it on** begins at once for it.
 * - One answer for everybody in the project; two weeks after **Not now**, never again after **Never here**; two people at once.
 * - Nobody who may not switch automations is offered one, and no other organisation learns that there is a project.
 * - One new offer a day for a person, in two projects and in two tabs at once.
 * - Paused, without an AI, archived, switched off: nothing. With `specs.full_depth` off everything is as before.
 * - The other places of the same question ask here first.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AutomationOffers, OFFER_EVERY_HOURS, OFFER_QUIET_DAYS, OFFER_SETTLED_MINUTES, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS, type AutomationOfferAnswer } from '@nexgile/platform-client'
import { LINES } from '@nexgile/spec-model/automations/lines'
import { entryOf, RECOMMENDED_AUTOMATIONS } from '@nexgile/spec-model/automations/recommended'
import { setDefaultAiConnection, shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { writeMarkdown } from '../../../../test/helpers/feature-rules.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { createProjectDoc } from '../../../specs/project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { automationsEnvOf } from '../../routes.ts'
import { runEventJob } from '../../triggers/activity.ts'
import { runPushJob } from '../../triggers/code-push.ts'
import { noteChances, runChanceJob, sweepChances } from '../chances.ts'

setDefaultTimeout(90_000)

const MINUTE = 60_000
const DAY = 86_400_000
const DOCUMENT = '# Requirements\n\n## Requirement 1: Refunds\n\n### Acceptance criteria\n\n1.1 The shop shall pay a refund within five days.\n'
const DESIGN = '# Design\n\n## Overview\n\nA job pays what the shop owes, every night.\n'
let w: OrgsWorld
let A = ''
let sctx: SpecsContext
let connection = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'member' | 'outsider', Person>
let keys = 0

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const at = (projectId: string, more = '') => `${org()}/spec-projects/${projectId}/automation-offers${more}`
const errorOf = (a: Answer) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.[0]?.path ?? a.body?.error?.details?.flag ?? null]
const parsed = (a: Answer): AutomationOffers => {
  if (a.status !== 200) throw new Error(`the offers answered ${a.status} ${a.text}`)
  return AutomationOffers.parse(a.body)
}
const read = async (projectId: string, who: Person = P.editor) => parsed(await w.call(who, 'GET', at(projectId)))
const seen = async (projectId: string, who: Person = P.editor) => (await read(projectId, who)).offers.map((o) => `${o.offer}:${o.cause.kind}`)
const press = (projectId: string, offer: string, answer: AutomationOfferAnswer | 'try' | 'close', number = 0, who: Person | null = P.editor, headers?: Record<string, string>) =>
  answer === 'close'
    ? w.call(who, 'POST', at(projectId, `/${offer}/close`), undefined, headers)
    : w.call(who, 'POST', at(projectId, `/${offer}${answer === 'try' ? '/try' : ''}`), { number, ...(answer === 'try' ? {} : { answer }) }, headers)
/** What the project's automations are called. */
const namesOf = async (projectId: string): Promise<string[]> => ((await w.t.admin`select name from automations where project_id = ${projectId} order by created_at, id`) as Array<{ name: string }>).map((a) => a.name)
const automations = async (projectId: string) =>
  (await w.t.admin`select id, enabled, recommended_id as "of", run_as_user_id::text as "runAs" from automations where project_id = ${projectId} order by created_at`) as Array<{ id: string; enabled: boolean; of: string; runAs: string }>
const runs = async (projectId: string) =>
  (await w.t.admin`select r.id, r.trigger_summary as summary, r.test, r.status, r.requested_by::text as by from automation_runs r join automations a on a.id = r.automation_id where a.project_id = ${projectId} order by r.id`) as Array<{ id: string; summary: Record<string, any>; test: boolean; status: string; by: string | null }>

interface Scene {
  id: string
  spec: string
  requirements: string
  design: string
}

/** A private project with a spec, its requirements and a written design. Everybody has known it for a day. */
async function scene(opts: { fresh?: boolean; design?: string } = {}): Promise<Scene> {
  const key = `OF${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const s = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, actor, { name: `Offers ${key}`, key, description: 'SWI-1', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const { spec, documents } = await createSpec(tx, sctx, actor, p.id, { name: 'Refunds', type: 'feature' })
      const of = (kind: string) => documents.find((d) => d.kind === kind)!.id
      await writeMarkdown(tx, of('requirements'), DOCUMENT)
      await writeMarkdown(tx, of('design'), opts.design ?? DESIGN)
      return { id: p.id, spec: spec.id, requirements: of('requirements'), design: of('design') }
    },
    { userId: P.owner.userId },
  )
  if (!opts.fresh) await knows(s.id)
  return s
}

/** The people have been in the project since yesterday, and were offered nothing lately. */
async function knows(projectId: string, ...who: Person[]): Promise<void> {
  for (const p of who.length > 0 ? who : [P.owner, P.admin, P.editor])
    await w.t.admin`
      insert into automation_offer_views (org_id, project_id, user_id, since) values (${A}, ${projectId}, ${p.userId}, ${new Date(w.clock.now - DAY)})
      on conflict (org_id, project_id, user_id) do update set since = excluded.since`
}
/** A day on which nobody was offered anything yet. */
const newDay = () => w.t.admin`update automation_offer_views set offered_at = ${new Date(w.clock.now - OFFER_EVERY_HOURS * 3_600_000)} where org_id = ${A} and offered_at is not null`

/** Somebody writes the requirements after the design was written. */
async function changesRequirements(s: Scene, agoMs = MINUTE): Promise<void> {
  await w.t.admin`update spec_documents set text_changed_at = ${new Date(w.clock.now - agoMs - DAY)} where id = ${s.design}`
  await w.t.admin`update spec_documents set text_changed_at = ${new Date(w.clock.now - agoMs)} where id = ${s.requirements}`
}
const messages = async (projectId: string, n: number, from = 1, agoMs = MINUTE) => {
  await w.t.admin`
    insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, created_at)
    select gen_random_uuid(), ${A}, ${projectId}, ${from}::int + g, 'Message ' || (${from}::int + g), 'The refund did not come.', 'member', '{"kind":"member"}'::jsonb, ${new Date(w.clock.now - agoMs)}::timestamptz from generate_series(0, ${n - 1}) g`
}

/** A repository of A, connected to these projects. */
async function repository(...projects: string[]): Promise<{ id: string; connections: string[]; name: string }> {
  const k = (Date.now() % 1_000_000) * 100 + ++keys
  const [id, inst] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const name = `of-${k}/shop`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${String(81_000_000 + k)}, ${`of-${k}`}, 'organization', 'selected', now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${inst}, 'github', ${String(82_000_000 + k)}, ${name}, 'main', true, ${`http://127.0.0.1:4110/${name}`}, ${`http://127.0.0.1:4110/${name}.git`}, now())`
  const connections: string[] = []
  for (const projectId of projects) {
    const connectionId = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${connectionId}, ${A}, ${projectId}, ${id}, now())`
    connections.push(connectionId)
  }
  return { id, connections, name }
}
/** The design names these files. */
const links = async (s: Scene, ...paths: string[]) => {
  for (const [i, target] of paths.entries())
    await w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_path) values (${Bun.randomUUIDv7()}, ${A}, ${s.id}, ${s.design}, ${i}, 'code', ${target}, ${target})`
}
const SHA = (n: number) => n.toString(16).padStart(40, '0')
const pushed = (repositoryId: string, files: string[], extra: Partial<NonNullable<GitEvent['push']>> = {}, commit = SHA(++keys)): GitEvent =>
  ({
    provider: 'github', orgId: A, repositoryId, event: 'push', action: null, deliveryId: Bun.randomUUIDv7(), payload: null,
    push: { branch: 'main', tag: null, change: 'updated', forced: null, before: SHA(1), after: commit, files, complete: true, defaultBranch: 'main', ...extra },
  }) as unknown as GitEvent
const merge = (e: GitEvent, isOn = true) => noteChances(w.t.db, e, () => isOn, () => w.clock.now)

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true, ...(key === 'specs.full_depth' ? { percent: 100 } : {}) }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SWI-1 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}
async function without(key: string, then: () => Promise<void>): Promise<void> {
  await setFlag(key, false)
  try {
    await then()
  } finally {
    await setFlag(key, true)
  }
}

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = Date.now()
  const c = await twoOrgs(w, 'of')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await joined('commenter')
  P.member = await joined('member')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  connection = (await shareAiConnection(w, P.owner, A)).slug
  await setFlag('specs.full_depth', true)
}, 120_000)

/** One more member of A, an editor of the organisation. */
async function joined(name: string): Promise<Person> {
  const person = await w.signIn(`${name}-of-${Date.now().toString(36)}@acme.test`)
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${person.userId}, 'editor') on conflict do nothing`
  return person
}

afterAll(async () => {
  await w?.close()
})

describe('the moments, and what Yes does at once', () => {
  test('a new project is offered nothing, and nobody anything in their first ten minutes', async () => {
    const s = await scene({ fresh: true })
    expect(await read(s.id)).toEqual({ offers: [], outcomes: [] })
    await messages(s.id, 3)
    expect(await seen(s.id)).toEqual([])
    w.clock.now += OFFER_SETTLED_MINUTES * MINUTE - 1
    expect(await seen(s.id)).toEqual([])
    w.clock.now += 1
    expect(await seen(s.id)).toEqual(['sort:feedback'])
  })

  test('the third message without a theme: it is switched on and sorts what is there, the oldest first', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 2)
    expect(await seen(s.id)).toEqual([])
    await messages(s.id, 1, 3)
    const [offer] = (await read(s.id)).offers
    expect(offer).toMatchObject({ offer: 'sort', number: 0, cause: { kind: 'feedback', count: 3 }, first: { runs: 3, documents: 0 }, cost: { basis: 'usual', runs: 30 } })
    expect(await automations(s.id)).toEqual([])

    const after = parsed(await press(s.id, 'sort', 'yes'))
    expect(after.offers).toEqual([])
    const [a] = await automations(s.id)
    expect(a).toMatchObject({ of: 'triage-feedback', enabled: true, runAs: P.editor.userId })
    const began = await runs(s.id)
    expect(began.map((r) => [r.summary.type, r.summary.feedback, r.test, r.by])).toEqual([1, 2, 3].map((n) => ['feedback_created', `FB-${n}`, false, P.editor.userId]))
    expect(after.outcomes).toMatchObject([{ offer: 'sort', what: 'on', automationId: a!.id, runs: began.map((r) => ({ runId: r.id })) }])
    // only who pressed is told what came of it, until they close it
    expect((await read(s.id, P.owner)).outcomes).toEqual([])
    expect(parsed(await press(s.id, 'sort', 'close')).outcomes).toEqual([])
    expect((await read(s.id)).outcomes).toEqual([])
    // it is the switch of the page Automations that is on
    const lines = (await w.call(P.editor, 'GET', `${org()}/spec-projects/${s.id}/automations/overview`)).body.lines
    expect(lines.find((l: any) => l.id === 'sort')).toMatchObject({ on: true })
  })

  test('ten messages at the most are sorted at once, the newest', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 40)
    expect((await read(s.id)).offers[0]).toMatchObject({ cause: { count: 40 }, first: { runs: 10 } })
    await press(s.id, 'sort', 'yes')
    expect((await runs(s.id)).map((r) => r.summary.feedback)).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40].map((n) => `FB-${n}`))
  })

  test('a message with a theme: somebody sorts by hand', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 5)
    const theme = Bun.randomUUIDv7()
    await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title) values (${theme}, ${A}, ${s.id}, 1, 'Refunds')`
    await w.t.admin`update feedback_items set theme_id = ${theme} where project_id = ${s.id} and number = 2`
    expect(await seen(s.id)).toEqual([])
  })

  test('requirements that were changed after their design was written: the design is looked at once', async () => {
    await newDay()
    const s = await scene()
    expect(await seen(s.id)).toEqual([])
    await changesRequirements(s)
    const [offer] = (await read(s.id)).offers
    expect(offer).toMatchObject({ offer: 'design', cause: { kind: 'requirement', documentId: s.requirements, title: 'Refunds' }, first: { runs: 1, documents: 0 } })
    await press(s.id, 'design', 'yes')
    expect((await automations(s.id)).map((a) => [a.of, a.enabled])).toEqual([['requirements-and-design-in-step', true]])
    // the home, the runs and the letters call it what the offer called it
    expect(await namesOf(s.id)).toEqual([LINES.design.name])
    expect((await runs(s.id)).map((r) => [r.summary.type, r.summary.documentId, r.by])).toEqual([['document_edited', s.requirements, P.editor.userId]])
  })

  test('a design with nothing in it but its hints is none', async () => {
    await newDay()
    const s = await scene()
    await w.t.db.withOrg(A, async (tx) => {
      const [d] = await tx.named('t.starter')<{ markdown: string }>`select markdown from spec_document_versions where org_id = ${tx.orgId} and document_id = ${s.design} order by created_at limit 1`
      await writeMarkdown(tx, s.design, d?.markdown ?? '# Design\n')
    })
    await changesRequirements(s)
    expect(await seen(s.id)).toEqual([])
  })

  test('a feature page and its design', async () => {
    await newDay()
    const s = await scene()
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const [feature, design] = await w.t.db.withOrg(
      A,
      async (tx) => {
        const page = await createProjectDoc(tx, sctx, actor, s.id, { kind: 'feature', name: 'checkout', title: 'Checkout <b>' })
        const of = await createProjectDoc(tx, sctx, actor, s.id, { kind: 'system_design', scope: 'feature', featureId: page.id, name: 'design-of-checkout', title: 'Design of Checkout' })
        await writeMarkdown(tx, of.id, DESIGN)
        return [page.id, of.id]
      },
      { userId: P.owner.userId },
    )
    await w.t.admin`update spec_documents set text_changed_at = ${new Date(w.clock.now - DAY)} where id = ${design!}`
    await w.t.admin`update spec_documents set text_changed_at = ${new Date(w.clock.now - MINUTE)} where id = ${feature!}`
    expect((await read(s.id)).offers[0]).toMatchObject({ offer: 'design', cause: { documentId: feature, title: 'Checkout <b>' } })
  })

  test('a design into which only a changed value was put is still older than its requirements (WLK-3)', async () => {
    await newDay()
    const s = await scene()
    await changesRequirements(s)
    await w.t.admin`update spec_documents set text_changed_at = ${new Date(w.clock.now)} where id = ${s.design}`
    expect((await read(s.id)).offers).toEqual([])
    await w.t.admin`update spec_documents set behind_since = ${new Date(w.clock.now - DAY)} where id = ${s.design}`
    expect((await read(s.id)).offers.map((o) => o.offer)).toEqual(['design'])
  })

  test('code was merged that pages name: the push is compared at once, and its first check beside it', async () => {
    await newDay()
    const s = await scene()
    const repo = await repository(s.id)
    await links(s, 'src/refunds.ts', 'src/pay/')
    expect(await merge(pushed(repo.id, ['README.md']))).toEqual([])
    expect(await seen(s.id)).toEqual([])
    const e = pushed(repo.id, ['src/refunds.ts', 'src/pay/card.ts', 'README.md'])
    expect(await merge(e)).toEqual([s.id])
    // the host sends it once more
    expect(await merge(e)).toEqual([s.id])
    const [offer] = (await read(s.id)).offers
    expect(offer).toMatchObject({ offer: 'compare', cause: { kind: 'merge', repository: repo.name, documents: 1 }, first: { runs: 1, documents: 1 } })
    const [rows] = (await w.t.admin`select count(*)::int as n, min(facts::text) as facts from automation_chances where project_id = ${s.id}`) as Array<{ n: number; facts: string }>
    expect(rows!.n).toBe(1)
    expect(rows!.facts).not.toContain('refunds.ts')

    const after = parsed(await press(s.id, 'compare', 'yes'))
    expect(after.outcomes[0]!.runs).toHaveLength(2)
    expect((await runs(s.id)).map((r) => [r.summary.type, r.summary.commit ?? null]).sort()).toEqual([['code_push', e.push!.after], ['first_run', null]])
    // from now on the automation itself sees the pushes
    expect(await merge(pushed(repo.id, ['src/refunds.ts']))).toEqual([])
  })

  test('not every push is one: another branch, a new one, a tag, one that nobody made, a switch that is off', async () => {
    const s = await scene()
    const repo = await repository(s.id)
    await links(s, 'src/refunds.ts')
    const files = ['src/refunds.ts']
    for (const extra of [{ branch: 'feature/x' }, { branch: null, tag: 'v1' }, { change: 'created' }, { change: 'deleted', after: null }, { again: true }]) expect(await merge(pushed(repo.id, files, extra as never))).toEqual([])
    expect(await merge(pushed(repo.id, files), false)).toEqual([])
    expect(await merge(pushed(Bun.randomUUIDv7(), files))).toEqual([])
    expect((await w.t.admin`select 1 from automation_chances where project_id = ${s.id}`).length).toBe(0)
  })

  test('a push is no reason to offer something to a project whose system was switched off', async () => {
    const s = await scene()
    const repo = await repository(s.id)
    await links(s, 'src/refunds.ts')
    const waits = pushed(repo.id, ['README.md'], { complete: false })
    expect(await merge(waits)).toEqual([s.id])
    const [job] = (await w.t.admin`select payload from jobs where kind = 'automations.chance' and payload->>'projectId' = ${s.id}`) as Array<{ payload: any }>
    const open = await switchOff(w.t.admin, A, s.id)
    expect(await merge(pushed(repo.id, ['src/refunds.ts']))).toEqual([])
    expect(await runChanceJob({ now: () => w.clock.now, pushedPaths: async () => ['src/refunds.ts'] } as never, w.t.db, A, job!.payload, new Date(w.clock.now))).toBe('none')
    expect(await w.t.admin`select 1 from automation_chances where project_id = ${s.id}`).toHaveLength(0)
    await open()
    expect(await merge(pushed(repo.id, ['src/refunds.ts']))).toEqual([s.id])
  })

  test('the host does not list every file: it is asked, and what its message listed counts while it cannot say', async () => {
    const s = await scene()
    const repo = await repository(s.id)
    await links(s, 'src/refunds.ts')
    const e = pushed(repo.id, ['README.md'], { complete: false })
    expect(await merge(e)).toEqual([s.id])
    const [job] = (await w.t.admin`select payload from jobs where kind = 'automations.chance' and payload->>'projectId' = ${s.id}`) as Array<{ payload: any }>
    expect(job!.payload).toEqual({ projectId: s.id, repositoryId: repo.id, deliveryId: e.deliveryId, before: SHA(1), commit: e.push!.after, atLeast: 0 })
    const now = new Date(w.clock.now)
    expect(await runChanceJob({ now: () => w.clock.now, pushedPaths: async () => null } as never, w.t.db, A, job!.payload, now)).toBe('none')
    expect(await runChanceJob({ now: () => w.clock.now, pushedPaths: async () => ['src/refunds.ts'] } as never, w.t.db, A, job!.payload, now)).toBe('written')
    // the worker was killed after it wrote, and does it again
    expect(await runChanceJob({ now: () => w.clock.now, pushedPaths: async () => ['src/refunds.ts'] } as never, w.t.db, A, job!.payload, now)).toBe('written')
    expect((await w.t.admin`select 1 from automation_chances where project_id = ${s.id}`).length).toBe(1)
  })

  test('a repository of two projects: each is asked for itself', async () => {
    await newDay()
    const [one, two] = [await scene(), await scene()]
    const repo = await repository(one.id, two.id)
    await links(one, 'src/refunds.ts')
    await links(two, 'src/refunds.ts')
    expect((await merge(pushed(repo.id, ['src/refunds.ts']))).sort()).toEqual([one.id, two.id].sort())
    expect(await seen(one.id)).toEqual(['compare:merge'])
    await newDay()
    expect(await seen(two.id)).toEqual(['compare:merge'])
    await press(one.id, 'compare', 'never')
    expect([await seen(one.id), await seen(two.id)]).toEqual([[], ['compare:merge']])
    expect((await merge(pushed(repo.id, ['src/refunds.ts']))).sort()).toEqual([one.id, two.id].sort())
    expect(await seen(one.id)).toEqual([])
  })

  test('a repository was connected and nobody was asked: an Owner or Admin is, an Editor is not', async () => {
    await newDay()
    const s = await scene()
    await repository(s.id)
    expect(await seen(s.id, P.owner)).toEqual(['compare:connected'])
    expect(await seen(s.id, P.editor)).toEqual([])
    expect((await read(s.id, P.owner)).offers[0]).toMatchObject({ cause: { kind: 'connected' }, first: { runs: 0, documents: 0, usd: 0 } })
  })

  test('nine hundred pages: it says how large the first check is, in time', async () => {
    await newDay()
    const s = await scene()
    const repo = await repository(s.id)
    await w.t.admin`
      with made as (
        insert into spec_documents (id, org_id, project_id, kind, design_scope, name, title, markdown, markdown_sha256, size_bytes, revision, position, created_at, updated_at)
        select gen_random_uuid(), ${A}, ${s.id}, case when g % 3 = 0 then 'system_design' else 'feature' end, case when g % 3 = 0 then 'module' end, 'page-' || g, 'Page ' || g, '# Page ' || g,
          encode(sha256(convert_to('# Page ' || g, 'UTF8')), 'hex'), 8, 1, case when g % 3 > 0 then 'a' || lpad(g::text, 6, '0') || 'v' end, now(), now() from generate_series(1, 900) g returning id)
      insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_path)
      select gen_random_uuid(), ${A}, ${s.id}, id, 0, 'code', 'src/shop.ts', 'src/shop.ts' from made`
    await w.t.admin`analyze spec_documents, spec_document_links`
    const t0 = performance.now()
    expect(await merge(pushed(repo.id, ['src/shop.ts']))).toEqual([s.id])
    const noted = performance.now() - t0
    const [offer] = (await read(s.id)).offers
    expect(offer!.cause).toMatchObject({ kind: 'merge', documents: 900 })
    // the first check reads the designs among them, and no more than it may
    expect(offer!.first.documents).toBe(RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS)
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      const t = performance.now()
      await read(s.id)
      times.push(performance.now() - t)
    }
    const p95 = times.sort((a, b) => a - b)[18]!
    console.log(`[swi-1] 900 pages: the push noted in ${noted.toFixed(0)} ms, the offers read in ${times[10]!.toFixed(0)} ms (median), ${p95.toFixed(0)} ms (p95); first check of ${offer!.first.documents} pages`)
    expect(p95).toBeLessThan(500)
  })
})

describe('one answer counts for the project', () => {
  test('Not now is quiet for two weeks for everybody, then it is there again; Never here is for ever', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 3)
    for (const who of [P.owner, P.admin, P.editor]) expect(await seen(s.id, who)).toEqual(['sort:feedback'])
    expect(parsed(await press(s.id, 'sort', 'not_now')).offers).toEqual([])
    /** So many milliseconds after the answer: what was said lies further back (a session would not last for so long). */
    const later = (ms: number) => w.t.admin`update automation_offers set quiet_until = quiet_until - (${ms} * interval '1 millisecond'), answered_at = answered_at - (${ms} * interval '1 millisecond') where project_id = ${s.id}`
    for (const who of [P.owner, P.admin, P.editor]) expect(await seen(s.id, who)).toEqual([])
    await later(OFFER_QUIET_DAYS * DAY - 1)
    for (const who of [P.owner, P.admin, P.editor]) expect(await seen(s.id, who)).toEqual([])
    await later(1)
    await newDay()
    expect((await read(s.id, P.admin)).offers).toMatchObject([{ offer: 'sort', number: 1 }])
    expect(parsed(await press(s.id, 'sort', 'never', 1, P.admin)).offers).toEqual([])
    for (const days of [1, 14, 100, 1000]) {
      await later(days * DAY)
      await newDay()
      await messages(s.id, 1, 100 + days)
      for (const who of [P.owner, P.editor]) expect(await seen(s.id, who)).toEqual([])
    }
    const said = (await w.t.admin`select details->>'offer' as offer, details->>'answer' as answer from audit_events where org_id = ${A} and action = 'specs.automation.offer_answered' and target_id = ${s.id} order by id`) as unknown[]
    expect(said).toEqual([{ offer: 'sort', answer: 'not_now' }, { offer: 'sort', answer: 'never' }])
    const activity = (await w.t.admin`select actor_user_id::text as by from spec_activity where project_id = ${s.id} and verb = 'specs.automation.offer_answered' order by id`) as Array<{ by: string }>
    expect(activity.map((a) => a.by)).toEqual([P.editor.userId, P.admin.userId])
  })

  test('two people press at the same moment: one counts, the other is told who was first', async () => {
    for (let round = 0; round < 5; round++) {
      await newDay()
      const s = await scene()
      await messages(s.id, 4)
      await seen(s.id, P.owner)
      await seen(s.id, P.editor)
      const both = await Promise.all([press(s.id, 'sort', 'yes', 0, P.editor), press(s.id, 'sort', 'never', 0, P.owner)])
      expect(both.map((a) => a.status).sort()).toEqual([200, 409])
      const lost = both.find((a) => a.status === 409)!
      const won = both[0].status === 200 ? { answer: 'yes', runs: 4 } : { answer: 'never', runs: 0 }
      expect(lost.body.error).toMatchObject({ code: 'conflict', details: { reason: 'offer_answered', answer: won.answer, by: expect.any(String), at: expect.any(String) } })
      expect((await runs(s.id)).length).toBe(won.runs)
    }
  })

  test('the same press twice, one after the other and at once, begins its work once', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 3)
    const key = crypto.randomUUID()
    const twice = await Promise.all([press(s.id, 'sort', 'yes', 0, P.editor, { 'idempotency-key': key }), press(s.id, 'sort', 'yes')])
    expect(twice.filter((a) => a.status === 200).length).toBe(1)
    const again = await press(s.id, 'sort', 'yes')
    expect(errorOf(again)).toEqual([409, 'conflict', 'offer_answered'])
    expect([(await runs(s.id)).length, (await automations(s.id)).length]).toEqual([3, 1])
  })

  test('somebody switched it on by hand a moment before: it is on once, and nothing begins twice', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 3)
    expect(await seen(s.id)).toEqual(['sort:feedback'])
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${s.id}/automation-lines/sort`, { on: true })).status).toBe(200)
    expect(await seen(s.id)).toEqual([])
    const late = await press(s.id, 'sort', 'yes')
    expect(late.status).toBe(200)
    expect([(await runs(s.id)).length, (await automations(s.id)).map((a) => a.runAs)]).toEqual([0, [P.owner.userId]])
    // off again: whoever switches it off knows it
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${s.id}/automation-lines/sort`, { on: false })).status).toBe(200)
    expect(await seen(s.id, P.owner)).toEqual([])
  })

  test('a message and a push that come in the moment of the press begin once, whichever is first', async () => {
    await newDay()
    const s = await scene()
    const env = { ...automationsEnvOf(w.deps), log: w.deps.logger }
    const sent = []
    for (const n of [1, 2, 3]) sent.push((await w.call(P.editor, 'POST', `${org()}/spec-projects/${s.id}/feedback`, { title: `Message ${n}`, body: 'The refund did not come.' })).body.item.id as string)
    expect(parsed(await press(s.id, 'sort', 'yes')).outcomes[0]!.runs).toHaveLength(3)
    const [a] = await automations(s.id)
    // the event of the last one is read only now, when the automation is on
    const [activity] = (await w.t.admin`select id::text as id from spec_activity where project_id = ${s.id} and verb = 'specs.feedback.created' and object_id = ${sent[2]!}`) as Array<{ id: string }>
    expect(await runEventJob(env, w.t.db, A, { automationId: a!.id, activityId: activity!.id })).toBe('gone')
    expect(await runs(s.id)).toHaveLength(3)

    const repo = await repository(s.id)
    await links(s, 'src/a.ts')
    const event = pushed(repo.id, ['src/a.ts'])
    await merge(event)
    expect(parsed(await press(s.id, 'compare', 'yes', 0, P.owner)).offers).toEqual([])
    const compare = (await automations(s.id)).find((x) => x.of !== 'triage-feedback')!
    const begun = (await runs(s.id)).length
    const push = event.push as { before: string; after: string }
    expect(await runPushJob(env, w.t.db, A, { automationId: compare.id, deliveryId: event.deliveryId, repositoryId: repo.id, commit: push.after, before: push.before, linked: true })).toBe('gone')
    expect(await runs(s.id)).toHaveLength(begun)
  })

  test('Try it once first: the same work as a test, nothing is switched on, and the offer stays', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 8)
    await seen(s.id)
    const tried = parsed(await press(s.id, 'sort', 'try'))
    expect(tried.offers.map((o) => o.offer)).toEqual(['sort'])
    expect((await automations(s.id)).map((a) => a.enabled)).toEqual([false])
    expect(await namesOf(s.id)).toEqual([LINES.sort.name])
    const first = await runs(s.id)
    expect(first.map((r) => [r.summary.feedback, r.test])).toEqual([['FB-6', true], ['FB-7', true], ['FB-8', true]])
    expect(tried.outcomes).toMatchObject([{ offer: 'sort', what: 'tried', runs: first.map((r) => ({ runId: r.id })) }])
    const on = parsed(await press(s.id, 'sort', 'yes'))
    expect(on.outcomes).toMatchObject([{ what: 'on' }])
    expect((await automations(s.id)).map((a) => a.enabled)).toEqual([true])
    expect((await runs(s.id)).filter((r) => !r.test).length).toBe(8)
  })

  test('there is nothing to try it with', async () => {
    const s = await scene()
    for (const offer of ['sort', 'design', 'compare']) expect(errorOf(await press(s.id, offer, 'try'))).toEqual([409, 'conflict', 'nothing_to_try'])
    expect(await automations(s.id)).toEqual([])
  })

  test('no budget is left: it stays on, and the page says why its first work did not start', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 3)
    await seen(s.id)
    // the hour of the organisation is full
    const own = await w.call(P.admin, 'POST', `${org()}/spec-projects/${s.id}/automations`, { name: 'Own', trigger: { type: 'schedule', cron: '0 6 * * 1', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Look.', tools: {} } })
    await w.t.admin`
      insert into automation_runs (id, org_id, automation_id, trigger_summary, chain_depth, effective_permissions, status, test, created_at, started_at, finished_at)
      select gen_random_uuid(), ${A}, ${own.body.automation.id}, '{"type":"manual"}'::jsonb, 0, '{}'::jsonb, 'succeeded', false, ${new Date(w.clock.now - 1000)}, ${new Date(w.clock.now - 1000)}, ${new Date(w.clock.now - 1000)} from generate_series(1, 400)`
    const after = parsed(await press(s.id, 'sort', 'yes'))
    expect(after.outcomes[0]!.runs.map((r) => [r.status, r.skippedReason])).toEqual(Array(3).fill(['skipped', 'org_hourly_limit']))
    expect((await automations(s.id)).find((a) => a.of === 'triage-feedback')).toMatchObject({ enabled: true })
    await w.t.admin`delete from automation_runs where automation_id = ${own.body.automation.id}`
  })
})

describe('one new offer a day', () => {
  test('all moments on one day: one, the others on the days after, and none goes before its answer', async () => {
    await newDay()
    const s = await scene()
    const repo = await repository(s.id)
    await links(s, 'src/refunds.ts')
    await messages(s.id, 3, 1, 3 * MINUTE)
    await changesRequirements(s, 2 * MINUTE)
    await merge(pushed(repo.id, ['src/refunds.ts']))
    const before = w.clock.now
    try {
      expect(await seen(s.id)).toEqual(['compare:merge'])
      expect(await seen(s.id)).toEqual(['compare:merge'])
      w.clock.now += DAY - 1
      expect(await seen(s.id)).toEqual(['compare:merge'])
      w.clock.now += 1
      expect(await seen(s.id)).toEqual(['compare:merge', 'design:requirement'])
      w.clock.now += DAY
      expect(await seen(s.id)).toEqual(['compare:merge', 'design:requirement', 'sort:feedback'])
      // another person has a day of their own
      expect(await seen(s.id, P.admin)).toHaveLength(1)
    } finally {
      w.clock.now = before
    }
  })

  test('two projects in ten tabs at once: one new offer', async () => {
    for (let round = 0; round < 3; round++) {
      await newDay()
      const [one, two] = [await scene(), await scene()]
      await messages(one.id, 3)
      await messages(two.id, 3)
      await changesRequirements(two)
      await Promise.all(Array.from({ length: 10 }, (_, i) => read(i % 2 === 0 ? one.id : two.id)))
      expect([...(await seen(one.id)), ...(await seen(two.id))]).toHaveLength(1)
    }
  })
})

describe('who, and when not', () => {
  test('only who may switch automations is asked; another organisation gets 404', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 3)
    await knows(s.id, P.commenter, P.viewer)
    for (const who of [P.commenter, P.viewer]) {
      expect(await read(s.id, who)).toEqual({ offers: [], outcomes: [] })
      for (const what of ['yes', 'not_now', 'never', 'try', 'close'] as const) expect(errorOf(await press(s.id, 'sort', what, 0, who)).slice(0, 2)).toEqual([403, 'forbidden'])
    }
    for (const who of [P.outsider, P.member]) {
      expect(errorOf(await w.call(who, 'GET', at(s.id))).slice(0, 2)).toEqual([404, 'not_found'])
      for (const what of ['yes', 'try', 'close'] as const) expect(errorOf(await press(s.id, 'sort', what, 0, who)).slice(0, 2)).toEqual([404, 'not_found'])
    }
    expect((await w.call(null, 'GET', at(s.id))).status).toBe(401)
    expect(await automations(s.id)).toEqual([])
    expect(await seen(s.id)).toEqual(['sort:feedback'])
  })

  test('what a person was shown is theirs: nobody else of the organisation reads it', async () => {
    const s = await scene()
    const rows = await w.t.db.withOrg(A, (tx) => tx.named('t.views')`select user_id from automation_offer_views where project_id = ${s.id}`, { userId: P.editor.userId })
    expect(rows).toEqual([{ user_id: P.editor.userId }])
  })

  test('paused by the organisation, without an AI, its switch off, archived: nothing is offered, and Yes says why', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 3)
    expect(await seen(s.id)).toEqual(['sort:feedback'])

    expect((await w.call(P.owner, 'POST', `${org()}/automations/pause`)).status).toBeLessThan(300)
    try {
      expect(await seen(s.id)).toEqual([])
      expect((await press(s.id, 'sort', 'yes')).status).toBe(409)
    } finally {
      expect((await w.call(P.owner, 'POST', `${org()}/automations/resume`)).status).toBeLessThan(300)
    }
    await setDefaultAiConnection(w, P.owner, A, null)
    try {
      expect(await seen(s.id)).toEqual([])
    } finally {
      await setDefaultAiConnection(w, P.owner, A, connection)
    }
    await without('specs.automations', async () => {
      expect(await seen(s.id)).toEqual([])
    })
    expect(await seen(s.id)).toEqual(['sort:feedback'])
    await w.t.admin`update spec_projects set archived_at = now() where id = ${s.id}`
    expect((await w.call(P.editor, 'GET', at(s.id))).status).toBe(404)
    expect((await press(s.id, 'sort', 'yes')).status).toBe(404)
    expect((await automations(s.id)).filter((a) => a.enabled)).toEqual([])
  })

  test('with specs.full_depth off nothing is offered or noted, and the presses are refused', async () => {
    await newDay()
    const s = await scene()
    await messages(s.id, 3)
    await without('specs.full_depth', async () => {
      expect(await read(s.id)).toEqual({ offers: [], outcomes: [] })
      for (const what of ['yes', 'try', 'close'] as const) expect(errorOf(await press(s.id, 'sort', what)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    })
    expect(await automations(s.id)).toEqual([])
  })

  test('a line that is switched on by hand makes an automation of its name; with specs.full_depth off it keeps the name of the recommended one', async () => {
    const s = await scene()
    const turnOn = async (line: string) => expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${s.id}/automation-lines/${line}`, { on: true })).status).toBe(200)
    await turnOn('sort')
    await without('specs.full_depth', () => turnOn('design'))
    expect(await namesOf(s.id)).toEqual([LINES.sort.name, entryOf(RECOMMENDED_AUTOMATIONS, LINES.design.entryId)!.name])
  })

  test('wrong input stores nothing', async () => {
    const s = await scene()
    const post = (path: string, body: unknown) => w.call(P.editor, 'POST', at(s.id, path), body)
    for (const [path, body] of [
      ['/sort', undefined], ['/sort', {}], ['/sort', { number: 0 }], ['/sort', { number: 0, answer: 'maybe' }], ['/sort', { number: '0', answer: 'yes' }], ['/sort', { number: -1, answer: 'yes' }],
      ['/sort', { number: 0, answer: 'yes', more: 1 }], ['/sort/try', {}], ['/weekly', { number: 0, answer: 'yes' }], ['/sort', { number: 0, answer: 'yes'.repeat(100_000) }],
    ] as const) {
      const a = await post(path, body)
      expect([path, a.status >= 400 && a.status < 500 && a.status !== 409]).toEqual([path, true])
    }
    expect(errorOf(await press(s.id, 'sort', 'yes', 7))).toEqual([409, 'conflict', 'offer_answered'])
    expect([await automations(s.id), (await w.t.admin`select 1 from automation_offers where project_id = ${s.id}`).length]).toEqual([[], 0])
  })
})

describe('the page Automations', () => {
  const lineOf = async (s: Scene, id: string) => (await w.call(P.editor, 'GET', `${org()}/spec-projects/${s.id}/automations/overview`)).body.lines.find((l: any) => l.id === id)

  test('says what a line costs in a month, and what it would have done since the first', async () => {
    const s = await scene()
    const month = new Date(w.clock.now)
    const sinceFirst = w.clock.now - Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1)
    await messages(s.id, 6)
    await messages(s.id, 4, 20, sinceFirst + DAY)
    expect((await lineOf(s, 'sort')).month).toMatchObject({ cost: { basis: expect.any(String), mostUsd: 20 }, would: { runs: 6, usd: null } })
    for (const id of ['decide', 'build', 'weekly']) expect((await lineOf(s, id)).month).toBeUndefined()
    await press(s.id, 'sort', 'yes')
    expect((await lineOf(s, 'sort')).month.would).toBeNull()
    await without('specs.full_depth', async () => {
      expect((await lineOf(s, 'sort')).month).toBeUndefined()
    })
  })

  test('three runs of its own say what the next ones cost', async () => {
    const s = await scene()
    await messages(s.id, 20, 1, 14 * DAY)
    await messages(s.id, 8, 30, DAY)
    await press(s.id, 'sort', 'yes')
    await w.t.admin`update automation_runs set status = 'succeeded', cost_usd = 0.02, started_at = created_at, finished_at = created_at where automation_id in (select id from automations where project_id = ${s.id})`
    const { cost } = (await lineOf(s, 'sort')).month
    // 28 messages in fourteen days: sixty in thirty
    expect(cost).toEqual({ each: 0.02, runs: 60, usd: 1.2, basis: 'pace', mostUsd: 20, withoutPrice: false })
  })
})

describe('the other places of the same question', () => {
  const drift = async (s: Scene, who = P.owner) => (await w.call(who, 'GET', `${org()}/spec-projects/${s.id}/code-drift-offer`)).body.offer
  const checks = async (s: Scene, who = P.owner) => (await w.call(who, 'GET', `${org()}/spec-projects/${s.id}/differences/checks`)).body.offer

  test('the page Designs and the settings of a repository ask it only where it is this person\'s offer', async () => {
    await newDay()
    const s = await scene()
    await repository(s.id)
    await links(s, 'src/refunds.ts')
    // today's offer was another one
    await w.t.admin`update automation_offer_views set offered_at = ${new Date(w.clock.now)} where org_id = ${A} and user_id = ${P.owner.userId} and project_id = ${s.id}`
    expect([await drift(s), (await checks(s))?.isNew]).toEqual([null, false])
    await newDay()
    expect((await checks(s))?.isNew).toBe(true)
    await without('specs.full_depth', async () => {
      expect((await checks(s))?.isNew).toBe(true)
    })
  })

  test('its answer holds there too, and theirs here', async () => {
    await newDay()
    const s = await scene()
    await repository(s.id)
    await links(s, 'src/refunds.ts')
    expect(await seen(s.id, P.owner)).toEqual(['compare:connected'])
    parsed(await press(s.id, 'compare', 'never', 0, P.owner))
    await newDay()
    expect([await drift(s), (await checks(s))?.isNew ?? false, await seen(s.id, P.owner)]).toEqual([null, false, []])

    const other = await scene()
    const repo = await repository(other.id)
    await links(other, 'src/refunds.ts')
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${other.id}/differences/checks/not-now`)).status).toBeLessThan(300)
    await merge(pushed(repo.id, ['src/refunds.ts']))
    await newDay()
    expect(await seen(other.id, P.owner)).toEqual([])
  })

  test('Not now under a repository is quiet for two weeks here, and then both ask again, with the number of the offer', async () => {
    await newDay()
    const s = await scene()
    await repository(s.id)
    await links(s, 'src/refunds.ts')
    expect(await checks(s)).toMatchObject({ isNew: true, number: 0 })
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${s.id}/differences/checks/not-now`)).status).toBeLessThan(300)
    await newDay()
    expect([await seen(s.id, P.owner), await checks(s)]).toMatchObject([[], { isNew: false, number: 1 }])
    await w.t.admin`update automation_offers set quiet_until = ${new Date(w.clock.now)} where project_id = ${s.id}`
    expect([await seen(s.id, P.owner), await checks(s)]).toMatchObject([['compare:connected'], { isNew: true, number: 1 }])
    expect(parsed(await press(s.id, 'compare', 'never', 1, P.owner)).offers).toEqual([])
    expect(await checks(s)).toMatchObject({ isNew: false, number: 2 })
    // a second press there changes nothing of what was said for good
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${s.id}/differences/checks/not-now`)).status).toBeLessThan(300)
    expect(((await w.t.admin`select answer from automation_offers where project_id = ${s.id}`) as Array<{ answer: string }>)[0]!.answer).toBe('never')
  })
})

describe('what is noted goes', () => {
  test('after 90 days, and with the project', async () => {
    const s = await scene()
    const repo = await repository(s.id)
    await links(s, 'src/refunds.ts')
    await merge(pushed(repo.id, ['src/refunds.ts']))
    await merge(pushed(repo.id, ['src/refunds.ts']))
    await w.t.admin`update automation_chances set at = ${new Date(w.clock.now - 91 * DAY)} where ref = (select min(ref) from automation_chances where project_id = ${s.id})`
    expect(await sweepChances(w.t.db, w.clock.now)).toBeGreaterThanOrEqual(1)
    expect((await w.t.admin`select 1 from automation_chances where project_id = ${s.id}`).length).toBe(1)
    await w.t.admin`delete from spec_projects where id = ${s.id}`.catch(() => undefined)
  })
})
