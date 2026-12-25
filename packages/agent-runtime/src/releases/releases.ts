/**
 * The releases of a Runtime: install, activate, step back, retire, and open for a run.
 *
 * A package runs only when somebody whom the settings trust has signed it. This is asked when it is installed and again each time that a
 * process opens it, because the archive and the rows lie outside of the program.
 */
import { digestPackage, readPublicKey, type TrustedKey, unpackPackage, verifyRelease, type VerifyResult } from '@nexgile/agent-spec/release'
import { type OpenPackage, readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { pause } from '../clock/index.ts'
import type { JsonObject } from '../contracts/index.ts'
import { CannotRun, type Releases } from '../interpreter/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  activateRelease, addRelease, addTrouble, type AreaActor, type AreaTx, countOpenRuns, deactivateRelease, deleteRelease, findRelease, findReleaseByDigest, getActiveRelease, getRelease, hasTrouble, isAway, listActiveReleases, listConnections, listReleases,
  listReleasesInUse, type NewRelease, releaseForNewRun, type ReleaseRow, setReleaseState, sha256, signReleaseAgain, wasReleaseActive,
} from '../store/index.ts'
import { readReport, type TestReportFile, withDecisions } from '@nexgile/agent-spec/test-report'
import { followRelease } from '../triggers/rows.ts'
import { changesBetween, type ReleaseChanges } from './changes.ts'
import { asTried, draftDigest } from '../tries/draft.ts'
import { connectionsOf, modelsOf, problemsOf } from './check.ts'
import { holdRuns, letRunsGoOn } from './held-runs.ts'
import { passedWith, testsOf, type TestsOfRelease, type TestsReason } from './tests-of.ts'
import type { ActivateResult, By, InstallRefusal, InstallResult, Missing, Refused, ReleasesOptions, RemoveResult, RetireResult } from './types.ts'

/** Packages that a process keeps ready. */
const MOST_KEPT = 100
const LONGEST_REASON = 1_000
/** While the database or the store of the archives is away, a run waits for its package. */
const PAUSES_MS = [200, 1_000, 5_000]

type Verified = Extract<VerifyResult, { ok: true }>
type OpenedRelease = Pick<Verified, 'package' | 'report'>

export class StoredReleases implements Releases {
  /** By area and digest. What is behind a digest never changes. */
  private readonly kept = new Map<string, Promise<AgentPackage>>()
  /** By area, digest and model: whether the tests passed with this model as the reserve. */
  private readonly keptReserves = new Map<string, Promise<boolean>>()
  /** To know a key again, whatever became of it: a release that was right when it was installed stays readable. */
  private readonly everyKey: TrustedKey[]

  constructor(private readonly options: ReleasesOptions) {
    this.everyKey = options.keys.map(({ name, public_key }) => ({ name, public_key, state: 'active' }))
  }

  // --- Install ----------------------------------------------------------------------------------------------------------------------------

