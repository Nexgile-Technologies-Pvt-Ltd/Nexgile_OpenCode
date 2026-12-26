/**
 * CAG-2 on PostgreSQL: the skills Nexgile ships in each new organisation's Skills Library (seed.ts).
 *
 * Covers: creating an organisation (`POST /api/v1/orgs`) and a personal space (`POST /api/v1/me/personal-space`)
 * enqueues one `skills.seed_builtin` job each, in the creation's transaction (dedupe key per organisation), and a
 * refused creation (a slug taken) enqueues none; the job publishes `nexgile-work-item` version 1, approved, For
 * everyone, from `{ kind: 'nexgile', source: 'global' }` with no person, with a clean scan, the tar the folder packs to,
 * one audit row with the system actor, and a `skills.library_changed` job; the Owner reads it through the library's
 * routes, an Editor installs nothing to have it (`mine` lists it), and the bundle is the folder's files; running the
 * job again writes nothing; a deprecated seed stays deprecated; a skill of that name published first is kept as it is;
 * with `specs.skills_library` off the job publishes nothing; an organisation deleted before the job ran gets nothing.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { LIBRARY_BUNDLE_CONTENT_TYPE, LibrarySkillDetail, LibrarySkillList } from '@nexgile/platform-client'
import { packLibraryBundle, readLibraryBundle, sha256Hex } from '@nexgile/shared/skills/library-bundle'
import { WORK_ITEM_SKILL_NAME, workItemSkillDescription, workItemSkillFiles } from '@nexgile/spec-model/skills/coding-agent/work-item-skill'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { checkBundle } from '../bundle.ts'
import { LIBRARY_CHANGED_JOB } from '../jobs.ts'
import { builtinSkillTar, BUILTIN_LIBRARY_SKILLS, registerBuiltinSeedHook, registerSeedBuiltinJob, SEED_BUILTIN_JOB, seedBuiltinSkills, type SeedDeps } from '../seed.ts'

setDefaultTimeout(60_000)

const run = Date.now().toString(36)
const enc = new TextEncoder()
let w: OrgsWorld
let api: WorldApp
let queue: JobQueue
let removeHook = () => {}
const registry = new JobRegistry()
let slugs = 0
const newSlug = () => `cag2-${run}-${++slugs}`

const deps = (): SeedDeps => ({
  library: (log) => ({
    db: w.t.db,
    objects: w.deps.objects,
    audit: w.deps.auditSink,
    notifier: api.deps.notifier,
    metrics: { publish: api.deps.metrics.skillsLibraryPublish, bundleBytes: api.deps.metrics.skillsLibraryBundleBytes },
    log,
  }),
  enabled: (orgId) => api.deps.flags.isEnabled('specs.skills_library', { orgId }),
})

beforeAll(async () => {
  w = await orgsWorld()
  api = w.app({ deps: { objects: w.deps.objects } })
  queue = createJobQueue(w.t.db)
  removeHook = registerBuiltinSeedHook()
  registerSeedBuiltinJob(registry, deps)
}, 120_000)

afterAll(async () => {
  removeHook()
  await w?.close()
}, 60_000)

const seedJobs = async (orgId: string) =>
  (await w.t.admin`select kind, org_id, dedupe_key, payload, status from jobs where kind = ${SEED_BUILTIN_JOB} and org_id = ${orgId}`) as Array<{ kind: string; org_id: string; dedupe_key: string; payload: Record<string, unknown>; status: string }>

/** Claims this organisation's due seed job and runs it as the worker does. */
async function runSeed(orgId: string): Promise<number> {
  const def = registry.get(SEED_BUILTIN_JOB)!
  let ran = 0
  for (const job of await queue.claim(`cag2-worker-${run}`, [SEED_BUILTIN_JOB], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: SEED_BUILTIN_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await def.handler(job.payload, ctx)
    await queue.complete(job.id, `cag2-worker-${run}`)
    if (job.orgId === orgId) ran++
  }
  return ran
}

async function newOrg(): Promise<{ id: string; owner: Person }> {
  const owner = await w.signIn(uniqueEmail('cag2-owner', 'a.test'))
  const org = await createOrg(api, owner, 'CAG-2 seed', newSlug())
  return { id: org.id, owner }
}

const list = async (who: Person, orgId: string) => {
  const r = await api.call(who, 'GET', `/api/v1/orgs/${orgId}/skills`)
  expect(r.status).toBe(200)
  return (r.body as { skills: Array<{ id: string; name: string; state: string; forEveryone: boolean; createdBy: string | null; approvedVersion: number | null; latestVersion: number | null; description: string | null }> }).skills
}

async function setLibraryFlag(orgId: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'specs.skills_library',
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== orgId)
      if (!on) deny.push(orgId)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'CAG-2 test: library on' : 'CAG-2 test: library off' },
  )
  await api.deps.flags.refresh()
}

