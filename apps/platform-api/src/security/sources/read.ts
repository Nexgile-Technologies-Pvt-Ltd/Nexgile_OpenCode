/**
 * Other scanners are read (SCN-3, docs/cloud/other-scanners.md): each hour, and when somebody asks for it. A reading of a scanner goes through its projects, one
 * after the other. What a page brings is kept at once, so a reading that is broken off, by a scanner that asks to wait or by a service that is started anew, goes
 * on where it stood. Only when the last page is there does the list of findings change, in one transaction: all of it, or nothing.
 *
 * - What is open there comes into the list (`addFindings`), with its number and its link.
 * - What was open and is not named any more is asked for by its name. Only when the scanner says that it is repaired, or knows it no more, it is closed here.
 *   When it gives no answer, or half of its pages, nothing is closed.
 * - Where states go both ways, what somebody said there holds here, unless somebody said something here since: that is written there (write.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { isOpenOrg } from '../../authz/halted.ts'
import { cleanText, cleanValue } from '../../audit/clean-text.ts'
import { noSecretsIn, withoutSecrets } from '../findings/clean.ts'
import { type ScannedRepository, withCode } from '../findings/code.ts'
import { addFindings, holdRepository, inParts, repositoryOf } from '../findings/take.ts'
import type { FindingActor } from '../findings/types.ts'
import type { SourcesEnv } from './env.ts'
import { takeResult } from './pipeline-take.ts'
import { reachThere } from './reach.ts'
import { followThere } from './said.ts'
import { GITLAB_ID, isLasting, type ScannerReader, SourceTrouble, type ThereEntry, type ThereNow, type ThereProject } from './scanner.ts'
import { dueProjects, entriesOf, followRepositories, holdSource, isByRepository, type ProjectRow, putProjects, readProject, readSource, type SourceRow, webAddress } from './store.ts'

export const DUE_JOB = 'security.sources_due'
export const READ_JOB = 'security.source_read'
const LAST = 'end'
/** The platform itself, at the word of a scanner. */
export const BY_SCANNER: FindingActor = { userId: null, audit: { type: 'system', id: null } }

/** `round`: the reading that goes on; without it, a new one begins. */
export const askForReading = ({ queue }: Pick<SourcesEnv, 'queue'>, tx: OrgTx, sourceId: string, { at, round, isSoon = false }: { at?: Date; round?: Date; isSoon?: boolean } = {}): Promise<unknown> =>
  queue.enqueue({ kind: READ_JOB, orgId: tx.orgId, payload: { sourceId, ...(round ? { round: round.toISOString() } : {}) }, maxAttempts: 5, isSoon, ...(at ? { runAt: at } : {}) }, tx)

/** The scanners whose hour is over. Each is moved on at once, so that two copies of the platform ask for it once. */
export async function askForDue(env: SourcesEnv): Promise<number> {
  const now = new Date(env.now())
  const due = await env.db.system('security.findings', (tx) => tx.named('security.sources_due')<{ id: string; orgId: string }>`
    with due as materialized (
      select s.org_id, s.id from security_sources s where not is_paused and next_read_at <= ${now} and ${isOpenOrg(tx, tx.fragment`s.org_id`)} order by next_read_at limit 500 for update skip locked)
    update security_sources s set next_read_at = ${new Date(now.getTime() + env.limits.everyMs)} from due where s.org_id = due.org_id and s.id = due.id returning s.id, s.org_id as "orgId"`, { name: 'security.sources_due' })
  for (const { id, orgId } of due) if (env.findings.isOn(orgId)) await env.db.withOrg(orgId, (tx) => askForReading(env, tx, id), { name: 'security.source_ask' })
  return due.length
}

type Read = 'done' | 'more' | 'trouble' | 'none' | { heldUntil: Date }

