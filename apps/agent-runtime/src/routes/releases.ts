/** Releases of an area: install, activate, step back, retire, delete (RTM-6). docs/agents/releases.md says what each of them means. */
import { CHANGE_KINDS, RISKS } from '@nexgile/agent-spec/changes'
import { explainReport } from '@nexgile/agent-spec/test-report'
import { WHY_NOT } from '@nexgile/agent-runtime/others'
import { LARGEST_RELEASE, type ChangeRefusal, type InstallRefusal, type InstallResult, type Missing as ReleaseMissing, type Refused, type ReleaseProblem } from '@nexgile/agent-runtime/releases'
import { countOpenRuns, getActiveRelease, getRelease, listActiveReleases, listPackageUses, listReleases, listReleasesBefore, namesOfIds, pageOf, releaseSpace, ROLES, type ActiveRelease, type AreaTx, type ReleaseRow } from '@nexgile/agent-runtime/store'
import { MAIL_KINDS } from '@nexgile/agent-spec/mails'
import { z } from 'zod'
import { programOf } from '../channel-programs.ts'
import { actorOf } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Right, Time } from '../http/fields.ts'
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
  /** Who released it, as it stands in what was signed: `person:<address or id>`. In Studio this is the second person, who approved it. */
  releasedBy: z.string().nullable(),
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
  /** Of the active one: the release that it replaced. Null: it was the first, or the one before is deleted. */
  before: z.object({ id: Id, version: z.string(), state: z.enum(['installed', 'retired', 'revoked']) }).nullable(),
})

const AccountNeed = z.object({
  connection: z.string(),
  /** The name of the system. */
  system: z.string(),
  /** `none`: an administrator has to connect an account. `over`: once more, because the access has ended. `ready`: there is one, and it or the settings of the connection do not allow all of it. */
  state: z.enum(['ready', 'none', 'over', 'taken_back']),
  rights: z.array(Right),
  /** Where an administrator of that system gives a right. */
  page: z.string(),
  /** Actions and starts of the release that the settings of the connection do not allow, by the ids of the catalogue. Not there when they allow all of them. */
  notAllowed: z.array(z.object({ id: z.string(), title: Right.shape.title })).optional(),
  /** The system for which the release was made. Only there when the connection leads to another one: nothing of the release works with it. */
  madeFor: z.string().optional(),
})

