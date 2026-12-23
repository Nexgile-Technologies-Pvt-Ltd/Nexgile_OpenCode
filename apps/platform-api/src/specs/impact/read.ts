/**
 * A report as one person reads it (IMP-1): entries of projects they may not see, test cases without the right to read
 * tests, and code of a repository they cannot open on its host are counted, never named. The numbers of the sentence on
 * top are the report's own, the same for everybody. An entry is open while nobody marked it as it is now (`marks.ts`);
 * only those the reader may open are counted, because nobody else's can be asked of them.
 */
import type { OrgTx, SpecRow } from '@nexgile/db'
import { IMPACT_CODE_GROUPS, IMPACT_GROUPS, IMPACT_LIMITS, workItemKey, type ImpactGroup, type ImpactGroupName, type ImpactHold, type ImpactReport, type ImpactStart, type SpecImpact } from '@nexgile/platform-client'
import { testsActionsOn } from '../../testing/authz.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { holdsOf, type HoldRow } from '../holds/store.ts'
import { visibleProjectKeys } from '../project-requests/store.ts'
import { keyOf, type StoredEntry, type StoredGroup, type StoredStart } from './join.ts'
import { isOpen, marksJson, marksOf, type Marks } from './marks.ts'
import { startsOf } from './starts.ts'
import { designSha, doneReport, keptWith, oldOf, repositoriesOf, reportsOf, type AskedReport, type DoneReport, type KeptReport, type ReportRepository } from './store.ts'

export interface Reader {
  userId: string
  /** Whether the person's session or token, and the organisation, let them read tests at all. */
  readsTests: boolean
  /** Whether the organisation has oddities now (`specs.oddities`): while it is off, a report of before names none and nobody has to look at one. */
  readsOddities: boolean
  /** A guest who approves the design: what is of the spec's own project counts for them, though they open none of it. */
  isGuest?: boolean | undefined
}

const NO_ENTRIES: StoredGroup = { total: 0, by: {}, entries: [] }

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
  marks: Marks
  holds: Holds
  projects: ReadonlySet<string>
  tests: ReadonlySet<string>
}
export interface ImpactRead<S extends ImpactSpec = ImpactSpec> {
  spec: S
  done: ReadReport | null
  open: AskedReport | null
  failedAt: Date | null
  /** The approval the report was kept with, when that one is read. */
  kept: KeptReport | null
}
export type ImpactSpec = Pick<SpecRow, 'id' | 'projectId'>

/** The newest hold of each rule, by the key its entry has (IMP-2). */
export type Holds = ReadonlyMap<string, HoldRow>

/** What holds the rules of these entries today. */
export async function holdsOfEntries(tx: OrgTx, entries: readonly StoredEntry[]): Promise<Holds> {
  const out = new Map<string, HoldRow>()
  const documentIds = [...new Set(entries.flatMap((e) => (e.target?.documentKind === 'feature' ? [e.target.id] : [])))]
  if (documentIds.length === 0) return out
  for (const h of await holdsOf(tx, { documentIds })) if (!out.has(ruleKeyOf(h.ruleId))) out.set(ruleKeyOf(h.ruleId), h)
  return out
}
/** The key of a rule's entry. */
export const ruleKeyOf = (ruleId: string): string => keyOf('document', ruleId)

export const holdJson = (h: HoldRow | undefined): ImpactHold | null =>
  h ? { item: workItemKey(h.projectKey, h.itemNumber), status: h.status, testCase: h.caseNumber, tests: h.tests.slice(0, IMPACT_LIMITS.holdTests) } : null

/** The newest report of a spec, or with `approvalId` the one an approval was given with; null when the approval has none. */
export async function readImpact<S extends ImpactSpec>(tx: OrgTx, spec: S, reader: Reader): Promise<ImpactRead<S>>
export async function readImpact<S extends ImpactSpec>(tx: OrgTx, spec: S, reader: Reader, approvalId: string | undefined): Promise<ImpactRead<S> | null>
export async function readImpact<S extends ImpactSpec>(tx: OrgTx, spec: S, reader: Reader, approvalId?: string): Promise<ImpactRead<S> | null> {
  const kept = approvalId === undefined ? null : await keptWith(tx, spec.id, approvalId)
  if (approvalId !== undefined && !kept) return null
  const { done: stored, open, failedAt } = kept ? { done: await doneReport(tx, kept.reportId), open: null, failedAt: null } : await reportsOf(tx, spec.id)
  if (!stored) return { spec, done: null, open, failedAt, kept }
  const report = reader.readsOddities ? stored : { ...stored, groups: { ...stored.groups, oddities: NO_ENTRIES } }
  const repositories = await repositoriesOf(tx, report.id)
  const ids = [...new Set([spec.projectId, ...IMPACT_GROUPS.filter((g) => !isCode(g)).flatMap((g) => Object.keys(report.groups[g].by))])]
  const projects = new Set([spec.projectId, ...(await visibleProjectKeys(tx, reader.userId, ids)).keys()])
  const tests = new Set<string>()
  if (reader.isGuest) tests.add(spec.projectId)
  else if (reader.readsTests) for (const id of projects) if ((await testsActionsOn(tx, reader.userId, id))?.has('tests.read')) tests.add(id)
  const old = kept ? kept.old : oldOf(report, { startsKey: (await startsOf(tx, spec, report.names)).key, designSha: await designSha(tx, spec.id) }, repositories, IMPACT_LIMITS.commits)
  return { spec, done: { report, repositories, old, marks: await marksOf(tx, spec.id, kept?.at), holds: kept ? new Map() : await holdsOfEntries(tx, report.groups.rules.entries), projects, tests }, open, failedAt, kept }
}

