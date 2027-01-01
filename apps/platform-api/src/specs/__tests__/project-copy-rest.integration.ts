/**
 * #2408 on PostgreSQL: a copy of a project that stopped in the middle. The server is stopped, or its database is away, while each of the
 * twelve parts is copied: the record says so by itself after some minutes, the new project says it to whoever may archive it, and **Copy the
 * rest** ends with the same project as a copy that nothing stopped, nothing twice. One attempt at a time, also when two press at the same
 * moment, and when one that was given up for lost comes back. What people made in the new project meanwhile stays as it is. The old project
 * is deleted, or closed to whoever presses; a person without the right. Keeping it as it is. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db, OrgTx, OrgTxOptions } from '@nexgile/db'
import { ProjectCopy, PROJECT_COPY_PARTS, SpecProjectDetail, type ProjectCopyPart, type UnfinishedProjectCopy } from '@nexgile/platform-client'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../http/errors.ts'
import { OWN_ROLES_FLAG } from '../../authz/own-roles.ts'
import { automationsEnvOf } from '../../automations/routes.ts'
import { addBuiltinSkills } from '../builtin-skills.ts'
import { createCategory } from '../design-docs/categories.ts'
import { createProjectDoc } from '../project-docs.ts'
import { copyProject, copyTheRest, type CopyEnv, type CopyInput } from '../project-copy.ts'
import { COPY_SILENT_MS } from '../project-copy-record.ts'
import { DEFAULT_SPECS_LIMITS } from '../store.ts'
import { A, addressOf, anotherHour, aSource, call, closeCopyWorld, contentsOf, copy, count, docsOf, filesOf, nextKey, one, openCopyWorld, org, P, picture, sctx, storedObjects, w, write, type Source } from './project-copy-world.ts'

setDefaultTimeout(120_000)
let source: Source
/** What a copy holds that nothing stopped. */
let whole: Awaited<ReturnType<typeof everythingIn>>
beforeAll(async () => {
  await openCopyWorld()
  source = await aSource()
  whole = await everythingIn((await copy(source, P.owner)).body.project.id)
}, 120_000)
afterAll(closeCopyWorld, 60_000)
beforeEach(anotherHour)

const of = (projectId: string, path = '') => `${org()}/spec-projects/${projectId}${path}`
const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
const envWith = (over: Partial<CopyEnv> = {}): CopyEnv => ({ db: w.t.db, objects: w.deps.objects, specs: sctx, automations: { ...automationsEnvOf(w.deps), log: w.deps.logger }, log: w.deps.logger, ...over })
const input = (over: Partial<CopyInput> = {}): CopyInput => ({ name: 'From the template', key: nextKey(), description: 'A copy', visibility: 'private', parts: [...PROJECT_COPY_PARTS], ...over })
const unfinishedOf = async (projectId: string, who: Person = P.owner): Promise<UnfinishedProjectCopy | null> => SpecProjectDetail.parse((await call(who, 'GET', of(projectId))).body).unfinishedCopy ?? null
const recordOf = async (projectId: string): Promise<ProjectCopy> => ProjectCopy.parse((await call(P.owner, 'GET', of(projectId, '/copy'))).body)
const rest = (projectId: string, who: Person | null = P.owner) => call(who, 'POST', of(projectId, '/copy/rest'))
const keep = (projectId: string, who: Person | null = P.owner) => call(who, 'DELETE', of(projectId, '/copy/rest'))
const minutes = (n: number): void => void (w.clock.now += n * 60_000)
const DAY = 86_400_000

/** Everything of a project that a copy brings, without its ids; phases by the days from the first of them. */
async function everythingIn(projectId: string) {
  const rows = async (query: string) => (await w.t.admin.unsafe(query, [projectId])) as Array<Record<string, unknown>>
  const phases = (await rows(`select name, position, start_date::text as "from", target_date::text as "to" from spec_project_phases where project_id = $1 order by position`)) as Array<{ name: string; position: number; from: string | null; to: string | null }>
  const first = Math.min(...phases.flatMap((p) => (p.from ? [Date.parse(p.from)] : [])))
  const days = (date: string | null) => (date === null ? null : (Date.parse(date) - first) / DAY)
  const { settings, drift_checks, drift_comment } = (await rows('select settings, drift_checks, drift_comment from spec_projects where id = $1'))[0]!
  return {
    documents: await docsOf(projectId),
    contents: await contentsOf(projectId),
    versions: await rows(`select d.kind, d.name, count(*)::int as n from spec_document_versions v join spec_documents d on d.id = v.document_id where v.project_id = $1 group by 1, 2 order by 1, 2`),
    search: await rows(`select d.name, count(*)::int as n from spec_search_chunks c join spec_documents d on d.id = c.document_id where c.project_id = $1 group by 1 order by 1`),
    links: await rows(`select d.name, t.name as target from spec_document_links l join spec_documents d on d.id = l.document_id left join spec_documents t on t.id = l.target_document_id where l.project_id = $1 order by 1, 2`),
    categories: await rows(`select name, starting_text from spec_design_categories where project_id = $1 order by name`),
    templates: await rows(`select template_type, markdown from spec_templates where project_id = $1 order by 1`),
    terms: await rows(`select term, language, meaning, state from spec_terms where project_id = $1 order by 1`),
    labels: await rows(`select name, colour from work_item_labels where project_id = $1 order by 1`),
    phases: phases.map((p) => ({ ...p, from: days(p.from), to: days(p.to) })),
    statuses: await rows(`select category, name, position, is_default from spec_work_item_statuses where project_id = $1 order by position`),
    settings: { settings, drift_checks, drift_comment },
    automations: await rows(`select name, enabled, run_as_user_id from automations where project_id = $1 order by name`),
  }
}