describe('a new organisation\'s Skills Library starts with nexgile-work-item', () => {
  test('creating an organisation enqueues one seed; the job publishes version 1 from Nexgile, approved, For everyone, clean, audited by the system', async () => {
    const { id, owner } = await newOrg()
    const jobs = await seedJobs(id)
    expect(jobs).toEqual([expect.objectContaining({ kind: SEED_BUILTIN_JOB, org_id: id, dedupe_key: `${SEED_BUILTIN_JOB}:${id}`, payload: { org_id: id } })])
    expect(await list(owner, id)).toEqual([])

    expect(await runSeed(id)).toBe(1)
    const skills = await list(owner, id)
    expect(skills).toEqual([expect.objectContaining({ name: WORK_ITEM_SKILL_NAME, state: 'active', forEveryone: true, createdBy: null, approvedVersion: 1, latestVersion: 1, description: workItemSkillDescription() })])

    const detail = (await api.call(owner, 'GET', `/api/v1/orgs/${id}/skills/${skills[0]!.id}`)).body as LibrarySkillDetail
    expect(LibrarySkillDetail.safeParse(detail).success).toBe(true)
    const v = detail.versions[0]!
    expect(v).toMatchObject({ version: 1, review: 'approved', reviewedBy: null, publishedBy: null, publishedFrom: { kind: 'nexgile', source: 'global' }, fileCount: workItemSkillFiles().length })
    expect(v.scan.counts).toEqual({ high: 0, medium: 0, low: 0 })
    expect(v.reviewedAt).not.toBeNull()
    // The stored tar is the canonical tar of the folder's files
    expect(v.sha256).toBe(checkBundle(builtinSkillTar(BUILTIN_LIBRARY_SKILLS[0]!), { scanLevel: 'block-high' }).sha256)

    const audit = await auditRows(w.t.admin, id, 'skills.version_published')
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actor_type: 'system', actor_id: SEED_BUILTIN_JOB, target_id: skills[0]!.id })
    expect(audit[0]!.details).toMatchObject({ version: 1, review: 'approved', source: 'global', from: 'nexgile', workspaceId: null, highFindings: 0 })
    const changed = (await w.t.admin`select payload from jobs where kind = ${LIBRARY_CHANGED_JOB} and org_id = ${id}`) as Array<{ payload: unknown }>
    expect(changed.map((r) => r.payload)).toEqual([{ all: true }])
  })

  test('every member loads it without installing it; the bundle the desktop downloads is the folder', async () => {
    const { id, owner } = await newOrg()
    const editor = await w.signIn(uniqueEmail('cag2-editor', 'a.test'))
    await addMember(w, id, editor, 'editor')
    await runSeed(id)
    const mine = await api.call(editor, 'GET', `/api/v1/orgs/${id}/me/library-skills`)
    expect(mine.status).toBe(200)
    const listed = LibrarySkillList.parse(mine.body)
    expect(listed.skills.map((s) => [s.name, s.version])).toEqual([[WORK_ITEM_SKILL_NAME, 1]])
    const skill = (await list(owner, id))[0]!
    // The download is a redirect to the stored object, whose hash `mine` names: the canonical tar of the folder's files
    const bundle = await api.call(editor, 'GET', `/api/v1/orgs/${id}/skills/${skill.id}/versions/1/bundle`)
    expect(bundle.status).toBe(302)
    const canonical = checkBundle(builtinSkillTar(BUILTIN_LIBRARY_SKILLS[0]!), { scanLevel: 'block-high' }).tar
    expect(sha256Hex(canonical)).toBe(listed.skills[0]!.sha256)
    expect(readLibraryBundle(canonical).files.map((f) => [f.path, new TextDecoder().decode(f.bytes)])).toEqual(workItemSkillFiles().map((f) => [f.path, f.text]))
  })

  test('a personal space gets its seed too; a refused creation enqueues nothing', async () => {
    const person = await w.signIn(uniqueEmail('cag2-personal', 'a.test'))
    const made = await api.call(person, 'POST', '/api/v1/me/personal-space', {})
    expect([200, 201]).toContain(made.status)
    const spaceId = (made.body as { org: { id: string } }).org.id
    expect(await seedJobs(spaceId)).toHaveLength(1)
    // Asked again: the same space, no second job
    await api.call(person, 'POST', '/api/v1/me/personal-space', {})
    expect(await seedJobs(spaceId)).toHaveLength(1)
    await runSeed(spaceId)
    expect((await list(person, spaceId)).map((s) => s.name)).toEqual([WORK_ITEM_SKILL_NAME])

    const before = (await w.t.admin`select count(*)::int as n from jobs where kind = ${SEED_BUILTIN_JOB}`) as Array<{ n: number }>
    const { owner } = await newOrg()
    const slug = newSlug()
    await createOrg(api, owner, 'Taken', slug)
    const taken = await api.call(owner, 'POST', '/api/v1/orgs', { name: 'Taken again', slug })
    expect(taken.status).toBe(409)
    const after = (await w.t.admin`select count(*)::int as n from jobs where kind = ${SEED_BUILTIN_JOB}`) as Array<{ n: number }>
    expect(after[0]!.n).toBe(before[0]!.n + 2)
  })

  test('the job again writes nothing; a deprecated seed stays deprecated', async () => {
    const { id, owner } = await newOrg()
    await runSeed(id)
    const env = deps()
    expect(await seedBuiltinSkills(env, w.deps.logger, id)).toEqual({ result: 'done', seeded: [], kept: [WORK_ITEM_SKILL_NAME] })
    const skill = (await list(owner, id))[0]!
    const deprecated = await api.call(owner, 'POST', `/api/v1/orgs/${id}/skills/${skill.id}/deprecate`)
    expect(deprecated.status).toBe(200)
    expect(await seedBuiltinSkills(env, w.deps.logger, id)).toEqual({ result: 'done', seeded: [], kept: [WORK_ITEM_SKILL_NAME] })
    expect((await list(owner, id)).map((s) => [s.name, s.state, s.latestVersion])).toEqual([[WORK_ITEM_SKILL_NAME, 'deprecated', 1]])
    expect(await auditRows(w.t.admin, id, 'skills.version_published')).toHaveLength(1)
  })

  test('a skill of that name published before the job ran is kept as it is', async () => {
    const { id, owner } = await newOrg()
    const own = packLibraryBundle(WORK_ITEM_SKILL_NAME, [{ path: 'SKILL.md', bytes: enc.encode(`---\nname: ${WORK_ITEM_SKILL_NAME}\ndescription: Our own way of working an item\n---\n# Ours\n`) }])
    const r = await api.fetch(`${BASE}/api/v1/orgs/${id}/skills?source=global`, {
      method: 'POST',
      headers: { 'content-type': LIBRARY_BUNDLE_CONTENT_TYPE, ...authHeaders(owner, new URL(BASE).origin) },
      body: own,
    })
    expect(r.status).toBe(201)
    expect(await runSeed(id)).toBe(1)
    expect((await list(owner, id)).map((s) => [s.name, s.description, s.latestVersion, s.forEveryone])).toEqual([[WORK_ITEM_SKILL_NAME, 'Our own way of working an item', 1, false]])
  })

  test('with the Skills Library off for the organisation, the job publishes nothing; an organisation deleted first gets nothing', async () => {
    const { id, owner } = await newOrg()
    await setLibraryFlag(id, false)
    try {
      expect(await runSeed(id)).toBe(1)
      expect(await list(owner, id)).toEqual([])
      expect(await auditRows(w.t.admin, id, 'skills.version_published')).toEqual([])
    } finally {
      await setLibraryFlag(id, true)
    }

    const gone = await newOrg()
    await w.t.admin`update organizations set deleted_at = now() where id = ${gone.id}`
    expect(await seedBuiltinSkills(deps(), w.deps.logger, gone.id)).toEqual({ result: 'done', seeded: [], kept: [WORK_ITEM_SKILL_NAME] })
    const rows = (await w.t.admin`select count(*)::int as n from library_skills where org_id = ${gone.id}`) as Array<{ n: number }>
    expect(rows[0]!.n).toBe(0)
  })
})