const Missing = {
  /** Connections that it needs and the area does not have. Until they are there, it cannot be activated. */
  missingConnections: z.array(z.string()),
  /** What each of them is in the package: its kind, whose account it wants, and of a ready connection the system of the catalogue with what this release does there and waits for. Not there when none is missing. */
  missingSystems: z.array(z.object({ connection: z.string(), kind: z.string(), app: z.string().optional(), access: z.enum(['person', 'itself']).optional(), actions: z.array(z.string()).optional(), starts: z.array(z.string()).optional() })).optional(),
  /** Roles of models that it needs and the settings of the area do not name. Until they do, it cannot be activated. */
  missingModels: z.array(z.string()),
  /** Roles whose models all lack a label that an agent asks for in its file: none of them would answer for it. Until one has it, the release cannot be activated. Not there when it lacks none. */
  missingLabels: z.array(z.object({ role: z.string(), agent: z.string(), labels: z.array(z.string()) })).optional(),
  /** Models that call no tools, as their maker says, and the agents with tools that would get them. Until the role has another one, or a test of the area has seen it call one, the release cannot be activated. Not there when there is none. */
  missingTools: z.array(z.object({ role: z.string(), agent: z.string(), connection: z.string(), model: z.string() })).optional(),
  /** Roles that stand in for a model. It works without them, until that model is away. */
  missingReserves: z.array(z.string()),
  /** Keys of the area that its steps encrypt or sign with and that are not there, or not for this. Those steps fail until an administrator makes them. Not there when it lacks none. */
  missingKeys: z.array(z.string()).optional(),
  /** Its agents and workflows that call a system and may not. Each of these calls is refused until an administrator gives the access. Empty in an area for tests. */
  missingAccess: z.array(z.object({ kind: z.enum(['agent', 'workflow']), package: z.string(), id: z.string(), title: z.string(), connections: z.array(z.string()) })),
  /** Parts of the Runtime that it uses and that are switched off in the area (`areas.<id>.features`). Until they are on, it cannot be activated. Not there when it lacks none. */
  missingFeatures: z.array(z.string()).optional(),
  /** Accounts at business systems that somebody has to connect first, or that may not do everything that it does. Its steps with them fail until then. Not there when it lacks none. */
  missingAccounts: z.array(AccountNeed).optional(),
  /**
   * What the area does not allow of its emails and of the people outside whom it asks (docs/agents/outside-answers.md). It works without: then
   * an email only says that something waits, and people of the area are asked in place of those outside. Null: nothing is missing.
   */
  missingAsks: z.object({
    /** The part "Forms, flows and emails" is off in the area. */
    isOff: z.boolean(),
    /** Values that its emails want to say and may not. */
    kinds: z.array(z.enum(MAIL_KINDS)),
    /** Domains at which it asks people, as far as they stand in the package itself. */
    domains: z.array(z.string()),
    /** It asks people outside, and the area names no domain yet. */
    hasNoDomain: z.boolean(),
    /** Designs of the organisation that it names and that are not here: its emails have the one that the area has chosen. */
    designs: z.array(z.string()),
  }).nullable(),
  /**
   * Knowledge bases of the area in which the package searches and that it cannot use as it needs. `not_there`: nobody has made it. `not_open`:
   * it does not name this package. `not_approved`: it does not decide yet, because its owner has approved no version, or not for these days.
   * `not_for_them`: people with one of the `roles` may write to an agent of the package, or start a workflow of it, that searches there with their
   * rights, and they may not search in the base: it answers them from none of its documents. With `not_there`, `roles` are those that will need it.
   * `takes_nothing`: a workflow of the package brings documents there, and the base does not name the package among its `writers`: those steps end
   * with a problem. `no_label`: the package searches in all bases with a label, which stands in `base`, and none with it is open to the package. This
   * one and the first two stop an activation. `not_in_all`: the base is searched as one with others, and people with one of the `roles` find something
   * in these and nothing in this one, which is right when they shall not read it.
   */
  missingBases: z.array(z.object({ base: z.string(), connections: z.array(z.string()), why: z.enum(['not_there', 'not_open', 'not_approved', 'not_for_them', 'not_in_all', 'takes_nothing', 'no_label']), roles: z.array(z.string()).optional() })).optional(),
  /**
   * Flows and agents of other packages that it uses and does not get here (docs/agents/other-packages.md). `not_active`: the other package has no
   * active release. `no_release`: none that is active or was fits the range. The others say what of the active one does not fit. Not there when
   * it lacks none.
   */
  missingPackages: z.array(z.object({ package: z.string(), range: z.string(), called: z.object({ kind: z.enum(['workflow', 'agent']), id: z.string() }).optional(), why: z.enum(WHY_NOT), message: z.string() })).optional(),
}
/** What of `Missing` is not there when nothing is missing. */
const lacking = ({ systems, labels, tools, features, accounts, bases, others, keys }: ReleaseMissing) => ({ ...(systems && { missingSystems: systems }), ...(keys.length > 0 && { missingKeys: keys }), ...(labels.length > 0 && { missingLabels: labels }), ...(tools.length > 0 && { missingTools: tools }), ...(features.length > 0 && { missingFeatures: features }), ...(accounts.length > 0 && { missingAccounts: accounts }), ...(bases.length > 0 && { missingBases: bases }), ...(others.length > 0 && { missingPackages: others }) })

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
/** The person has read what it does to other packages (`packages_later`, `used_by_others`), or that a model calls no tools (`missing_tools`), and wants it all the same. */
const IsConfirmed = z.boolean().optional()

const releasedBy = (statement: ReleaseRow['statement']): string | null =>
  typeof statement === 'object' && statement !== null && 'released_by' in statement && typeof statement.released_by === 'string' ? statement.released_by : null

/** Releases with the names of those who installed and activated them. */
async function described(tx: AreaTx, releases: readonly ReleaseRow[]): Promise<Array<z.input<typeof Release>>> {
  const active = new Map<string, ActiveRelease>((await listActiveReleases(tx)).map((one) => [one.releaseId, one]))
  const ids = [...new Set(releases.flatMap(({ id, installedBy }) => [installedBy, active.get(id)?.activatedBy ?? installedBy]))]
  const names = await namesOfIds(tx, { people: ids, keys: ids })
  const previous = new Map(releases.some(({ id }) => active.has(id)) ? (await listReleasesBefore(tx)).map(({ package: name, ...one }) => [name, one]) : [])
  const whom = (id: string) => ({ id, name: names.people[id] ?? names.keys[id] ?? null })
  return releases.map(({ id, package: name, version, digest, signer, signedAt, statement, state, stateReason, installedAt, installedBy, archive }) => {
    const since = active.get(id)
    return {
      id, package: name, version, digest, signer, signedAt, releasedBy: releasedBy(statement), state, stateReason, installedAt, installedBy: whom(installedBy), bytes: archive.size,
      isActive: since !== undefined, activated: since ? { at: since.activatedAt, by: whom(since.activatedBy), reason: since.reason } : null,
      before: (since && previous.get(name)) ?? null,
    }
  })
}