/** A database whose connection ends for good (or for `calls` further transactions) while the part is written: nothing of the part is kept, as when the server is killed. */
function endsAt(part: ProjectCopyPart, calls = Infinity): Db {
  let away = 0
  let hasEnded = false
  const gone = () => Object.assign(new Error('Connection closed'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' })
  const withOrg = <T>(orgId: string, fn: (tx: OrgTx) => Promise<T>, opts?: OrgTxOptions): Promise<T> => {
    if (hasEnded && away++ < calls) return Promise.reject(gone())
    if (hasEnded || opts?.name !== `specs.project_copy.${part}`) return w.t.db.withOrg(orgId, fn, opts)
    return w.t.db.withOrg<T>(orgId, async (tx) => {
      await fn(tx)
      hasEnded = true
      throw gone()
    }, opts)
  }
  return new Proxy(w.t.db, { get: (db, key) => (key === 'withOrg' ? withOrg : Reflect.get(db, key)) })
}

/** A copy whose server was stopped while it wrote the part; its new project. */
async function stoppedAt(part: ProjectCopyPart, over: Partial<CopyInput> = {}, from = source): Promise<string> {
  const asked = input(over)
  await expect(copyProject(envWith({ db: endsAt(part) }), actor(), A, from.projectId, asked)).rejects.toThrow('Connection closed')
  return (await one<{ id: string }>(w.t.admin`select id from spec_projects where org_id = ${A} and key = ${asked.key}`)).id
}

const before = (part: ProjectCopyPart) => PROJECT_COPY_PARTS.slice(0, PROJECT_COPY_PARTS.indexOf(part))
const from = (part: ProjectCopyPart) => PROJECT_COPY_PARTS.slice(PROJECT_COPY_PARTS.indexOf(part))

describe('the server is stopped in the middle', () => {
  for (const part of PROJECT_COPY_PARTS) {
    test(`while it copies the ${part}: after some minutes the project says so, and the rest makes it the copy that nothing stopped`, async () => {
      const projectId = await stoppedAt(part)
      // at first nobody can know that it stopped
      const source1 = { key: source.key, name: 'Template project' }
      expect(await unfinishedOf(projectId)).toEqual({ state: 'running', done: before(part), left: from(part), failedPart: null, error: null, source: source1, rest: 'yes' })
      expect(await recordOf(projectId)).toMatchObject({ status: 'running', done: before(part), failedPart: null, error: null })
      expect((await rest(projectId)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'copy_running' } })
      minutes(COPY_SILENT_MS / 60_000)
      expect(await unfinishedOf(projectId)).toEqual({ state: 'failed', done: before(part), left: from(part), failedPart: part, error: 'interrupted', source: source1, rest: 'yes' })
      expect(await recordOf(projectId)).toMatchObject({ status: 'failed', done: before(part), failedPart: part, error: 'interrupted' })
      // to read it wrote nothing
      expect(await one<{ status: string }>(w.t.admin`select status from spec_project_copies where project_id = ${projectId}`)).toMatchObject({ status: 'running' })

      const ended = await rest(projectId)
      expect([ended.status, ended.body.error ?? null]).toEqual([200, null])
      const copied = ProjectCopy.parse(ended.body)
      expect(copied).toMatchObject({ status: 'done', done: [...PROJECT_COPY_PARTS], failedPart: null, error: null })
      expect(copied.counts.map((c) => c.skipped)).toEqual(PROJECT_COPY_PARTS.map(() => 0))
      expect(await everythingIn(projectId)).toEqual(whole)
      expect(await unfinishedOf(projectId)).toBeNull()
      // nothing is left to copy: pressed once more it answers the same
      expect((await rest(projectId)).body).toMatchObject({ status: 'done', updatedAt: copied.updatedAt })
      expect(await everythingIn(projectId)).toEqual(whole)
    })
  }

  test('between the last part and its last word: nothing is missing, and nothing says that something is', async () => {
    const projectId = (await copy(source, P.owner)).body.project.id as string
    await w.t.admin`update spec_project_copies set status = 'running' where project_id = ${projectId}`
    expect(await unfinishedOf(projectId)).toBeNull()
    minutes(3)
    expect(await unfinishedOf(projectId)).toBeNull()
    expect(await recordOf(projectId)).toMatchObject({ status: 'done', failedPart: null, error: null })
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    expect(await one<{ status: string }>(w.t.admin`select status from spec_project_copies where project_id = ${projectId}`)).toMatchObject({ status: 'done' })
  })

  test('a second time, while the rest is copied: the third attempt ends it', async () => {
    const projectId = await stoppedAt('design')
    minutes(3)
    await expect(copyTheRest(envWith({ db: endsAt('labels') }), actor(), A, projectId)).rejects.toThrow('Connection closed')
    expect(await unfinishedOf(projectId)).toMatchObject({ state: 'running', left: from('labels') })
    minutes(3)
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    expect(await everythingIn(projectId)).toEqual(whole)
    // one entry for each time that it came to an end
    const said = (await w.t.admin`select details from audit_events where action = 'specs.project.copied' and target_id = ${projectId}`) as Array<{ details: unknown }>
    expect(said.map((s) => s.details)).toEqual([{ project_id: projectId, source_project_id: source.projectId, parts: [...PROJECT_COPY_PARTS], status: 'done', rest: true }])
  })

  test('the database is away for one part only: the copy stops at it at once, and the rest is copied without a wait', async () => {
    const asked = input()
    const made = await copyProject(envWith({ db: endsAt('features', 0) }), actor(), A, source.projectId, asked)
    expect(await unfinishedOf(made.projectId)).toMatchObject({ state: 'failed', failedPart: 'features', error: 'internal' })
    expect((await rest(made.projectId)).body).toMatchObject({ status: 'done' })
    expect(await everythingIn(made.projectId)).toEqual(whole)
  })
})

describe('one attempt at a time', () => {
  /** Transactions of this name wait until `go`: before they begin, inside at their end, or inside before the statement of the name `where.at`. `came`: one is waiting. */
  function gate(name: string, where: 'inside' | 'before' | { at: string }, over = w.t.db) {
    let go = () => {}
    let arrived = () => {}
    const [open, came] = [new Promise<void>((r) => (go = r)), new Promise<void>((r) => (arrived = r))]
    const wait = async () => {
      arrived()
      await open
    }
    const withOrg = async <T>(orgId: string, fn: (tx: OrgTx) => Promise<T>, opts?: OrgTxOptions): Promise<T> => {
      if (opts?.name !== name) return over.withOrg(orgId, fn, opts)
      if (where === 'before') await wait()
      return over.withOrg<T>(orgId, async (tx) => {
        const done = await fn(typeof where === 'string' ? tx : pausing(tx, where.at))
        if (where === 'inside') await wait()
        return done
      }, opts)
    }
    const pausing = (tx: OrgTx, at: string): OrgTx => new Proxy(tx, {
      get: (of, key) => {
        if (key !== 'named') return Reflect.get(of, key)
        return (statement: string) => {
          const run = of.named(statement) as (...args: unknown[]) => Promise<unknown>
          return statement === at ? (...args: unknown[]) => wait().then(() => run(...args)) : run
        }
      },
    })
    return { db: new Proxy(over, { get: (db, key) => (key === 'withOrg' ? withOrg : Reflect.get(db, key)) }) as Db, came, go }
  }
  const running = { code: 'conflict', details: { reason: 'copy_running' } }
  /** How often it was said that the project is copied. */
  const toldOf = async (projectId: string) => (await one<{ n: number }>(w.t.admin`select count(*)::int as n from audit_events where action = 'specs.project.copied' and target_id = ${projectId}`)).n

  test('two people press at the same moment: one of them copies it, the other hears that it is being copied', async () => {
    const projectId = await stoppedAt('steering')
    expect((await call(P.owner, 'PUT', of(projectId, `/members/${P.editor.userId}`), { role: 'owner' })).status).toBe(200)
    minutes(3)
    const answers = await Promise.all([rest(projectId), rest(projectId, P.editor), rest(projectId), rest(projectId, P.editor)])
    expect(answers.filter((a) => a.status === 200).length).toBeGreaterThanOrEqual(1)
    for (const a of answers) expect(a.status === 200 ? a.body : a.body.error).toMatchObject(a.status === 200 ? { status: 'done' } : running)
    expect(answers.filter((a) => a.status === 409).length).toBeGreaterThanOrEqual(1)
    const { automations, ...copied } = await everythingIn(projectId)
    const { automations: _theirs, ...expected } = whole
    expect(copied).toEqual(expected)
    // run as whoever copied them, and there once
    expect(automations.map((a) => [a.name, a.enabled])).toEqual([['Morning refine', false], ['Weekly digest', false]])
    expect(new Set(automations.map((a) => a.run_as_user_id)).size).toBe(1)
  })

  test.each([['at its end', 'design', 'inside'], ['at its first label', 'labels', { at: 'specs.project_copy.label_insert' }]] as const)('a part takes longer than the silence, %s: whoever presses hears that it goes on, and it ends by itself', async (_, part, where) => {
    const { db, came, go } = gate(`specs.project_copy.${part}`, where)
    const asked = input()
    const first = copyProject(envWith({ db }), actor(), A, source.projectId, asked)
    await came
    const { id: projectId } = await one<{ id: string }>(w.t.admin`select id from spec_projects where org_id = ${A} and key = ${asked.key}`)
    minutes(10)
    expect((await rest(projectId)).body.error).toMatchObject(running)
    expect((await keep(projectId)).body.error).toMatchObject(running)
    go()
    await first
    expect(await recordOf(projectId)).toMatchObject({ status: 'done' })
    expect(await everythingIn(projectId)).toEqual(whole)
  })

  test('one that was given up for lost comes back after another ended it: it writes nothing more, and says nothing', async () => {
    const { db, came, go } = gate('specs.project_copy.design', 'before')
    const asked = input()
    const lost = copyProject(envWith({ db }), actor(), A, source.projectId, asked)
    await came
    const { id: projectId } = await one<{ id: string }>(w.t.admin`select id from spec_projects where org_id = ${A} and key = ${asked.key}`)
    minutes(4)
    const record = (await rest(projectId)).body
    expect(record).toMatchObject({ status: 'done', done: PROJECT_COPY_PARTS })
    go()
    await lost
    expect(await everythingIn(projectId)).toEqual(whole)
    expect(await recordOf(projectId)).toEqual(record)
    expect(await toldOf(projectId)).toBe(1)
  })

  test('one that comes back while another is at it: it leaves the parts to that one', async () => {
    const first = gate('specs.project_copy.design', 'before')
    const asked = input()
    const lost = copyProject(envWith({ db: first.db }), actor(), A, source.projectId, asked)
    await first.came
    const { id: projectId } = await one<{ id: string }>(w.t.admin`select id from spec_projects where org_id = ${A} and key = ${asked.key}`)
    minutes(4)
    const second = gate('specs.project_copy.templates', 'before')
    const goesOn = copyTheRest(envWith({ db: second.db }), actor(), A, projectId)
    await second.came
    first.go()
    await lost
    expect(await recordOf(projectId)).toMatchObject({ status: 'running', done: before('templates') })
    second.go()
    await goesOn
    expect(await recordOf(projectId)).toMatchObject({ status: 'done', done: PROJECT_COPY_PARTS })
    expect(await everythingIn(projectId)).toEqual(whole)
    expect(await toldOf(projectId)).toBe(1)
  })

  test('one that failed says so only after another ended it: that is not heard any more', async () => {
    const { db, came, go } = gate('specs.project_copy.finish', 'before', endsAt('labels', 0))
    const asked = input()
    const failed = copyProject(envWith({ db }), actor(), A, source.projectId, asked)
    await came
    const { id: projectId } = await one<{ id: string }>(w.t.admin`select id from spec_projects where org_id = ${A} and key = ${asked.key}`)
    minutes(4)
    const record = (await rest(projectId)).body
    expect(record).toMatchObject({ status: 'done', done: PROJECT_COPY_PARTS })
    go()
    await failed
    expect(await recordOf(projectId)).toEqual(record)
    expect(await toldOf(projectId)).toBe(1)
  })

  test('the files of a part take longer than the silence: the record says meanwhile that it goes on', async () => {
    const own = await aSource()
    const files: string[] = []
    for (let i = 0; i < 16; i++) files.push(await picture(own, 'payments', `flow-${i}.png`, 100 + i))
    await write(own.projectId, 'payments', `# Payments\n\n${files.map((id) => `![Flow](${addressOf(id)})`).join('\n')}\n`)
    const seen: string[] = []
    const asked = input({ parts: ['design'] })
    const slow: CopyEnv['objects'] = {
      ...w.deps.objects,
      read: async (orgId, id) => {
        // four are read at the same time, so up to two minutes pass between two that are stored
        minutes(0.5)
        const { id: projectId } = await one<{ id: string }>(w.t.admin`select id from spec_projects where org_id = ${A} and key = ${asked.key}`)
        seen.push((await recordOf(projectId)).status)
        return w.deps.objects.read(orgId, id)
      },
      putFromServer: (...args: Parameters<typeof w.deps.objects.putFromServer>) => w.deps.objects.putFromServer(...args),
      delete: (...args: Parameters<typeof w.deps.objects.delete>) => w.deps.objects.delete(...args),
      assertRoom: (...args: Parameters<typeof w.deps.objects.assertRoom>) => w.deps.objects.assertRoom(...args),
    }
    const made = await copyProject(envWith({ objects: slow }), actor(), A, own.projectId, asked)
    expect(await recordOf(made.projectId)).toMatchObject({ status: 'done' })
    expect(await filesOf(made.projectId)).toHaveLength(16)
    expect(seen).toEqual(Array.from({ length: 16 }, () => 'running'))
  })
})

describe('what people made in the new project before the rest was copied', () => {
  test('stays as it is, and is counted; everything else comes', async () => {
    const projectId = await stoppedAt('product')
    minutes(1)
    const theirs = '# Ours\n\nWritten by hand meanwhile.\n'
    const owner = actor()
    await w.t.db.withOrg(
      A,
      async (tx) => {
        // a product document has the name of a steering document of the old project, a steering one that of a product document
        await createProjectDoc(tx, sctx, owner, projectId, { kind: 'product', name: 'personas', title: 'Our personas' })
        await createProjectDoc(tx, sctx, owner, projectId, { kind: 'steering', name: 'roadmap', title: 'Our roadmap' })
        await createProjectDoc(tx, sctx, owner, projectId, { kind: 'product', name: 'tech', title: 'Our tech' })
        const category = await createCategory(tx, sctx, owner, projectId, { name: 'integrations', startingText: 'Ours.' })
        await createProjectDoc(tx, sctx, owner, projectId, { kind: 'system_design', name: 'payments', title: 'Our payments', scope: 'category', categoryId: category.id })
        await createProjectDoc(tx, sctx, owner, projectId, { kind: 'feature', name: 'checkout', title: 'Our checkout' })
        await createProjectDoc(tx, sctx, owner, projectId, { kind: 'skill', name: 'triage', title: 'Our triage', category: 'general', description: 'Use when ours.' })
      },
      { userId: P.owner.userId },
    )
    for (const name of ['personas', 'roadmap', 'tech', 'payments', 'checkout']) await write(projectId, name, theirs)
    // one that somebody made and deleted keeps its name
    await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, owner, projectId, { kind: 'product', name: 'glossary', title: 'Gone' }), { userId: P.owner.userId })
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${projectId} and name = 'glossary'`
    const ok = async (res: Promise<{ status: number; body: any }>, status: number) => {
      const { status: got, body } = await res
      expect([got, body?.error ?? null]).toEqual([status, null])
      return body
    }
    await ok(call(P.owner, 'PUT', of(projectId, '/templates/spec-requirements'), { markdown: '# Written meanwhile\n' }), 200)
    await ok(call(P.owner, 'POST', of(projectId, '/terms'), { term: 'Customer', meaning: 'Whoever pays.' }), 201)
    await w.t.admin`insert into work_item_labels (id, org_id, project_id, name, colour) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, 'Label-3', '#ffffff')`
    await w.t.admin`insert into spec_project_phases (id, org_id, project_id, name, position, start_date) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, 'beta', 0, '2030-01-01'), (${Bun.randomUUIDv7()}, ${A}, ${projectId}, 'Ours', 1, null)`
    await w.t.admin`insert into spec_work_item_statuses (id, org_id, project_id, category, name, position, is_default) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, 'backlog', 'Our list', 0, true)`
    await w.t.admin`update spec_projects set drift_conclusion_on_difference = 'failure', time_zone = 'Europe/Berlin' where id = ${projectId}`
    const roadmap = (await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and name = 'roadmap'`)).id
    await ok(call(P.owner, 'POST', of(projectId, '/contents/arrange'), { to: null, folders: [{ name: 'foundations', description: 'Our own.', parent: null, entries: [], specs: [] }, { name: 'Money', parent: null, entries: [{ kind: 'document', id: roadmap }], specs: [] }] }), 200)
    await ok(call(P.owner, 'POST', of(projectId, '/automations'), { name: 'Morning refine', trigger: { type: 'schedule', cron: '0 7 * * 1-5', timezone: 'UTC' }, action: { type: 'agent_job', kind: 'refine', target: 'steering-product' } }), 201)
    minutes(3)

    const copied = ProjectCopy.parse(await ok(rest(projectId), 200))
    expect(copied).toMatchObject({ status: 'done' })
    const counts = Object.fromEntries(copied.counts.map((c) => [c.part, [c.copied, c.skipped]]))
    expect(counts).toMatchObject({
      // personas and roadmap have their names from somebody, and glossary from a deleted one
      product: [1, 3],
      steering: [3, 1],
      design: [3, 1],
      folders: [2, 1],
      features: [1, 1],
      skills: [4 + BUILTIN_SKILLS.length, 1],
      // its list of statuses (three of the old project), its time zone, and what a difference ends with
      settings: [1, 5],
      templates: [0, 1],
      terms: [1, 1],
      labels: [7, 1],
      phases: [2, 1],
      automations: [2, 0],
    })
    const now = await everythingIn(projectId)
    const text = (name: string) => now.documents.filter((d) => d.name === name).map((d) => [d.kind, d.title, d.markdown])
    expect(text('personas')).toEqual([['product', 'Our personas', theirs]])
    expect(text('roadmap')).toEqual([['steering', 'Our roadmap', theirs]])
    expect(text('tech')).toEqual([['product', 'Our tech', theirs]])
    expect(text('payments')).toEqual([['system_design', 'Our payments', theirs]])
    expect(text('checkout')).toEqual([['feature', 'Our checkout', theirs]])
    expect(text('glossary')).toEqual([])
    expect(now.documents.find((d) => d.name === 'triage')!.title).toBe('Our triage')
    // a document of the old category goes into the one of that name
    expect(now.categories).toEqual([{ name: 'integrations', starting_text: 'Ours.' }])
    expect(now.documents.find((d) => d.name === 'stripe')!.category).toBe('integrations')
    expect(now.templates).toContainEqual({ template_type: 'spec-requirements', markdown: '# Written meanwhile\n' })
    expect(now.terms.map((t) => [t.term, t.meaning])).toContainEqual(['Customer', 'Whoever pays.'])
    expect(now.terms).toHaveLength(2)
    expect(now.labels.filter((l) => String(l.name).toLowerCase() === 'label-3')).toEqual([{ name: 'Label-3', colour: '#ffffff' }])
    expect(now.labels).toHaveLength(8)
    expect(now.phases.map((p) => p.name)).toEqual(['beta', 'Ours', 'Alpha', 'Later'])
    expect(now.statuses.map((s) => s.name)).toEqual(['Our list'])
    expect(await one<Record<string, unknown>>(w.t.admin`select time_zone, drift_conclusion_on_difference as difference, drift_checks, drift_comment from spec_projects where id = ${projectId}`)).toEqual({ time_zone: 'Europe/Berlin', difference: 'failure', drift_checks: 'off', drift_comment: true })
    // the folder of that name in the same place is used, with its words, and what somebody put into a folder stays there
    expect(now.contents).toEqual(['1 foundations: Our own.', '1.1 Product product', '2 Money', '2.1 Our roadmap', '3 Shop', '3.1 Money', '3.1.1 Our payments'])
    // an automation has no name that only one may have: theirs is on, the copies are off
    expect(now.automations.map((a) => [a.name, a.enabled]).sort()).toEqual([['Morning refine', false], ['Morning refine', true], ['Weekly digest', false]].sort())
  })

  test('a feature that somebody wrote there stands above those that come, and keeps the design that they gave it', async () => {
    const own = await aSource()
    const id = async (projectId: string, name: string, kind = 'feature') => (await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and name = ${name} and kind = ${kind}`)).id
    await w.t.admin`update spec_documents set parent_id = ${await id(own.projectId, 'checkout')} where id = ${await id(own.projectId, 'refunds')}`
    await w.t.admin`update spec_documents set design_scope = 'feature', design_feature_id = ${await id(own.projectId, 'checkout')} where id = ${await id(own.projectId, 'ledger', 'system_design')}`
    const projectId = await stoppedAt('product', {}, own)
    const theirs = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), projectId, { kind: 'feature', name: 'checkout', title: 'Our checkout' }), { userId: P.owner.userId })
    const design = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), projectId, { kind: 'system_design', name: 'our-design', title: 'Our design', scope: 'module' }), { userId: P.owner.userId })
    await w.t.admin`update spec_documents set design_scope = 'feature', design_feature_id = ${theirs.id} where id = ${design.id}`
    minutes(3)
    const ended = await rest(projectId)
    expect([ended.status, ended.body.status]).toEqual([200, 'done'])
    expect(await one<Record<string, unknown>>(w.t.admin`select parent_id as "parentId" from spec_documents where project_id = ${projectId} and name = 'refunds'`)).toEqual({ parentId: theirs.id })
    expect(await one<Record<string, unknown>>(w.t.admin`select design_feature_id as "of" from spec_documents where project_id = ${projectId} and name = 'our-design'`)).toEqual({ of: theirs.id })
    expect(await one<Record<string, unknown>>(w.t.admin`select design_feature_id as "of" from spec_documents where project_id = ${projectId} and name = 'ledger'`)).toEqual({ of: null })
  })
})

describe('what else may be there before the rest', () => {
  const add = (projectId: string, body: Parameters<typeof createProjectDoc>[4]) => w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), projectId, body), { userId: P.owner.userId })

  test('the built-in skills, which the platform gives to every project without them: each is there once, also one that the old project calls otherwise', async () => {
    const own = await aSource()
    const [design, other] = BUILTIN_SKILLS.filter((s) => s.source === 'writing-rules/design' || s.source === 'writing-rules/requirements').sort((a, b) => a.source.localeCompare(b.source))
    await w.t.admin`update spec_documents set name = 'how-we-design' where project_id = ${own.projectId} and skill_source = ${design!.source}`
    await w.t.admin`update spec_documents set name = 'how-we-require' where project_id = ${own.projectId} and skill_source = ${other!.source}`
    const projectId = await stoppedAt('skills', {}, own)
    await w.t.db.withOrg(A, (tx) => addBuiltinSkills(tx, sctx, projectId), { userId: P.owner.userId })
    // somebody deleted this one: it does not stand for the old project's
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${projectId} and skill_source = ${other!.source}`
    minutes(3)
    const copied = ProjectCopy.parse((await rest(projectId)).body)
    expect(copied).toMatchObject({ status: 'done' })
    expect(copied.counts.find((c) => c.part === 'skills')).toEqual({ part: 'skills', copied: 5 + 1, skipped: BUILTIN_SKILLS.length - 1 })
    const skills = (await docsOf(projectId)).filter((d) => d.kind === 'skill')
    expect(skills.filter((d) => d.skillSource === design!.source).map((d) => d.name)).toEqual([design!.name])
    expect(skills.filter((d) => d.skillSource === other!.source).map((d) => d.name)).toEqual(['how-we-require'])
  })

  test('a feature that somebody deleted there: those below it in the old project come, and stand on the first level', async () => {
    const own = await aSource()
    await w.t.admin`update spec_documents set parent_id = (select id from spec_documents where project_id = ${own.projectId} and name = 'checkout') where project_id = ${own.projectId} and name = 'refunds'`
    const projectId = await stoppedAt('features', {}, own)
    const { id } = await add(projectId, { kind: 'feature', name: 'checkout', title: 'Our checkout' })
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${id}`
    minutes(3)
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    expect((await w.t.admin`select name, parent_id as "parentId" from spec_documents where project_id = ${projectId} and kind = 'feature' and deleted_at is null`).map((d: object) => ({ ...d }))).toEqual([{ name: 'refunds', parentId: null }])
  })

  test('a document that somebody put into a folder of their own: it stays there when the folders of the old project come', async () => {
    const projectId = await stoppedAt('folders')
    minutes(3)
    const { id } = await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and name = 'product'`)
    const arranged = await call(P.owner, 'POST', of(projectId, '/contents/arrange'), { to: null, folders: [{ name: 'Ours', parent: null, entries: [{ kind: 'document', id }], specs: [] }] })
    expect([arranged.status, arranged.body?.error ?? null]).toEqual([200, null])
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    const contents = await contentsOf(projectId)
    const [place] = contents.find((line) => line.endsWith(' Ours'))!.split(' ')
    expect(contents.filter((line) => line.includes('Product product'))).toEqual([`${place}.1 Product product`])
    expect(contents.length).toBe(whole.contents.length + 1)
  })

  test("the organisation's templates, from the first moment of the project: they make room for the old project's, but not one that somebody changed", async () => {
    const own = await aSource()
    for (const type of ['spec-design', 'spec-requirements']) {
      await w.t.admin`delete from spec_templates where project_id = ${own.projectId} and template_type = ${type}`
      await w.t.admin`insert into spec_templates (id, org_id, project_id, template_type, markdown, markdown_sha256, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${A}, ${own.projectId}, ${type}, '# Of the old project', ${'0'.repeat(64)}, now(), now())`
    }
    const projectId = await stoppedAt('templates', {}, own)
    for (const [type, markdown, changed] of [['spec-design', '# Of the organisation', 0], ['spec-requirements', '# Changed there', 1]] as const) {
      await w.t.admin`insert into spec_templates (id, org_id, project_id, template_type, markdown, markdown_sha256, created_at, updated_at)
        select ${Bun.randomUUIDv7()}, ${A}, id, ${type}, ${markdown}, ${'0'.repeat(64)}, created_at, created_at + make_interval(mins => ${changed}) from spec_projects where id = ${projectId}`
    }
    minutes(3)
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    const now = (await w.t.admin`select template_type as type, markdown from spec_templates where project_id = ${projectId} and template_type in ('spec-design', 'spec-requirements') order by 1`) as Array<{ type: string; markdown: string }>
    expect(now.map((t) => [t.type, t.markdown])).toEqual([['spec-design', '# Of the old project'], ['spec-requirements', '# Changed there']])
  })
})

