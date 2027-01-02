/**
 * The releases of a Runtime: install, activate, step back, retire, and open for a run.
 *
 * A package runs only when somebody whom the settings trust has signed it. This is asked when it is installed and again each time that a
 * process opens it, because the archive and the rows lie outside of the program.
 */
import { readPublicKey, type TrustedKey, type VerifiedRelease, verifyReleaseWith } from '@nexgile/agent-spec/release'
import { withChats } from '@nexgile/agent-spec/chats'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import { otherCalls, withAsked } from '@nexgile/agent-spec/others'
import { type AgentPackage, daysOfFiles, isAppCall, keysOfPackage } from '@nexgile/agent-spec/schema'
import { pause } from '../clock/index.ts'
import { choicesOf } from '../connection-choices/index.ts'
import type { JsonObject } from '../contracts/index.ts'
import { orLater } from '../engine/outage.ts'
import type { CallWay } from '../schedules/call.ts'
import { archiveOfCall, asCalled } from '../schedules/call-release.ts'
import { missingFor } from '../identity/needs.ts'
import { isApprovedNow } from '../knowledge-bases/approval.ts'
import { isOpenTo, mayWrite } from '../knowledge-bases/rights.ts'
import { askersIn, broughtTo, cannotSearch, cannotSearchAny, groupAskersIn } from '../knowledge-bases/users.ts'
import { CannotRun, OnlyAnotherVersion, type Releases } from '../interpreter/index.ts'
import { KeptReleases, weighs, weightOf } from '../kept-releases/index.ts'
import { asIfActive, consequencesFor, needsOf, type OtherNeed, type ToChooseFrom, without } from '../others/index.ts'
import { EMBEDDING_ROLE, labelsInWords, type LevelsQuestion, type ModelChoice, reportValuesOf, type ReserveQuestion } from '../models/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  activateRelease, addRelease, addTrouble, type AreaActor, type AreaTx, countOpenRuns, deactivateRelease, deleteRelease, deleteShelfOf, deleteTrouble, endTroubles, findActiveDigest, findRelease, findReleaseByDigest, getActiveRelease, getOutsideRules, basesOfGroup, getBase, getRelease, hasTrouble, isAway, lastTrustChange, listActiveReleases, listConnections, listIdentities, listMailDesigns, listOutsideDomains, listReleases,
  listPackageUses, listNewestReleases, listReleasesInUse, listReleasesToActivate, listReleasesToUse, lockReleases, type PackageUse, type ReleaseInUse, lockStops, type NewRelease, releaseForNewRun, type ReleaseRow, setReleaseState, settleTroubles, sha256, signReleaseAgain, wasReleaseActive, whyRetired, writePackageUses,
} from '../store/index.ts'
import { type LevelsAnswer, type LevelsHere, type ModelHere, type ModelInTests, modelsInTests, type OtherModel, otherModels, readReport, type ReportPart, type TestReportFile, withDecisions } from '@nexgile/agent-spec/test-report'
import { followRelease } from '../triggers/rows.ts'
import { asTried, draftDigest } from '../tries/draft.ts'
import { problemsInArchive, sayProblem } from './check-archive.ts'
import { compareReleases, type Comparison } from './compare.ts'
import { agentsWithTools, asksOf, basesOf, codeOf, connectionsOf, decidingOf, featuresOf, labelsMissing, modelsOf, onWith, sortsTopics } from './check.ts'
import { holdRuns, letRunsGoOn } from './held-runs.ts'
import { tellReleaseKeyEnds } from './key-ends.ts'
import { type ConnectionNeed, needsOfConnection } from './needed.ts'
import { readArchive, unpackedSize } from './read-archive.ts'
import { isTestedRole, levelsOf, passedWith, type TestsForModels, testsForModels, testsOf, type TestsOfRelease, type TestsReason } from './tests-of.ts'
import { STOPS_BASE } from './types.ts'
import type { ActivateResult, BaseNeed, By, Confirmed, InstallRefusal, InstallResult, Missing, MissingSystem, Refused, ReleasesOptions, RemoveResult, RetireResult, ToolsMissing } from './types.ts'

/** One is a yes or a no. The page of the models asks about each model and each active release. */
const MOST_KEPT_ANSWERS = 5_000
/** The tests of so many releases say how good a model is: the active one of each package, and the newest ones. */
const TESTS_OF_PACKAGE = 5
const TESTS_OF_AREA = 60
const LONGEST_REASON = 1_000
/** While the database or the store of the archives is away, a run waits for its package. */
const PAUSES_MS = [200, 1_000, 5_000]

/** What the test report of a release says about each model that worked in its tests. */
export interface ReleaseTests {
  release: string
  digest: string
  package: string
  title: string
  version: string
  isActive: boolean
  /** When the report was made. */
  at: string
  models: ModelInTests[]
}

interface ToInstall {
  areaId: string
  archive: Uint8Array
  actor: AreaActor
  /** `upload`, `studio`, or the name of a file in the watched folder. */
  from: string
  /** The digest of the package that the person chose from a list. */
  expected?: string
}
/** The keys that count are others than those with which the signature was looked at. */
class KeysChanged extends Error {}
/** `bytes`: of all its files, before they were packed. */
type OpenedRelease = Pick<VerifiedRelease, 'model' | 'report'> & { bytes: number }
/** Null: it cannot be read any more. */
type OpensPackage = (tx: AreaTx, digest: string) => Promise<AgentPackage | null>
interface Retired {
  release: ReleaseRow
  wasActive: boolean
  openRuns: number
}
/** What the other package lacks today and can have tomorrow. Two packages that use each other are activated one after the other. */
const NOT_THERE_YET: ReadonlySet<OtherNeed['why']> = new Set<OtherNeed['why']>(['not_active', 'no_release'])

/** Null in the place of a package that cannot be read any more. */
const orNull = (opened: Promise<AgentPackage>): Promise<AgentPackage | null> =>
  opened.catch((error: unknown) => {
    if (error instanceof CannotRun) return null
    throw error
  })

function systemOf(pkg: AgentPackage, connection: string): MissingSystem {
  const { kind = '', app, access } = pkg.connections?.connections[connection] ?? {}
  const own = { connection, kind, ...(access !== undefined && { access }) }
  if (app === undefined) return own
  const actions = [...Object.values(pkg.reads), ...Object.values(pkg.actions)].flatMap((one) => (one.connection === connection && isAppCall(one.call) ? [one.call.action] : []))
  const starts = Object.values(pkg.workflows).flatMap(({ triggers }) => triggers.flatMap((trigger) => (trigger.kind === 'app' && trigger.connection === connection ? [trigger.start] : [])))
  return { ...own, app, actions: [...new Set(actions)].sort(), starts: [...new Set(starts)].sort() }
}

export class StoredReleases implements Releases {
  /** By area and digest. What is behind a digest never changes. */
  private readonly kept: KeptReleases<AgentPackage>
  /** By area, digest, archive and model: whether the tests passed with this model as the reserve. */
  private readonly keptReserves = new Map<string, Promise<boolean>>()
  private readonly keptForModels = new Map<string, Promise<TestsForModels | null>>()
  private readonly keptLevels = new Map<string, Promise<LevelsAnswer>>()
  private readonly keptModels = new Map<string, Promise<ReleaseTests | null>>()

  constructor(private readonly options: ReleasesOptions) {
    this.kept = new KeptReleases({ weigh: weightOf, clock: options.clock })
  }

  /** Whose signature counts now, those whose signature does not count any more too: of the settings, and of the page. */
  private get trustedKeys(): readonly TrustedKey[] {
    const { keys, pageKeys } = this.options
    return pageKeys ? [...keys, ...pageKeys.trusted] : keys
  }

  /** To know a key again, whatever became of it: a release that was right when it was installed stays readable. */
  private get everyKey(): TrustedKey[] {
    const { keys, pageKeys } = this.options
    return [...keys, ...(pageKeys?.known ?? [])].map(({ name, public_key }) => ({ name, public_key, state: 'active' }))
  }

  // --- Install ----------------------------------------------------------------------------------------------------------------------------

  /** Checks a release and keeps it. It does not become active. Of one that is refused, only the refusal stays, in the record of the area. */
  async install(input: ToInstall): Promise<InstallResult> {
    const { pageKeys } = this.options
    for (;;) {
      // another copy of the program may have heard a moment ago that two people trust its key
      await pageKeys?.look()
      try {
        return await this.installWith(input, pageKeys?.seen)
      } catch (error) {
        // between the look at the signature and the row a key was taken back or trusted: it is looked at once more
        if (!(error instanceof KeysChanged)) throw error
      }
    }
  }