type Reason = InstallRefusal | ChangeRefusal | 'comparison_too_large'
const CODES: Record<Reason, HttpErrorCode> = {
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
  code_not_allowed: 'conflict',
  not_found: 'not_found',
  reason_unusable: 'bad_request',
  release_revoked: 'conflict',
  missing_connections: 'conflict',
  missing_models: 'conflict',
  missing_labels: 'conflict',
  missing_tools: 'conflict',
  missing_features: 'conflict',
  missing_bases: 'conflict',
  missing_packages: 'conflict',
  packages_later: 'conflict',
  breaks_others: 'conflict',
  used_by_others: 'conflict',
  tests_not_passed: 'conflict',
  another_is_active: 'conflict',
  release_unusable: 'conflict',
  comparison_too_large: 'conflict',
  in_use: 'conflict',
}

const placeOf = ({ file, line, column }: ReleaseProblem): string => [file, line, column].filter((part) => part !== undefined).join(':')

function refused({ reason, message, names = [], about = [], reasons = [] }: Pick<Refused, 'message' | 'names' | 'about' | 'reasons'> & { reason: Reason }, problems: readonly ReleaseProblem[] = []): HttpError {
  const fields = [...problems.map((problem) => ({ field: placeOf(problem), message: [problem.message, problem.fix].filter(Boolean).join(' ') })), ...names.map((name) => ({ field: name, message: 'is missing in this area' })), ...about.map((one) => ({ field: one.package, message: one.message })), ...reasons.map((one) => ({ field: `tests.${one.code}`, message: one.message }))]
  return new HttpError(CODES[reason], message, { reason, ...(fields.length > 0 ? { fields } : {}) })
}

/** 201 with a release that is new, 200 with one that was there. */
export async function installedAnswer(runtime: Runtime, area: string, result: InstallResult): Promise<Response> {
  if (result.kind === 'refused') throw refused(result, result.problems)
  const [release] = await runtime.store.inArea(area, (tx) => described(tx, [result.release]), 'releases.get')
  const { connections, models, reserves, access, asks } = result.missing
  return Response.json(Installed.parse({ release, missingConnections: connections, missingModels: models, missingReserves: reserves, missingAccess: access, missingAsks: asks, ...lacking(result.missing) }), { status: result.isNew ? 201 : 200 })
}

/** Of what would stand still. */
const MOST_STILL = 100

const change = { who: { kind: 'roles', roles: ['operator'] }, params: Path, body: z.strictObject({ reason: Why }), errors: ['conflict'] } as const