describe('the old project meanwhile', () => {
  test('took the place of the new one, whose system is switched off: nothing comes into it, and nothing says that something is missing', async () => {
    const own = await aSource()
    const projectId = await stoppedAt('features', {}, own)
    minutes(3)
    const turnOn = await switchOff(w.t.admin, A, projectId, own.projectId)
    const before = await everythingIn(projectId)
    expect(await unfinishedOf(projectId)).toBeNull()
    for (const answer of [await rest(projectId), await keep(projectId)]) expect([answer.status, answer.body.error.details]).toEqual([403, { reason: 'project_read_only' }])
    expect(await everythingIn(projectId)).toEqual(before)
    await turnOn()
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    expect((await everythingIn(projectId)).documents).toEqual(whole.documents)
  })

  test('is archived: nothing can be copied, which the project says; once it is back the rest comes', async () => {
    const own = await aSource()
    const projectId = await stoppedAt('features', {}, own)
    minutes(3)
    expect((await call(P.owner, 'DELETE', of(own.projectId))).status).toBe(202)
    expect(await unfinishedOf(projectId)).toMatchObject({ state: 'failed', source: null, rest: 'noSource' })
    const refused = await rest(projectId)
    expect([refused.status, refused.body.error.code, refused.body.error.message]).toEqual([404, 'not_found', 'The project that it was copied from is deleted, or you cannot open it.'])
    // refused is not begun
    expect(await unfinishedOf(projectId)).toMatchObject({ state: 'failed', failedPart: 'features', error: 'interrupted' })
    expect((await call(P.owner, 'POST', of(own.projectId, '/restore'))).status).toBe(200)
    expect(await unfinishedOf(projectId)).toMatchObject({ rest: 'yes' })
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    expect((await everythingIn(projectId)).documents).toEqual(whole.documents)
  })

  test('is deleted for good: the project is one like any other, with what it has', async () => {
    const own = await aSource()
    const projectId = await stoppedAt('features', {}, own)
    minutes(3)
    await w.t.admin`delete from spec_projects where id = ${own.projectId}`
    expect(await unfinishedOf(projectId)).toBeNull()
    expect((await rest(projectId)).status).toBe(404)
    expect((await keep(projectId)).status).toBe(404)
    expect((await docsOf(projectId)).filter((d) => d.kind === 'product')).toHaveLength(4)
  })

  test('has changed: the rest is as it is now', async () => {
    const own = await aSource()
    const projectId = await stoppedAt('features', {}, own)
    minutes(3)
    await write(own.projectId, 'checkout', '# Checkout\n\nWritten after the copy stopped.\n')
    await w.t.admin`insert into work_item_labels (id, org_id, project_id, name, colour) values (${Bun.randomUUIDv7()}, ${A}, ${own.projectId}, 'label-9', '#000009')`
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    expect((await docsOf(projectId)).find((d) => d.name === 'checkout')!.markdown).toContain('Written after the copy stopped.')
    expect(await count('work_item_labels', projectId)).toBe(9)
  })
})