  /** Checks a release and keeps it. It does not become active. Of one that is refused, only the refusal stays, in the record of the area. */
  async install(input: { areaId: string; archive: Uint8Array; actor: AreaActor; /** `upload`, `studio`, or the name of a file in the watched folder. */ from: string; /** The digest of the package that the person chose from a list. */ expected?: string }): Promise<InstallResult> {
    const { store, clock, keys, isForTests } = this.options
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

    const read = await verifyRelease(archive, { keys, now: clock.now(), test_report: isForTests(areaId) ? 'optional' : 'required' })
    if (!read.ok) {
      const { statement, file, problems } = read
      return refuse(read.reason, read.message, { ...(file === undefined ? {} : { file }), ...(problems ? { problems } : {}), ...(statement ? { name: statement.name, version: statement.version } : {}) })
    }
    const { name, version, digest } = read.statement
    if (input.expected !== undefined && input.expected !== digest) return refuse('digest_differs', `This file holds ${name} ${version}, and that is not what was chosen from the list.`, { name, version })
    const problems = problemsOf(read.package)
    if (problems.length > 0) return refuse('package_invalid', `This release is signed, but it cannot run here: ${problems[0]!.file}: ${problems[0]!.message}`, { problems, name, version })

    const there = await store.inArea(areaId, (tx) => findRelease(tx, name, version), 'releases.find')
    const known = there ?? (await this.add(input, read))
    if (known !== null) {
      if (known.digest !== digest) return refuse('version_taken', `${name} ${version} is installed already, with other files. A version never changes: give this one a new number.`, { name, version })
      return { kind: 'installed', isNew: false, release: known.state === 'revoked' ? await this.signedAgain(input, read, known) : known, missing: await this.missingIn(areaId, read.package.model) }
    }
    const release = (await store.inArea(areaId, (tx) => findRelease(tx, name, version), 'releases.find'))!
    return { kind: 'installed', isNew: true, release, missing: await this.missingIn(areaId, read.package.model) }
  }

  /** The release that is there already when somebody else was faster, or null. */
  private async add({ areaId, archive, actor, from }: Parameters<StoredReleases['install']>[0], read: Verified): Promise<ReleaseRow | null> {
    const { store, clock } = this.options
    const { name, version, digest, format } = read.statement
    const id = Bun.randomUUIDv7()
    const signed = await this.keepArchive(areaId, id, archive, read)
    const release: NewRelease = { id, package: name, version, digest, format, ...signed, needsConnections: connectionsOf(read.package.model), installedBy: nameOf(actor, from), installedAt: clock.now() }
    const there = await store.inArea(areaId, async (tx) => {
      const added = await addRelease(tx, release)
      if (!added.isAdded) return added.there
      await addAreaEvent(tx, clock, { type: 'release.installed', v: 1, actor, details: { releaseId: id, package: name, version, digest, signer: signed.signer, keyIds: [...signed.keyIds], releasedBy: read.statement.released_by, from } })
      return null
    }, 'releases.install')
    if (there) await store.objects.deleteUnder(folderOf(areaId, id))
    return there
  }

  private async signedAgain({ areaId, archive, actor, from }: Parameters<StoredReleases['install']>[0], read: Verified, { id }: ReleaseRow): Promise<ReleaseRow> {
    const { store, clock } = this.options
    const signed = await this.keepArchive(areaId, id, archive, read)
    return store.inArea(areaId, async (tx) => {
      if (await signReleaseAgain(tx, id, signed)) {
        await addAreaEvent(tx, clock, { type: 'release.signed_again', v: 1, actor, details: { releaseId: id, signer: signed.signer, keyIds: [...signed.keyIds], from } })
        await letRunsGoOn(tx, clock, id, `The same files are signed with another key: ${signed.signer}.`)
      }
      return (await getRelease(tx, id))!
    }, 'releases.install')
  }

  private async keepArchive(areaId: string, releaseId: string, archive: Uint8Array, { statement, signed_by: keys }: Verified) {
    const digest = sha256(archive)
    await this.options.store.objects.put(folderOf(areaId, releaseId) + digest, archive)
    return { signer: keys.map(({ name }) => name).join(', '), keyIds: keys.map(({ key_id }) => key_id), signedAt: new Date(statement.time), statement: { ...statement }, archive: { digest, size: archive.length } }
  }

  // --- Activate, retire, remove -------------------------------------------------------------------------------------------------------------

