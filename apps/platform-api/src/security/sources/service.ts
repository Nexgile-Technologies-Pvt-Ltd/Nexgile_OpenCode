/**
 * Which scanners an organisation reads (SCN-3). Owners and Admins say so. Nothing is kept before the scanner answered: a key that it refuses is not stored. A key
 * is stored encrypted and never shown again, not even in part.
 */
import type { OrgTx } from '@nexgile/db'
import {
  type AddFindingSourceBody, type ChangeFindingSourceBody, FINDING_SOURCE_LIMITS as L, type FindingSource, type FindingSourceProblem, type FindingSourceProject,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { EncryptForOrg } from '../../notifications/email-data.ts'
import { holdsWords } from '../../text-search/looked-for.ts'
import type { OpenRepositories } from '../findings/access.ts'
import { inOpenRepository } from '../findings/rows.ts'
import { settle } from '../findings/settle.ts'
import { byWhom, holdRepository } from '../findings/take.ts'
import type { FindingActor } from '../findings/types.ts'
import type { SourcesEnv } from './env.ts'
import { readableStreams } from './github.ts'
import { askForReading, READ_JOB } from './read.ts'
import { askForWriting } from './said.ts'
import { SourceTrouble } from './scanner.ts'
import { SONAR_CLOUD } from './sonarqube.ts'
import { encryptedKey, isByRepository, readProject, readSource, REPOSITORY_HOSTS, type SourceKind, type SourceRow } from './store.ts'

export interface SourceServiceEnv extends SourcesEnv {
  encrypt: EncryptForOrg
}

const wrong = (field: string, message: string, reason?: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${field}`, message, ...(reason ? { reason } : {}) }] })
const refused = (reason: string, sentence: string, more: Record<string, unknown> = {}) => new ApiError('conflict', sentence, { details: { reason, ...more } })
const NAMES: Readonly<Record<SourceKind, string>> = { github: 'GitHub', gitlab: 'GitLab', sonarqube: 'SonarQube', snyk: 'Snyk', pipeline: 'Pipeline' }

/** The address of a server of one's own, without what does not belong to it. */
function serverAddress(address: string): string {
  if (!URL.canParse(address)) throw wrong('address', 'is not an address such as https://sonar.example.com')
  const { protocol, username, password, origin, pathname } = new URL(address)
  if (protocol !== 'https:' || username || password) throw wrong('address', 'must begin with https:// and hold no name and no password')
  return `${origin}${pathname.replace(/\/+$/, '')}`
}

/** What a person can do about a scanner that does not answer as it should, at the field that they typed. */
function troubleOf(kind: SourceKind, error: unknown): unknown {
  if (!(error instanceof SourceTrouble)) return error
  const { problem } = error
  if (problem === 'wait' || problem === 'away') return refused(problem, `${NAMES[kind]} gives no answer now. Try again in a few minutes.`)
  if (problem === 'key_refused' || problem === 'no_right') return wrong('key', problem === 'no_right' ? 'may not read the projects there' : `is refused by ${NAMES[kind]}`, problem)
  if (problem === 'not_there') return kind === 'snyk' ? wrong('account', 'is not an organisation that this key may read', problem) : wrong('address', `is not a ${NAMES[kind]}`, problem)
  return wrong(kind === 'snyk' ? 'key' : 'address', problem === 'address_refused' ? 'cannot be called from here' : `does not answer like ${NAMES[kind]}`, problem)
}

/** The scanner says that this key reads something, before the key is kept. */
async function tried(env: SourceServiceEnv, source: Pick<SourceRow, 'kind' | 'address' | 'account'>, key: string): Promise<void> {
  try {
    await env.readerWith(source, key).projects!(null)
  } catch (error) {
    throw troubleOf(source.kind, error)
  }
}

/** There is something to read: for GitHub the right as well, which somebody gives on GitHub's own page. */
async function assertRepositories(tx: OrgTx, kind: SourceKind): Promise<void> {
  const hosts = JSON.stringify(REPOSITORY_HOSTS[kind] ?? [])
  const [row] = await tx.named('security.source_hosts')<{ n: number }>`
    select count(*)::int as n from repositories where org_id = ${tx.orgId} and removed_at is null and provider = any(array(select jsonb_array_elements_text(${hosts}::text::jsonb)))`
  if (row!.n === 0) throw refused('no_repository', kind === 'pipeline' ? 'No repository of GitHub or GitLab is connected.' : `No repository of ${NAMES[kind]} is connected.`)
  if (kind !== 'github') return
  const granted = await tx.named('security.source_granted')<{ permissions: Record<string, string> }>`select permissions from git_installations where org_id = ${tx.orgId} and provider = 'github' and removed_at is null and suspended_at is null limit 100`
  if (!granted.some(({ permissions }) => readableStreams(permissions).length > 0)) {
    throw refused('no_right', 'The app on GitHub may not read the alerts yet. Whoever looks after it gives it the right to read "Code scanning alerts", "Secret scanning alerts" or "Dependabot alerts".')
  }
}

export async function addSource(env: SourceServiceEnv, orgId: string, actor: FindingActor, body: AddFindingSourceBody): Promise<string> {
  const kind = body.kind
  const [address, account] = [
    body.kind === 'sonarqube' ? (body.address ? serverAddress(body.address) : SONAR_CLOUD) : body.kind === 'snyk' ? body.address! : null,
    body.kind === 'sonarqube' || body.kind === 'snyk' ? (body.account ?? null) : null,
  ]
  if (body.kind === 'sonarqube' && address === SONAR_CLOUD && !account) throw wrong('account', 'is needed for the cloud: the key of your organisation there')
  const key = body.kind === 'sonarqube' || body.kind === 'snyk' ? body.key : null
  if (key) await tried(env, { kind, address, account }, key)
  const now = new Date(env.now())
  const id = Bun.randomUUIDv7()
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('security.sources_hold')`select pg_advisory_xact_lock(hashtextextended(${`security_sources:${orgId}`}, 0))`
      const there = await tx.named('security.sources_there')<{ kind: SourceKind; name: string; address: string | null; account: string | null; result: string | null }>`
        select kind, name, address, account, settings ->> 'result' as result from security_sources where org_id = ${orgId}`
      if (there.length >= L.sources) throw new ApiError('limit_reached', `An organisation reads at most ${L.sources} scanners.`, { details: { limit: 'finding_sources', max: L.sources } })
      const result = body.kind === 'pipeline' ? body.result : null
      if (there.some((one) => one.kind === kind && one.address === address && one.account === account && one.result === result)) throw refused('is_there', 'This scanner is read already.')
      if (isByRepository(kind)) await assertRepositories(tx, kind)
      const names = new Set(there.map(({ name }) => name.toLowerCase()))
      const base = NAMES[kind]
      const name = [base, ...Array.from({ length: L.sources }, (_, n) => `${base} (${n + 2})`)].find((one) => !names.has(one.toLowerCase()))!
      const writesBack = 'writesBack' in body && body.writesBack === true
      await tx.named('security.source_insert')`
        insert into security_sources (org_id, id, kind, name, address, account, settings, credential, takes_new, writes_back, next_read_at, created_by, created_at, changed_at)
        values (${orgId}, ${id}, ${kind}, ${name}, ${address}, ${account}, ${JSON.stringify(result ? { result } : {})}::text::jsonb, ${key ? await encryptedKey(tx, env.encrypt, id, key) : null}, ${body.takesNew ?? true}, ${writesBack},
          ${new Date(now.getTime() + env.limits.everyMs)}, ${actor.userId}, ${now}, ${now})`
      await env.findings.audit.record({ action: 'security.source_added', orgId, target: { type: 'security_source', id }, outcome: 'success', details: { kind, calledAs: name, writesBack }, ...byWhom(actor) }, tx)
      await askForReading(env, tx, id, { isSoon: true })
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'security.source_add' },
  )
  return id
}

export async function changeSource(env: SourceServiceEnv, orgId: string, actor: FindingActor, id: string, body: ChangeFindingSourceBody): Promise<void> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { ...(actor.userId ? { userId: actor.userId } : {}), name })
  const was = await inOrg('security.source_get', (tx) => readSource(tx, id))
  if (!was) throw new ApiError('not_found')
  if (body.key !== undefined && !was.hasKey) throw wrong('key', 'is not used for this scanner')
  if (body.result !== undefined && was.kind !== 'pipeline') throw wrong('result', 'is for the results of a pipeline')
  if (body.writesBack && was.kind === 'pipeline') throw wrong('writesBack', 'does not go with files')
  if (body.key !== undefined) await tried(env, was, body.key)
  await inOrg('security.source_change', async (tx) => {
    const now = await readSource(tx, id, { lock: true })
    if (!now) throw new ApiError('not_found')
    if (now.version !== body.version) throw refused('changed', 'Somebody else changed this scanner. Look at it again.', { version: now.version })
    const next = { takesNew: body.takesNew ?? now.takesNew, writesBack: body.writesBack ?? now.writesBack, isPaused: body.isPaused ?? now.isPaused, result: body.result ?? now.settings.result ?? null }
    const changed = (['takesNew', 'writesBack', 'isPaused'] as const).filter((name) => next[name] !== now[name])
    const isOther = next.result !== (now.settings.result ?? null)
    if (changed.length === 0 && !isOther && body.key === undefined) return
    const at = new Date(env.now())
    await tx.named('security.source_update')`
      update security_sources set takes_new = ${next.takesNew}, writes_back = ${next.writesBack}, is_paused = ${next.isPaused}, settings = ${JSON.stringify(next.result ? { result: next.result } : {})}::text::jsonb,
        credential = ${body.key === undefined ? tx.fragment`credential` : tx.fragment`${await encryptedKey(tx, env.encrypt, id, body.key)}`}, version = version + 1, changed_at = ${at} where org_id = ${orgId} and id = ${id}`
    if (isOther) await tx.named('security.source_result_other')`update security_source_projects set last_ref = null, last_read_at = null, tried_at = null where org_id = ${orgId} and source_id = ${id}`
    // what the scanner did not take with the old key, it may take with the new one
    if (body.key !== undefined || changed.includes('writesBack')) {
      await tx.named('security.source_try_again')`
        update security_source_entries e set refused = null from security_source_projects p where e.org_id = ${orgId} and p.org_id = e.org_id and p.id = e.project_id and p.source_id = ${id} and e.refused is not null`
    }
    if (changed.includes('writesBack') && !next.writesBack) {
      await tx.named('security.source_wants_nothing')`
        update security_source_entries e set wants = null, wants_at = null, tries = 0 from security_source_projects p where e.org_id = ${orgId} and p.org_id = e.org_id and p.id = e.project_id and p.source_id = ${id} and e.wants is not null`
    }
    await env.findings.audit.record(
      {
        action: 'security.source_changed', orgId, target: { type: 'security_source', id }, outcome: 'success', ...byWhom(actor),
        details: { kind: now.kind, calledAs: now.name, takesNew: next.takesNew, writesBack: next.writesBack, isPaused: next.isPaused, accessRenewed: body.key !== undefined },
      },
      tx,
    )
    if (next.isPaused) return
    await askForReading(env, tx, id, { isSoon: true })
    if (next.writesBack) await askForWriting(env.queue, tx, id)
  })
}

/** It is not read any more. What it found stays in the list: nobody says that it is repaired. */
export async function removeSource(env: SourcesEnv, orgId: string, actor: FindingActor, id: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const [gone] = await tx.named('security.source_delete')<{ kind: SourceKind; name: string }>`delete from security_sources where org_id = ${orgId} and id = ${id} returning kind, name`
      if (!gone) throw new ApiError('not_found')
      await env.findings.audit.record({ action: 'security.source_removed', orgId, target: { type: 'security_source', id }, outcome: 'success', details: { kind: gone.kind, calledAs: gone.name }, ...byWhom(actor) }, tx)
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'security.source_remove' },
  )
}

/** Somebody wants to see now what is there. A scanner that asked to wait is not asked before its time. */
export async function readNow(env: SourcesEnv, orgId: string, id: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const source = await readSource(tx, id, { lock: true })
      if (!source) throw new ApiError('not_found')
      if (source.isPaused) throw refused('paused', 'This scanner is not read now. Let it go on first.')
      if (source.problem === 'wait' && source.nextReadAt.getTime() > env.now()) throw refused('wait', `${source.name} asked not to be read before then.`, { until: source.nextReadAt.toISOString() })
      await askForReading(env, tx, id, { isSoon: true })
    },
    { name: 'security.source_read_now' },
  )
}

/** Which repository a project is, and whether it is read. What it found in another repository before is not there any more. */
export async function setProject(env: SourcesEnv, orgId: string, actor: FindingActor, sourceId: string, projectId: string, body: { isOn: boolean; repositoryId?: string | null | undefined }): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const source = await readSource(tx, sourceId, { lock: true })
      const project = await readProject(tx, projectId, { lock: true })
      if (!source || project?.sourceId !== sourceId) throw new ApiError('not_found')
      const repositoryId = body.repositoryId === undefined ? project.repositoryId : body.repositoryId
      const isOther = repositoryId !== project.repositoryId
      if (!isOther && body.isOn === project.isOn) return
      if (isOther && isByRepository(source.kind)) throw wrong('repositoryId', 'is that of the project itself')
      if (isOther && repositoryId !== null) {
        const [known] = await tx.named('security.source_repository_there')<{ id: string }>`select id from repositories where org_id = ${orgId} and id = ${repositoryId} and removed_at is null and provider <> 'import'`
        if (!known) throw wrong('repositoryId', 'is not a repository of this organisation')
      }
      const now = new Date(env.now())
      if (isOther && project.repositoryId !== null) {
        await holdRepository(tx, project.repositoryId)
        const ids = (await tx.named('security.source_leave')<{ id: string }>`
          update security_finding_places l set gone_at = ${now}, gone_why = 'taken_out' where l.org_id = ${orgId} and l.source_kind = 'scanner' and l.source_name = ${source.name} and l.gone_at is null and l.finding_id in (
              select e.finding_id from security_source_entries e where e.org_id = ${orgId} and e.project_id = ${projectId} and not exists (
                select 1 from security_source_entries o join security_source_projects p on p.org_id = o.org_id and p.id = o.project_id and p.source_id = ${sourceId}
                where o.org_id = e.org_id and o.finding_id = e.finding_id and o.state = 'open' and o.project_id <> ${projectId}))
          returning l.finding_id as id`).map(({ id }) => id)
        await settle(tx, now, [...new Set(ids)], { because: 'taken_out' })
        await tx.named('security.source_entries_leave')`delete from security_source_entries where org_id = ${orgId} and project_id = ${projectId}`
        await tx.named('security.source_pages_drop')`delete from security_source_pages where org_id = ${orgId} and project_id = ${projectId}`
      }
      await tx.named('security.source_project_set')`
        update security_source_projects set is_on = ${body.isOn}, repository_id = ${repositoryId}, is_chosen = is_chosen or ${isOther}, problem = null, tried_at = null,
          last_read_at = case when ${isOther} then null else last_read_at end, open = case when ${isOther} then 0 else open end, reading_id = null, reading_at = null, reading_next = null
        where org_id = ${orgId} and id = ${projectId}`
      await env.findings.audit.record(
        { action: 'security.source_project_changed', orgId, target: { type: 'security_source', id: sourceId }, outcome: 'success', details: { projectId, repositoryId, isOn: body.isOn }, ...byWhom(actor) },
        tx,
      )
      if (body.isOn && repositoryId !== null && !source.isPaused) await askForReading(env, tx, sourceId, { isSoon: true })
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'security.source_project_set' },
  )
}

// ── what the page shows ─────────────────────────────────────────────────────

interface SeesProjects {
  open: OpenRepositories
  mayManage: boolean
}
/** Projects of repositories that the person may open. One without a repository is seen by whoever can give it one. */
const seenProjects = (tx: OrgTx, { open, mayManage }: SeesProjects) => tx.fragment`(case when p.repository_id is null then ${mayManage} else ${inOpenRepository(tx, tx.fragment`p.repository_id`, open)} end)`

type ShownRow = SourceRow & { on: number; all: number; unplaced: number; troubled: number; open: number; toWrite: number; refused: number; isReading: boolean }

/** A reading that was asked for counts as one: the page shows it from the press on, and looks again soon. */
export async function shownSources(tx: OrgTx, now: Date, sees: SeesProjects, id?: string): Promise<FindingSource[]> {
  const rows = await tx.named('security.sources_shown')<ShownRow>`
    select s.id, s.kind, s.name, s.address, s.account, s.settings, s.credential is not null as "hasKey", s.takes_new as "takesNew", s.writes_back as "writesBack", s.is_paused as "isPaused", s.problem, s.problem_at as "problemAt",
      s.last_read_at as "lastReadAt", s.next_read_at as "nextReadAt", s.version, coalesce(s.reading_until > ${now}, false) or (not s.is_paused and s.id::text in (
        select j.payload->>'sourceId' from jobs j where j.org_id = ${tx.orgId} and j.kind = ${READ_JOB} and j.status in ('queued', 'running') and j.run_at <= ${new Date(now.getTime() + 5_000)})) as "isReading", n.*, e.*
    from security_sources s
      cross join lateral (
        select count(*) filter (where p.is_on and p.is_there and p.repository_id is not null)::int as "on", count(*) filter (where p.is_there)::int as "all", count(*) filter (where p.is_there and p.is_on and p.repository_id is null)::int as unplaced,
          count(*) filter (where p.is_there and p.is_on and p.problem is not null)::int as troubled, coalesce(sum(p.open), 0)::int as open
        from security_source_projects p where p.org_id = s.org_id and p.source_id = s.id and ${seenProjects(tx, sees)}) n
      cross join lateral (
        select count(*) filter (where e.wants is not null)::int as "toWrite", count(*) filter (where e.refused is not null)::int as refused
        from security_source_projects p join security_source_entries e on e.org_id = p.org_id and e.project_id = p.id and (e.wants is not null or e.refused is not null)
        where p.org_id = s.org_id and p.source_id = s.id and ${seenProjects(tx, sees)}) e
    where s.org_id = ${tx.orgId} ${id ? tx.fragment`and s.id = ${id}` : tx.fragment``} order by lower(s.name)`
  return rows.map((row) => ({
    id: row.id, kind: row.kind, name: row.name, address: row.address, account: row.account, result: row.settings.result ?? null, hasKey: row.hasKey, takesNew: row.takesNew, writesBack: row.writesBack, mayWriteBack: row.kind !== 'pipeline',
    isPaused: row.isPaused, isReading: row.isReading, problem: row.problem as FindingSourceProblem | null, problemAt: row.problemAt?.toISOString() ?? null, lastReadAt: row.lastReadAt?.toISOString() ?? null, nextReadAt: row.nextReadAt.toISOString(),
    projects: { on: row.on, all: row.all, unplaced: row.unplaced, troubled: row.troubled }, open: row.open, toWrite: row.toWrite, refused: row.refused, version: row.version,
  }))
}

interface ShownProjectRow {
  id: string
  name: string
  url: string | null
  branch: string | null
  repositoryId: string | null
  repositoryName: string | null
  isOn: boolean
  isThere: boolean
  problem: FindingSourceProblem | null
  lastReadAt: Date | null
  open: number
  /** The name as the database writes it in small letters: here it can be another word, in some languages. */
  sort: string
}

const cursorOf = (row: ShownProjectRow): string => Buffer.from(JSON.stringify([row.sort, row.id])).toString('base64url')
function readCursor(cursor: string): [string, string] {
  try {
    const [name, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as [unknown, unknown]
    if (typeof name === 'string' && !name.includes('\0') && typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return [name, id]
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that this list gave' }] })
}

export async function shownProjects(
  tx: OrgTx, sees: SeesProjects, sourceId: string, { query, only, limit, cursor, id }: { query?: string | undefined; only?: 'unplaced' | 'troubled' | undefined; limit: number; cursor?: string | undefined; id?: string },
): Promise<{ items: FindingSourceProject[]; nextCursor: string | null; total: number }> {
  if (!(await readSource(tx, sourceId))) throw new ApiError('not_found')
  const after = cursor === undefined ? null : readCursor(cursor)
  const from = tx.fragment`from security_source_projects p left join repositories r on r.org_id = p.org_id and r.id = p.repository_id where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and ${seenProjects(tx, sees)}
    ${id ? tx.fragment`and p.id = ${id}` : tx.fragment`and p.is_there`} and ${holdsWords(tx, tx.fragment`concat_ws(' ', p.name, r.full_name)`, query)}
    ${only === 'unplaced' ? tx.fragment`and p.repository_id is null and p.is_on` : only === 'troubled' ? tx.fragment`and p.problem is not null and p.is_on` : tx.fragment``}`
  const rows = await tx.named('security.source_projects')<ShownProjectRow>`
    select p.id, p.name, p.url, p.branch, p.repository_id as "repositoryId", r.full_name as "repositoryName", p.is_on as "isOn", p.is_there as "isThere", p.problem, p.last_read_at as "lastReadAt", p.open, lower(p.name) as sort
    ${from} ${after ? tx.fragment`and (lower(p.name), p.id) > (${after[0]}, ${after[1]}::uuid)` : tx.fragment``} order by lower(p.name), p.id limit ${limit + 1}`
  const [counted] = await tx.named('security.source_projects_count')<{ n: number }>`select count(*)::int as n ${from}`
  const items = rows.slice(0, limit)
  return {
    items: items.map(({ repositoryId, repositoryName, lastReadAt, sort: _sort, ...row }) => ({ ...row, repository: repositoryId ? { id: repositoryId, fullName: repositoryName ?? '' } : null, lastReadAt: lastReadAt?.toISOString() ?? null })),
    nextCursor: rows.length > limit ? cursorOf(items.at(-1)!) : null, total: counted!.n,
  }
}
