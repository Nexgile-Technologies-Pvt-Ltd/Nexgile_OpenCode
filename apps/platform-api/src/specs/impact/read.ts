/**
 * A report as one person reads it (IMP-1): entries of projects they may not see, test cases without the right to read
 * tests, and code of a repository they cannot open on its host are counted, never named. The numbers of the sentence on
 * top are the report's own, the same for everybody.
 */
import type { OrgTx, SpecRow } from '@nexgile/db'
import { IMPACT_CODE_GROUPS, IMPACT_GROUPS, IMPACT_LIMITS, type ImpactGroup, type ImpactReport, type ImpactStart, type SpecImpact } from '@nexgile/platform-client'
import { testsActionsOn } from '../../testing/authz.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { visibleProjectKeys } from '../project-requests/store.ts'
import type { StoredEntry, StoredGroup, StoredStart } from './join.ts'
import { startsOf } from './starts.ts'
import { designSha, oldOf, repositoriesOf, reportsOf, type AskedReport, type DoneReport, type ReportRepository } from './store.ts'

export interface Reader {
  userId: string
  /** Whether the person's session or token, and the organisation, let them read tests at all. */
  readsTests: boolean
}

/** What one person may open of a report. */
export interface Sees {
  project: (id: string) => boolean
  tests: (projectId: string) => boolean
  code: (gitRepositoryId: string) => boolean
}

interface ReadReport {
  report: DoneReport
  repositories: ReportRepository[]
  old: ImpactReport['old']
  projects: ReadonlySet<string>
  tests: ReadonlySet<string>
}
export interface ImpactRead {
  spec: SpecRow
  done: ReadReport | null
  open: AskedReport | null
  failedAt: Date | null
}

export async function readImpact(tx: OrgTx, spec: SpecRow, reader: Reader): Promise<ImpactRead> {
  const { done: report, open, failedAt } = await reportsOf(tx, spec.id)
  if (!report) return { spec, done: null, open, failedAt }
  const repositories = await repositoriesOf(tx, report.id)
  const ids = [...new Set([spec.projectId, ...IMPACT_GROUPS.filter((g) => !isCode(g)).flatMap((g) => Object.keys(report.groups[g].by))])]
  const projects = new Set([spec.projectId, ...(await visibleProjectKeys(tx, reader.userId, ids)).keys()])
  const tests = new Set<string>()
  if (reader.readsTests) for (const id of projects) if ((await testsActionsOn(tx, reader.userId, id))?.has('tests.read')) tests.add(id)
  const now = { startsKey: (await startsOf(tx, spec, report.names)).key, designSha: await designSha(tx, spec.id) }
  return { spec, done: { report, repositories, old: oldOf(report, now, repositories, IMPACT_LIMITS.commits), projects, tests }, open, failedAt }
}

const isCode = (group: (typeof IMPACT_GROUPS)[number]): boolean => (IMPACT_CODE_GROUPS as readonly string[]).includes(group)

/** The repositories of a report that the person cannot open on their host, where the organisation asks for that. */
export async function unreadRepositories(deps: Parameters<typeof repositoryNotRead>[0], input: { orgId: string; userId: string }, read: ImpactRead): Promise<Set<string>> {
  const out = new Set<string>()
  if (!read.done) return out
  const { groups, starts } = read.done.report
  const ids = new Set([...IMPACT_CODE_GROUPS.flatMap((g) => Object.keys(groups[g].by)), ...starts.flatMap((s) => (s.gitRepositoryId && s.things.length > 0 ? [s.gitRepositoryId] : []))])
  for (const repositoryId of ids) if (await repositoryNotRead(deps, { ...input, repositoryId })) out.add(repositoryId)
  return out
}

function groupJson(name: (typeof IMPACT_GROUPS)[number], group: StoredGroup, own: string, sees: Sees): ImpactGroup {
  const owner = isCode(name) ? sees.code : name === 'test_cases' ? (id: string) => sees.project(id) && sees.tests(id) : sees.project
  const entries = group.entries.filter((e) => owner(isCode(name) ? e.gitRepositoryId! : (e.projectId ?? own)))
  const hidden = Object.entries(group.by).reduce((n, [id, count]) => n + (owner(id) ? 0 : count), 0)
  return {
    total: group.total,
    hidden,
    entries: entries.map(({ projectId, gitRepositoryId: _, print: __, tested, ...e }: StoredEntry) => ({ ...e, tested: sees.tests(projectId ?? own) ? tested : null })),
  }
}

const startJson = ({ gitRepositoryId, ...s }: StoredStart, sees: Sees): ImpactStart => (gitRepositoryId && !sees.code(gitRepositoryId) ? { ...s, things: [] } : s)

export function impactJson(read: ImpactRead, unread: ReadonlySet<string>): SpecImpact {
  const { spec, done, open, failedAt } = read
  const json = (d: ReadReport): ImpactReport => {
    const { report, repositories } = d
    const sees: Sees = { project: (id) => d.projects.has(id), tests: (id) => d.tests.has(id), code: (id) => !unread.has(id) }
    return {
      id: report.id,
      askedAt: report.askedAt.toISOString(),
      askedByName: report.askedByName,
      finishedAt: report.finishedAt.toISOString(),
      names: report.names,
      starts: report.starts.map((s) => startJson(s, sees)),
      repositories: repositories.map((r) => ({ fullName: r.fullName, commit: r.commit, builtAt: r.builtAt.toISOString() })),
      counts: { ...report.counts, rulesWithoutTest: sees.tests(spec.projectId) ? report.counts.rulesWithoutTest : null },
      groups: Object.fromEntries(IMPACT_GROUPS.map((g) => [g, groupJson(g, report.groups[g], spec.projectId, sees)])) as ImpactReport['groups'],
      missing: report.missing,
      old: d.old,
    }
  }
  return {
    specId: spec.id,
    report: done && json(done),
    looking: open && { askedAt: open.askedAt.toISOString(), askedByName: open.askedByName, state: open.status === 'waiting' ? 'waiting' : 'queued', wake: open.wake },
    failedAt: failedAt?.toISOString() ?? null,
  }
}