  /**
   * New runs take this release from now on; open runs stay with theirs. Stepping back is the same, with an older release. `instead` is the
   * release that the person saw as the active one (null: none). Without it, the one that is active when this is called.
   */
  async activate({ areaId, releaseId, instead, ...by }: { areaId: string; releaseId: string; instead?: string | null } & By): Promise<ActivateResult> {
    const { store, clock } = this.options
    const reason = by.reason.trim()
    const bad = reasonProblem(reason)
    if (bad) return bad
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
      if (error instanceof CannotRun) return { kind: 'refused', reason: 'release_unusable', message: error.message }
      throw error
    }
    const before = instead === undefined ? (active?.releaseId ?? null) : instead
    // Pressed twice: what is active already is not asked for its tests again
    const tests = active?.releaseId === releaseId ? null : await this.tests(areaId, release.digest, wasActive)
    const [refusals, warnings] = [tests?.reasons ?? [], tests?.warnings ?? []]

    return store.inArea(areaId, async (tx): Promise<ActivateResult> => {
      const missing = await this.missingOf(tx, pkg)
      if (missing.connections.length > 0) return { kind: 'refused', reason: 'missing_connections', names: missing.connections, message: `This release needs ${listed(missing.connections, 'the connection', 'the connections')}, which this area does not have. Set ${missing.connections.length === 1 ? 'it' : 'them'} up first.` }
      if (missing.models.length > 0) return { kind: 'refused', reason: 'missing_models', names: missing.models, message: `The settings of this area name no model for ${listed(missing.models, 'the role', 'the roles')}, which this release uses.` }
      if (refusals.length > 0) return { kind: 'refused', reason: 'tests_not_passed', reasons: refusals, message: `The tests of ${release.package} ${release.version} do not allow it here. ${refusals.map(({ message }) => message).join(' ')}` }
      // Pressed twice, or two people wanted the same
      const isThere = async (): Promise<ActivateResult> => ({ kind: 'active', release: (await getRelease(tx, releaseId))!, before: release, missing, warnings: [] })
      if ((await getActiveRelease(tx, release.package))?.releaseId === releaseId) return isThere()
      // One that was retired comes back: in a hurry, nobody has to look for a second button
      const wasRetired = await setReleaseState(tx, releaseId, 'installed', reason, 'retired')
      const result = await activateRelease(tx, { releaseId, instead: before, by: by.actor.kind === 'system' ? 'system' : by.actor.id, reason, at: clock.now() })
      if (!result.isActive) {
        // The other one was faster by a moment
        if (result.activeReleaseId === releaseId) return isThere()
        const found = await getRelease(tx, releaseId)
        if (!found) return NOT_FOUND
        // Its key was revoked since the look at the beginning
        if (found.state === 'revoked') return refusedAsRevoked(found)
        const now = result.activeReleaseId === null ? null : await getRelease(tx, result.activeReleaseId)
        // It was retired and stays so: nothing of this transaction may hold
        if (wasRetired) await setReleaseState(tx, releaseId, 'retired', release.stateReason ?? '')
        return { kind: 'refused', reason: 'another_is_active', active: now, message: now ? `Somebody else has activated ${now.package} ${now.version} in the meantime. Look at it, and decide again.` : 'Somebody else has changed the active release in the meantime. Look at it, and decide again.' }
      }
      await followRelease(tx, release.package, pkg, clock.now())
      const previous = before === null ? null : await getRelease(tx, before)
      await addAreaEvent(tx, clock, {
        type: 'release.activated', v: 1, actor: by.actor,
        details: { releaseId, package: release.package, version: release.version, digest: release.digest, before: previous && { releaseId: previous.id, version: previous.version }, reason, ...(warnings.length > 0 && { tests: warnings.map(({ code }) => code) }) },
      })
      return { kind: 'active', release: (await getRelease(tx, releaseId))!, before: previous, missing, warnings }
    }, 'releases.activate')
  }

  /** No new run takes this release. Those that are open go on to their end. */
  async retire({ areaId, releaseId, ...by }: { areaId: string; releaseId: string } & By): Promise<RetireResult> {
    const { store } = this.options
    const reason = by.reason.trim()
    const bad = reasonProblem(reason)
    if (bad) return bad
    return store.inArea(areaId, async (tx): Promise<RetireResult> => {
      const release = await releaseNamed(tx, releaseId)
      if (!release) return NOT_FOUND
      if (release.state === 'revoked') return refusedAsRevoked(release)
      const { openRuns } = await this.retireIn(tx, release, by.actor, reason)
      return { kind: 'retired', release: (await getRelease(tx, releaseId))!, openRuns }
    }, 'releases.retire')
  }

  private async retireIn(tx: AreaTx, release: ReleaseRow, actor: AreaActor, reason: string): Promise<{ wasActive: boolean; openRuns: number }> {
    const { clock } = this.options
    const wasActive = await deactivateRelease(tx, release.id)
    if (wasActive) await followRelease(tx, release.package, null, clock.now())
    const openRuns = await countOpenRuns(tx, release.id)
    // Another program may be faster. One whose key is revoked stays so, and only is not the active one any more
    if ((await setReleaseState(tx, release.id, 'retired', reason, 'installed')) || wasActive) {
      await addAreaEvent(tx, clock, { type: 'release.retired', v: 1, actor, details: { releaseId: release.id, package: release.package, version: release.version, wasActive, openRuns, reason } })
    }
    return { wasActive, openRuns }
  }

  /**
   * Those who released these in Studio have taken them back: they are retired here, so no new run takes them, and open runs go on. An
   * operator can activate one again all the same, with a reason, because what runs in an area is decided there. Answers with those that
   * were active.
   */
  async takeBack(areaId: string, digests: readonly string[]): Promise<ReleaseRow[]> {
    const { store, clock } = this.options
    const wereActive: ReleaseRow[] = []
    await store.inArea(areaId, async (tx) => {
      for (const digest of digests) {
        const release = await findReleaseByDigest(tx, digest)
        if (!release) continue
        const { wasActive, openRuns } = await this.retireIn(tx, release, { kind: 'system' }, 'It was taken back in Studio.')
        if (!wasActive) continue
        const { id, package: name, version } = release
        // Nobody can activate one again whose key is revoked, and its open runs wait for an operator
        const isTrusted = release.state !== 'revoked'
        const open = openRuns === 0 ? 'No run of it is open.' : `${openRuns} ${openRuns === 1 ? `run of it is open and ${isTrusted ? 'goes on' : 'waits'}` : `runs of it are open and ${isTrusted ? 'go on' : 'wait'}`}.`
        await addTrouble(tx, { code: 'release.taken_back', about: { release: id, package: name, version }, message: `${name} ${version} was taken back in Studio. Nothing new starts with it. ${open} Activate another version.${isTrusted ? ' If you know better, you can activate this one again.' : ''}`, at: clock.now() })
        wereActive.push(release)
      }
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
      const release = await releaseNamed(tx, releaseId)
      if (!release) return NOT_FOUND
      if (!(await deleteRelease(tx, releaseId))) {
        const [active, openRuns] = [await getActiveRelease(tx, release.package), await countOpenRuns(tx, releaseId)]
        const why = active?.releaseId === releaseId ? 'It is the active one.' : openRuns > 0 ? `${openRuns} ${openRuns === 1 ? 'run of it is' : 'runs of it are'} open.` : 'The record still has runs of it.'
        return { kind: 'refused', reason: 'in_use', message: `This release cannot be deleted. ${why}` }
      }
      await addAreaEvent(tx, clock, { type: 'release.deleted', v: 1, actor: by.actor, details: { releaseId, package: release.package, version: release.version, digest: release.digest, reason } })
      return { kind: 'removed' }
    }, 'releases.remove')
    if (result.kind === 'removed') await store.objects.deleteUnder(folderOf(areaId, releaseId))
    return result
  }

  // --- Tests --------------------------------------------------------------------------------------------------------------------------------

  /** What its test report says in this area now. Null: nobody asks for one here, or there is no such release, or it cannot be read any more. */
  async tests(areaId: string, digest: string, isStepBack = false): Promise<TestsOfRelease | null> {
    if (this.options.isForTests(areaId)) return null
    const opened = await this.opened(areaId, digest)
    return opened && testsOf({ report: opened.report, package: opened.package.model, digest, models: this.options.models(areaId), now: this.options.clock.now(), isStepBack })
  }

  /** The report as somebody can read it, also in an area for tests. Null: there is none, or nobody can read it. */
  async report(areaId: string, digest: string): Promise<TestReportFile | null> {
    const read = (await this.opened(areaId, digest))?.report
    const report = read && readReport(read)
    return report?.ok ? withDecisions(report.report) : null
  }

  /** Whether this release may use `model` while its main model is away: only when its tests passed with it. */
  async reserveTested({ areaId, releaseDigest: digest, model }: { areaId: string; releaseDigest: string; model: string }): Promise<boolean> {
    const name = JSON.stringify([areaId, digest, model])
    let known = this.keptReserves.get(name)
    if (!known) {
      known = this.opened(areaId, digest).then((opened) => opened !== null && passedWith({ report: opened.report, package: opened.package.model, digest, now: this.options.clock.now() }, model))
      this.keptReserves.set(name, known)
      known.catch(() => this.keptReserves.delete(name))
      if (this.keptReserves.size > MOST_KEPT) this.keptReserves.delete(this.keptReserves.keys().next().value!)
    }
    return known
  }

  /**
   * Looks at the tests of the active releases. An exception can end, the tests get old, and the settings can name another model than the one
   * that was tested: then the operators read it once, and nothing stops by itself.
   */
  async lookAtTests(areaId: string): Promise<Array<{ release: ReleaseRow; reasons: TestsReason[] }>> {
    const { store, clock } = this.options
    const active = await store.inArea(areaId, async (tx) => Promise.all((await listActiveReleases(tx)).map(async ({ releaseId }) => (await getRelease(tx, releaseId))!)), 'releases.active')
    const told: Array<{ release: ReleaseRow; reasons: TestsReason[] }> = []
    for (const release of active) {
      const found = release.state === 'installed' ? await this.tests(areaId, release.digest) : null
      if (!found || found.reasons.length === 0) continue
      const reasons = await store.inArea(areaId, async (tx) => {
        const news: TestsReason[] = []
        for (const reason of found.reasons) {
          const trouble = { code: 'release.tests', about: { release: release.id, package: release.package, version: release.version, why: reason.code }, message: `${release.package} ${release.version} is active and goes on. ${reason.message}`, at: clock.now() }
          if (!(await hasTrouble(tx, trouble)) && (await addTrouble(tx, trouble)).times === 1) news.push(reason)
        }
        return news
      }, 'releases.tests')
      if (reasons.length > 0) told.push({ release, reasons })
    }
    return told
  }

  /** What the second release does that the first one does not. Null when one of them is not installed here, or cannot be read any more. */
  async changes(areaId: string, before: string, after: string): Promise<ReleaseChanges | null> {
    const [was, is] = [await this.opened(areaId, before), await this.opened(areaId, after)]
    return was && is && changesBetween(was.package, is.package)
  }

  /** Read anew from its archive: the report is not kept, because it can be large and is asked for rarely. */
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
   * Compares the installed releases with the keys of the settings; the program does it when it starts. A release whose keys are all revoked,
   * or gone from the settings, takes no new runs, and its open runs stop until an operator decides. When a key is trusted again, so are
   * its releases, and their runs go on. A key whose time is over takes nothing back: its time says until when something new is installed.
   */
  async followKeys(areaId: string): Promise<{ takenBack: ReleaseRow[]; trustedAgain: ReleaseRow[] }> {
    const { store, clock } = this.options
    const { trusted, revoked } = await this.keyIds()
    const changed = { takenBack: [] as ReleaseRow[], trustedAgain: [] as ReleaseRow[] }
    await store.inArea(areaId, async (tx) => {
      for (const release of await allReleases(tx)) {
        const isTrusted = release.keyIds.some((id) => trusted.has(id))
        if (isTrusted === (release.state !== 'revoked')) continue
        const why = isTrusted ? `The key "${release.signer}" is trusted again.` : release.keyIds.some((id) => revoked.has(id)) ? `The key "${release.signer}" was revoked.` : `The key "${release.signer}" is no longer in the settings.`
        // Another program that starts at the same time was faster
        if (!(await setReleaseState(tx, release.id, isTrusted ? 'installed' : 'revoked', why))) continue
        const openRuns = await countOpenRuns(tx, release.id)
        await addAreaEvent(tx, clock, { type: isTrusted ? 'release.trusted_again' : 'release.revoked', v: 1, actor: { kind: 'system' }, details: { releaseId: release.id, package: release.package, version: release.version, reason: why, openRuns } })
        if (isTrusted) await letRunsGoOn(tx, clock, release.id, why)
        else {
          if (openRuns > 0) await holdRuns(tx, clock, release, why)
          const open = openRuns === 0 ? 'No run of it is open.' : `${openRuns === 1 ? '1 run of it is open and waits' : `${openRuns} runs of it are open and wait`} for an operator: take the stop away to let them go on, or end them.`
          await addTrouble(tx, { code: 'release.revoked', about: { release: release.id, package: release.package, version: release.version }, message: `${why} Nothing new starts with ${release.package} ${release.version}. ${open}`, at: clock.now() })
        }
        changed[isTrusted ? 'trustedAgain' : 'takenBack'].push({ ...release, state: isTrusted ? 'installed' : 'revoked', stateReason: why })
      }
    }, 'releases.follow_keys')
    return changed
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
    return unread
  }

  private async keyIds(): Promise<{ trusted: Set<string>; revoked: Set<string> }> {
    const ids = { trusted: new Set<string>(), revoked: new Set<string>() }
    for (const { public_key, state } of this.options.keys) {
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
    try {
      return await this.openOnce(areaId, digest)
    } catch (error) {
      if (error instanceof CannotRun) return null
      throw error
    }
  }

  /** The packages that runs use now: the active ones first, then those of runs that are still open. One that cannot be read is left out. */
  async inUse(areaId: string, { active = false }: { /** Only the active ones. */ active?: boolean } = {}): Promise<AgentPackage[]> {
    const releases = await this.options.store.inArea(areaId, (tx) => listReleasesInUse(tx), 'releases.in_use')
    const all = await Promise.all(releases.filter(({ isActive }) => isActive || !active).map(({ digest }) => this.load(areaId, digest)))
    return all.filter((pkg) => pkg !== null)
  }

  private openOnce(areaId: string, digest: string): Promise<AgentPackage> {
    const name = `${areaId}/${digest}`
    const known = this.kept.get(name)
    if (known) {
      // the one that was used last stays longest
      this.kept.delete(name)
      this.kept.set(name, known)
      return known
    }
    const made = this.read(areaId, digest)
    this.kept.set(name, made)
    made.catch(() => this.kept.delete(name))
    if (this.kept.size > MOST_KEPT) this.kept.delete(this.kept.keys().next().value!)
    return made
  }

  private read = async (areaId: string, digest: string): Promise<AgentPackage> => (await this.openArchive(areaId, digest)).package.model

  private async openArchive(areaId: string, digest: string): Promise<OpenedRelease> {
    const { store } = this.options
    const release = await store.inArea(areaId, (tx) => findReleaseByDigest(tx, digest), 'releases.open')
    if (!release) throw new CannotRun('The release of this run is not installed here any more.')
    const called = `${release.package} ${release.version}`
    // an area that was for tests when the draft came can be one for real work now
    if (release.isDraft && !this.options.isForTests(areaId)) throw new CannotRun('This is a draft, and the area is not marked for tests any more.')
    const archive = await store.objects.get(folderOf(areaId, release.id) + release.archive.digest)
    if (!archive) throw new CannotRun(`The files of ${called} are missing in the object store.`)
    if (sha256(archive) !== release.archive.digest) throw new CannotRun(`The files of ${called} in the object store are not the ones that were installed.`)
    const opened = release.isDraft || release.state === 'revoked' ? await openByDigest(archive) : await verifyRelease(archive, { keys: this.everyKey, test_report: 'optional' })
    if (!opened.ok) throw new CannotRun(`${called} cannot be opened: ${opened.message}`)
    const found = 'statement' in opened ? opened.statement.digest : opened.digest
    if ((release.isDraft ? draftDigest(found) : found) !== digest) throw new CannotRun(`The files of ${called} are not the ones that this run was started with.`)
    if (release.isDraft) return { package: { ...opened.package, model: asTried(opened.package.model) } }
    return { package: opened.package, ...('report' in opened && opened.report ? { report: opened.report } : {}) }
  }

  /** What the area does not have now for this release. Null: it cannot be read any more. */
  async missing(areaId: string, digest: string): Promise<Missing | null> {
    const pkg = await this.load(areaId, digest)
    return pkg && this.missingIn(areaId, pkg)
  }

  private missingIn(areaId: string, pkg: AgentPackage): Promise<Missing> {
    return this.options.store.inArea(areaId, (tx) => this.missingOf(tx, pkg), 'releases.missing')
  }

  private async missingOf(tx: AreaTx, pkg: AgentPackage): Promise<Missing> {
    const there = new Set((await listConnections(tx)).map(({ name }) => name))
    const roles = new Set(Object.keys(this.options.models(tx.area)))
    const { needed, reserves } = modelsOf(pkg)
    return { connections: connectionsOf(pkg).filter((name) => !there.has(name)), models: needed.filter((role) => !roles.has(role)), reserves: reserves.filter((role) => !roles.has(role)) }
  }
}