export const releaseRoutes = [
  route({
    id: 'releases.list',
    method: 'GET',
    path: '/api/v1/areas/:area/releases',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The installed releases, the newest first, with the number of their open runs, and the space that all of them take.',
    query: z.object({ package: Id.optional(), /** `active`: only those that new runs take. */ only: z.enum(['active']).optional(), /** `next` of the page before. */ before: Cursor.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
    answer: z.object({ releases: z.array(Release.extend({ openRuns: z.int() })), next: z.string().nullable(), space: z.object({ releases: z.int(), bytes: z.int() }), /** The packages of all of them, by name. */ packages: z.array(Id) }),
    handle: ({ runtime, area, query: { package: name, only, before, limit } }) =>
      runtime.store.inArea(area, async (tx) => {
        const { page: rows, last } = pageOf(await listReleases(tx, { limit: limit + 1, isActive: only === 'active', ...(name === undefined ? {} : { package: name }), ...(before ? { before: { installedAt: before.at, id: before.id } } : {}) }), limit)
        const shown = await described(tx, rows)
        const { packages, ...space } = await releaseSpace(tx)
        return { releases: shown.map((release, index) => ({ ...release, openRuns: rows[index]!.openRuns })), next: last ? cursorOf(last.installedAt, last.id) : null, space, packages }
      }, 'releases.list'),
  }),
  route({
    id: 'releases.get',
    method: 'GET',
    path: '/api/v1/areas/:area/releases/:release',
    who: { kind: 'roles', roles: ROLES },
    summary: 'One release, with what the area does not have for it now, and what its tests say here.',
    params: Path,
    answer: Release.extend({ openRuns: z.int(), needsConnections: z.array(z.string()), ...Missing, /** Active packages that use this release now. */ usedBy: z.array(z.object({ package: z.string(), range: z.string() })), /** Of the active one: the other packages that it uses, and the release of each that a run takes now. Null: there is none that it takes. */ uses: z.array(z.object({ package: z.string(), range: z.string(), version: z.string().nullable() })), /** False: its files are damaged or gone. */ canBeOpened: z.boolean(), /** Null: nobody asks for tests in this area, because it is one for tests, or the release cannot be opened. */ tests: Tests.nullable() }),
    handle: async ({ runtime, area, params }) => {
      const found = await runtime.store.inArea(area, async (tx) => {
        const release = await getRelease(tx, params.release)
        if (!release) return null
        const [one] = await described(tx, [release])
        const uses = one!.isActive ? await listPackageUses(tx, { by: release.package }) : []
        return {
          ...one!, needsConnections: [...release.needsConnections], openRuns: await countOpenRuns(tx, release.id),
          usedBy: (await listPackageUses(tx, { of: release.id })).map(({ package: name, range }) => ({ package: name, range })), uses: uses.map(({ used, range, version }) => ({ package: used, range, version })),
        }
      }, 'releases.get')
      if (!found) throw refused({ reason: 'not_found', message: 'There is no such release in this area.' })
      // another copy of the Runtime may have changed a model a moment ago
      await runtime.areaSettings.look()
      const missing = await runtime.releases.missing(area, found.digest)
      const tests = missing && (await runtime.releases.tests(area, found.digest))
      const report = tests?.report ?? null
      return { ...found, tests: tests && { result: report?.result ?? null, testedAt: report && new Date(report.made_at), testedBy: report?.made_by ?? null, reasons: tests.reasons }, canBeOpened: missing !== null, missingConnections: missing?.connections ?? [], missingModels: missing?.models ?? [], missingReserves: missing?.reserves ?? [], missingAccess: missing?.access ?? [], missingAsks: missing?.asks ?? null, ...(missing && lacking(missing)) }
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
    id: 'releases.changes',
    method: 'GET',
    path: '/api/v1/areas/:area/releases/:release/changes',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'What this release does that another one does not, with what lets it do more first. Without `from`, the other one is the active release of the package; for the active one itself, the release that it replaced.',
    params: Path,
    query: z.object({ from: Id.optional() }),
    errors: ['conflict'],
    answer: z.object({
      /** Null: there is nothing to compare it with, so `changes` is empty. */
      before: z.object({ id: Id, version: z.string() }).nullable(),
      total: z.object({ riskier: z.int(), unclear: z.int(), neutral: z.int(), safer: z.int() }),
      /** `docs/agents/changes.md` has every `key`. At most 300. */
      changes: z.array(z.object({
        key: z.string(),
        kind: z.enum(CHANGE_KINDS),
        risk: z.enum(RISKS),
        part: z.string(),
        id: z.string().optional(),
        title: z.string().optional(),
        /** From the outside to the inside: the step, then the field of its form. */
        inside: z.array(z.object({ what: z.string(), id: z.string().optional(), title: z.string().optional() })),
        before: z.unknown().optional(),
        after: z.unknown().optional(),
        /** Of a long text, in place of the two values. `gap`: words that are the same on both sides. */
        words: z.array(z.object({ kind: z.enum(['same', 'removed', 'added', 'gap']), text: z.string() })).optional(),
        /** More is different than what stands here. */
        isCut: z.boolean(),
      })),
    }),
    handle: async ({ runtime, area, params, query: { from }, request }) => {
      const [release, before] = await runtime.store.inArea(area, async (tx) => {
        const found = await getRelease(tx, params.release)
        if (!found) return [null, null]
        const active = (await getActiveRelease(tx, found.package))?.releaseId
        const other = from ?? (active === found.id ? (await listReleasesBefore(tx)).find(({ package: name }) => name === found.package)?.id : active)
        return [found, other === undefined ? null : await getRelease(tx, other)]
      }, 'releases.changes')
      if (!release || (from !== undefined && before?.package !== release.package)) throw refused({ reason: 'not_found', message: 'There is no such release of this package in this area.' })
      if (!before) return { before: null, total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, changes: [] }
      const compared = await runtime.releases.changes(area, before.digest, release.digest, request.signal)
      if (compared === 'unreadable') throw refused({ reason: 'release_unusable', message: 'One of the two releases cannot be read any more, so nobody can say what is different.' })
      if (compared === 'too_large') throw refused({ reason: 'comparison_too_large', message: 'The comparison of these two releases was ended, because it took more than a minute or too much memory. "nexgile-agents diff" compares their files on another machine.' })
      return { before: { id: before.id, version: before.version }, ...compared }
    },
  }),
  route({
    id: 'releases.stands_still',
    method: 'GET',
    path: '/api/v1/areas/:area/releases/:release/stands-still',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'What the area has set up for agents and workflows of the package, works now, and would stand still if somebody activated this release (`by=activate`) or retired it (`by=retire`), because the agent or the workflow is not there any more then: schedules, addresses for events, budgets, alerts, the judging of its work, chat programs, pages for visitors, and what agents of other platforms ask. It changes nothing.',
    params: Path,
    query: z.object({ by: z.enum(['activate', 'retire']) }),
    errors: ['conflict'],
    answer: z.object({
      /** At most 100. */
      things: z.array(z.object({
        /** `offer`: for agents of other platforms. */
        kind: z.enum(['schedule', 'event_address', 'budget', 'alert', 'quality', 'channel', 'public_agent', 'offer']),
        /** Of the schedule, of the setting, of the chat program, or the last part of its address. */
        id: z.string(),
        /** Of a schedule or an address for events its own one, and otherwise that of the agent, of the workflow or of the package. */
        title: z.string().nullable(),
        package: z.string(),
        agent: z.string().optional(),
        workflow: z.string().optional(),
        /** What the chat program is called. */
        program: z.string().optional(),
      })),
      total: z.int(),
    }),
    handle: async ({ runtime, area, params, query: { by } }) => {
      const found = await runtime.store.inArea(area, async (tx) => {
        const release = await getRelease(tx, params.release)
        return release && { release, isActive: (await getActiveRelease(tx, release.package))?.releaseId === release.id }
      }, 'releases.stands_still')
      if (!found) throw refused({ reason: 'not_found', message: 'There is no such release in this area.' })
      // one that new runs do not take leaves nothing behind, and one that they take already changes nothing
      if (found.isActive !== (by === 'retire')) return { things: [], total: 0 }
      const pkg = by === 'activate' ? await runtime.releases.load(area, found.release.digest) : null
      if (by === 'activate' && !pkg) throw refused({ reason: 'release_unusable', message: 'This release cannot be read any more, so nobody can say what would stand still.' })
      const things = await runtime.namesGone.would(area, found.release.package, pkg)
      return { things: things.slice(0, MOST_STILL).map((one) => ({ ...one, ...(one.kind === 'channel' && { program: programOf(one.id)?.title ?? one.id }) })), total: things.length }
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
    summary: 'New runs of the package take this release from now on, and open runs stay with theirs. An older one is activated in the same way. `instead` is the id of the release that you saw as the active one, or null for none: when it is another one by now, nothing changes. One that uses packages without an active release is refused with `packages_later`, until `isConfirmed` says that they come later. So is one whose agent has tools and gets a model that calls none, as its maker says, with `missing_tools`. One that does not give other active packages what they expect is refused with `breaks_others`.',
    body: z.strictObject({ reason: Why, instead: Id.nullable().optional(), isConfirmed: IsConfirmed }),
    answer: z.object({ release: Release, /** The one that was active before. */ before: Release.nullable(), missingReserves: Missing.missingReserves, missingAccess: Missing.missingAccess, missingAsks: Missing.missingAsks, missingAccounts: Missing.missingAccounts, missingKeys: Missing.missingKeys, missingBases: Missing.missingBases, missingPackages: Missing.missingPackages, /** Packages that use this one and stay with an older release of it, because they do not take the new one. */ stay: z.array(z.object({ package: z.string(), range: z.string(), version: z.string() })), /** When you step back to a release whose tests have become too old, or whose exception has ended: it works all the same. */ warnings: z.array(TestsReason) }),
    handle: async ({ runtime, area, caller, params, body }) => {
      const result = await runtime.releases.activate({ areaId: area, releaseId: params.release, actor: actorOf(caller), ...body })
      if (result.kind === 'refused') throw refused(result)
      const { before, missing } = result
      const [release, previous] = await runtime.store.inArea(area, (tx) => described(tx, [result.release, ...(before ? [before] : [])]), 'releases.get')
      return { release: release!, before: previous ?? null, missingReserves: missing.reserves, missingAccess: missing.access, missingAsks: missing.asks, ...lacking({ ...missing, features: [] }), stay: result.stay.map(({ package: name, range, version }) => ({ package: name, range, version })), warnings: result.warnings }
    },
  }),
  route({
    ...change,
    id: 'releases.retire',
    method: 'POST',
    path: '/api/v1/areas/:area/releases/:release/retire',
    summary: 'No new run takes this release. Its open runs go on to their end. When other active packages use it and would get none then, it is refused with `used_by_others` and their names, until `isConfirmed` says that it shall be so.',
    body: z.strictObject({ reason: Why, isConfirmed: IsConfirmed }),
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