  /** `seen`: the newest change of the keys that it knows. When there is a newer one, nothing is written, and `KeysChanged` is thrown. */
  private async installWith(input: ToInstall, seen: number | undefined): Promise<InstallResult> {
    const { store, clock, isForTests } = this.options
    const { areaId, archive, actor, from } = input
    const refuse = async (reason: InstallRefusal, message: string, more: { file?: string; problems?: Extract<InstallResult, { kind: 'refused' }>['problems']; name?: string; version?: string } = {}): Promise<InstallResult> => {
      const { name, version, ...said } = more
      const digest = sha256(archive)
      const details: JsonObject = { reason, from, archive: digest, size: archive.length, ...(name === undefined ? {} : { package: name }), ...(version === undefined ? {} : { version }), ...(said.file === undefined ? {} : { file: said.file }) }
      await store.inArea(areaId, async (tx) => {
        if (actor.kind === 'system') {
          // Nobody reads the answer, and the file is there again after each start: it is said once, to the operators of the area
          const trouble = { code: 'release.refused', about: { file: from, archive: digest }, message: `The file "${from}" in the folder for releases is not installed. ${message}`, at: clock.now() }
          if ((await hasTrouble(tx, trouble)) || (await addTrouble(tx, trouble)).times > 1) return
        }
        await addAreaEvent(tx, clock, { type: 'release.refused', v: 1, actor, details })
      }, 'releases.refuse')
      return { kind: 'refused', reason, message, ...said }
    }

    const read = await verifyReleaseWith(archive, { keys: this.trustedKeys, now: clock.now(), test_report: isForTests(areaId) ? 'optional' : 'required' }, readArchive)
    if (!read.ok) {
      const { statement, file, problems } = read
      return refuse(read.reason, read.message, { ...(file === undefined ? {} : { file }), ...(problems ? { problems } : {}), ...(statement ? { name: statement.name, version: statement.version } : {}) })
    }
    const { name, version, digest } = read.statement
    if (input.expected !== undefined && input.expected !== digest) return refuse('digest_differs', `This file holds ${name} ${version}, and that is not what was chosen from the list.`, { name, version })
    const problems = await problemsInArchive(archive)
    if (problems.length > 0) return refuse('package_invalid', `This release is signed, but it cannot run here: ${sayProblem(problems[0]!)} If it was made for a newer version of the Runtime, install that one first.`, { problems, name, version })

    for (;;) {
      const there = await store.inArea(areaId, (tx) => findRelease(tx, name, version), 'releases.find')
      // what is here already may come again: it brings its new signature
      const noCode = there ? null : await this.noCodeIn(areaId, read.model)
      if (noCode !== null) return refuse('code_not_allowed', noCode, { name, version })
      const { isNew, release } = there ? { isNew: false, release: there } : await this.add(input, read, seen)
      if (release.digest !== digest) return refuse('version_taken', `${name} ${version} is installed already, with other files. A version never changes: give this one a new number.`, { name, version })
      const now = isNew ? release : await this.broughtAgain(input, read, release, seen)
      // Null: somebody has deleted it in this moment, so it is a new one
      if (now) {
        this.options.onChange?.(areaId)
        return { kind: 'installed', isNew, release: now, missing: await this.missingIn(areaId, read.model) }
      }
    }
  }

  /** `isNew: false`: somebody else was faster. */
  private async add({ areaId, archive, actor, from }: ToInstall, read: VerifiedRelease, seen: number | undefined): Promise<{ isNew: boolean; release: ReleaseRow }> {
    const { store, clock } = this.options
    const { name, version, digest, format } = read.statement
    const id = Bun.randomUUIDv7()
    const signed = await this.keepArchive(areaId, id, archive, read)
    const release: NewRelease = { id, package: name, version, digest, format, ...signed, needsConnections: connectionsOf(read.model), keepFilesDays: daysOfFiles(read.model.manifest), installedBy: nameOf(actor, from), installedAt: clock.now() }
    const result = await store.inArea(areaId, async (tx) => {
      await lockReleases(tx)
      await mustKnowKeys(tx, seen)
      const added = await addRelease(tx, release)
      if (!added.isAdded) return { isNew: false, release: added.there }
      await addAreaEvent(tx, clock, { type: 'release.installed', v: 1, actor, details: { releaseId: id, package: name, version, digest, signer: signed.signer, keyIds: [...signed.keyIds], releasedBy: read.statement.released_by, from } })
      return { isNew: true, release: (await getRelease(tx, id))! }
    }, 'releases.install').catch(async (error: unknown) => {
      if (error instanceof KeysChanged) await store.objects.deleteUnder(folderOf(areaId, id))
      throw error
    })
    if (!result.isNew) await store.objects.deleteUnder(folderOf(areaId, id))
    return result
  }

  /** A release that is here comes once more. Its file is kept when its signature counts more, or when the object store has lost the one of before. */
  private async broughtAgain(input: ToInstall, read: VerifiedRelease, release: ReleaseRow, seen: number | undefined): Promise<ReleaseRow | null> {
    if (countsMore(read, release)) return this.signedAgain(input, read, release, seen)
    const { store } = this.options
    const key = folderOf(input.areaId, release.id) + release.archive.digest
    if ((await store.objects.get(key)) !== null) return release
    if (sha256(input.archive) !== release.archive.digest) return this.signedAgain(input, read, release, seen, { isLost: true })
    // somebody can have deleted it since, with its file, or signed it again with another one
    return store.inArea(input.areaId, async (tx) => {
      await lockReleases(tx)
      const now = await getRelease(tx, release.id)
      if (now?.archive.digest === release.archive.digest) await store.objects.put(key, input.archive)
      return now
    }, 'releases.install')
  }

  /**
   * The same files with a signature that counts more than the one that is there: with a key that is trusted, or made later. It can bring the
   * report of new tests too. The release keeps its id, its place as the active one and its runs. Null: it is not there any more.
   */
  private async signedAgain({ areaId, archive, actor, from }: ToInstall, read: VerifiedRelease, { id }: ReleaseRow, seen: number | undefined, { isLost = false } = {}): Promise<ReleaseRow | null> {
    const { store, clock } = this.options
    const signed = await this.keepArchive(areaId, id, archive, read)
    const result = await store.inArea(areaId, async (tx) => {
      await lockReleases(tx)
      await mustKnowKeys(tx, seen)
      const before = await getRelease(tx, id)
      if (!before) return null
      if (!isLost && !countsMore(read, before)) return before
      await signReleaseAgain(tx, id, signed)
      if (before.state === 'revoked') await trustAgain(tx, id)
      await lockStops(tx)
      await addAreaEvent(tx, clock, { type: 'release.signed_again', v: 1, actor, details: { releaseId: id, signer: signed.signer, keyIds: [...signed.keyIds], from } })
      await letRunsGoOn(tx, clock, id, `The same files are signed with another key: ${signed.signer}.`)
      return (await getRelease(tx, id))!
    }, 'releases.install')
    if (!result) await store.objects.deleteUnder(folderOf(areaId, id))
    return result
  }

  private async keepArchive(areaId: string, releaseId: string, archive: Uint8Array, { statement, signed_by: keys }: VerifiedRelease) {
    const digest = sha256(archive)
    await this.options.store.objects.put(folderOf(areaId, releaseId) + digest, archive)
    return { signer: keys.map(({ name }) => name).join(', '), keyIds: keys.map(({ key_id }) => key_id), signedAt: new Date(statement.time), statement: { ...statement }, archive: { digest, size: archive.length } }
  }

  // --- Activate, retire, remove -------------------------------------------------------------------------------------------------------------

  /**
   * New runs take this release from now on; open runs stay with theirs. Stepping back is the same, with an older release. `instead` is the
   * release that the person saw as the active one (null: none). Without it, the one that is active when this is called.
   */
  async activate({ areaId, releaseId, instead, isConfirmed = false, ...by }: { areaId: string; releaseId: string; instead?: string | null } & By & Confirmed): Promise<ActivateResult> {
    const { store, clock } = this.options
    const reason = by.reason.trim()
    const bad = reasonProblem(reason)
    if (bad) return bad
    for (;;) {
      const [release, active, wasActive] = await store.inArea(areaId, async (tx) => {
        const found = await releaseNamed(tx, releaseId)
        return [found, found && (await getActiveRelease(tx, found.package)), found !== null && (await wasReleaseActive(tx, releaseId))] as const
      }, 'releases.find')
      if (!release) return NOT_FOUND
      if (release.state === 'revoked') return refusedAsRevoked(release)
      let pkg: AgentPackage
      try {
        pkg = await this.open(areaId, release.digest)
      } catch (error) {
        if (!(error instanceof CannotRun)) throw error
        // Its files are away also when somebody deletes it at this moment
        return (await store.inArea(areaId, (tx) => getRelease(tx, releaseId), 'releases.find')) ? { kind: 'refused', reason: 'release_unusable', message: error.message } : NOT_FOUND
      }
      // Pressed twice: what is active already is not asked for its tests again
      const isAsked = active?.releaseId !== releaseId
      const noCode = isAsked ? await this.noCodeIn(areaId, pkg) : null
      const tests = isAsked ? await this.tests(areaId, release.digest, wasActive) : null
      const open = await this.packagesInUse(areaId)
      try {
        const result = await this.activateIn(areaId, { release, pkg, open, instead, isAsked, isConfirmed, noCode, refusals: tests?.reasons ?? [], warnings: tests?.warnings ?? [] }, { actor: by.actor, reason })
        if (result.kind === 'active') this.options.onChange?.(areaId)
        return result
      } catch (error) {
        if (!(error instanceof ChangedMeanwhile)) throw error
      }
    }
  }