/** Reads a scanner until all of its projects are read, the time of a job is over (`more`), or it wants to be left alone. One copy of the platform does it at a time. */
export async function readScanner(env: SourcesEnv, orgId: string, sourceId: string, round: Date, signal?: AbortSignal): Promise<Read> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name })
  if (!env.findings.isOn(orgId)) return 'none'
  const from = env.now()
  const begun = await inOrg('security.source_begin', async (tx) => {
    const source = await readSource(tx, sourceId, { lock: true })
    if (!source || source.isPaused) return null
    const heldUntil = await holdSource(tx, sourceId, 'reading', new Date(from), env.limits.passMs + 60_000)
    return heldUntil ? { heldUntil } : { source }
  })
  if (!begun) return 'none'
  if (!begun.source) return { heldUntil: begun.heldUntil }
  const { source } = begun
  const until = from + env.limits.passMs
  try {
    const how = await readAll(env, orgId, source, round, until, signal)
    if (how === 'done') {
      await inOrg('security.source_end', (tx) => tx.named('security.source_end')`
        update security_sources set problem = null, problem_at = null, last_read_at = greatest(last_read_at, ${round}) where org_id = ${orgId} and id = ${sourceId}`)
    } else await inOrg('security.source_more', (tx) => askForReading(env, tx, sourceId, { round }))
    return how
  } catch (error) {
    if (!(error instanceof SourceTrouble)) throw error
    const { problem, op, status } = error
    const next = problem === 'wait' ? new Date(Math.max(env.now() + 1_000, error.until ?? 0)) : new Date(env.now() + (isLasting(problem) ? env.limits.everyMs : env.limits.againMs))
    env.logger.info('A scanner was not read to the end', { event: 'security.source.trouble', org_id: orgId, source_id: sourceId, kind: source.kind, problem, op, status })
    await inOrg('security.source_trouble', async (tx) => {
      await tx.named('security.source_trouble')`
        update security_sources set problem = ${problem}, problem_at = case when problem = ${problem} then problem_at else ${new Date(env.now())} end, next_read_at = ${next} where org_id = ${orgId} and id = ${sourceId}`
      // it goes on where it stood as soon as it may
      if (problem === 'wait') await askForReading(env, tx, sourceId, { at: next, round })
    })
    return 'trouble'
  } finally {
    await inOrg('security.source_release', (tx) => tx.named('security.source_release')`update security_sources set reading_until = null where org_id = ${orgId} and id = ${sourceId}`)
  }
}

async function readAll(env: SourcesEnv, orgId: string, source: SourceRow, round: Date, until: number, signal?: AbortSignal): Promise<'done' | 'more'> {
  if (isByRepository(source.kind)) await env.db.withOrg(orgId, (tx) => followRepositories(tx, source, round), { name: 'security.source_follow' })
  else await readProjects(env, orgId, source, round)
  for (;;) {
    const [project] = await env.db.withOrg(orgId, (tx) => dueProjects(tx, source.id, round), { name: 'security.source_next' })
    if (!project) return 'done'
    if (env.now() >= until || signal?.aborted || (await readOne(env, orgId, source, project, until, signal)) === 'more') return 'more'
  }
}

async function readProjects(env: SourcesEnv, orgId: string, source: SourceRow, round: Date): Promise<void> {
  const reader = await env.readerOf(orgId, source, null)
  let [next, isWhole]: [string | null, boolean] = [null, false]
  for (let page = 0; page < env.limits.projectPages; page++) {
    const found: { items: ThereProject[]; next: string | null } = await reader.projects!(next)
    next = found.next
    isWhole = next === null
    const items = noSecretsIn(found.items)
    const added = await env.db.withOrg(orgId, (tx) => putProjects(tx, source, items, { round, whole: false }), { name: 'security.source_projects' })
    for (const id of added) await place(env, orgId, reader, id, items)
    if (isWhole) break
  }
  if (isWhole) await env.db.withOrg(orgId, (tx) => putProjects(tx, source, [], { round, whole: true }), { name: 'security.source_projects' })
}

/** Which repository a new project is: by the address or the name that the scanner gives, or by its own name when only one repository has it. */
async function place(env: SourcesEnv, orgId: string, reader: ScannerReader, id: string, items: readonly ThereProject[]): Promise<void> {
  const row = await env.db.withOrg(orgId, (tx) => readProject(tx, id), { name: 'security.source_place' })
  const item = row && items.find((one) => one.key === row.key)
  if (!row || !item) return
  const about = reader.about ? await reader.about(item) : { branch: item.branch, repository: item.repository }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const names = [about.repository, item.name.split(':')[0]!].filter((one): one is string => !!one)
      const repositoryId = await repositoryNamed(tx, names)
      await tx.named('security.source_placed')`
        update security_source_projects set repository_id = coalesce(repository_id, ${repositoryId}), branch = coalesce(${about.branch?.slice(0, 255) ?? null}, branch) where org_id = ${orgId} and id = ${id} and not is_chosen`
    },
    { name: 'security.source_place' },
  )
}

