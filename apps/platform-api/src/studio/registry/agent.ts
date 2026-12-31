/** The page of one agent (LIB-1): what it may do, where it works and how, what uses it, its versions, its tests and what it costs. */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_AGENTS_LIMITS, STUDIO_REGISTRY_LIMITS as L, type StudioAgentPage, type StudioAgentWork } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { agentOfStep } from '../agents/parts.ts'
import { factsInPackages } from '../agents/facts.ts'
import { findAgents, ORDER, placeOf, readingUntil } from '../agents/service.ts'
import { filesOf, person, readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { runRelease } from '../releases/run.ts'
import { lastReport } from '../releases/store.ts'
import { listRuntimes, stateOf } from '../runtimes/store.ts'
import { daysAgo, ownItem, placeKey, signJson, sumOf, toldOf } from './list.ts'
import * as db from './store.ts'

const USED_BY = 200

/** Whether something in the steps of a workflow is one of this agent. A step can lie in a branch, a loop or a part that runs beside others. */
function asksFor(value: unknown, agent: string): boolean {
  if (Array.isArray(value)) return value.some((one) => asksFor(one, agent))
  if (value === null || typeof value !== 'object') return false
  const step = value as Record<string, unknown>
  return agentOfStep(step) === agent || Object.values(step).some((one) => asksFor(one, agent))
}

async function workflowsWith(tx: OrgTx, projectId: string, version: number, agent: string): Promise<StudioAgentPage['usedBy']> {
  const paths = (await filesOf(tx, projectId, version)).map(({ path }) => path).filter((path) => /^workflows\/[^/]+\.yaml$/.test(path))
  // a workflow that does not hold the name does not have to be read
  const files = (await readFiles(tx, projectId, version, paths)).filter(({ content }) => content.includes(agent))
  const values = await packageReading().values(files)
  return files.flatMap(({ path }, nth) => {
    const value = values[nth]
    if (!asksFor(value, agent)) return []
    const { title } = value as { title?: unknown }
    return [{ kind: 'workflow' as const, id: path.slice('workflows/'.length, -'.yaml'.length), title: typeof title === 'string' ? title.slice(0, 200) : null }]
  })
}

async function testsOf(tx: OrgTx, project: { id: string; version: number }, now: number): Promise<StudioAgentPage['tests']> {
  const last = await lastReport(tx, project)
  const shown = last && (await runRelease({ task: 'show', report: last.report.report, now }))
  if (!last || !shown) return null
  const { counts: { cases }, notPassed, result, testedAt } = shown
  return { at: testedAt, result, cases, passed: Math.max(0, cases - notPassed.length), projectVersion: last.report.projectVersion, isNewest: last.isNewest }
}

export async function agentPage(tx: OrgTx, projectId: string, id: string, now: number): Promise<StudioAgentPage> {
  const runtimes = await listRuntimes(tx)
  const { agents } = await findAgents(tx, runtimes)
  const found = agents.find(({ item }) => item.project.id === projectId && item.id === id)
  if (!found) throw new ApiError('not_found', 'There is no such agent.')
  const folders = new Map((await db.listFolders(tx)).map((folder) => [folder.id, folder.name]))
  const note = (await db.listNotes(tx, projectId)).find(({ agent }) => agent === id)
  const from = daysAgo(now, L.days)
  const told = toldOf(agents, await db.projectsOfPackages(tx), { runtimes, works: await db.worksSince(tx, from), heard: await db.heardOfAgents(tx) })
  const facts = (await factsInPackages(tx, [found], readingUntil())).get(`${projectId} ${id}`)
  const item = ownItem(found, facts, note, folders, told, await db.lookedAt(tx), now)

  const counted = new Set(told.placesOf.get(`${projectId} ${id}`))
  const packages = [...new Set([...counted].map((place) => (told.works.get(place) ?? told.heard.get(place))!.package))]
  const days = packages.length === 0 ? [] : (await db.workDays(tx, from, id, packages)).filter((row) => counted.has(placeKey(row)))
  const { project } = item.agent
  const versions = await db.releasesWith(tx, projectId, id, L.versions + 1)
  const asking = agents.filter(({ item: other }) => other.project.id === projectId && other.helpers.includes(id)).map(({ item: other }) => ({ kind: 'agent' as const, id: other.id, title: other.title }))
  const usedBy = [...(await workflowsWith(tx, projectId, project.version, id)), ...asking]

  return {
    item,
    places: found.at.slice(0, STUDIO_AGENTS_LIMITS.places).map((place) => {
      const key = placeKey({ runtimeId: place.runtime.id, area: place.area, package: place.package, agent: id })
      const [heard, works] = [told.heard.get(key), told.works.get(key)]
      const runtime = told.runtimes.get(place.runtime.id)!
      return {
        ...placeOf(place), sign: heard ? signJson(heard) : null, isSilent: stateOf(runtime, now) === 'silent', heardAt: (runtime.lastSeenAt ?? runtime.pairedAt)?.toISOString() ?? null,
        use: heard || works ? sumOf(works ? [works] : []) : null, lastUsedAt: heard?.lastUsedAt?.toISOString() ?? null,
      }
    }),
    usedBy: usedBy.toSorted((a, b) => ORDER.compare(a.title ?? a.id, b.title ?? b.id)).slice(0, USED_BY),
    versions: versions.slice(0, L.versions).map(({ sha256, at, ...version }, nth) => ({ ...version, at: at.toISOString(), isChanged: versions[nth + 1]?.sha256 !== sha256 })),
    tests: await testsOf(tx, project, now),
    days: [...Map.groupBy(days, ({ day }) => day)].map(([day, rows]): StudioAgentWork => ({ day, ...sumOf(rows) })),
    hasQuestion: found.hasQuestion,
    knows: found.knows,
    notedBy: note ? person(note.changedBy, note.changedByName) : null,
    notedAt: note?.changedAt.toISOString() ?? null,
  }
}