/**
 * Of a release whose key nobody trusts any more: its open runs still have to know their steps, and its old ones their names. The digests of
 * the row hold it to the files that were installed, and its open runs do nothing before an operator has decided (`holdRuns`). And of a draft,
 * which nobody signed: its tries reach only what is for tests.
 */
export async function openByDigest(archive: Uint8Array): Promise<{ ok: true; digest: string; package: OpenPackage<AgentPackage> } | { ok: false; message: string }> {
  const unpacked = unpackPackage(archive)
  if (!unpacked.ok) return { ok: false, message: unpacked.problems[0]!.message }
  const [digest, read] = [await digestPackage(unpacked.files), readPackage(unpacked.files)]
  if (!digest.ok || !read.ok) return { ok: false, message: 'Its files are damaged.' }
  return { ok: true, digest: digest.digest, package: read.package }
}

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

const NOT_FOUND: Refused = { kind: 'refused', reason: 'not_found', message: 'There is no such release in this area.' }

const refusedAsRevoked = ({ package: name, version, stateReason }: ReleaseRow): Refused => ({ kind: 'refused', reason: 'release_revoked', message: `${name} ${version} was taken back. ${stateReason ?? ''} Sign it again with a key that is trusted, and install that file.` })

function reasonProblem(reason: string): Refused | null {
  const refuse = (message: string): Refused => ({ kind: 'refused', reason: 'reason_unusable', message })
  if (reason === '') return refuse('Say why. The reason stays in the record.')
  if ([...reason].length > LONGEST_REASON) return refuse(`This reason is too long. It has at most ${LONGEST_REASON} characters.`)
  if (reason.includes('\u0000')) return refuse('This reason holds a character that cannot be saved. Write it again.')
  return null
}

const listed = (names: readonly string[], one: string, many: string): string => `${names.length === 1 ? one : many} ${names.map((name) => `"${name}"`).join(', ')}`