test('a link in the rest to a page of a part that was copied before leads to the page of the copy', async () => {
  const own = await aSource()
  const { slug } = await one<{ slug: string }>(w.t.admin`select slug from organizations where id = ${A}`)
  const text = (key: string) => `# Checkout\n\nIt books as [Payments](https://app.a.test/o/${slug}/specs/${key}/design/payments) says.\n`
  await w.t.admin`update spec_documents set markdown = ${text(own.key)}, markdown_sha256 = encode(sha256(convert_to(${text(own.key)}, 'UTF8')), 'hex'), size_bytes = octet_length(${text(own.key)}) where project_id = ${own.projectId} and name = 'checkout'`
  const projectId = await stoppedAt('features', {}, own)
  minutes(3)
  expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
  const { key } = await one<{ key: string }>(w.t.admin`select key from spec_projects where id = ${projectId}`)
  expect((await docsOf(projectId)).find((d) => d.name === 'checkout')!.markdown).toBe(text(key))
})

describe('BIG-1: some of the features', () => {
  test('the rest brings those that were asked for with everything below them, and no others; one that is deleted by now is left out', async () => {
    const own = await aSource()
    const feature = async (name: string, parentId: string | null = null) => {
      const { id } = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), own.projectId, { kind: 'feature', name, title: `Feature ${name}` }), { userId: P.owner.userId })
      if (parentId) await w.t.admin`update spec_documents set parent_id = ${parentId} where id = ${id}`
      return id
    }
    const shipping = await feature('shipping')
    await feature('labels-of-parcels', shipping)
    const returns = await feature('returns')
    const projectId = await stoppedAt('features', { features: [shipping.toUpperCase(), returns] }, own)
    minutes(3)
    // one more came below it, and another went
    await feature('tracking', shipping)
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${returns}`
    expect((await rest(projectId)).body).toMatchObject({ status: 'done' })
    expect((await docsOf(projectId)).filter((d) => d.kind === 'feature').map((d) => d.name)).toEqual(['labels-of-parcels', 'shipping', 'tracking'])
  })
})

describe('who may', () => {
  test('whoever may archive the new project; nobody else reads of it or presses', async () => {
    const projectId = await stoppedAt('skills', { visibility: 'organisation' })
    minutes(3)
    expect((await call(P.owner, 'PUT', of(projectId, `/members/${P.viewer.userId}`), { role: 'viewer' })).status).toBe(200)
    expect((await call(P.owner, 'PUT', of(projectId, `/members/${P.editor.userId}`), { role: 'editor' })).status).toBe(200)
    for (const who of [P.viewer, P.editor]) {
      expect(await unfinishedOf(projectId, who)).toBeNull()
      expect([(await rest(projectId, who)).status, (await keep(projectId, who)).status]).toEqual([403, 403])
      // the record is for everybody who reads the project
      expect((await call(who, 'GET', of(projectId, '/copy'))).body).toMatchObject({ status: 'failed', error: 'interrupted' })
    }
    expect([(await rest(projectId, P.outsider)).status, (await keep(projectId, P.outsider)).status]).toEqual([404, 404])
    expect([(await rest(projectId, null)).status, (await keep(projectId, null)).status]).toEqual([401, 401])
    expect(await recordOf(projectId)).toMatchObject({ status: 'failed', done: before('skills') })
  })

  test('an owner of the new project who cannot open the old one: they are told, and copy nothing; they may keep it', async () => {
    const projectId = await stoppedAt('skills')
    minutes(3)
    expect((await call(P.owner, 'PUT', of(projectId, `/members/${P.stranger.userId}`), { role: 'owner' })).status).toBe(200)
    expect(await unfinishedOf(projectId, P.stranger)).toMatchObject({ source: null, rest: 'noSource' })
    expect((await rest(projectId, P.stranger)).status).toBe(404)
    expect((await keep(projectId, P.stranger)).body).toMatchObject({ status: 'done', done: before('skills'), parts: before('skills') })
  })

  test('CTL-3: an owner whose role in the organisation works in projects but makes none: they are told, and copy nothing; they may keep it', async () => {
    const projectId = await stoppedAt('skills')
    minutes(3)
    const ownRoles = async (on: boolean) => {
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${OWN_ROLES_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
        on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      await w.deps.flags.refresh()
    }
    await ownRoles(true)
    try {
      const made = await call(P.owner, 'POST', `${org()}/roles`, { name: 'Writes specs', rights: ['specs.work'] })
      expect([made.status, made.body.error ?? null]).toEqual([201, null])
      expect((await call(P.owner, 'POST', `${org()}/roles/${made.body.id}/holders`, { to: [{ kind: 'person', id: P.orgViewer.userId }] })).status).toBeLessThan(300)
      for (const id of [projectId, source.projectId]) expect((await call(P.owner, 'PUT', of(id, `/members/${P.orgViewer.userId}`), { role: 'owner' })).status).toBe(200)
      expect(await unfinishedOf(projectId, P.orgViewer)).toMatchObject({ source: { key: source.key }, rest: 'notAllowed' })
      expect((await rest(projectId, P.orgViewer)).status).toBe(403)
      expect((await keep(projectId, P.orgViewer)).body).toMatchObject({ status: 'done', done: before('skills') })
    } finally {
      expect((await call(P.owner, 'PUT', of(source.projectId, `/members/${P.orgViewer.userId}`), { role: 'viewer' })).status).toBe(200)
      await w.t.admin`delete from org_roles where org_id = ${A}`
      await ownRoles(false)
    }
  })

  test('an owner of the new project who sees one feature of the old one alone: no more of it comes through the copy', async () => {
    const projectId = await stoppedAt('skills')
    minutes(3)
    const { id: checkout } = await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${source.projectId} and name = 'checkout'`)
    expect((await call(P.owner, 'PUT', of(projectId, `/members/${P.stranger.userId}`), { role: 'owner' })).status).toBe(200)
    expect((await call(P.owner, 'PUT', of(source.projectId, `/area-members/${P.stranger.userId}`), { role: 'editor', documentIds: [checkout] })).status).toBe(200)
    try {
      expect((await call(P.stranger, 'GET', of(source.projectId))).status).toBe(200)
      expect(await unfinishedOf(projectId, P.stranger)).toMatchObject({ source: null, rest: 'noSource' })
      expect((await rest(projectId, P.stranger)).status).toBe(404)
      expect(await recordOf(projectId)).toMatchObject({ status: 'failed', done: before('skills') })
    } finally {
      expect((await call(P.owner, 'DELETE', of(source.projectId, `/area-members/${P.stranger.userId}`))).status).toBe(204)
    }
  })

  test('a role that makes no projects any more copies none either', async () => {
    const projectId = await stoppedAt('skills')
    minutes(3)
    expect((await call(P.owner, 'PUT', of(projectId, `/members/${P.editor.userId}`), { role: 'owner' })).status).toBe(200)
    expect(await unfinishedOf(projectId, P.editor)).toMatchObject({ rest: 'yes' })
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${A} and user_id = ${P.editor.userId}`
    try {
      const seen = SpecProjectDetail.parse((await call(P.editor, 'GET', of(projectId))).body)
      // an organisation's Viewer archives nothing: the project says nothing to them
      expect(seen.unfinishedCopy ?? null).toBeNull()
      expect((await rest(projectId, P.editor)).status).toBe(403)
    } finally {
      await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${P.editor.userId}`
    }
  })
})