const isCode = (group: ImpactGroupName): boolean => (IMPACT_CODE_GROUPS as readonly string[]).includes(group)

/** The repositories of a report that the person cannot open on their host, where the organisation asks for that. */
export async function unreadRepositories(deps: Parameters<typeof repositoryNotRead>[0], input: { orgId: string; userId: string }, report: Pick<DoneReport, 'groups' | 'starts'> | undefined | null): Promise<Set<string>> {
  const out = new Set<string>()
  if (!report) return out
  const { groups, starts } = report
  const ids = new Set([...IMPACT_CODE_GROUPS.flatMap((g) => Object.keys(groups[g].by)), ...starts.flatMap((s) => (s.gitRepositoryId && s.things.length > 0 ? [s.gitRepositoryId] : []))])
  for (const repositoryId of ids) if (await repositoryNotRead(deps, { ...input, repositoryId })) out.add(repositoryId)
  return out
}

const seesOf = (d: ReadReport, unread: ReadonlySet<string>): Sees => ({ project: (id) => d.projects.has(id), tests: (id) => d.tests.has(id), code: (id) => !unread.has(id) })

/** Whether the person may open what is of a project, or of code what is of a repository. */
const opens = (name: ImpactGroupName, sees: Sees): ((ownerId: string) => boolean) => (isCode(name) ? sees.code : name === 'test_cases' ? (id) => sees.project(id) && sees.tests(id) : sees.project)

const shown = (name: ImpactGroupName, group: StoredGroup, own: string, sees: Sees): StoredEntry[] => group.entries.filter((e) => opens(name, sees)(isCode(name) ? e.gitRepositoryId! : (e.projectId ?? own)))

/** The listed entries that the person may open, by their keys. */
export function shownEntries(read: ImpactRead, unread: ReadonlySet<string>): Map<string, StoredEntry> {
  const { spec, done } = read
  if (!done) return new Map()
  const sees = seesOf(done, unread)
  return new Map(IMPACT_GROUPS.flatMap((g) => shown(g, done.report.groups[g], spec.projectId, sees)).map((e) => [e.key, e]))
}

/** How many of them nobody marked as they are now. */
export const openEntries = (read: ImpactRead, unread: ReadonlySet<string>): number => [...shownEntries(read, unread).values()].filter((e) => isOpen(read.done!.marks, e)).length

function groupJson(name: ImpactGroupName, group: StoredGroup, own: string, sees: Sees, marks: Marks, holds: Holds, userId: string): ImpactGroup {
  const hidden = Object.entries(group.by).reduce((n, [id, count]) => n + (opens(name, sees)(id) ? 0 : count), 0)
  return {
    total: group.total,
    hidden,
    entries: shown(name, group, own, sees).map((entry) => {
      const { projectId, gitRepositoryId: _, print: __, tested, testsInCode = null, ...e } = entry
      const mayKnow = sees.tests(projectId ?? own)
      return { ...e, tested: mayKnow ? tested : null, testsInCode: mayKnow ? testsInCode : null, hold: name === 'rules' ? holdJson(holds.get(entry.key)) : null, marks: marksJson(marks, entry, userId) }
    }),
  }
}

const startJson = ({ gitRepositoryId, ...s }: StoredStart, sees: Sees): ImpactStart => (gitRepositoryId && !sees.code(gitRepositoryId) ? { ...s, things: [] } : s)

export function impactJson(read: ImpactRead, unread: ReadonlySet<string>, userId: string): SpecImpact {
  const { spec, done, open, failedAt, kept } = read
  const json = (d: ReadReport): ImpactReport => {
    const { report, repositories } = d
    const sees = seesOf(d, unread)
    return {
      id: report.id,
      askedAt: report.askedAt.toISOString(),
      askedByName: report.askedByName,
      finishedAt: report.finishedAt.toISOString(),
      names: report.names,
      starts: report.starts.map((s) => startJson(s, sees)),
      repositories: repositories.map((r) => ({ fullName: r.fullName, commit: r.commit, builtAt: r.builtAt.toISOString() })),
      counts: { ...report.counts, ...(sees.tests(spec.projectId) ? { rulesTestUnknown: report.counts.rulesTestUnknown ?? 0 } : { rulesWithoutTest: null, rulesTestUnknown: null }) },
      groups: Object.fromEntries(IMPACT_GROUPS.map((g) => [g, groupJson(g, report.groups[g], spec.projectId, sees, d.marks, d.holds, userId)])) as ImpactReport['groups'],
      missing: report.missing,
      open: openEntries(read, unread),
      old: d.old,
    }
  }
  return {
    specId: spec.id,
    report: done && json(done),
    looking: open && { askedAt: open.askedAt.toISOString(), askedByName: open.askedByName, state: open.status === 'waiting' ? 'waiting' : 'queued', wake: open.wake },
    failedAt: failedAt?.toISOString() ?? null,
    approval: kept && { id: kept.approvalId, phase: kept.phase, at: kept.at.toISOString(), byName: kept.byName, open: kept.open },
  }
}