  private activateIn(
    areaId: string, { release, pkg, open, instead, isAsked, isConfirmed, noCode, refusals, warnings }: { release: ReleaseRow; pkg: AgentPackage; open: OpensPackage; instead: string | null | undefined; isAsked: boolean; isConfirmed: boolean; noCode: string | null; refusals: TestsReason[]; warnings: TestsReason[] }, by: By,
  ): Promise<ActivateResult> {
    const { store, clock } = this.options
    const { id: releaseId } = release
    const { reason } = by
    return store.inArea(areaId, async (tx): Promise<ActivateResult> => {
      await lockReleases(tx)
      const there = await getRelease(tx, releaseId)
      if (!there) return NOT_FOUND
      if (there.state === 'revoked') return refusedAsRevoked(there)
      const missing = await this.missingOf(tx, pkg)
      if (missing.connections.length > 0) return { kind: 'refused', reason: 'missing_connections', names: missing.connections, message: `This release needs ${listed(missing.connections, 'the connection', 'the connections')}, which this area does not have, or has as another kind. Set ${missing.connections.length === 1 ? 'it' : 'them'} up first.` }
      if (missing.models.length > 0) return { kind: 'refused', reason: 'missing_models', names: missing.models, message: `The settings of this area name no model for ${listed(missing.models, 'the role', 'the roles')}, which this release uses.` }
      const [lacks] = missing.labels
      if (lacks) return { kind: 'refused', reason: 'missing_labels', names: [...new Set(missing.labels.map(({ role }) => role))], message: `The model of the role "${lacks.role}" in this area lacks ${labelsInWords(lacks.labels)}, which the agent "${lacks.agent}" asks for. Give the role a model of a connection that has ${lacks.labels.length === 1 ? 'it' : 'them'}, or the connection the ${lacks.labels.length === 1 ? 'label when it holds' : 'labels when they hold'} there.` }
      const [idle] = missing.tools
      if (idle && !isConfirmed) return { kind: 'refused', reason: 'missing_tools', names: [...new Set(missing.tools.map(({ role }) => role))], message: `The model "${idle.model}" of the role "${idle.role}" calls no tools, as its maker says, and the agent "${idle.agent}" has some. Give the role another model, or test this one on the page "Models": a good test counts more.` }
      if (missing.features.length > 0) return { kind: 'refused', reason: 'missing_features', names: missing.features, message: `This release uses ${listed(missing.features, 'the part', 'the parts')} of the Runtime, and ${missing.features.length === 1 ? 'it is' : 'they are'} switched off in this area. ${onWith(missing.features)}` }
      const closed = missing.bases.filter(({ why }) => STOPS_BASE.has(why))
      if (closed.length > 0) return { kind: 'refused', reason: 'missing_bases', names: closed.map(({ base }) => base), message: closed.map((need) => sayBase(need, pkg.manifest.name)).join(' ') }
      const [lost, later] = [missing.others.filter(({ why }) => !NOT_THERE_YET.has(why)), missing.others.filter(({ why }) => NOT_THERE_YET.has(why))]
      if (lost.length > 0) return { kind: 'refused', reason: 'missing_packages', about: lost.map(aboutPackage), message: `What this release uses of other packages is not as it expects. ${lost.map(({ message }) => message).join(' ')}` }
      if (later.length > 0 && !isConfirmed) return { kind: 'refused', reason: 'packages_later', about: later.map(aboutPackage), message: `This release uses packages that are not here yet, and its steps that need them fail until they are. ${later.map(({ message }) => message).join(' ')}` }
      if (noCode !== null) return { kind: 'refused', reason: 'code_not_allowed', message: noCode }
      // Pressed twice, or two people wanted the same
      const before = (await getActiveRelease(tx, release.package))?.releaseId ?? null
      if (before === releaseId) return { kind: 'active', release: there, before: there, missing, warnings: [], stay: [] }
      // It was the active one a moment ago, or it came with another report meanwhile
      if (!isAsked || there.archive.digest !== release.archive.digest) throw new ChangedMeanwhile()
      if (refusals.length > 0) return { kind: 'refused', reason: 'tests_not_passed', reasons: refusals, message: `The tests of ${release.package} ${release.version} do not allow it here. ${refusals.map(({ message }) => message).join(' ')}` }
      const previous = before === null ? null : await getRelease(tx, before)
      // Who does not say which one was active on their page takes the place of any
      if (instead !== undefined && instead !== before) {
        return { kind: 'refused', reason: 'another_is_active', active: previous, message: previous ? `Somebody else has activated ${previous.package} ${previous.version} in the meantime. Look at it, and decide again.` : 'Somebody else has changed the active release in the meantime. Look at it, and decide again.' }
      }
      const { now, users } = await this.othersIn(tx, open)
      const { breaks, stay } = await consequencesFor(users, now, asIfActive(now, pkg), release.package)
      if (breaks.length > 0) return { kind: 'refused', reason: 'breaks_others', about: breaks.map(({ package: name, messages }) => ({ package: name, message: messages.join(' ') })), message: `Other packages of this area use "${release.package}", and ${release.version} does not give them what they expect. ${breaks.map(({ package: name, version, messages }) => `${name} ${version}: ${messages.join(' ')}`).join(' ')}` }
      // One that was retired comes back: in a hurry, nobody has to look for a second button
      if (there.state === 'retired') await setReleaseState(tx, releaseId, 'installed', reason, 'retired')
      const result = await activateRelease(tx, { releaseId, instead: before, by: by.actor.kind === 'system' ? 'system' : by.actor.id, reason, at: clock.now() })
      // A version of this program from before `lockReleases` works beside this one, and has changed something since the look above
      if (!result.isActive) throw new ChangedMeanwhile()
      await followRelease(tx, release.package, pkg, clock.now())
      await this.followUses(tx, open)
      await addAreaEvent(tx, clock, {
        type: 'release.activated', v: 1, actor: by.actor,
        details: { releaseId, package: release.package, version: release.version, digest: release.digest, before: previous && { releaseId: previous.id, version: previous.version }, reason, ...(warnings.length > 0 && { tests: warnings.map(({ code }) => code) }) },
      })
      return { kind: 'active', release: (await getRelease(tx, releaseId))!, before: previous, missing, warnings, stay }
    }, 'releases.activate')
  }

  /** No new run takes this release. Those that are open go on to their end. When other packages would get none then, somebody has to confirm it. */
  async retire({ areaId, releaseId, isConfirmed = false, ...by }: { areaId: string; releaseId: string } & By & Confirmed): Promise<RetireResult> {
    const { store } = this.options
    const reason = by.reason.trim()
    const bad = reasonProblem(reason)
    if (bad) return bad
    const open = await this.packagesInUse(areaId)
    const result = await store.inArea(areaId, async (tx): Promise<RetireResult> => {
      await lockReleases(tx)
      const release = await releaseNamed(tx, releaseId)
      if (!release) return NOT_FOUND
      if (release.state === 'revoked') return refusedAsRevoked(release)
      const { now, users } = await this.othersIn(tx, open)
      const { breaks } = await consequencesFor(users, now, without(now, releaseId), release.package)
      if (breaks.length > 0 && !isConfirmed) return { kind: 'refused', reason: 'used_by_others', about: breaks.map(({ package: name, version }) => ({ package: name, message: `${name} ${version} uses it.` })), message: `${breaks.length === 1 ? 'Another package uses' : 'Other packages use'} this release: ${breaks.map(({ package: name, version }) => `${name} ${version}`).join(', ')}. Without it, their steps that need it fail in new runs. Ask those who answer for ${breaks.length === 1 ? 'it' : 'them'} first.` }
      const [{ openRuns }] = (await this.retireIn(tx, [release], by.actor, reason)) as [Retired]
      await this.followUses(tx, open)
      return { kind: 'retired', release: (await getRelease(tx, releaseId))!, openRuns }
    }, 'releases.retire')
    if (result.kind === 'retired') this.options.onChange?.(areaId)
    return result
  }

  private async retireIn(tx: AreaTx, releases: readonly ReleaseRow[], actor: AreaActor, reason: string): Promise<Retired[]> {
    const { clock } = this.options
    // The rows of all releases first, then the area: a start that takes one of them comes to the area after it too
    const ended: Array<{ release: ReleaseRow; wasActive: boolean; isNew: boolean }> = []
    for (const release of releases) {
      const wasActive = await deactivateRelease(tx, release.id)
      // One that nobody trusts any more stays so: the event says that it is a retired one when somebody trusts it again (`trustAgain`)
      ended.push({ release, wasActive, isNew: release.state === 'revoked' ? (await whyRetired(tx, release.id)) === null : await setReleaseState(tx, release.id, 'retired', reason, 'installed') })
    }
    const retired: Retired[] = []
    for (const { release, wasActive, isNew } of ended) {
      if (wasActive) await followRelease(tx, release.package, null, clock.now())
      const openRuns = await countOpenRuns(tx, release.id)
      if (isNew) await addAreaEvent(tx, clock, { type: 'release.retired', v: 1, actor, details: { releaseId: release.id, package: release.package, version: release.version, wasActive, openRuns, reason } })
      retired.push({ release, wasActive, openRuns })
    }
    return retired
  }

  /**
   * Those who released these in Studio have taken them back: they are retired here, so no new run takes them, and open runs go on. An
   * operator can activate one again all the same, with a reason, because what runs in an area is decided there. Answers with those that
   * were active.
   */
  async takeBack(areaId: string, digests: readonly string[]): Promise<ReleaseRow[]> {
    const { store, clock } = this.options
    const wereActive: ReleaseRow[] = []
    const open = await this.packagesInUse(areaId)
    await store.inArea(areaId, async (tx) => {
      await lockReleases(tx)
      const usedBy = usersByRelease(await listPackageUses(tx))
      const theirs: ReleaseRow[] = []
      for (const digest of new Set(digests)) {
        const release = await findReleaseByDigest(tx, digest)
        if (release) theirs.push(release)
      }
      for (const { release, wasActive, openRuns } of await this.retireIn(tx, theirs, { kind: 'system' }, 'It was taken back in Studio.')) {
        const { id, package: name, version } = release
        if (!wasActive && !usedBy.has(id)) continue
        // Nobody can activate one again whose key is revoked, and its open runs wait for an operator
        const isTrusted = release.state !== 'revoked'
        const runs = openRuns === 0 ? 'No run of it is open.' : `${openRuns} ${openRuns === 1 ? `run of it is open and ${isTrusted ? 'goes on' : 'waits'}` : `runs of it are open and ${isTrusted ? 'go on' : 'wait'}`}.`
        await addTrouble(tx, { code: 'release.taken_back', about: { release: id, package: name, version }, message: `${name} ${version} was taken back in Studio. Nothing new starts with it. ${runs}${sayUsers(usedBy.get(id))} Activate another version.${isTrusted ? ' If you know better, you can activate this one again.' : ''}`, at: clock.now() })
        if (wasActive) wereActive.push(release)
      }
      await this.followUses(tx, open)
    }, 'releases.take_back')
    return wereActive
  }