/** `owner/name` of an address, in small letters. */
const nameIn = (word: string): string => word.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\//, '').replace(/^[^@/\s]+@[^:/\s]+[:/]/, '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/, '')

export async function repositoryNamed(tx: OrgTx, words: readonly string[]): Promise<string | null> {
  const rows = await tx.named('security.source_repositories_named')<{ id: string; fullName: string; provider: string; number: string }>`
    select id, lower(full_name) as "fullName", provider, split_part(external_id, '@', 1) as number from repositories where org_id = ${tx.orgId} and removed_at is null and provider <> 'import' order by full_name`
  for (const word of words.map(nameIn)) {
    const whole = rows.filter((row) => (word.startsWith(GITLAB_ID) ? row.provider === 'gitlab' && row.number === word.slice(GITLAB_ID.length) : row.fullName === word))
    if (whole.length === 1) return whole[0]!.id
    const last = rows.filter((row) => row.fullName.slice(row.fullName.lastIndexOf('/') + 1) === word)
    if (last.length === 1) return last[0]!.id
  }
  return null
}

/** One project. Trouble that is its own is written at it, and the others go on; `more`: the time of the job is over. */
async function readOne(env: SourcesEnv, orgId: string, source: SourceRow, project: ProjectRow, until: number, signal?: AbortSignal): Promise<'done' | 'more'> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name })
  try {
    const repository = await inOrg('security.source_repository', (tx) => repositoryOf(tx, project.repositoryId!))
    if (source.kind === 'pipeline') await takeResult(env, orgId, source, project, repository)
    else if ((await readEntries(env, orgId, source, project, repository, until, signal)) === 'more') return 'more'
    return 'done'
  } catch (error) {
    if (!(error instanceof SourceTrouble) || !OF_ONE.has(error.problem)) throw error
    await inOrg('security.source_project_trouble', (tx) => tx.named('security.source_project_trouble')`
      update security_source_projects set problem = ${error.problem}, tried_at = ${new Date(env.now())}, reading_id = null, reading_at = null, reading_next = null where org_id = ${orgId} and id = ${project.id}`)
    await inOrg('security.source_pages_drop', (tx) => tx.named('security.source_pages_drop')`delete from security_source_pages where org_id = ${orgId} and project_id = ${project.id}`)
    return 'done'
  }
}
/** What concerns one project: the scanner itself answers. */
const OF_ONE: ReadonlySet<string> = new Set(['no_right', 'not_there', 'not_switched_on', 'connection_gone', 'too_many', 'no_file', 'file_unreadable'])

interface Reading {
  id: string
  at: Date
  /** Where the next page begins; `end` after the last one. */
  next: string | null
}

