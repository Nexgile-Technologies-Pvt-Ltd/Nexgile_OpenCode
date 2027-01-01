/**
 * DFT-6 on PostgreSQL, through the routes: the offer to be told of differences. When it is there and for whom, that it comes once for each
 * repository and that **Not now** is kept, what each answer switches on, and what the checks cost, from the project's own merged pull
 * requests on the fake GitHub and from what the checks cost so far. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CODE_DRIFT_OFFER_HIDDEN_DAYS, DifferenceChecks, DifferenceChecksCost, DifferenceOverview } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createProject } from '../../specs/store.ts'
import type { MergeHosts } from '../../feedback/alarms/merges.ts'
import { keptHosts, mergedInWindow } from '../differences/checks.ts'
import { A, actor, app, deps, failure, gh, git, GITHUB, headOf, nextTest, off, org, P, path, repo, scene, sctx, startWorld, stopWorld, w, type Host, type Scene } from './differences-world.ts'

setDefaultTimeout(60_000)

// with specs.full_depth the offer comes at its own moment (SWI-1): automations/offers/__tests__/offers.integration.ts says when
beforeAll(() => startWorld('dfo', { closed: ['specs.full_depth'] }), 120_000)
afterAll(stopWorld, 60_000)
beforeEach(nextTest)

const DAY = 86_400_000
type Checks = z.infer<typeof DifferenceChecks>
const checks = async (s: Pick<Scene, 'projectId'>, who: Person = P.owner): Promise<Checks> => {
  const res = await app.call(who, 'GET', path(s as Scene, '/checks'))
  expect(failure(res)).toEqual([200])
  return DifferenceChecks.parse(res.body)
}
const answer = (s: Scene, body: unknown, who: Person = P.owner) => app.call(who, 'POST', path(s, '/checks'), body)
const notNow = (s: Scene, who: Person = P.owner) => app.call(who, 'POST', path(s, '/checks/not-now'))
const cost = async (s: Scene, who: Person = P.owner) => {
  const res = await app.call(who, 'GET', path(s, '/checks/cost'))
  expect(failure(res)).toEqual([200])
  return DifferenceChecksCost.parse(res.body)
}
const connect = async (s: Scene, host: Host) => expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: git[host] })).status).toBe(201)
const automations = async (s: Scene) => (await w.t.admin`select id, enabled, recommended_id as "of", triggers, run_as_user_id::text as "runAs" from automations where project_id = ${s.projectId} order by created_at`) as Array<{ id: string; enabled: boolean; of: string; triggers: Array<{ repositoryId: string }>; runAs: string }>
const setting = async (s: Scene) => ((await w.t.admin`select drift_checks as checks, drift_settings_updated_by::text as by from spec_projects where id = ${s.projectId}`) as Array<{ checks: string; by: string | null }>)[0]!
/** The design links these files of the repository. */
const links = async (s: Scene, documentId: string, ...paths: string[]) => {
  for (const [i, target] of paths.entries())
    await w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_path) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${documentId}, ${i}, 'code', ${target}, ${target})`
}
/** An app of which these switches are off, as the one of every full depth is here. */
async function without(...keys: string[]) {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([...keys, 'specs.full_depth'].map((k) => [k, { enabled: false }]))), logger: w.deps.logger })
  await flags.start()
  return w.app({ deps: { gitTokens: deps.gitTokens, flags } as never })
}

describe('the offer', () => {
  test('is there while a check is off and the project has code and documents; only an Owner or Admin answers it', async () => {
    const none = await scene({ repository: false })
    expect(await checks(none)).toEqual({ hasCode: false, pullRequests: false, merges: false, offer: null, mayAnswer: true, people: [] })

    const s = await scene()
    expect(await checks(s)).toEqual({ hasCode: true, pullRequests: true, merges: false, offer: { repositories: [GITHUB], isNew: true }, mayAnswer: true, people: [] })
    for (const who of [P.editor, P.commenter, P.viewer]) {
      expect(await checks(s, who)).toMatchObject({ offer: { isNew: true }, mayAnswer: false, people: [expect.any(String)] })
      for (const res of [await answer(s, { pullRequests: true, merges: true }, who), await notNow(s, who), await app.call(who, 'GET', path(s, '/checks/cost'))]) expect(failure(res)).toEqual([403, 'forbidden'])
    }
    expect((await checks(s)).offer).toMatchObject({ isNew: true })
    for (const res of [await app.call(P.outsider, 'GET', path(s, '/checks')), await answer(s, { pullRequests: true, merges: true }, P.outsider), await notNow(s, P.outsider), await app.call(P.outsider, 'GET', path(s, '/checks/cost'))]) expect(failure(res)).toEqual([404, 'not_found'])
    for (const res of [await off.call(P.owner, 'GET', path(s, '/checks')), await off.call(P.owner, 'POST', path(s, '/checks'), { pullRequests: true, merges: true }), await off.call(P.owner, 'POST', path(s, '/checks/not-now'))]) expect(res.status).toBe(403)
    expect(await automations(s)).toEqual([])
  })

  test('a project without documents is not asked, until it has some', async () => {
    const project = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, actor(), { name: 'Empty', key: 'DFTE', description: '', visibility: 'private' }), { userId: P.owner.userId })
    const s = { projectId: project.id } as Scene
    await connect(s, 'github')
    expect(await checks(s)).toMatchObject({ hasCode: true, merges: false, offer: null })
    const made = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Baskets', type: 'feature', description: 'Baskets of the shop' })
    expect(failure(made)).toEqual([201])
    expect((await checks(s)).offer).toEqual({ repositories: [GITHUB], isNew: true })
  })

  test('not while its switches or the organisation keep the check from running', async () => {
    const s = await scene()
    for (const [key, expected] of [
      ['specs.code_drift', { pullRequests: true, merges: false, offer: null }],
      ['specs.code_drift_offer', { pullRequests: true, merges: false, offer: null }],
      ['specs.drift_checks', { pullRequests: false, merges: false, offer: { repositories: [GITHUB], isNew: true } }],
    ] as const) {
      const res = await (await without(key)).call(P.owner, 'GET', path(s, '/checks'))
      expect([key, res.body]).toMatchObject([key, expected])
    }
    const refused = await (await without('specs.drift_checks')).call(P.owner, 'POST', path(s, '/checks'), { pullRequests: true, merges: false })
    expect(failure(refused)).toEqual([403, 'feature_disabled'])
    expect((await app.call(P.owner, 'POST', `${org()}/automations/pause`)).status).toBeLessThan(300)
    try {
      expect(await checks(s)).toMatchObject({ merges: false, offer: null })
      expect(failure(await answer(s, { pullRequests: true, merges: true }))).toEqual([409, 'conflict', 'org_paused'])
    } finally {
      expect((await app.call(P.owner, 'POST', `${org()}/automations/resume`)).status).toBeLessThan(300)
    }
    expect([await automations(s), (await checks(s)).offer]).toEqual([[], { repositories: [GITHUB], isNew: true }])
  })
})

describe('an answer', () => {
  test('Yes switches both on, in one go; twice and two people at once is once', async () => {
    const s = await scene()
    await links(s, s.design, s.file)
    await w.t.admin`update spec_projects set drift_checks = 'off' where id = ${s.projectId}`
    expect(await checks(s)).toMatchObject({ pullRequests: false, merges: false, offer: { isNew: true } })
    const all = await Promise.all([answer(s, { pullRequests: true, merges: true }), answer(s, { pullRequests: true, merges: true }), answer(s, { pullRequests: true, merges: true }, P.admin)])
    expect(all.map((r) => [r.status, r.body])).toEqual(Array(3).fill([200, { hasCode: true, pullRequests: true, merges: true, offer: null, mayAnswer: true, people: [] }]))
    const own = await automations(s)
    expect(own.map((a) => [a.of, a.enabled, a.triggers.map((t) => t.repositoryId)])).toEqual([['detect-code-drift', true, [git.github]]])
    // whoever switched the check of pull requests on answers for it
    expect(await setting(s)).toEqual({ checks: 'linked_prs', by: expect.any(String) })
    const [events] = (await w.t.admin`select count(*)::int as n from audit_events where org_id = ${A} and action = 'specs.drift.settings_changed' and details ->> 'project_id' = ${s.projectId}`) as Array<{ n: number }>
    // the first check reads the design that links the code, once
    const runs = (await w.t.admin`select trigger_summary->>'type' as type, (trigger_summary->>'documents')::int as documents from automation_runs where automation_id = ${own[0]!.id}`) as unknown[]
    expect([events!.n, runs]).toEqual([1, [{ type: 'first_run', documents: 1 }]])
  })

  test('each check by itself: only what was ticked is switched on', async () => {
    const s = await scene()
    await w.t.admin`update spec_projects set drift_checks = 'off' where id = ${s.projectId}`
    // after a merge only: the check of pull requests stays off, and is offered from the list
    expect((await answer(s, { pullRequests: false, merges: true })).body).toMatchObject({ pullRequests: false, merges: true, offer: { repositories: [GITHUB], isNew: false } })
    expect([(await setting(s)).checks, (await automations(s)).length]).toEqual(['off', 1])
    const other = await scene()
    await w.t.admin`update spec_projects set drift_checks = 'off' where id = ${other.projectId}`
    expect((await answer(other, { pullRequests: true, merges: false })).body).toMatchObject({ pullRequests: true, merges: false, offer: { repositories: [GITHUB], isNew: false } })
    expect([(await setting(other)).checks, await automations(other)]).toEqual(['linked_prs', []])
  })

  test('a repository that no document links yet is checked from now on, with nothing to read first', async () => {
    const s = await scene()
    expect((await answer(s, { pullRequests: false, merges: true })).body).toMatchObject({ merges: true, offer: null })
    const [a] = await automations(s)
    expect([a!.enabled, await w.t.admin`select id from automation_runs where automation_id = ${a!.id}`]).toEqual([true, []])
    // one that somebody turned off is turned on again, not made a second time
    expect((await app.call(P.owner, 'POST', `${org()}/automations/${a!.id}/disable`)).status).toBeLessThan(300)
    expect(await checks(s)).toMatchObject({ merges: false, offer: { repositories: [GITHUB], isNew: false } })
    expect((await answer(s, { pullRequests: false, merges: true })).body).toMatchObject({ merges: true })
    expect((await automations(s)).map((x) => [x.id, x.enabled])).toEqual([[a!.id, true]])
  })

  test('comes once for each repository: another one that is connected later is asked about, the first one is not', async () => {
    const s = await scene()
    expect((await answer(s, { pullRequests: true, merges: true })).body.offer).toBeNull()
    await connect(s, 'gitlab')
    expect((await checks(s)).offer).toEqual({ repositories: ['acme/platform/shop'], isNew: true })
    // "only on pull requests": the offer does not come again by itself, and stays where somebody looks for it
    expect((await answer(s, { pullRequests: true, merges: false })).body).toMatchObject({ pullRequests: true, merges: false, offer: { repositories: ['acme/platform/shop'], isNew: false } })
    expect(await automations(s)).toHaveLength(1)
    // nor does the line of the design page ask for it
    await links(s, s.design, s.file)
    expect((await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/code-drift-offer`)).body.offer).toBeNull()
  })

  test('Not now is kept for the project, also for a repository that is connected later', async () => {
    const s = await scene()
    await links(s, s.design, s.file)
    const all = await Promise.all([notNow(s), notNow(s, P.admin)])
    expect(all.map((r) => [r.status, r.body.offer])).toEqual([[200, { repositories: [GITHUB], isNew: false }], [200, { repositories: [GITHUB], isNew: false }]])
    expect(((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${A} and action = 'specs.code_drift_offer.hidden' and target_id = ${s.projectId}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    await connect(s, 'gitlab')
    expect((await checks(s, P.admin)).offer).toEqual({ repositories: [GITHUB, 'acme/platform/shop'], isNew: false })
    expect((await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/code-drift-offer`)).body.offer).toBeNull()
    // much later it asks about the one that nobody was asked about, and never again about the first
    await w.t.admin`update spec_projects set code_drift_offer_hidden_at = ${new Date(w.clock.now - (CODE_DRIFT_OFFER_HIDDEN_DAYS + 1) * DAY)} where id = ${s.projectId}`
    expect((await checks(s)).offer).toMatchObject({ isNew: true })
    await w.t.admin`update spec_project_repositories set checks_asked_at = now() where project_id = ${s.projectId}`
    expect((await checks(s)).offer).toMatchObject({ isNew: false })
    // who looks for it can still say yes
    expect((await answer(s, { pullRequests: true, merges: true })).body).toMatchObject({ merges: true, offer: null })
  })

  test('nothing ticked, or something else, is refused and changes nothing', async () => {
    const s = await scene()
    for (const body of [{}, { pullRequests: false, merges: false }, { pullRequests: 'yes', merges: true }, { pullRequests: true, merges: true, more: 1 }]) expect(failure(await answer(s, body))).toEqual([400, 'validation_failed'])
    expect([await automations(s), (await checks(s)).offer!.isNew]).toEqual([[], true])
  })
})

describe('what it costs', () => {
  let branches = 0
  /** Until the hosts are asked again: what they said is kept for ten minutes. */
  const later = () => {
    w.clock.now += 601_000
  }
  beforeEach(later)
  /** A pull request that changed these files and was merged so many days ago. */
  const merged = (s: Scene, days: number, ...files: string[]) => {
    const branch = `dfo-${++branches}`
    repo.github.write(branch, Object.fromEntries(files.map((f) => [f, `// ${branch}\n`])), { parent: headOf('github')!, message: branch })
    const pull = gh.state.createPull(GITHUB, { title: `Change ${branch}`, head: branch, base: 'main', author: 'mia-member' })
    gh.state.mergePull(pull, {})
    const at = new Date(w.clock.now - days * DAY).toISOString()
    Object.assign(pull, { mergedAt: at, closedAt: at, updatedAt: at })
    return pull.number
  }
  const ran = (automationId: string, usd: number | null, days: number, skipped = false) => {
    const at = new Date(w.clock.now - days * DAY)
    return w.t.admin`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, skipped_reason, cost_usd, created_at, started_at, finished_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${automationId}, ${{ type: 'code_push', repositoryId: git.github }}::jsonb, '{"agentTools":{}}'::jsonb, ${skipped ? 'skipped' : 'succeeded'}, ${skipped ? 'no_linked_documents' : null}, ${usd}, ${at}, ${at}, ${at})`
  }

  test('is not known while nothing was merged, no document links code, or the host does not answer', async () => {
    const s = await scene()
    await links(s, s.design, s.file)
    const unknown = { weeks: 4, merged: 0, pullRequests: { usd: null, perMonth: 0 }, merges: { usd: null, perMonth: 0 }, basis: null }
    expect(await cost(s)).toEqual({ ...unknown, first: { documents: 1, usd: 0.05 } })

    // merged, and long ago
    const other = await scene()
    merged(other, 29, other.file)
    merged(other, 2, `${other.dir}/readme.txt`)
    later()
    expect(await cost(other)).toEqual({ ...unknown, merged: 1, merges: { usd: null, perMonth: 1 }, pullRequests: { usd: 0, perMonth: 0 }, first: null })

    // the host is down: nothing is known, and the page still answers
    const down = await scene()
    await links(down, down.design, down.file)
    later()
    gh.fault({ path: /graphql/, status: 503 })
    expect(await cost(down)).toEqual({ ...unknown, first: { documents: 1, usd: 0.05 } })
    // that is not kept: it is there again, and answers at once
    gh.clearFaults()
    expect(await cost(down)).toMatchObject({ merged: 1 })
  })

  test('from the project\'s own merged pull requests, and from what its checks cost once they ran', async () => {
    const s = await scene()
    await links(s, s.design, s.file, `${s.dir}/keep.ts`)
    await links(s, s.requirements, `${s.dir}/keep.ts`)
    // ten in four weeks: five change what two documents link, three what one links, two what none links
    for (let i = 0; i < 10; i++) merged(s, 1 + i * 2, i < 5 ? `${s.dir}/keep.ts` : i < 8 ? s.file : `${s.dir}/other-${i}.ts`)
    const shown = await cost(s)
    expect(shown).toMatchObject({ weeks: 4, basis: 'estimate', first: { documents: 1, usd: 0.05 } })
    // the merges of the test before are there too: they touch nothing that this project links
    const own = 0.05 * (5 * 2 + 3)
    expect(shown.merged).toBeGreaterThanOrEqual(10)
    expect(shown.merges.usd!).toBeCloseTo((own / 10) * shown.merged, 1)

    // ten runs later: what they really cost, one more and one less than thought, and two pushes that cost nothing
    expect((await answer(s, { pullRequests: true, merges: true })).status).toBe(200)
    const [a] = await automations(s)
    const real = [0.13, 0.08, 0.11, 0.07, 0.12, 0.04, 0.06, 0.05, null, null]
    for (const [i, usd] of real.entries()) await ran(a!.id, usd, 1 + i * 2, usd === null)
    const spent = real.reduce<number>((sum, usd) => sum + (usd ?? 0), 0)
    // what was shown before, for as many merges, is near what these runs cost
    const forTen = (shown.merges.usd! / shown.merged) * 10
    expect(Math.abs(forTen - spent) / spent).toBeLessThan(0.5)
    later()
    const now = await cost(s)
    expect(now.basis).toBe('runs')
    expect(now.merges.usd!).toBeCloseTo((spent / 10) * now.merged, 1)
    expect(Math.abs((now.merges.usd! / now.merged) * 10 - spent) / spent).toBeLessThan(0.5)
    expect(now.pullRequests).toEqual({ usd: 0, perMonth: 0 })
  })

  test('is not made up for a model that nobody entered a price for: neither a month, nor the first look, nor the changes of a design', async () => {
    const s = await scene()
    await links(s, s.design, s.file)
    for (let i = 0; i < 3; i++) merged(s, 1 + i, s.file)
    later()
    const perDesign = async () => DifferenceOverview.parse((await app.call(P.owner, 'GET', path(s, '/overview'))).body).costPerDesignUsd
    expect(await cost(s)).toMatchObject({ basis: 'estimate', first: { documents: 1 } })
    expect(await perDesign()).toBeGreaterThan(0)
    const [was] = (await w.t.admin`select p.default_connection_slug as slug from org_ai_policies p where p.org_id = ${A}`) as Array<{ slug: string | null }>
    const slug = `own-${crypto.randomUUID().slice(-6)}`
    await w.t.admin`
      insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, base_url, models, default_model, key_ciphertext, key_last4)
      values (${crypto.randomUUID()}, ${A}, ${slug}, 'Our own server', 'pi_compat', 'custom', 'https://models.shop.test/v1', '["ours"]'::jsonb, 'ours', ${Buffer.from('x')}, 'abcd')`
    try {
      await w.t.admin`insert into org_ai_policies (org_id, default_connection_slug) values (${A}, ${slug}) on conflict (org_id) do update set default_connection_slug = excluded.default_connection_slug`
      later()
      expect(await cost(s)).toMatchObject({ basis: null, merges: { usd: null }, pullRequests: { usd: null }, first: null, withoutPrice: true })
      expect(await perDesign()).toBe(0)
    } finally {
      await w.t.admin`update org_ai_policies set default_connection_slug = ${was?.slug ?? null} where org_id = ${A}`
      await w.t.admin`delete from org_ai_connections where org_id = ${A} and slug = ${slug}`
    }
  })

  test('the check of pull requests costs for those that name a work item', async () => {
    const s = await scene()
    await links(s, s.design, s.file)
    await links(s, s.requirements, s.file)
    const named = [merged(s, 1, s.file), merged(s, 2, s.file), merged(s, 3, s.file)]
    const item = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/work-items`, { type: 'bug', title: 'A smaller table' })
    expect(failure(item)).toEqual([201])
    const link = (number: number, days: number, state = 'merged') => w.t.admin`insert into work_item_links (id, org_id, project_id, item_id, kind, origin, ref) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${item.body.id}, 'pull_request', 'mention',
      ${{ provider: 'github', repo: 'Octo-Org/Shop', number, state, title: 'Smaller', ...(state === 'merged' ? { mergedAt: new Date(w.clock.now - days * DAY).toISOString() } : {}) }}::jsonb)`
    await link(named[0]!, 1)
    await link(named[1]!, 2)
    // not merged, and merged long ago
    await link(901, 0, 'open')
    await link(902, 40)
    const before = await cost(s)
    expect(before.pullRequests.perMonth).toBe(2)
    // the ten newest merged ones are read, and one that no document is linked to has the documents of its work item to read
    expect(before.pullRequests.usd!).toBeGreaterThanOrEqual(2 * 0.05)
    expect(before.pullRequests.usd!).toBeLessThanOrEqual(2 * 0.1)

    // three were checked, one of them twice
    for (const [number, usd] of [[801, 0.2], [802, 0.1], [803, 0.1], [803, 0.2]] as const) {
      const [job] = (await w.t.admin`insert into agent_jobs (id, org_id, project_id, kind, status, base_versions, source, max_cost_usd, cost_usd, created_at, finished_at) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, 'drift_check', 'succeeded', '[]'::jsonb, 'person', 1, ${usd}, now(), now()) returning id`) as Array<{ id: string }>
      await w.t.admin`insert into drift_checks (id, org_id, project_id, repository_id, pr_number, head_sha, base_ref, status, repository_private, delivery_id, job_id, completed_at) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${git.github}, ${number}, ${crypto.randomUUID().replaceAll('-', '').padEnd(40, '0')}, 'main', 'completed', true, 'dft-6', ${job!.id}, now())`
    }
    expect((await cost(s)).pullRequests).toEqual({ usd: 0.4, perMonth: 2 })
  })

  test('the hosts are asked once in ten minutes; a document that gets its first link counts at once', async () => {
    const s = await scene()
    merged(s, 1, s.file)
    const first = await Promise.all([cost(s), cost(s, P.admin)])
    expect(first[0]).toEqual(first[1]!)
    expect(first[0]!.first).toBeNull()
    merged(s, 1, s.file)
    expect(await cost(s)).toEqual(first[0]!)
    // the offer is there before the design links any code: once it does, what it says is of now
    await links(s, s.design, s.file)
    const linked = await cost(s)
    expect(linked).toMatchObject({ merged: first[0]!.merged, basis: 'estimate', first: { documents: 1, usd: 0.05 } })
    expect(linked.merges.usd!).toBeGreaterThan(0)
    later()
    expect((await cost(s)).merged).toBe(first[0]!.merged + 1)
  })

  test('a host that may not be read, or fails, is asked again the next time; what it said is kept for its ten minutes', async () => {
    let at = Date.UTC(2026, 11, 28)
    const asked: string[] = []
    const say: Array<string[] | null | Error> = [null, new Error('down'), ['a.ts'], ['b.ts'], ['c.ts']]
    const files: MergeHosts['files'] = async (orgId, r, number) => {
      asked.push(`${orgId} ${r.id} ${number}`)
      const said = say.shift()!
      if (said instanceof Error) throw said
      return said
    }
    const hosts = keptHosts({ isOn: () => true, merged: async () => null, files }, () => at)
    const of = { id: 'r1', installationId: 1, fullName: GITHUB, provider: 'github' } as unknown as Parameters<MergeHosts['files']>[1]
    expect(await hosts.files('o1', of, 7)).toBeNull()
    await expect(hosts.files('o1', of, 7)).rejects.toThrow('down')
    expect([await hosts.files('o1', of, 7), await hosts.files('o1', of, 7), asked.length]).toEqual([['a.ts'], ['a.ts'], 3])
    // another organisation is another question, whatever the repository is called
    expect(await hosts.files('o2', of, 7)).toEqual(['b.ts'])
    at += 600_000
    expect([await hosts.files('o1', of, 7), asked.at(-1)]).toEqual([['c.ts'], 'o1 r1 7'])
  })

  test('with more merges than a host lists, as many as there would be at the same pace', () => {
    const now = Date.UTC(2026, 11, 28)
    const each = (n: number, hours: number) => Array.from({ length: n }, (_, i) => ({ mergedAt: now - i * hours * 3_600_000 }))
    expect(mergedInWindow(each(12, 24), 50, now)).toBe(12)
    // 50 in 49 half days
    expect(mergedInWindow(each(50, 12), 50, now)).toBe(57)
    expect(mergedInWindow(each(25, 1), 25, now)).toBe(700)
    expect(mergedInWindow([], 50, now)).toBe(0)
  })
})