  /** Deletes a release that no run needs, not even one that is over: its record names the steps and rules of the package. */
  async remove({ areaId, releaseId, ...by }: { areaId: string; releaseId: string } & By): Promise<RemoveResult> {
    const { store, clock } = this.options
    const reason = by.reason.trim()
    const bad = reasonProblem(reason)
    if (bad) return bad
    const result = await store.inArea(areaId, async (tx): Promise<RemoveResult> => {
      await lockReleases(tx)
      const release = await releaseNamed(tx, releaseId)
      if (!release) return NOT_FOUND
      if (!(await deleteRelease(tx, releaseId))) {
        const [active, openRuns] = [await getActiveRelease(tx, release.package), await countOpenRuns(tx, releaseId)]
        const users = [...new Set((await listPackageUses(tx, { of: releaseId })).map((one) => one.package))]
        const why = active?.releaseId === releaseId ? 'It is the active one.' : openRuns > 0 ? `${openRuns} ${openRuns === 1 ? 'run of it is' : 'runs of it are'} open.` : users.length > 0 ? `${listed(users, 'The package', 'The packages')} ${users.length === 1 ? 'uses' : 'use'} it.` : 'The record still has runs of it, or of a package that uses it.'
        return { kind: 'refused', reason: 'in_use', message: `This release cannot be deleted. ${why}` }
      }
      // what the search has of its documents goes in the same step
      await deleteShelfOf(tx, 'release', release.digest)
      await addAreaEvent(tx, clock, { type: 'release.deleted', v: 1, actor: by.actor, details: { releaseId, package: release.package, version: release.version, digest: release.digest, reason } })
      // While the object store is away the release stays, and can be deleted later: once its row is gone, nobody knows of its file any more
      await store.objects.get(folderOf(areaId, releaseId) + release.archive.digest)
      return { kind: 'removed' }
    }, 'releases.remove')
    // Not before, because whoever opens it in this moment would hear that its file is lost. The store can go away just now: then the file stays, and the release is deleted all the same
    if (result.kind === 'removed') await orLater(() => store.objects.deleteUnder(folderOf(areaId, releaseId)))
    return result
  }

  // --- Tests --------------------------------------------------------------------------------------------------------------------------------

  /** What its test report says in this area now. Null: nobody asks for one here, or there is no such release, or it cannot be read any more. */
  async tests(areaId: string, digest: string, isStepBack = false): Promise<TestsOfRelease | null> {
    if (this.options.isForTests(areaId)) return null
    const opened = await this.opened(areaId, digest)
    return opened && testsOf({ report: opened.report, package: opened.model, digest, models: this.options.models(areaId), now: this.options.clock.now(), isStepBack })
  }

  /** What its tests say about the models that the area has now. Null: an area for tests needs none, or there is no such release. Kept for a day: a page asks for it again and again. */
  async testsForModels(areaId: string, digest: string): Promise<TestsForModels | null> {
    if (this.options.isForTests(areaId)) return null
    const release = await this.options.store.inArea(areaId, (tx) => findReleaseByDigest(tx, digest), 'releases.find')
    const [models, now] = [this.options.models(areaId), this.options.clock.now()]
    return keep(this.keptForModels, JSON.stringify([areaId, digest, release?.archive.digest ?? null, models, now.toISOString().slice(0, 10)]), async () => {
      const opened = await this.opened(areaId, digest)
      return opened && testsForModels({ report: opened.report, package: opened.model, digest, models, now })
    })
  }