async function readEntries(env: SourcesEnv, orgId: string, source: SourceRow, project: ProjectRow, repository: ScannedRepository & { defaultBranch: string | null }, until: number, signal?: AbortSignal): Promise<'done' | 'more'> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name })
  const reader = await env.readerOf(orgId, source, repository)
  const there: ThereProject = { ...project, key: isByRepository(source.kind) ? repository.fullName : project.key, branch: project.branch ?? repository.defaultBranch }
  let reading = await inOrg('security.source_reading', (tx) => beginReading(env, tx, project.id))
  if (!reading) return 'done'
  while (reading.next !== LAST) {
    if (env.now() >= until || signal?.aborted) return 'more'
    const page = await reader.open(there, reading.next)
    const next: string | null = page.next === null ? LAST : page.next
    const on: Reading = reading
    const kept: { next: string } | null = await inOrg('security.source_page', (tx) => keepPage(env, tx, project.id, on, cleanValue(noSecretsIn(page.entries)) as ThereEntry[], next))
    // another copy of the platform reads it: that one goes on
    if (!kept) return 'done'
    reading = { ...reading, next: kept.next }
  }

  const { entries, known } = await inOrg('security.source_read_pages', async (tx) => {
    const pages = await tx.named('security.source_pages')<{ entries: ThereEntry[] }>`select entries from security_source_pages where org_id = ${orgId} and project_id = ${project.id} order by n`
    // a list that was ordered anew between two pages names an entry twice
    const byKey = new Map(pages.flatMap((page) => page.entries).map((entry) => [entry.key, entry]))
    return { entries: [...byKey.values()].slice(0, env.limits.entries), known: await entriesOf(tx, project.id) }
  })
  const named = new Set(entries.map(({ key }) => key))
  const missing = known.filter(({ key, state, wants }) => state === 'open' && wants === null && !named.has(key)).slice(0, env.limits.looks).map(({ key }) => key)
  const looked = new Map<string, ThereNow>()
  for (let i = 0; i < missing.length && env.now() < until && !signal?.aborted; i += env.limits.looksAtOnce) {
    for (const [key, now] of await reader.look(there, missing.slice(i, i + env.limits.looksAtOnce))) looked.set(key, { ...now, said: now.said === null ? null : cleanText(withoutSecrets(now.said)).slice(0, 2_000) })
  }

  const branch = project.branch ?? repository.defaultBranch ?? 'main'
  const isKnown = new Set(known.map(({ key }) => key))
  const findings = await withLines(env, orgId, repository, branch, entries, isKnown)
  await inOrg('security.source_take', (tx) => take(env, tx, source, project.id, reading!, { repositoryId: repository.id, branch, entries, findings, looked }))
  return 'done'
}
/** The reading that is under way, or a new one. Null: the project is not there any more. */
async function beginReading(env: SourcesEnv, tx: OrgTx, projectId: string): Promise<Reading | null> {
  const row = await readProject(tx, projectId, { lock: true })
  if (!row) return null
  const now = new Date(env.now())
  if (row.readingId && now.getTime() - row.readingAt!.getTime() < env.limits.readingMs) return { id: row.readingId, at: row.readingAt!, next: row.readingNext }
  const id = Bun.randomUUIDv7()
  await tx.named('security.source_pages_drop')`delete from security_source_pages where org_id = ${tx.orgId} and project_id = ${projectId}`
  await tx.named('security.source_reading_begin')`update security_source_projects set reading_id = ${id}, reading_at = ${now}, reading_next = null, tried_at = null where org_id = ${tx.orgId} and id = ${projectId}`
  return { id, at: now, next: null }
}

/** Keeps a page, when nobody else kept it. */
async function keepPage(env: SourcesEnv, tx: OrgTx, projectId: string, reading: Reading, entries: readonly ThereEntry[], next: string): Promise<{ next: string } | null> {
  const row = await readProject(tx, projectId, { lock: true })
  if (row?.readingId !== reading.id || row.readingNext !== reading.next) return null
  const [{ n, all }] = (await tx.named('security.source_pages_count')<{ n: number; all: number }>`
    select count(*)::int as n, coalesce(sum(jsonb_array_length(entries)), 0)::int as all from security_source_pages where org_id = ${tx.orgId} and project_id = ${projectId}`) as [{ n: number; all: number }]
  await tx.named('security.source_page_put')`insert into security_source_pages (org_id, project_id, n, entries) values (${tx.orgId}, ${projectId}, ${n}, ${JSON.stringify(entries)}::text::jsonb)`
  // more than the list takes in at once: the first ones are read, and nothing is closed because of the others
  const after = n + 1 >= env.limits.pages || all + entries.length >= env.limits.entries || next === reading.next ? LAST : next
  await tx.named('security.source_page_next')`update security_source_projects set reading_next = ${after} where org_id = ${tx.orgId} and id = ${projectId}`
  return { next: after }
}

/** The findings with the lines around them, which only new ones need: a known one is known by its key. */
async function withLines(env: SourcesEnv, orgId: string, repository: ScannedRepository, branch: string, entries: readonly ThereEntry[], isKnown: ReadonlySet<string>) {
  const findings = entries.map(({ finding }) => finding)
  const fresh = entries.flatMap(({ key, finding }, i) => (!isKnown.has(key) && finding.path && finding.startLine && !finding.dependency ? [i] : []))
  if (fresh.length === 0) return findings
  const code = await env.codeAt(orgId, repository, { branch, commit: null }).catch(() => null)
  const read = await withCode(fresh.map((i) => findings[i]!), repository.fullName, code?.read ?? null, env.now)
  fresh.forEach((i, n) => (findings[i] = read[n]!))
  return findings
}

