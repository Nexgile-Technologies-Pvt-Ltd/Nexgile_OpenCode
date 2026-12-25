/** Releases of an area: install, activate, step back, retire, delete (RTM-6). docs/agents/releases.md says what each of them means. */
import { explainReport } from '@nexgile/agent-runtime/evals/gate'
import { LARGEST_RELEASE, type ChangeRefusal, type InstallRefusal, type InstallResult, type Refused, type ReleaseProblem } from '@nexgile/agent-runtime/releases'
import { countOpenRuns, getRelease, listActiveReleases, listReleases, namesOfIds, releaseSpace, ROLES, type ActiveRelease, type AreaTx, type ReleaseRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { actorOf } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'

const Whom = z.object({ id: z.string(), /** Of a person or of an access key. */ name: z.string().nullable() })

const Release = z.object({
  id: Id,
  package: z.string(),
  version: z.string(),
  digest: z.string(),
  /** The names of the trusted keys that signed it. */
  signer: z.string(),
  signedAt: Time,
  /** `installed`: may be active. `retired`: takes no new runs. `revoked`: nobody trusts its key any more. */
  state: z.enum(['installed', 'retired', 'revoked']),
  stateReason: z.string().nullable(),
  installedAt: Time,
  /** `folder:<name of the file>` for one that the watched folder brought. */
  installedBy: Whom,
  bytes: z.int(),
  /** New runs take this one. */
  isActive: z.boolean(),
  activated: z.object({ at: Time, by: Whom, reason: z.string() }).nullable(),
})

const Missing = {
  /** Connections that it needs and the area does not have. Until they are there, it cannot be activated. */
  missingConnections: z.array(z.string()),
  /** Roles of models that it needs and the settings of the area do not name. Until they do, it cannot be activated. */
  missingModels: z.array(z.string()),
  /** Roles that stand in for a model. It works without them, until that model is away. */
  missingReserves: z.array(z.string()),
}

/** Why the tests of a release are no proof in this area: `failed`, `too_old`, `another_model`, `no_report`. `docs/agents/test-report.md` has all of them. */
const TestsReason = z.object({ code: z.string(), message: z.string() })

const Tests = z.object({
  /** What the report says of itself. Null: there is none, or it cannot be read. */
  result: z.enum(['passed', 'failed', 'passed_with_exception']).nullable(),
  testedAt: Time.nullable(),
  /** Who let the tests run. */
  testedBy: z.string().nullable(),
  /** Empty: the release can be activated here, as far as its tests are asked. */
  reasons: z.array(TestsReason),
})

export const Installed = z.object({ release: Release, ...Missing })

const Path = z.object({ area: z.string(), release: Id })
const Why = z.string().max(4000)

/** Releases with the names of those who installed and activated them. */
async function described(tx: AreaTx, releases: readonly ReleaseRow[]): Promise<Array<z.input<typeof Release>>> {
  const active = new Map<string, ActiveRelease>((await listActiveReleases(tx)).map((one) => [one.releaseId, one]))
  const ids = [...new Set(releases.flatMap(({ id, installedBy }) => [installedBy, active.get(id)?.activatedBy ?? installedBy]))]
  const names = await namesOfIds(tx, { people: ids, keys: ids })
  const whom = (id: string) => ({ id, name: names.people[id] ?? names.keys[id] ?? null })
  return releases.map(({ id, package: name, version, digest, signer, signedAt, state, stateReason, installedAt, installedBy, archive }) => {
    const since = active.get(id)
    return {
      id, package: name, version, digest, signer, signedAt, state, stateReason, installedAt, installedBy: whom(installedBy), bytes: archive.size,
      isActive: since !== undefined, activated: since ? { at: since.activatedAt, by: whom(since.activatedBy), reason: since.reason } : null,
    }
  })
}

const CODES: Record<InstallRefusal | ChangeRefusal, HttpErrorCode> = {
  not_a_release: 'bad_request',
  unknown_key: 'bad_request',
  key_revoked: 'bad_request',
  key_expired: 'bad_request',
  bad_signature: 'bad_request',
  digest_differs: 'bad_request',
  format_too_new: 'bad_request',
  test_report_missing: 'bad_request',
  package_invalid: 'bad_request',
  version_taken: 'conflict',
  not_found: 'not_found',
  reason_unusable: 'bad_request',
  release_revoked: 'conflict',
  missing_connections: 'conflict',
  missing_models: 'conflict',
  tests_not_passed: 'conflict',
  another_is_active: 'conflict',
  release_unusable: 'conflict',
  in_use: 'conflict',
}

const placeOf = ({ file, line, column }: ReleaseProblem): string => [file, line, column].filter((part) => part !== undefined).join(':')

function refused({ reason, message, names = [], reasons = [] }: Pick<Refused, 'message' | 'names' | 'reasons'> & { reason: InstallRefusal | ChangeRefusal }, problems: readonly ReleaseProblem[] = []): HttpError {
  const fields = [...problems.map((problem) => ({ field: placeOf(problem), message: [problem.message, problem.fix].filter(Boolean).join(' ') })), ...names.map((name) => ({ field: name, message: 'is missing in this area' })), ...reasons.map((one) => ({ field: `tests.${one.code}`, message: one.message }))]
  return new HttpError(CODES[reason], message, { reason, ...(fields.length > 0 ? { fields } : {}) })
}

/** 201 with a release that is new, 200 with one that was there. */
export async function installedAnswer(runtime: Runtime, area: string, result: InstallResult): Promise<Response> {
  if (result.kind === 'refused') throw refused(result, result.problems)
  const [release] = await runtime.store.inArea(area, (tx) => described(tx, [result.release]), 'releases.get')
  const { connections, models, reserves } = result.missing
  return Response.json(Installed.parse({ release, missingConnections: connections, missingModels: models, missingReserves: reserves }), { status: result.isNew ? 201 : 200 })
}

const change = { who: { kind: 'roles', roles: ['operator'] }, params: Path, body: z.strictObject({ reason: Why }), errors: ['conflict'] } as const

export const releaseRoutes = [
  route({
    id: 'releases.list',
    method: 'GET',
    path: '/api/v1/areas/:area/releases',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The installed releases, the newest first, with the number of their open runs, and the space that all of them take.',
    query: z.object({ package: Id.optional(), /** `next` of the page before. */ before: Cursor.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
    answer: z.object({ releases: z.array(Release.extend({ openRuns: z.int() })), next: z.string().nullable(), space: z.object({ releases: z.int(), bytes: z.int() }) }),
    handle: ({ runtime, area, query: { package: name, before, limit } }) =>
      runtime.store.inArea(area, async (tx) => {
        const rows = await listReleases(tx, { limit, ...(name === undefined ? {} : { package: name }), ...(before ? { before: { installedAt: before.at, id: before.id } } : {}) })
        const last = rows.length === limit ? rows.at(-1) : undefined
        const shown = await described(tx, rows)
        return { releases: shown.map((release, index) => ({ ...release, openRuns: rows[index]!.openRuns })), next: last ? cursorOf(last.installedAt, last.id) : null, space: await releaseSpace(tx) }
      }, 'releases.list'),
  }),
  route({
    id: 'releases.get',
    method: 'GET',
    path: '/api/v1/areas/:area/releases/:release',
    who: { kind: 'roles', roles: ROLES },
    summary: 'One release, with what the area does not have for it now, and what its tests say here.',
    params: Path,
    answer: Release.extend({ openRuns: z.int(), needsConnections: z.array(z.string()), ...Missing, /** False: its files are damaged or gone. */ canBeOpened: z.boolean(), /** Null: nobody asks for tests in this area, because it is one for tests, or the release cannot be opened. */ tests: Tests.nullable() }),
    handle: async ({ runtime, area, params }) => {
      const found = await runtime.store.inArea(area, async (tx) => {
        const release = await getRelease(tx, params.release)
        return release && { ...(await described(tx, [release]))[0]!, needsConnections: [...release.needsConnections], openRuns: await countOpenRuns(tx, release.id) }
      }, 'releases.get')
      if (!found) throw refused({ reason: 'not_found', message: 'There is no such release in this area.' })
      const missing = await runtime.releases.missing(area, found.digest)
      const tests = missing && (await runtime.releases.tests(area, found.digest))
      const report = tests?.report ?? null
      return { ...found, tests: tests && { result: report?.result ?? null, testedAt: report && new Date(report.made_at), testedBy: report?.made_by ?? null, reasons: tests.reasons }, canBeOpened: missing !== null, missingConnections: missing?.connections ?? [], missingModels: missing?.models ?? [], missingReserves: missing?.reserves ?? [] }
    },
  }),
  route({
    id: 'releases.report',
    method: 'GET',
    path: '/api/v1/areas/:area/releases/:release/report',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The test report of a release in the words of a person who was not there, as Markdown: which package, which models, which cases, what came out, and what the rules say to it.',
    params: Path,
    answer: z.object({ markdown: z.string() }),
    handle: async ({ runtime, area, params }) => {
      const found = await runtime.store.inArea(area, (tx) => getRelease(tx, params.release), 'releases.get')
      if (!found) throw refused({ reason: 'not_found', message: 'There is no such release in this area.' })
      const report = await runtime.releases.report(area, found.digest)
      if (!report) throw refused({ reason: 'not_found', message: 'This release has no test report that can be read.' })
      return { markdown: explainReport(report) }
    },
  }),
  route({
    id: 'releases.install',
    method: 'POST',
    path: '/api/v1/areas/:area/releases',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Installs a release from the bytes of its file, as `nexgile-agents sign` made it. New runs do not take it before it is activated. `error.reason` says why one is refused, such as `unknown_key`.',
    file: { type: 'application/gzip', max: LARGEST_RELEASE },
    errors: ['bad_request', 'conflict'],
    answer: { own: 'The release. 201: it is new. 200: exactly this release was installed before', json: { 200: Installed, 201: Installed } },
    handle: async ({ runtime, area, caller, file }) => {
      return installedAnswer(runtime, area, await runtime.releases.install({ areaId: area, archive: file, actor: actorOf(caller), from: 'upload' }))
    },
  }),
  route({
    ...change,
    id: 'releases.activate',
    method: 'POST',
    path: '/api/v1/areas/:area/releases/:release/activate',
    summary: 'New runs of the package take this release from now on, and open runs stay with theirs. An older one is activated in the same way. `instead` is the id of the release that you saw as the active one, or null for none: when it is another one by now, nothing changes.',
    body: z.strictObject({ reason: Why, instead: Id.nullable().optional() }),
    answer: z.object({ release: Release, /** The one that was active before. */ before: Release.nullable(), missingReserves: Missing.missingReserves, /** When you step back to a release whose tests have become too old, or whose exception has ended: it works all the same. */ warnings: z.array(TestsReason) }),
    handle: async ({ runtime, area, caller, params, body }) => {
      const result = await runtime.releases.activate({ areaId: area, releaseId: params.release, actor: actorOf(caller), ...body })
      if (result.kind === 'refused') throw refused(result)
      const { before, missing } = result
      const [release, previous] = await runtime.store.inArea(area, (tx) => described(tx, [result.release, ...(before ? [before] : [])]), 'releases.get')
      return { release: release!, before: previous ?? null, missingReserves: missing.reserves, warnings: result.warnings }
    },
  }),
  route({
    ...change,
    id: 'releases.retire',
    method: 'POST',
    path: '/api/v1/areas/:area/releases/:release/retire',
    summary: 'No new run takes this release. Its open runs go on to their end.',
    answer: z.object({ release: Release, openRuns: z.int() }),
    handle: async ({ runtime, area, caller, params, body }) => {
      const result = await runtime.releases.retire({ areaId: area, releaseId: params.release, actor: actorOf(caller), ...body })
      if (result.kind === 'refused') throw refused(result)
      const [release] = await runtime.store.inArea(area, (tx) => described(tx, [result.release]), 'releases.get')
      return { release: release!, openRuns: result.openRuns }
    },
  }),
  route({
    ...change,
    id: 'releases.delete',
    method: 'POST',
    path: '/api/v1/areas/:area/releases/:release/delete',
    summary: 'Deletes a release and its file. One that is active, or of which the record still has a run, is refused.',
    answer: null,
    handle: async ({ runtime, area, caller, params, body }) => {
      const result = await runtime.releases.remove({ areaId: area, releaseId: params.release, actor: actorOf(caller), ...body })
      if (result.kind === 'refused') throw refused(result)
    },
  }),
]
