/** Environments and builds as the API answers them (packages/platform-client `schemas/environments.ts`). */
import type { OrgTx } from '@nexgile/db'
import {
  ENVIRONMENT_BUILD_PHASES, type EnvironmentBuildDetails, type EnvironmentBuildView, type EnvironmentReading, type EnvironmentView,
} from '@nexgile/platform-client'
import type { StoredReading } from './answer.ts'
import { newestBuilds, repositoriesOfEnvironments, uuids, workspacesOfEnvironments, type BuildRow, type EnvironmentRow } from './store.ts'

const iso = (at: Date | null): string | null => at?.toISOString() ?? null
const isPhase = (phase: string | null): phase is (typeof ENVIRONMENT_BUILD_PHASES)[number] => (ENVIRONMENT_BUILD_PHASES as readonly (string | null)[]).includes(phase)

/** What people are called, by their id; somebody who left keeps the name until the account is deleted. */
export async function namesOf(tx: OrgTx, builds: ReadonlyArray<BuildRow | null>, others: ReadonlyArray<string | null> = []): Promise<Map<string, string | null>> {
  const ids = [...new Set([...builds.map((b) => b?.askedBy), ...others].flatMap((id) => (id ? [id] : [])))]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('environments.names')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${uuids(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name]))
}

export const personOf = (userId: string | null, names: ReadonlyMap<string, string | null>) => (userId ? { userId, displayName: names.get(userId)?.slice(0, 200) ?? null } : null)

export function buildJson(b: BuildRow, names: ReadonlyMap<string, string | null>): EnvironmentBuildView {
  const done = b.steps.filter((s) => s.state !== 'waiting' && s.state !== 'running').length
  return {
    number: b.number,
    state: b.state,
    stopping: b.stopAskedAt !== null && b.endedAt === null,
    phase: isPhase(b.phase) ? b.phase : null,
    progress: b.steps.length > 0 ? { step: Math.min(b.steps.length, done + (b.steps.some((s) => s.state === 'running') ? 1 : 0)), of: b.steps.length } : null,
    cause: b.cause,
    causePath: b.causePath,
    askedBy: personOf(b.askedBy, names),
    askedAt: b.askedAt.toISOString(),
    startedAt: iso(b.startedAt),
    endedAt: iso(b.endedAt),
    seconds: b.startedAt && b.endedAt ? Math.round((b.endedAt.getTime() - b.startedAt.getTime()) / 1000) : null,
    bytes: b.bytes,
    resourceClass: b.resourceClass,
    commits: b.commits,
    usable: b.state === 'good' && b.copyState === 'kept',
    waitsFor: b.waitsFor,
    failure: b.errorCode,
  }
}

const readingJson = (r: StoredReading): EnvironmentReading => ({
  name: r.name ?? null,
  files: r.files.map((f) => ({ repository: f.repository, path: f.path, text: f.text ?? null })),
  notes: r.notes,
  problems: r.problems,
  packages: r.packages,
  features: r.features,
  variables: r.variables,
  secrets: r.secrets,
  ports: r.ports,
})

export const detailsJson = (b: BuildRow): EnvironmentBuildDetails => ({
  message: b.errorMessage,
  failedStep: b.errorStep,
  steps: b.steps,
  times: Object.fromEntries(ENVIRONMENT_BUILD_PHASES.flatMap((phase) => (b.times[phase] === undefined ? [] : [[phase, b.times[phase]]]))),
  machineMs: b.times.machine ?? null,
  reading: b.reading ? readingJson(b.reading) : null,
  attempt: b.attempt,
})

/** `mayManage`: the text of an organisation's description is for who looks after environments. */
export async function environmentsJson(tx: OrgTx, rows: readonly EnvironmentRow[], mayManage: boolean): Promise<EnvironmentView[]> {
  if (rows.length === 0) return []
  const ids = rows.map((e) => e.id)
  const repositories = await repositoriesOfEnvironments(tx, ids)
  const builds = await newestBuilds(tx, ids)
  const workspaces = await workspacesOfEnvironments(tx, ids)
  const names = await namesOf(tx, [...builds.values()].flatMap((b) => [b.latest, b.used]), rows.map((e) => e.pinnedBy))
  return rows.map((e) => {
    const { latest, used } = builds.get(e.id) ?? { latest: null, used: null }
    return {
      id: e.id,
      name: e.name,
      repositories: repositories.get(e.id) ?? [],
      folder: e.folder,
      describedBy: e.description === null ? 'repository' : 'organisation',
      description: mayManage ? e.description : null,
      resourceClass: e.resourceClass,
      timeZone: e.timeZone,
      nightly: e.rebuild.includes('nightly'),
      onChange: e.rebuild.includes('change'),
      nextNightAt: iso(e.nextNightAt),
      next: e.wantedAt && e.wantedCause ? { cause: e.wantedCause, path: mayManage ? e.wantedPath : null, at: e.wantedAt.toISOString() } : null,
      latest: latest && buildJson(latest, names),
      used: used && buildJson(used, names),
      pin: e.pinnedNumber !== null && e.pinnedAt ? { number: e.pinnedNumber, by: personOf(e.pinnedBy, names), at: e.pinnedAt.toISOString() } : null,
      workspaces: workspaces.get(e.id) ?? 0,
      createdAt: e.createdAt.toISOString(),
      version: e.version,
    }
  })
}