describe('what stops the rest', () => {
  test('no room for its files: 402, and nothing has begun', async () => {
    const own = await aSource()
    const flow = await picture(own, 'payments', 'flow.png', 320)
    await write(own.projectId, 'payments', `# Payments\n\n![Flow](${addressOf(flow)})\n`)
    const projectId = await stoppedAt('design', {}, own)
    minutes(3)
    const stored = await storedObjects()
    const full = { ...w.deps.objects, assertRoom: async () => Promise.reject(new ApiError('quota_exceeded')) }
    await expect(copyTheRest(envWith({ objects: full }), actor(), A, projectId)).rejects.toMatchObject({ code: 'quota_exceeded' })
    expect(await unfinishedOf(projectId)).toMatchObject({ state: 'failed', failedPart: 'design', error: 'interrupted' })
    expect(await storedObjects()).toBe(stored)
    // what is there already asks for no room again: only the parts that are left count
    const past = await stoppedAt('features', {}, own)
    minutes(3)
    await copyTheRest(envWith({ objects: full }), actor(), A, past)
    expect(await recordOf(past)).toMatchObject({ status: 'done' })
  })

  test('a limit: it stops at that part and says why, each time; the parts before it are there, and somebody can keep it so', async () => {
    const projectId = await stoppedAt('steering')
    minutes(3)
    const specs = { ...sctx, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: 9 } }
    for (let i = 0; i < 2; i++) {
      await copyTheRest(envWith({ specs }), actor(), A, projectId)
      expect(await unfinishedOf(projectId)).toMatchObject({ state: 'failed', failedPart: 'design', error: 'limit_reached', done: ['product', 'steering'] })
    }
    expect((await keep(projectId)).body).toMatchObject({ status: 'done', parts: ['product', 'steering'], done: ['product', 'steering'] })
    expect(await unfinishedOf(projectId)).toBeNull()
    const said = (await w.t.admin`select details from audit_events where action = 'specs.project.copied' and target_id = ${projectId} order by id`) as Array<{ details: { status: string; rest?: boolean } }>
    expect(said.map(({ details }) => [details.status, details.rest ?? null])).toEqual([['failed', true], ['failed', true], ['kept', null]])
  })

  test('the new project was archived while it was copied: the copy stops, and nothing is written into it', async () => {
    const projectId = await stoppedAt('steering')
    minutes(3)
    expect((await call(P.owner, 'DELETE', of(projectId))).status).toBe(202)
    expect((await rest(projectId)).status).toBe(404)
    await expect(copyTheRest(envWith(), actor(), A, projectId)).rejects.toMatchObject({ code: 'not_found' })
    expect((await call(P.owner, 'POST', of(projectId, '/restore'))).status).toBe(200)
    expect(await unfinishedOf(projectId)).toMatchObject({ state: 'failed', left: from('steering') })
  })

  test('a project that is no copy: 404', async () => {
    expect([(await rest(source.projectId)).status, (await keep(source.projectId)).status]).toEqual([404, 404])
  })
})