  /** What the tests of this area say about each model that worked in them (MDL-4), the newest releases first. A release without tests, or whose signature nobody trusts any more, says nothing. */
  async testedModels(areaId: string): Promise<ReleaseTests[]> {
    const { active, newest } = await this.options.store.inArea(areaId, async (tx) => ({ active: await listReleases(tx, { isActive: true, limit: 200 }), newest: await listReleases(tx, { limit: 200 }) }), 'releases.with_tests')
    const isActive = new Set(active.map(({ id }) => id))
    const all = [...active, ...newest.filter(({ id }) => !isActive.has(id))].filter(({ state }) => state !== 'revoked')
    const some = [...Map.groupBy(all, (one) => one.package).values()].flatMap((ofPackage) => ofPackage.slice(0, TESTS_OF_PACKAGE).map((release, index) => ({ release, index })))
    // each package has its turn before any has a second one
    const read = some.toSorted((a, b) => a.index - b.index).slice(0, TESTS_OF_AREA)
    const found: ReleaseTests[] = []
    // an archive is read whole, so only a few of them at a time
    for (let from = 0; from < read.length; from += 4) {
      const tests = await Promise.all(read.slice(from, from + 4).map(async ({ release }) => {
        const known = await keep(this.keptModels, JSON.stringify([areaId, release.digest, release.archive.digest]), () => this.testsWithModels(areaId, release))
        return known && { ...known, isActive: isActive.has(release.id) }
      }))
      found.push(...tests.filter((one) => one !== null))
    }
    return found.toSorted((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  }

  private async testsWithModels(areaId: string, { digest, id, version }: Pick<ReleaseRow, 'digest' | 'id' | 'version'>): Promise<ReleaseTests | null> {
    const opened = await this.opened(areaId, digest)
    const read = opened?.report && readReport(opened.report)
    if (!opened || !read || !read.ok || read.report.package.digest !== digest) return null
    const { name, title } = opened.model.manifest
    return { release: id, digest, package: name, title, version, isActive: false, at: read.report.made_at, models: modelsInTests(read.report, opened.model) }
  }

  /** The roles whose models are other ones now than those with which these tests ran, or have other values. */
  otherModels(areaId: string, pkg: AgentPackage, tested: ReportPart['models']): OtherModel[] {
    return otherModels(tested, pkg, this.options.models(areaId))
  }

  /** The report as somebody can read it, also in an area for tests. Null: there is none, or nobody can read it. */
  async report(areaId: string, digest: string): Promise<TestReportFile | null> {
    const read = (await this.opened(areaId, digest))?.report
    const report = read && readReport(read)
    return report?.ok ? withDecisions(report.report) : null
  }

  /**
   * Whether this release may use `model` while the one of the role is away: only when its tests passed with it. `isInList`: it has passed a
   * test of its own, so where the tests of a release say nothing about the role, that one is enough.
   */
  async reserveTested({ areaId, releaseDigest, ...question }: ReserveQuestion): Promise<boolean> {
    return (await this.testedWith(areaId, releaseDigest, [question]))[0]!
  }

  /** The same for several models at once, in their order. */
  async testedWith(areaId: string, digest: string, questions: ReadonlyArray<Pick<ReserveQuestion, 'role' | 'model' | 'values' | 'isInList'>>): Promise<boolean[]> {
    // New tests of the same files come in another archive
    const release = await this.options.store.inArea(areaId, (tx) => findReleaseByDigest(tx, digest), 'releases.find')
    return Promise.all(questions.map((question) => this.isTestedWith(areaId, digest, release?.archive.digest ?? null, question)))
  }

  private isTestedWith(areaId: string, digest: string, archive: string | null, { role, model, values, isInList }: Pick<ReserveQuestion, 'role' | 'model' | 'values' | 'isInList'>): Promise<boolean> {
    // who writes down the values of its models also asks for tests with them
    const here: ModelHere = typeof this.options.models(areaId)[role] === 'object' ? { name: model, values } : model
    const name = JSON.stringify([areaId, digest, archive, role, here, isInList])
    return keep(this.keptReserves, name, async () => {
      const opened = await this.opened(areaId, digest)
      if (!opened) return false
      return (isInList && !isTestedRole(opened.model, role)) || passedWith({ report: opened.report, package: opened.model, digest, now: this.options.clock.now() }, role, here, isInList)
    })
  }

  /**
   * Whether easy requests of a role may go to another model in this release (MDL-3): only when its tests say so. Where a release needs no report
   * it needs none for this either: in an area for tests, and while the tests run that are to find it out.
   */
  async levelsTested({ areaId, releaseDigest, role, choice }: LevelsQuestion): Promise<boolean> {
    if (this.options.inTest || this.options.isForTests(areaId)) return true
    return (await this.levelsOf(areaId, releaseDigest, role, choice)).ok
  }

  /** What the tests of a release say about the levels that this role has now, for the page of the models. */
  async levelsOf(areaId: string, digest: string, role: string, choice: ModelChoice): Promise<LevelsAnswer> {
    const { levels, ...normal } = choice
    if (!levels) throw new TypeError(`The role "${role}" has no levels.`)
    const here = (model: string): ModelHere => ({ name: model, values: reportValuesOf(normal) })
    const question: LevelsHere = {
      normal: here(normal.model), easy: here(levels.easy.model), ...(levels.hard && { hard: here(levels.hard.model) }), ...(levels.decides && { decides: here(levels.decides.model) }),
      sureFrom: levels.sureFrom, mayFall: levels.mayFall,
    }
    // new tests of the same files come in another archive
    const release = await this.options.store.inArea(areaId, (tx) => findReleaseByDigest(tx, digest), 'releases.find')
    return keep(this.keptLevels, JSON.stringify([areaId, digest, release?.archive.digest ?? null, role, question]), async () => {
      const opened = await this.opened(areaId, digest)
      if (!opened) return { ok: false, why: 'not_tested', message: 'There is no such release here any more.', compared: null }
      return levelsOf({ report: opened.report, package: opened.model, digest, now: this.options.clock.now() }, role, question)
    })
  }

  /**
   * Looks at the tests of the active releases. An exception can end, the tests get old, and the settings can name another model than the one
   * that was tested: then the operators read it once, and nothing stops by itself.
   */
  async lookAtTests(areaId: string): Promise<Array<{ release: ReleaseRow; reasons: TestsReason[] }>> {
    const { store, clock } = this.options
    const active = await store.inArea(areaId, async (tx) => Promise.all((await listActiveReleases(tx)).map(async ({ releaseId }) => (await getRelease(tx, releaseId))!)), 'releases.active')
    const told: Array<{ release: ReleaseRow; reasons: TestsReason[] }> = []
    const aboutOf = (release: ReleaseRow, why: TestsReason['code']) => ({ release: release.id, package: release.package, version: release.version, why })
    const still: Array<ReturnType<typeof aboutOf>> = []
    const notRead: Array<{ release: string }> = []
    for (const release of active) {
      const found = release.state === 'installed' ? await this.tests(areaId, release.digest) : null
      if (!found && release.state === 'installed') notRead.push({ release: release.id })
      if (!found || found.reasons.length === 0) continue
      still.push(...found.reasons.map(({ code }) => aboutOf(release, code)))
      const reasons = await store.inArea(areaId, async (tx) => {
        const news: TestsReason[] = []
        for (const reason of found.reasons) {
          const trouble = { code: 'release.tests', about: aboutOf(release, reason.code), message: `${release.package} ${release.version} is active and goes on. ${reason.message}`, at: clock.now() }
          if (!(await hasTrouble(tx, trouble)) && (await addTrouble(tx, trouble)).times === 1) news.push(reason)
        }
        return news
      }, 'releases.tests')
      if (reasons.length > 0) told.push({ release, reasons })
    }
    // the tests ran again, the settings name the tested model again, or another release is active
    await store.inArea(areaId, (tx) => endTroubles(tx, 'release.tests', still, notRead), 'releases.tests_over')
    return told
  }

  /** What the second release does that the first one does not. `unreadable` too when one of them is not installed here. */
  async changes(areaId: string, before: string, after: string, signal?: AbortSignal): Promise<Comparison> {
    try {
      const [was, is] = [await this.fileOf(areaId, before), await this.fileOf(areaId, after)]
      // the digest names all files of a release, and a draft of them is read in another way
      const key = [before, was.release.isDraft, after, is.release.isDraft].join(' ')
      return await compareReleases(key, { archive: was.archive, isDraft: was.release.isDraft }, { archive: is.archive, isDraft: is.release.isDraft }, signal)
    } catch (error) {
      if (error instanceof CannotRun) return 'unreadable'
      throw error
    }
  }

  /** From its archive each time: the report is not kept, because it can be large and is asked for rarely. */
  private async opened(areaId: string, digest: string): Promise<OpenedRelease | null> {
    try {
      return await this.openArchive(areaId, digest)
    } catch (error) {
      if (error instanceof CannotRun) return null
      throw error
    }
  }

  // --- Keys ---------------------------------------------------------------------------------------------------------------------------------

  /**
   * Compares the installed releases with the keys of the settings and of the page; the program does it when it starts, and after each change on the page. A release whose keys are all revoked,
   * or gone from the settings, takes no new runs, and its open runs stop until an operator decides. When a key is trusted again, so are
   * its releases, and their runs go on. A key whose time is over takes nothing back: its time says until when something new is installed.
   */
  async followKeys(areaId: string): Promise<{ takenBack: ReleaseRow[]; trustedAgain: ReleaseRow[] }> {
    const { store, pageKeys } = this.options
    const opened = await this.packagesInUse(areaId)
    for (;;) {
      const [seen, ids] = [pageKeys?.seen, await this.keyIds()]
      const changed = await store.inArea(areaId, async (tx) => {
        await lockReleases(tx)
        // another copy of the program has heard of a change that this one has not: what it installed with a new key is not to be taken back here
        if (seen !== undefined && (await lastTrustChange(tx)) > seen) return null
        return this.compareWithKeys(tx, opened, ids)
      }, 'releases.follow_keys')
      if (changed) return changed
      await pageKeys!.look()
    }
  }

  private async compareWithKeys(tx: AreaTx, opened: Awaited<ReturnType<StoredReleases['packagesInUse']>>, { trusted, revoked, ofPage }: Awaited<ReturnType<StoredReleases['keyIds']>>): Promise<{ takenBack: ReleaseRow[]; trustedAgain: ReleaseRow[] }> {
    const { clock } = this.options
    const changed = { takenBack: [] as ReleaseRow[], trustedAgain: [] as ReleaseRow[] }
    const different = (await allReleases(tx)).flatMap((release) => {
      const isTrusted = release.keyIds.some((id) => trusted.has(id))
      if (isTrusted === (release.state !== 'revoked')) return []
      return [{ release, isTrusted, why: isTrusted ? `The key "${release.signer}" is trusted again.` : release.keyIds.some((id) => revoked.has(id)) ? `The key "${release.signer}" was revoked.` : release.keyIds.some((id) => ofPage.has(id)) ? `The key "${release.signer}" was trusted on a page, and the settings do not allow that any more ("studio.onPages").` : `The key "${release.signer}" is no longer in the settings.` }]
    })
    if (different.length === 0) return changed
    const usedBy = usersByRelease(await listPackageUses(tx))
    // The rows of the releases first, then the stops, then the record: a run that goes on in this moment takes them in this order too
    for (const { release, isTrusted, why } of different) await (isTrusted ? trustAgain(tx, release.id) : setReleaseState(tx, release.id, 'revoked', why))
    await lockStops(tx)
    for (const { release, isTrusted, why } of different) {
      const openRuns = await countOpenRuns(tx, release.id)
      await addAreaEvent(tx, clock, { type: isTrusted ? 'release.trusted_again' : 'release.revoked', v: 1, actor: { kind: 'system' }, details: { releaseId: release.id, package: release.package, version: release.version, reason: why, openRuns } })
      if (isTrusted) {
        await letRunsGoOn(tx, clock, release.id, why)
        await deleteTrouble(tx, { code: 'release.revoked', about: { release: release.id, package: release.package, version: release.version } })
      }
      else {
        if (openRuns > 0) await holdRuns(tx, clock, release, why)
        const open = openRuns === 0 ? 'No run of it is open.' : `${openRuns === 1 ? '1 run of it is open and waits' : `${openRuns} runs of it are open and wait`} for an operator: take the stop away to let them go on, or end them.`
        await addTrouble(tx, { code: 'release.revoked', about: { release: release.id, package: release.package, version: release.version }, message: `${why} Nothing new starts with ${release.package} ${release.version}. ${open}${sayUsers(usedBy.get(release.id))}`, at: clock.now() })
      }
      changed[isTrusted ? 'trustedAgain' : 'takenBack'].push((await getRelease(tx, release.id))!)
    }
    await this.followUses(tx, opened)
    return changed
  }

  /** Tells the operators 14 days before that the time of a key is over with which the packages in use are signed. Once an hour is enough. */
  async lookAtKeyEnds(areaId: string): Promise<void> {
    await tellReleaseKeyEnds({ ...this.options, keys: this.trustedKeys }, areaId)
  }

  /**
   * Gives an area the starts of its active releases; the program does it when it starts, because a newer version of it may read more in the
   * same package. Returns the releases that cannot be read: their starts stay as they are.
   */
  async followStarts(areaId: string): Promise<string[]> {
    const { store, clock } = this.options
    const unread: string[] = []
    for (const { package: name, releaseId } of await store.inArea(areaId, listActiveReleases, 'releases.active')) {
      const release = (await store.inArea(areaId, (tx) => getRelease(tx, releaseId), 'releases.find'))!
      const pkg = await this.load(areaId, release.digest)
      if (!pkg) unread.push(releaseId)
      else {
        await store.inArea(areaId, async (tx) => {
          // Another program may activate one at this moment
          const now = await releaseForNewRun(tx, name)
          if (now.kind !== 'none' && now.release.id === releaseId) await followRelease(tx, name, pkg, clock.now())
        }, 'releases.follow_starts')
      }
    }
    // a program of before has not written down who uses whom
    const open = await this.packagesInUse(areaId)
    await store.inArea(areaId, async (tx) => {
      await lockReleases(tx)
      await this.followUses(tx, open)
    }, 'releases.follow_uses')
    return unread
  }

  private async keyIds(): Promise<{ trusted: Set<string>; revoked: Set<string>; /** Those that people have trusted once on the page. */ ofPage: Set<string> }> {
    const ids = { trusted: new Set<string>(), revoked: new Set<string>(), ofPage: new Set<string>() }
    for (const { public_key } of this.options.pageKeys?.known ?? []) {
      const key = await readPublicKey(public_key)
      if (key) ids.ofPage.add(key.id)
    }
    for (const { public_key, state } of this.trustedKeys) {
      const key = await readPublicKey(public_key)
      if (key) ids[state === 'revoked' ? 'revoked' : 'trusted'].add(key.id)
    }
    // the same key twice, once revoked: it is revoked, as `verifyRelease` has it
    for (const id of ids.revoked) ids.trusted.delete(id)
    return ids
  }

  // --- Open ---------------------------------------------------------------------------------------------------------------------------------

  /** For a run. Waits while the database or the store of the archives is away. Rejects with `CannotRun` when there is nothing to wait for. */
  async open(areaId: string, digest: string): Promise<AgentPackage> {
    const { clock, closing } = this.options
    for (let tries = 0; ; tries++) {
      try {
        return await this.openOnce(areaId, digest)
      } catch (error) {
        if (!isAway(error)) throw error
        await pause(clock, PAUSES_MS[Math.min(tries, PAUSES_MS.length - 1)]!, closing)
      }
    }
  }

  /** For the gateway and for the pages, which do not wait. Null when there is no such release, or it cannot be read any more. */
  async load(areaId: string, digest: string): Promise<AgentPackage | null> {
    return orNull(this.openOnce(areaId, digest))
  }

  /** What new runs of this package take. Null when it has no active release, or that one cannot be read any more. */
  async active(areaId: string, packageName: string): Promise<AgentPackage | null> {
    return (await this.activeRelease(areaId, packageName))?.pkg ?? null
  }

  /** The same with the digest of the release. */
  async activeRelease(areaId: string, packageName: string): Promise<{ digest: string; pkg: AgentPackage } | null> {
    const digest = await this.options.store.inArea(areaId, (tx) => findActiveDigest(tx, packageName), 'releases.active')
    const pkg = digest === null ? null : await this.load(areaId, digest)
    return pkg && { digest: digest!, pkg }
  }

  /** The packages that runs use now: the active ones first, then those of runs that are still open. One that cannot be read is left out. */
  async inUse(areaId: string, which: { /** Only the active ones. */ active?: boolean } = {}): Promise<AgentPackage[]> {
    return (await this.inUseWithState(areaId, which)).map(({ pkg }) => pkg)
  }

  /** The same, each with whether new runs take it. */
  async inUseWithState(areaId: string, { active = false }: { active?: boolean } = {}): Promise<Array<{ digest: string; pkg: AgentPackage; isActive: boolean }>> {
    const releases = await this.options.store.inArea(areaId, (tx) => listReleasesInUse(tx), 'releases.in_use')
    const all = await Promise.all(releases.filter(({ isActive }) => isActive || !active).map(async ({ digest, isActive }) => ({ digest, isActive, pkg: await this.load(areaId, digest) })))
    return all.flatMap(({ digest, pkg, isActive }) => (pkg ? [{ digest, pkg, isActive }] : []))
  }

  /** The packages that runs use now, and those that are installed and that nobody has activated yet: whoever prepares the area for one names it before. One that cannot be read is left out. */
  async inUseOrNew(areaId: string): Promise<AgentPackage[]> {
    const [inUse, newest] = await Promise.all([this.inUse(areaId), this.options.store.inArea(areaId, (tx) => listNewestReleases(tx), 'releases.newest')])
    const names = new Set(inUse.map(({ manifest: { name } }) => name))
    const waiting = await Promise.all(newest.filter((one) => !names.has(one.package)).map(({ digest }) => this.load(areaId, digest)))
    return [...inUse, ...waiting.filter((pkg) => pkg !== null)]
  }

  /** Of each package the newest release that waits to be activated, for what an area sets up before. One that cannot be read is left out. */
  async toActivate(areaId: string): Promise<AgentPackage[]> {
    const digests = await this.options.store.inArea(areaId, (tx) => listReleasesToActivate(tx), 'releases.to_activate')
    return (await Promise.all(digests.map((digest) => this.load(areaId, digest)))).filter((pkg) => pkg !== null)
  }

  /** The same with the drafts that somebody tries, for whoever has to know that a name is nowhere. `isWhole` is false when one of them cannot be read. */
  async everyInUse(areaId: string): Promise<{ packages: AgentPackage[]; isWhole: boolean }> {
    const releases = await this.options.store.inArea(areaId, (tx) => listReleasesInUse(tx, { drafts: true }), 'releases.in_use')
    const packages = (await Promise.all(releases.map(({ digest }) => this.load(areaId, digest)))).filter((pkg) => pkg !== null)
    return { packages, isWhole: packages.length === releases.length }
  }

  /**
   * Says inside of a transaction who needs a connection. After `lockReleases` in the same transaction it stays true until its end. The packages are
   * opened before, so that the transaction waits for none, but one that was activated in the meantime: that one is read in the transaction itself,
   * because whoever holds a connection to the database never waits for a second one.
   */
  async connectionNeeds(areaId: string): Promise<(tx: AreaTx, connection: string) => Promise<ConnectionNeed[]>> {
    const releases = await this.options.store.inArea(areaId, (tx) => listReleasesInUse(tx), 'releases.in_use')
    const opened = new Map(await Promise.all(releases.map(async ({ digest }) => [digest, await this.load(areaId, digest)] as const)))
    return (tx, connection) => needsOfConnection(tx, connection, async (digest) => (opened.has(digest) ? opened.get(digest)! : orNull(this.read(areaId, digest, tx))))
  }

  // --- What uses other packages (docs/agents/other-packages.md) ---------------------------------------------------------------------------

  /** Opens the packages that a transaction may ask for, before it begins. One that comes to be in use in between is read in the transaction itself: whoever holds a connection to the database never waits for a second one. */
  private async packagesInUse(areaId: string): Promise<OpensPackage> {
    const releases = await this.options.store.inArea(areaId, (tx) => listReleasesInUse(tx), 'releases.in_use')
    const opened = new Map(await Promise.all(releases.map(async ({ digest }) => [digest, await this.load(areaId, digest)] as const)))
    return (tx, digest) => (opened.has(digest) ? Promise.resolve(opened.get(digest)!) : orNull(this.read(areaId, digest, tx)))
  }

  /** What runs that begin now can use, and the active packages that use others. */
  private async othersIn(tx: AreaTx, open: OpensPackage): Promise<{ now: ToChooseFrom; users: AgentPackage[] }> {
    const now: ToChooseFrom = { releasesOf: (names) => listReleasesToUse(tx, names), open: (digest) => open(tx, digest) }
    const users: AgentPackage[] = []
    for (const { digest, isActive } of await listReleasesInUse(tx)) {
      const pkg = isActive ? await open(tx, digest) : null
      if (pkg && otherCalls(pkg).length > 0) users.push(pkg)
    }
    return { now, users }
  }

  /** Writes down anew which releases the active packages use of each other. The last thing of a transaction that changes a release. */
  private async followUses(tx: AreaTx, open: OpensPackage): Promise<void> {
    const { now, users } = await this.othersIn(tx, open)
    const uses: PackageUse[] = []
    for (const pkg of users) for (const { package: used, range, release } of (await needsOf(pkg, now)).uses) uses.push({ package: pkg.manifest.name, used, range, releaseId: release?.id ?? null })
    await writePackageUses(tx, uses)
  }

  /** What new runs take now, with the digest of each release. One that cannot be read is left out. */
  async activeReleases(areaId: string): Promise<Array<{ digest: string; pkg: AgentPackage }>> {
    const releases = await this.options.store.inArea(areaId, (tx) => listReleasesInUse(tx), 'releases.in_use')
    const all = await Promise.all(releases.filter(({ isActive }) => isActive).map(async ({ digest }) => ({ digest, pkg: await this.load(areaId, digest) })))
    return all.flatMap(({ digest, pkg }) => (pkg ? [{ digest, pkg }] : []))
  }

  private openOnce(areaId: string, digest: string): Promise<AgentPackage> {
    const name = `${areaId}/${digest}`
    const known = this.kept.get(name)
    if (known) return known
    const made = this.kept.set(name, this.read(areaId, digest))
    // what this version cannot read now it cannot read later, and many runs may ask
    made.catch((error: unknown) => error instanceof OnlyAnotherVersion || this.kept.delete(name))
    return made
  }

  private read = async (areaId: string, digest: string, tx?: AreaTx): Promise<AgentPackage> => {
    const { model, bytes } = await this.openArchive(areaId, digest, tx)
    return weighs(withAsked(withChats(this.options.inTest?.(areaId, model) ?? model)), bytes)
  }

  /** The file of a release, as it was installed. `tx`: of whoever is in a transaction already. */
  private async fileOf(areaId: string, digest: string, tx?: AreaTx): Promise<{ release: ReleaseRow; archive: Uint8Array; /** What a schedule calls by itself: nothing of it lies in the object store. */ way?: CallWay }> {
    const { store } = this.options
    const release = await (tx ? findReleaseByDigest(tx, digest) : store.inArea(areaId, (own) => findReleaseByDigest(own, digest), 'releases.open'))
    if (!release) throw new CannotRun('The release of this run is not installed here any more.', 'release')
    const called = `${release.package} ${release.version}`
    if (release.isCall) {
      const call = archiveOfCall(release.statement, digest)
      if (!call) throw new CannotRun('What stands here of this call is not what its runs were started with.', 'release')
      return { release, ...call }
    }
    // an area that was for tests when the draft came can be one for real work now
    if (release.isDraft && !this.options.isForTests(areaId)) throw new CannotRun('This is a draft, and the area is not marked for tests any more.', null)
    const archive = await store.objects.get(folderOf(areaId, release.id) + release.archive.digest)
    if (!archive) throw new CannotRun(`The files of ${called} are missing in the object store.`, 'release')
    if (sha256(archive) !== release.archive.digest) throw new CannotRun(`The files of ${called} in the object store are not the ones that were installed.`, 'release')
    return { release, archive }
  }

  private async openArchive(areaId: string, digest: string, tx?: AreaTx): Promise<OpenedRelease> {
    const { release, archive, way } = await this.fileOf(areaId, digest, tx)
    const called = `${release.package} ${release.version}`
    const bytes = unpackedSize(archive)
    if (way) {
      const files = await openByDigest(archive)
      if (!files.ok) throw new CannotRun(`${called} cannot be opened: ${files.message}`, 'release')
      return { model: asCalled(files.model, way), bytes }
    }
    const check = () => verifyReleaseWith(archive, { keys: this.everyKey, test_report: 'optional' }, readArchive)
    let opened = release.isDraft || release.state === 'revoked' ? await openByDigest(archive) : await check()
    if (!opened.ok && 'reason' in opened && opened.reason === 'unknown_key' && this.options.pageKeys && !tx) {
      // another copy of the program installed it with a key that two people trusted a moment ago
      await this.options.pageKeys.look()
      opened = await check()
    }
    if (!opened.ok) {
      const message = `${called} cannot be opened: ${opened.message}`
      if (release.isDraft) throw new CannotRun(message, null)
      throw ('reason' in opened ? opened.reason === 'package_invalid' || opened.reason === 'format_too_new' : opened.isWhole) ? new OnlyAnotherVersion(message) : new CannotRun(message, 'release')
    }
    const found = 'statement' in opened ? opened.statement.digest : opened.digest
    if ((release.isDraft ? draftDigest(found) : found) !== digest) throw new CannotRun(`The files of ${called} are not the ones that this run was started with.`, 'release')
    if (release.isDraft) return { model: asTried(opened.model), bytes }
    return { model: opened.model, bytes, ...('report' in opened && opened.report ? { report: opened.report } : {}) }
  }

  /** What the area does not have now for this release. Null: it cannot be read any more. */
  async missing(areaId: string, digest: string): Promise<Missing | null> {
    const pkg = await this.load(areaId, digest)
    return pkg && this.missingIn(areaId, pkg)
  }

  /**
   * The releases that runs use now, and what the settings of the area do not have for them. The program looks when it starts: a line that is
   * gone from its settings holds cases up, and somebody has to hear of it. The operators do, too. What is there again is no trouble any
   * more. `isAgain`: a part of the area was turned on or off, and what was said before is no news.
   */
  async lookAtNeeds(areaId: string, { isAgain = false }: { isAgain?: boolean } = {}): Promise<Array<{ release: ReleaseInUse; missing: Missing & { /** Currencies of budgets. */ rates: string[] } }>> {
    const { store, clock, dollarsFor } = this.options
    const lacking: Awaited<ReturnType<StoredReleases['lookAtNeeds']>> = []
    const troubles: Parameters<typeof settleTroubles>[2][number][] = []
    const notLookedAt: Array<{ release: string }> = []
    for (const release of await store.inArea(areaId, (tx) => listReleasesInUse(tx), 'releases.in_use')) {
      const pkg = await this.load(areaId, release.digest)
      if (!pkg) {
        notLookedAt.push({ release: release.id })
        continue
      }
      const rates = dollarsFor ? currenciesOf(pkg).filter((currency) => dollarsFor(currency) === null) : []
      const missing = { ...(await this.missingIn(areaId, pkg)), rates }
      if (missing.connections.length + missing.models.length + missing.labels.length + missing.tools.length + missing.features.length + rates.length === 0) continue
      const { id, package: name, version } = release
      const named = [...missing.connections.map((one) => `the connection "${one}" (${kindOf(pkg, one)})`), ...missing.models.map((one) => `a model for the role "${one}"`), ...missing.labels.map(({ role, agent, labels }) => `a model of the role "${role}" with ${labelsInWords(labels)} for the agent "${agent}"`), ...missing.tools.map(({ role, agent, model }) => `a model of the role "${role}" that calls tools for the agent "${agent}" ("${model}" calls none, as its maker says)`), ...rates.map((one) => `what one ${one} is worth (models.exchangeRates.${one})`)]
      const off = missing.features.map((one) => `"${one}"`).join(', ')
      const message = [
        ...(named.length > 0 ? [`The settings of this area do not have what ${name} ${version} needs: ${named.join(', ')}. A case that comes to it waits there. Put it into the settings, and the cases go on by themselves.`] : []),
        ...(off === '' ? [] : [`${name} ${version} uses what is switched off in this area: ${off}. Its cases go on without it as far as they can. ${onWith(missing.features)}`]),
      ].join(' ')
      troubles.push({ about: { release: id, package: name, version }, message })
      lacking.push({ release, missing })
    }
    await store.inArea(areaId, async (tx) => {
      const at = clock.now()
      await settleTroubles(tx, 'release.lacks', isAgain ? troubles : [], at, { notLookedAt: isAgain ? notLookedAt : [...notLookedAt, ...lacking.map(({ release: { id } }) => ({ release: id }))] })
      if (!isAgain) for (const trouble of troubles) await addTrouble(tx, { code: 'release.lacks', ...trouble, at })
    }, 'releases.lacks')
    return lacking
  }

  /** Null: nothing of it runs in a sealed box, or the area lets it run. */
  private async noCodeIn(areaId: string, pkg: AgentPackage): Promise<string | null> {
    const code = codeOf(pkg)
    const why = code && ((await this.options.whyNoCode?.(areaId)) ?? null)
    return why && `${code === 'scripts' ? 'This release has scripts, which run in a sealed box.' : 'An agent of this release calculates with programs that it writes itself, and they run in a sealed box.'} ${why}`
  }

  private featuresOff(areaId: string, pkg: AgentPackage): string[] {
    const on = this.options.features?.(areaId)
    return on ? featuresOf(pkg).filter((name) => !on.includes(name)) : []
  }

  private missingIn(areaId: string, pkg: AgentPackage): Promise<Missing> {
    return this.options.store.inArea(areaId, (tx) => this.missingOf(tx, pkg), 'releases.missing')
  }

  private async basesMissing(tx: AreaTx, pkg: AgentPackage): Promise<BaseNeed[]> {
    const found: BaseNeed[] = []
    const askers = askersIn(pkg)
    const groups = groupAskersIn(pkg)
    const { brings, only } = broughtTo(pkg)
    for (const { base: id, connections, decides } of basesOf(pkg)) {
      const base = await getBase(tx, id)
      const roles = cannotSearch(askers.get(id) ?? [], base)
      const say = (why: BaseNeed['why'], who: readonly string[] = []) => void found.push({ base: id, connections, why, ...(who.length > 0 && { roles: [...who] }) })
      if (!base) say('not_there', [...new Set([...roles, ...groups.flatMap(({ group, askers: those }) => ('bases' in group && group.bases.includes(id) ? cannotSearch(those, null) : []))])].sort())
      else if (!only.has(id) && !isOpenTo(base, pkg.manifest.name)) say('not_open')
      else {
        if (brings.has(id) && !mayWrite(base, pkg.manifest.name)) say('takes_nothing')
        if (decides && !(await isApprovedNow(tx, base, this.options.clock.now()))) say('not_approved')
        if (roles.length > 0) say('not_for_them', roles)
      }
    }
    const deciding = decidingOf(pkg)
    for (const { connection, group, askers: those } of groups) {
      const open = (await basesOfGroup(tx, group)).filter((base) => isOpenTo(base, pkg.manifest.name))
      const say = (base: string, why: BaseNeed['why'], who: readonly string[] = []) => void found.push({ base, connections: [connection], why, ...(who.length > 0 && { roles: [...who] }) })
      // each one that it names has said above what it lacks
      if (open.length === 0) {
        if ('label' in group) say(group.label, 'no_label')
        continue
      }
      if ('label' in group && deciding.has(connection)) for (const base of open) if (!(await isApprovedNow(tx, base, this.options.clock.now()))) say(base.id, 'not_approved')
      const roles = cannotSearchAny(those, open)
      if (roles.length > 0) for (const { id } of open) say(id, 'not_for_them', roles)
      // a label is what the area says, and these the package names one by one
      if ('bases' in group) for (const base of open) {
        const some = cannotSearch(those, base).filter((role) => !roles.includes(role))
        if (some.length > 0) say(base.id, 'not_in_all', some)
      }
    }
    return found
  }

  private async missingOf(tx: AreaTx, pkg: AgentPackage): Promise<Missing> {
    const there = new Map((await listConnections(tx)).map(({ name, kind }) => [name, kind]))
    const access = missingFor([pkg], await listIdentities(tx), this.options.isForTests(tx.area) ? connectionsOf(pkg) : [])
    const roles = new Set(Object.keys(this.options.models(tx.area)))
    const leftOut = this.options.leftOut?.(tx.area) ?? []
    const choices = choicesOf(this.options.choices?.(tx.area) ?? {}, pkg.manifest.name)
    const isThere = (name: string): boolean => {
      const those = choices.get(name)
      return (those ? Object.values(those.choices).map(({ connection }) => connection) : [name]).every((one) => there.get(one) === kindOf(pkg, name))
    }
    const { needed, reserves } = modelsOf(pkg)
    if (sortsTopics(pkg) && !needed.includes(JUDGE_ROLE) && !roles.has(EMBEDDING_ROLE)) needed.push(JUDGE_ROLE)
    const connections = connectionsOf(pkg).filter((name) => !isThere(name) && !leftOut.includes(name))
    const systems = connections.map((connection) => systemOf(pkg, connection))
    return { connections, ...(systems.length > 0 && { systems }), models: needed.filter((role) => !roles.has(role)), reserves: reserves.filter((role) => !roles.has(role)), keys: this.keysMissing(tx.area, pkg), labels: labelsMissing(pkg, this.options.lacksLabels ? (role, asked) => this.options.lacksLabels!(tx.area, role, asked) : () => []), tools: await this.toolsMissing(tx, pkg, [...needed, ...reserves]), access, asks: await this.asksOf(tx, pkg), features: this.featuresOff(tx.area, pkg), bases: await this.basesMissing(tx, pkg), accounts: (await this.options.accounts?.(tx, pkg)) ?? [], others: await this.othersMissing(tx, pkg) }
  }

  private keysMissing(area: string, pkg: AgentPackage): string[] {
    const { hasKey } = this.options
    return hasKey ? [...new Set(keysOfPackage(pkg).filter(({ key, purpose }) => !hasKey(area, key, purpose)).map(({ key }) => key))].sort() : []
  }

  private async toolsMissing(tx: AreaTx, pkg: AgentPackage, roles: readonly string[]): Promise<ToolsMissing[]> {
    const { withoutTools } = this.options
    if (!withoutTools) return []
    const found: ToolsMissing[] = []
    for (const role of roles) {
      const agents = agentsWithTools(pkg, role)
      if (agents.length > 0) for (const one of await withoutTools(tx, role)) found.push(...agents.map((agent) => ({ role, agent, ...one })))
    }
    return found
  }

  /** Looked at as if it were active: it may come to itself through another package. */
  private async othersMissing(tx: AreaTx, pkg: AgentPackage): Promise<OtherNeed[]> {
    if (otherCalls(pkg).length === 0) return []
    const now: ToChooseFrom = { releasesOf: (names) => listReleasesToUse(tx, names), open: (digest) => orNull(this.kept.get(`${tx.area}/${digest}`) ?? this.read(tx.area, digest, tx)) }
    return (await needsOf(pkg, asIfActive(now, pkg))).needs
  }

  private async asksOf(tx: AreaTx, pkg: AgentPackage): Promise<Missing['asks']> {
    const wants = asksOf(pkg)
    if (wants === null) return null
    if (!this.options.features?.(tx.area).includes('flows')) return { isOff: true, kinds: [], domains: [], hasNoDomain: false, designs: [] }
    const allowed = (await listOutsideDomains(tx)).filter(({ packages }) => packages === null || packages.includes(pkg.manifest.name)).map(({ domain }) => domain)
    const kinds = (await getOutsideRules(tx))?.kinds ?? []
    const here = wants.designs.length === 0 ? [] : (await listMailDesigns(tx)).map(({ name }) => name)
    const lacks = { isOff: false, designs: wants.designs.filter((name) => !here.includes(name)), kinds: wants.kinds.filter((kind) => !kinds.includes(kind)), domains: wants.domains.filter((domain) => !allowed.includes(domain)), hasNoDomain: wants.asksOutside && allowed.length === 0 }
    return lacks.kinds.length + lacks.domains.length + lacks.designs.length > 0 || lacks.hasNoDomain ? lacks : null
  }
}

const aboutPackage = ({ package: name, message }: OtherNeed) => ({ package: name, message })

const usersByRelease = (uses: readonly PackageUse[]): Map<string, string[]> => {
  const found = new Map<string, string[]>()
  for (const { package: name, releaseId } of uses) if (releaseId !== null) found.set(releaseId, [...new Set([...(found.get(releaseId) ?? []), name])])
  return found
}
/** For the operators, when nobody could be asked before. */
const sayUsers = (users: readonly string[] | undefined): string => (users ? ` ${listed(users, 'The package', 'The packages')} ${users.length === 1 ? 'uses' : 'use'} it: the steps that need it fail in new runs, as long as no other release fits.` : '')

/** For whoever wants to activate it: what somebody has to do first. */
const sayBase = ({ base, why }: BaseNeed, name: string): string =>
  why === 'no_label' ? `This release searches in the knowledge bases with the label "${base}", and there is none in this area that is open to the package "${name}". Whoever owns a base gives it the label and puts the package on its list first.`
  : why === 'not_there' ? `This release searches in the knowledge base "${base}", and there is none with this name in this area. Make it first.` : `This release searches in the knowledge base "${base}", and that one is not open to the package "${name}". Whoever owns the base puts the package on its list first.`

/**
 * Of a release whose key nobody trusts any more: its open runs still have to know their steps, and its old ones their names. The digests of
 * the row hold it to the files that were installed, and its open runs do nothing before an operator has decided (`holdRuns`). And of a draft,
 * which nobody signed: its tries reach only what is for tests.
 */
export async function openByDigest(archive: Uint8Array): Promise<{ ok: true; digest: string; model: AgentPackage } | { ok: false; message: string; /** Its files can be read, and are not valid for this version. */ isWhole: boolean }> {
  const files = await readArchive(archive, null)
  if (files.ok) return files
  if (files.why === 'damaged') return { ok: false, message: files.message, isWhole: false }
  // of a draft this is what its author has to mend, so it is named with its file and its line
  const [problem] = files.why === 'invalid' ? files.problems : []
  return { ok: false, isWhole: problem !== undefined, message: problem ? `The check of the package finds an error: ${sayProblem(problem)}` : 'Its files are damaged.' }
}

/** Of the budgets of its agents and its cases. Models have their prices in US dollars. */
const currenciesOf = ({ agents, workflows }: AgentPackage): string[] =>
  [...new Set([...Object.values(agents), ...Object.values(workflows)].flatMap(({ budget }) => (budget && budget.money.currency !== 'USD' ? [budget.money.currency] : [])))].sort()

const kindOf = (pkg: AgentPackage, connection: string): string | undefined => pkg.connections?.connections[connection]?.kind

/** Under which everything of a release lies: `finance/releases/<id>/`. */
export const folderOf = (areaId: string, releaseId: string): string => `${areaId}/releases/${releaseId}/`

const nameOf = (actor: AreaActor, from: string): string => (actor.kind === 'system' ? `folder:${from}` : actor.id)

/** For whoever has its id from a list. A draft is in none. */
async function releaseNamed(tx: AreaTx, releaseId: string): Promise<ReleaseRow | null> {
  const release = await getRelease(tx, releaseId)
  return release?.isDraft ? null : release
}

async function allReleases(tx: AreaTx): Promise<ReleaseRow[]> {
  const found: ReleaseRow[] = []
  for (;;) {
    const page = await listReleases(tx, { limit: 200, ...(found.length > 0 ? { before: found.at(-1)! } : {}) })
    found.push(...page)
    if (page.length < 200) return found
  }
}

/** Whether this file takes the place of the one that is there: the signature that was made last counts, and any that is trusted when the other one is not. */
const countsMore = ({ statement }: VerifiedRelease, { state, signedAt }: ReleaseRow): boolean => state === 'revoked' || Date.parse(statement.time) > signedAt.getTime()

/** The answer that is known, or `find` finds it. A failure is not kept. */
function keep<T>(kept: Map<string, Promise<T>>, name: string, find: () => Promise<T>): Promise<T> {
  let known = kept.get(name)
  if (!known) {
    known = find()
    kept.set(name, known)
    known.catch(() => kept.delete(name))
    if (kept.size > MOST_KEPT_ANSWERS) kept.delete(kept.keys().next().value!)
  }
  return known
}

/** As it was before nobody trusted it: one that was retired is a retired one again. */
async function trustAgain(tx: AreaTx, releaseId: string): Promise<void> {
  const why = await whyRetired(tx, releaseId)
  await setReleaseState(tx, releaseId, why === null ? 'installed' : 'retired', why)
}

/** What was read before is not true any more: nothing is written, and it is read again. */
class ChangedMeanwhile extends Error {}

const NOT_FOUND: Refused = { kind: 'refused', reason: 'not_found', message: 'There is no such release in this area.' }

/** After `lockReleases`: whoever takes a key back from now on compares the releases once this transaction is over, so it finds what this one writes. */
const mustKnowKeys = async (tx: AreaTx, seen: number | undefined): Promise<void> => {
  if (seen !== undefined && (await lastTrustChange(tx)) > seen) throw new KeysChanged()
}
const refusedAsRevoked = ({ package: name, version, stateReason }: ReleaseRow): Refused => ({ kind: 'refused', reason: 'release_revoked', message: `${name} ${version} was taken back. ${stateReason ?? ''} Sign it again with a key that is trusted, and install that file.` })

function reasonProblem(reason: string): Refused | null {
  const refuse = (message: string): Refused => ({ kind: 'refused', reason: 'reason_unusable', message })
  if (reason === '') return refuse('Say why. The reason stays in the record.')
  if ([...reason].length > LONGEST_REASON) return refuse(`This reason is too long. It has at most ${LONGEST_REASON} characters.`)
  if (reason.includes('\u0000')) return refuse('This reason holds a character that cannot be saved. Write it again.')
  return null
}

const listed = (names: readonly string[], one: string, many: string): string => `${names.length === 1 ? one : many} ${names.map((name) => `"${name}"`).join(', ')}`