/** Everything that a reading says comes in at once. */
async function take(
  env: SourcesEnv, tx: OrgTx, source: SourceRow, projectId: string, reading: Reading,
  { repositoryId, branch, entries, findings, looked }: { repositoryId: string; branch: string; entries: readonly ThereEntry[]; findings: Awaited<ReturnType<typeof withLines>>; looked: ReadonlyMap<string, ThereNow> },
): Promise<void> {
  const row = await readProject(tx, projectId, { lock: true })
  // it was read by another copy, or somebody gave it another repository
  if (row?.readingId !== reading.id || row.repositoryId !== repositoryId) return
  await holdRepository(tx, repositoryId)
  const now = new Date(env.now())
  const before = new Map((await entriesOf(tx, projectId)).map((entry) => [entry.key, entry]))
  const over = [...looked].filter(([key, { state }]) => before.has(key) && (state === 'fixed' || state === 'gone'))
  // one finding may be several entries: it is gone when the scanner names none of them any more, in none of its projects
  const gone = await onlyThese(tx, source.id, projectId, over.map(([key]) => key))
  const taken = await addFindings(tx, env.findings, BY_SCANNER, {
    repositoryId, branch, seenAt: reading.at, source: { kind: 'scanner', name: source.name }, findings, whole: gone.length > 0 ? { areas: ['security'], only: gone } : null,
  })
  // what was written there after these pages were read is newer than they are
  const isOlder = ({ key }: { key: string }): boolean => (before.get(key)?.writtenAt ?? reading.at) > reading.at
  const rows = entries.map(({ key, number, url, finding }, i) => ({ key, finding_id: taken.findings[i]!.id, number: number?.slice(0, 100) || null, url: webAddress(url), fixed_in: finding.dependency?.fixedIn?.slice(0, 200) || null }))
  await inParts(rows, (json) => tx.named('security.source_entries_put')`
    insert into security_source_entries as e (org_id, project_id, key, finding_id, number, url, state, fixed_in, first_seen_at, last_seen_at)
    select ${tx.orgId}::uuid, ${projectId}::uuid, r.key, r.finding_id, r.number, r.url, 'open', r.fixed_in, ${reading.at}::timestamptz, ${reading.at}::timestamptz
    from jsonb_to_recordset(${json}::text::jsonb) as r(key text, finding_id uuid, number text, url text, fixed_in text)
    on conflict (org_id, project_id, key) do update set finding_id = excluded.finding_id, number = excluded.number, url = excluded.url, state = case when e.written_at > ${reading.at} then e.state else 'open' end,
      said = case when e.written_at > ${reading.at} then e.said end, fixed_in = excluded.fixed_in, last_seen_at = excluded.last_seen_at`)
  const others = [...looked].filter(([key, { state }]) => before.has(key) && state !== 'open').map(([key, { state, said }]) => ({ key, state, said: said?.slice(0, 2_000) || null }))
  await inParts(others, (json) => tx.named('security.source_entries_now')`
    update security_source_entries e set state = r.state, said = r.said from jsonb_to_recordset(${json}::text::jsonb) as r(key text, state text, said text) where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.key = r.key`)
  const isOpen = new Set(entries.filter((entry) => !isOlder(entry)).map(({ key }) => key))
  if (source.writesBack) await followThere(tx, { ...env.findings, queue: env.queue }, source, projectId, { before, isOpen, looked })
  await reachThere(tx, source.name, now, entries.flatMap(({ reach }, i) => (reach ? [{ id: taken.findings[i]!.id, reach }] : [])))
  await tx.named('security.source_pages_drop')`delete from security_source_pages where org_id = ${tx.orgId} and project_id = ${projectId}`
  await tx.named('security.source_project_read')`
    update security_source_projects set last_read_at = ${reading.at}, tried_at = ${reading.at}, problem = null, reading_id = null, reading_at = null, reading_next = null,
      open = (select count(*)::int from security_source_entries e where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.state = 'open')
    where org_id = ${tx.orgId} and id = ${projectId}`
}

/** The findings of these entries that no other entry of this scanner still names. */
async function onlyThese(tx: OrgTx, sourceId: string, projectId: string, keys: readonly string[]): Promise<string[]> {
  if (keys.length === 0) return []
  const rows = await tx.named('security.source_only')<{ id: string }>`
    with mine as (select value as key from jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    select distinct e.finding_id as id from security_source_entries e join mine on mine.key = e.key where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and not exists (
      select 1 from security_source_entries o join security_source_projects p on p.org_id = o.org_id and p.id = o.project_id and p.source_id = ${sourceId}
      where o.org_id = e.org_id and o.finding_id = e.finding_id and o.state = 'open' and not (o.project_id = ${projectId} and o.key in (select key from mine)))`
  return rows.map(({ id }) => id)
}