describe('keeping it as it is', () => {
  test('nothing says any more that something is missing, nothing is copied later, and the skills that every project has are there', async () => {
    const projectId = await stoppedAt('features')
    expect((await keep(projectId)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'copy_running' } })
    minutes(3)
    expect(await count('spec_documents', projectId)).toBe(12)
    const kept = await keep(projectId)
    expect([kept.status, kept.body]).toMatchObject([200, { status: 'done', parts: before('features'), done: before('features'), failedPart: null, error: null }])
    expect(await unfinishedOf(projectId)).toBeNull()
    // it was made without the built-in skills, the writing rules among them, since those of the old project were to come
    expect((await docsOf(projectId)).filter((d) => d.kind === 'skill')).toHaveLength(BUILTIN_SKILLS.length)
    expect((await rest(projectId)).body).toMatchObject({ status: 'done', done: before('features') })
    expect((await keep(projectId)).body).toMatchObject({ status: 'done', updatedAt: kept.body.updatedAt })
    expect(await count('spec_documents', projectId)).toBe(12 + BUILTIN_SKILLS.length)
    const said = (await w.t.admin`select details from audit_events where action = 'specs.project.copied' and target_id = ${projectId}`) as Array<{ details: unknown }>
    expect(said.map((s) => s.details)).toEqual([{ project_id: projectId, source_project_id: source.projectId, parts: before('features'), status: 'kept' }])
  })

  test('also when nothing was copied', async () => {
    const projectId = await stoppedAt('product')
    minutes(3)
    expect((await keep(projectId)).body).toMatchObject({ status: 'done', parts: [], done: [] })
    expect(await unfinishedOf(projectId)).toBeNull()
  })
})
