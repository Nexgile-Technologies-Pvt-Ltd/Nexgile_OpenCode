/**
 * One round of bringing a project and its folder in step (STU-11, docs/agents/git.md): first what changed in Git becomes a version, then
 * the versions that Git lacks become commits, one each.
 *
 * The round knows of a branch up to which commit its folder was taken over, and which version stood there (`Place`). So a push is what
 * changed between two states of the folder, whatever commits brought it, and joining it with what Studio has is the same as joining two
 * people's saves. Where only a person can say what goes on, it throws `OutOfStep`, and the decision of that person comes back with the
 * next round. Every step is kept as soon as the host has done it: a job that dies goes on where the last one was, and finds a commit that
 * nobody noted by its content and the line in its text. A repository without a commit gets a README as its first one.
 *
 * A branch that was made in Studio is made in the repository first, at the commit that holds the version it was made from (BLD-8). So both
 * places know what two branches have in common. One that somebody made in Git gets here what its folder has beside the main one.
 */
import type { TextFiles } from '@nexgile/agent-spec/merge'
import { lineOfSecret } from '@nexgile/agent-spec/secrets'
import { STUDIO_GIT_LIMITS, STUDIO_PROJECT_LIMITS as L, type StudioGitProblemCode } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { blobUpTo, GitHostBranchMovedError, type GitHostClient, type PullRequestState, type RepoRef } from '../../specs/repo-sync/git-host.ts'
import { approvedIn } from '../promotions/along.ts'
import { refuseProtected } from '../branches/check.ts'
import { findBranch } from '../branches/store.ts'
import { endWithout, settle, yesOf } from '../promotions/arrive.ts'
import { conditionsOf, placeOf } from '../ways/conditions.ts'
import { Branches } from '../promotions/branches.ts'
import { requestsInto, type PromotionRequest, type PromotionRow } from '../promotions/store.ts'
import { holdProject, saveVersion, type Change, type StudioActor } from '../projects/service.ts'
import type { ClassEnv } from '../classes/cases.ts'
import { keepVersions } from '../projects/sittings.ts'
import { findProject, findVersion, findVersions, versionNumbers } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { PackagePlaces } from '../reading/places.ts'
import { PLACE_WAIT_MS } from './env.ts'
import { commitOn, folderAt, freeName, writing } from './commit.ts'
import { ATTRIBUTES_FILE, ATTRIBUTES_TEXT, changedBlobs, sentenceOf, textOf, withLineEndsOf, type Folder } from './folder.ts'
import { beginningOf, keepRead, keepStep, keepWritten, putStart, versionAt, type Decision, type LinkRow, type Place, type RequestPlace } from './links.ts'
import { OutOfStep, PASSING, problemOfHost, problemOfSave, type ProblemFacts } from './problems.ts'
import { branchName, commitText, README, readmeOf, requestText, versionOfCommit } from './texts.ts'
import { VersionFiles, type InOrg } from './versions.ts'

/** Somebody connected the project with another place, or disconnected it, while a job worked on it. */
export class LeaseLost extends Error {
  override readonly name = 'LeaseLost'
}
/** The job worked long enough: another one goes on. */
export class HandOver extends Error {
  override readonly name = 'HandOver'
}

export interface RoundOptions {
  env: ClassEnv & { places: PackagePlaces }
  inOrg: InOrg
  host: GitHostClient
  ref: RepoRef
  link: LinkRow
  leaseId: string
  title: string
  /** Where people see the project: it stands in the text of a pull request. */
  address: string
  /** Epoch ms after which the round hands over between two commits. */
  until: number
}

type At = Place & { commit: string }
/** A pull request of BLD-9 that somebody merged: the branch right after that, or null when a push took it away. */
interface Merged {
  row: PromotionRow & { request: PromotionRequest }
  headSha: string | null
  at: Head | null
}
const NOBODY = { audit: { type: 'webhook', id: null }, meta: { requestId: null, ip: null, userAgent: null } } satisfies Pick<StudioActor, 'audit' | 'meta'>
type Head = { commitSha: string; treeSha: string }
type Blobs = Map<string, string>

/** So long a repository that was just made can be missing at its host. */
const NEW_FOR_MS = 5 * 60_000
/** Files read from a host at once. */
const AT_ONCE = 8
const same = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => a.size === b.size && [...a].every(([path, blob]) => b.get(path) === blob)
/** What a folder holds at the package's paths. A link is none of the package's files, and a file that takes its place replaces it. */
const heldBy = (folder: Folder): Blobs => new Map([...folder.files, ...folder.links.map((path) => [path, 'link'] as const)])

export class Round {
  private place: Place
  private request: RequestPlace | null
  private others: LinkRow['others'] | undefined
  private newest = 0
  /** The pull request whose merge is taken in right now (BLD-9). */
  private bringing: { row: PromotionRow; headSha: string | null } | null = null
  private readonly versions: VersionFiles
  private readonly last = new Map<string, string>()

  constructor(private readonly o: RoundOptions) {
    this.place = o.link.place
    this.request = o.link.request
    this.versions = new VersionFiles(o.inOrg, o.link.projectId)
  }

  async run(): Promise<void> {
    this.newest = (await this.o.inOrg((tx) => findProject(tx, this.o.link.projectId)))!.version
    if (this.o.link.start === 'begin') await this.beginRepository()
    if (this.o.link.start === 'make') await this.makeBranch()
    const merged = await this.followRequest()
    const head = await this.headOf(this.o.link.branch)
    if (this.o.link.start === 'take') await this.takeBranch(head)
    // merged between the two looks: from the branch alone, what Studio wrote itself would be a change of somebody else
    if (!merged && this.request?.open && head.commitSha !== this.place.commit && (await this.followRequest())) throw new GitHostBranchMovedError(this.o.link.branch)
    if (this.place.commit === null) await this.begin(head)
    else {
      if (merged) await this.takeMerge(merged, head)
      await this.takePromotions(head)
      await this.takeTarget(head)
    }
    if (this.request?.open) await this.takeRequest(this.request)
    await this.write()
  }

  // ── what the host has ──────────────────────────────────────────────────────

  private async headOf(branch: string): Promise<Head> {
    const { host, ref } = this.o
    const head = await host.getBranchHead(ref, branch)
    if (head) return head
    // the host's own 404 when it is the repository that is gone
    await host.assertReadable?.(ref)
    if (branch !== this.o.link.branch || this.decided('branch_gone', null)?.take !== 'studio') throw this.problem('branch_gone', null)
    await this.makeBranch()
    const made = await host.getBranchHead(ref, branch)
    if (!made) throw new GitHostBranchMovedError(branch)
    return made
  }

  /** The first commit of a repository that has none: a README that says what is there. Nothing for one in which somebody began already. */
  private async beginRepository(): Promise<void> {
    const { host, ref, link, title, address } = this.o
    try {
      if ((await host.listBranches(ref, 1)).branches.length === 0) await writing(() => host.firstCommit(ref, { branch: link.branch, path: README, ...readmeOf(ref.name, title, link.folder, address) }))
    } catch (err) {
      if (err instanceof GitHostBranchMovedError) throw err
      // GitHub gives the App a repository that it made itself some seconds later
      const facts = problemOfHost(err, false)
      if ((facts?.code === 'repository_gone' || facts?.code === 'no_access') && Date.now() - link.connectedAt.getTime() < NEW_FOR_MS) throw new OutOfStep({ code: 'not_answering', said: facts.said })
      throw err
    }
    await this.keep({ started: true })
  }

  // ── a branch that is new here or there ─────────────────────────────────────

  /** Makes the branch in the repository, unless it is there. */
  private async makeBranch(): Promise<void> {
    const { host, ref, link, inOrg } = this.o
    const there = await host.getBranchHead(ref, link.branch)
    if (there && there.commitSha !== link.startCommit) {
      // Somebody made one with this name. When its folder is what this branch began with, the two are one; otherwise the first look says what differs.
      const isOne = this.place.commit === null && link.start === 'make' && this.newest > 1 && same(await this.versions.of(1), heldBy(await this.folderAt(there.treeSha)))
      return this.keep({ started: true, ...(isOne && { place: { version: 1, commit: there.commitSha, together: null } }) })
    }
    const commit = there?.commitSha ?? (await this.beginning())
    if (!there) {
      // kept before there is a branch: a job that is stopped now finds it again
      if (link.start === 'make') await inOrg((tx) => putStart(tx, link.projectId, 'make', commit))
      await writing(() => host.createBranch(ref, link.branch, commit))
    }
    const { place } = this
    // what the folder holds there is looked up: the first version with something else in it is the first commit
    await this.keep({ started: true, place: place.commit === commit ? place : place.commit === null ? { version: place.version, commit, together: place.version + 1 } : this.over(this.newest, commit) })
  }

  /** The commit at which the branch is made: its own last one, or the one that holds the version from which the branch was made. */
  private async beginning(): Promise<string> {
    const { host, ref, link, inOrg } = this.o
    const isThere = async (commit: string | null | undefined): Promise<boolean> => !!commit && (await host.getCommit(ref, commit)) !== null
    if (await isThere(this.place.commit)) return this.place.commit!
    const from = await inOrg((tx) => beginningOf(tx, link.projectId))
    if (from) {
      // the commit of that version may be a minute away, and the two would have it as two commits
      if (from.commit === null || (from.isAtWork && from.at?.version !== from.version)) throw new OutOfStep({ code: 'main_first' })
      if (from.at && (await isThere(from.at.commit))) return from.at.commit
      // it has none, because nobody wrote the earlier versions there: before the first one that they wrote
      const [before] = (from.after && (await host.parentsOf?.(ref, from.after))) || []
      if (before) return before
      if (await isThere(from.commit)) return from.commit
    }
    const head = link.defaultBranch === null || link.defaultBranch === link.branch ? null : await host.getBranchHead(ref, link.defaultBranch)
    if (!head) throw new OutOfStep({ code: 'branch_gone' })
    return head.commitSha
  }

  /**
   * The first look at a branch that somebody made over there. This one began as the version that the main one had at the commit that the
   * two have in common: what changed in the folder since is the next version. Without such a version the whole folder is.
   */
  private async takeBranch(head: Head): Promise<void> {
    const { host, ref, link } = this.o
    const base = link.startCommit === null ? null : await host.getCommit(ref, link.startCommit)
    if (base && same(await this.versions.of(1), heldBy(await this.folderAt(base.treeSha)))) return this.keep({ started: true, place: { version: 1, commit: base.commitSha, together: null } })
    const last = await this.lastOfFolder(head.commitSha)
    // somebody changed it here before the job came
    if (this.newest > 1 || this.wantsStudio(last)) return this.keep({ started: true })
    await this.takeWhole(await this.folderAt(head.treeSha), head, (place) => ({ place, started: true }))
  }

  private folderAt(treeSha: string): Promise<Folder> {
    const { host, ref, link } = this.o
    return folderAt({ host, ref, folder: link.folder }, treeSha)
  }

  /**
   * The commit that changed the folder last, as of this one: others work in the same repository, and theirs can be on top. Versions,
   * problems and decisions are about it, so that a commit beside the folder does not change them.
   */
  private async lastOfFolder(commit: string): Promise<string> {
    const { host, ref, link } = this.o
    let last = this.last.get(commit)
    if (last === undefined) {
      last = link.folder === '' ? commit : ((await host.lastChangeOf?.(ref, commit, link.folder))?.commitSha ?? commit)
      this.last.set(commit, last)
    }
    return last
  }

  /** Whether the branch still has the commit up to which it was taken over. */
  private async holds(earlier: string, head: string): Promise<boolean> {
    const { host, ref } = this.o
    return earlier === head || !host.mergeBaseOf || (await host.mergeBaseOf(ref, earlier, head)) === earlier
  }

  /** The pull request as it is now, when it was merged since the last look. */
  private async followRequest(): Promise<PullRequestState | null> {
    const { request } = this
    if (!request?.number) return null
    const { host, ref } = this.o
    const now = await host.readPullRequest?.(ref, request.number)
    if (now?.state === 'merged') return now
    const open = now?.state === 'open'
    if (open !== request.open) await this.keep({ request: { ...request, open } })
    return null
  }

  /**
   * What the merge brought in, `commit` being the last one of the branch then. A reviewer can have pushed it just before, and this service
   * can have written more to the branch just after, which is in nobody's folder.
   */
  private async asMerged(request: RequestPlace, commit: string | null): Promise<RequestPlace> {
    const { host, ref, link, inOrg } = this.o
    const head = commit === null || commit === request.commit ? null : await host.getCommit(ref, commit)
    if (commit === null || !head) return request
    if (!(await this.holds(commit, request.commit))) {
      await this.take(request, request.commit, { commitSha: commit, treeSha: head.treeSha }, (at) => ({ request: { ...request, ...(at as At) } }), false)
      return this.request!
    }
    const last = await this.lastOfFolder(commit)
    const found = await inOrg((tx) => versionAt(tx, link.projectId, commit, last))
    if (found && !found.read) return { ...request, version: found.version, commit, together: null }
    return { ...request, version: found ? found.version - 1 : this.place.version, commit, together: request.version }
  }

  // ── from Git to Studio ─────────────────────────────────────────────────────

  /** The first look at the branch. */
  private async begin(head: Head): Promise<void> {
    const folder = await this.folderAt(head.treeSha)
    const { commitSha: commit } = head
    const others = { total: folder.others.length, names: folder.others.slice(0, STUDIO_GIT_LIMITS.names) }
    const keep = (place: Place) => this.keep({ place, others })
    if (folder.files.size === 0 && folder.links.length === 0) return keep({ version: this.place.version, commit, together: this.place.version + 1 })
    const mine = await this.versions.of(this.newest)
    if (folder.links.length === 0 && same(mine, folder.files)) return keep({ version: this.newest, commit, together: null })
    if (mine.size > 0) {
      const last = await this.lastOfFolder(commit)
      if (this.wantsStudio(last)) return keep(this.over(this.newest, commit))
      if (!this.decided('both_have_package', last)) throw this.problem('both_have_package', last)
    }
    this.others = others
    await this.takeWhole(folder, head, (place) => ({ place }))
  }

  private async takeTarget(head: Head): Promise<void> {
    const place = this.place as At
    if (head.commitSha !== place.commit) await this.take(place, place.commit, head, (at) => ({ place: at }), true)
  }

  /** What the merge of the pull request made of the folder. What others did after it is taken over next, as any push. */
  private async takeMerge({ headSha, mergeCommitSha }: PullRequestState, head: Head): Promise<void> {
    const place = this.place as At
    const merged = await this.asMerged(this.request!, headSha)
    // the state that somebody looked at in Git and agreed to
    await this.o.inOrg((tx) => keepVersions(tx, this.o.link.projectId, [merged.version], 'pull_request'))
    const at = await this.commitIn(head, mergeCommitSha ?? head.commitSha)
    // A forced push took the merge away, or the branch was taken over with it already.
    if (!at || (await this.holds(at.commitSha, place.commit))) return this.keep({ request: null })
    // The folder holds what the pull request had, and maybe more: others changed it beside the request.
    const isAhead = merged.version > place.version || merged.together !== null
    await this.take(isAhead ? merged : place, place.commit, at, (to) => ({ place: to, request: null }), true, isAhead ? place : null)
  }

  /**
   * The pull requests with which somebody brings another branch into this one (BLD-9), those that were merged since the last look: each comes in as one
   * version, in the name of whoever asked for it. What others pushed before it comes in before, as any push.
   */
  private async takePromotions(head: Head): Promise<void> {
    const { host, ref, link, inOrg } = this.o
    if (head.commitSha === this.place.commit || !host.readPullRequest) return
    let merged: Merged[] = []
    for (const row of await inOrg((tx) => requestsInto(tx, link.projectId))) {
      const now = await host.readPullRequest(ref, row.request.number)
      if (now?.state === 'merged') merged.push({ row, headSha: now.headSha, at: await this.commitIn(head, now.mergeCommitSha ?? head.commitSha) })
    }
    while (merged.length > 0) {
      let first = merged[0]!
      for (const one of merged) if (one.at && first.at && one !== first && (await this.holds(one.at.commitSha, first.at.commitSha))) first = one
      merged = merged.filter((one) => one !== first)
      await this.takePromotion(first)
    }
  }

  private async takePromotion({ row, headSha, at }: Merged): Promise<void> {
    const { host, ref, link, inOrg } = this.o
    // a forced push took the merge away again
    if (!at) return this.bring(row, null, null)
    const place = this.place as At
    if (await this.holds(at.commitSha, place.commit)) {
      const last = await this.lastOfFolder(at.commitSha)
      const found = await inOrg((tx) => versionAt(tx, link.projectId, at.commitSha, last))
      return this.bring(row, found?.version ?? place.version, headSha)
    }
    // with one commit on the branch, whatever way of merging it was, the branch stood at the first parent before
    const before = headSha !== null && headSha === row.request.commit ? (await host.parentsOf?.(ref, at.commitSha))?.[0] : undefined
    if (before && before !== place.commit && !(await this.holds(before, place.commit))) {
      const tree = await host.getCommit(ref, before)
      if (tree) await this.take(place, place.commit, { commitSha: before, treeSha: tree.treeSha }, (to) => ({ place: to }), true)
    }
    const from = this.place as At
    this.bringing = { row, headSha }
    await this.take(from, from.commit, at, (to) => ({ place: to }), true)
    // nothing of it was new here, or a person decided that this one stays as it is
    if (this.bringing) await this.bring(row, this.place.together === null ? this.place.version : null, headSha)
    this.bringing = null
  }

  /** It came with this version, which was there already, or not at all. */
  private bring(row: PromotionRow, version: number | null, headSha: string | null): Promise<void> {
    const { env, inOrg, link } = this.o
    return inOrg(async (tx) => {
      await holdProject(tx, row.projectId)
      const by = { ...NOBODY, userId: null }
      if (version === null) return endWithout(env, tx, by, row, 'closed', { ...row.request!, isMerged: false, headSha })
      await settle(env, tx, by, row.projectId, { id: row.id, source: { branch: row.sourceId, version: row.sourceVersion }, target: link.projectId, before: version, version, paths: [], approvedBefore: [] })
    })
  }

  private async commitIn(head: Head, commitSha: string): Promise<Head | null> {
    if (commitSha === head.commitSha) return head
    const commit = await this.o.host.getCommit(this.o.ref, commitSha)
    return commit && (await this.holds(commitSha, head.commitSha)) ? { commitSha, treeSha: commit.treeSha } : null
  }

  /** What reviewers pushed onto the branch of the pull request. */
  private async takeRequest(request: RequestPlace): Promise<void> {
    const head = await this.o.host.getBranchHead(this.o.ref, request.branch)
    if (!head && request.number !== null) await this.keep({ request: { ...request, open: false } })
    else if (head && head.commitSha !== request.commit) await this.take(request, request.commit, head, (at) => ({ request: { ...request, ...(at as At) } }), false)
  }

  /** What changed in the folder between `from` and `head` becomes a version. `beside`: where the target stood when `from` was merged into it. */
  private async take(from: At, earlier: string, head: Head, to: (place: Place) => Kept, target: boolean, beside: At | null = null): Promise<void> {
    const commit = head.commitSha
    const folder = await this.folderAt(head.treeSha)
    if (target) this.others = { total: folder.others.length, names: folder.others.slice(0, STUDIO_GIT_LIMITS.names) }
    const before = await this.heldAt(from)
    const now = heldBy(folder)
    if (same(before, now)) return this.keep(to({ ...from, commit }))

    const known = await this.knownVersion(folder, commit, from.version)
    if (known !== null) {
      return this.keep(to({ version: known.version, commit, together: null }), known.written ? { written: { version: known.version, commit, within: await this.between(from, known.version) } } : {})
    }
    const last = await this.lastOfFolder(commit)
    if (this.wantsStudio(last)) return this.keep(to(this.over(from.version, commit)))
    if (now.size === 0) throw this.problem('folder_gone', last)
    if (!(await this.holds(earlier, commit))) {
      if (!this.decided('history_rewritten', last)) throw this.problem('history_rewritten', last)
      return this.takeWhole(folder, head, to)
    }

    const { changed, gone: missing } = changedBlobs(before, now)
    let [texts, gone] = [await this.textsOf(folder, changed, last), missing]
    let exact = from.together === null
    let old: TextFiles | undefined
    if (beside || !exact || from.version !== this.newest) {
      // The ends of lines are no change of a place that both changed.
      const paths = [...changed, ...gone]
      const theirs = await this.versions.texts(this.newest, paths)
      const adapted = (files: TextFiles): Map<string, string> => new Map([...files].map(([path, text]) => [path, withLineEndsOf(text, theirs.get(path) ?? text)]))
      const textsAt = async (at: At, blobs: Blobs) => adapted(at.together === null ? await this.versions.texts(at.version, paths) : await this.readBlobs(blobs, paths))
      texts = adapted(texts)
      old = await textsAt(from, before)
      if (beside) {
        const really = await this.changedBeside(await textsAt(beside, await this.heldAt(beside)), old, texts)
        exact &&= same(really, texts)
        gone = [...old.keys()].filter((path) => !really.has(path))
        texts = new Map([...really].filter(([path, text]) => old!.get(path) !== text))
        // nobody changed anything: one commit brings back what the merge took away
        if (texts.size + gone.length === 0) return this.keep(to(this.over(from.version, commit)))
      }
    }
    await this.save({ base: Math.max(1, from.version), files: texts, deleted: gone, before: old }, head, (version, joined) => to(exact && !joined ? { version, commit, together: null } : this.over(from.version, commit, version)))
  }

  /**
   * The files of a merge without what is no change in it. The host joins the branch of the request with the target from the state at which the
   * branch began. So when Studio took something over from the target since (`beside`) and somebody changed it back there (`branch`), the host
   * sees no change on the branch, and the merge has the target's words again, although nobody wrote them a second time.
   */
  private async changedBeside(beside: TextFiles, branch: TextFiles, merge: TextFiles): Promise<TextFiles> {
    const joined = await packageReading().join(beside, branch, merge, 'mine')
    return joined.kind === 'joined' ? joined.files : merge
  }

  /** The newest version gets the files that Git has, whatever Studio had. */
  private async takeWhole(folder: Folder, head: Head, to: (place: Place) => Kept): Promise<void> {
    const commit = head.commitSha
    const { changed, gone } = changedBlobs(await this.versions.of(this.newest), heldBy(folder))
    await this.save({ base: this.newest, files: await this.textsOf(folder, changed, await this.lastOfFolder(commit)), deleted: gone }, head, (version, joined) => to(joined ? this.over(this.newest, commit, version) : { version, commit, together: null }))
  }

  /** What stood at the package's paths when the branch was last taken over. */
  private async heldAt(at: At): Promise<Blobs> {
    if (at.together === null) return this.versions.of(at.version)
    const tree = await this.o.host.getCommit(this.o.ref, at.commit)
    // a commit that nobody has any more: the version that stood there before it is the next best
    return tree ? heldBy(await this.folderAt(tree.treeSha)) : this.versions.of(at.version)
  }

  /**
   * The version that the folder holds already: the newest one, because somebody made the same change there, or a later one that this
   * service wrote just before it was stopped.
   */
  private async knownVersion(folder: Folder, commit: string, after: number): Promise<{ version: number; written: boolean } | null> {
    if (folder.links.length > 0) return null
    const text = await this.o.host.textOfCommit?.(this.o.ref, commit)
    const written = versionOfCommit(text?.message ?? '')
    if (written !== null && written > after && written <= this.newest && same(await this.versions.of(written), folder.files)) return { version: written, written: true }
    return same(await this.versions.of(this.newest), folder.files) ? { version: this.newest, written: false } : null
  }

  private async readBlobs(blobs: ReadonlyMap<string, string>, paths: readonly string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    const wanted = paths.filter((path) => blobs.has(path) && blobs.get(path) !== 'link')
    for (let i = 0; i < wanted.length; i += AT_ONCE) {
      const some = wanted.slice(i, i + AT_ONCE)
      const read = await Promise.all(some.map((path) => blobUpTo(this.o.host, this.o.ref, blobs.get(path)!, L.fileBytes)))
      read.forEach((bytes, at) => {
        const text = bytes && textOf(some[at]!, bytes)
        if (text !== null) out.set(some[at]!, text)
      })
    }
    return out
  }

  /** The texts of `paths`; `not_readable` with the names of those that are none. */
  private async textsOf(folder: Folder, paths: readonly string[], commit: string): Promise<Map<string, string>> {
    if (folder.files.size > L.files) throw this.problem('limit', commit, { said: `A package can have at most ${L.files} files.` })
    const texts = await this.readBlobs(folder.files, paths)
    const links = new Set(folder.links)
    const files = paths.filter((path) => !texts.has(path)).map((path) => ({ path, message: links.has(path) ? 'This is a link. A package has files only.' : `This is not a text in UTF-8 of at most ${L.fileBytes / 1024 / 1024} MB.` }))
    if (files.length > 0) throw this.problem('not_readable', commit, { files: files.slice(0, STUDIO_GIT_LIMITS.names), total: files.length })
    return texts
  }

  private async save(change: { base: number; files: TextFiles; deleted: string[]; before?: TextFiles }, head: Head, to: (version: number, joined: boolean) => Kept): Promise<void> {
    const { env, inOrg, host, ref, link } = this.o
    const commit = head.commitSha
    const last = await this.lastOfFolder(commit)
    const text = await host.textOfCommit?.(ref, last)
    const decision = this.decided('both_changed', last)
    const wanted: Change = {
      base: change.base,
      message: sentenceOf(text?.message ?? '', L.message),
      files: [...change.files].map(([path, content]) => ({ path, content })),
      deleted: change.deleted,
      ...(change.before && { before: change.before }),
      ...(decision && { decided: (path) => ((decision.files.find((file) => file.path === path)?.take ?? decision.take) === 'studio' ? 'theirs' : 'mine') }),
    }
    try {
      this.newest = await env.places.hold({ orgId: ref.orgId, userId: null, waitMs: PLACE_WAIT_MS }, () => inOrg(async (tx) => {
        const { bringing } = this
        if (bringing) await holdProject(tx, bringing.row.projectId)
        const paths = [...change.files.keys(), ...change.deleted]
        const approvedBefore = bringing ? await approvedIn(tx, link.projectId, paths) : []
        const by = this.pusherOf(commit, last)
        const { saved, version, joined } = await (bringing ? this.saveBrought(tx, bringing, by, wanted) : saveVersion(env, tx, by, link.projectId, wanted, 'git'))
        if (saved) await keepRead(tx, link.projectId, version.version, last, text?.author ?? null)
        if (bringing) {
          const { row } = bringing
          await settle(env, tx, { ...NOBODY, userId: null }, row.projectId, {
            id: row.id, source: { branch: row.sourceId, version: row.sourceVersion }, target: link.projectId, before: saved ? version.version - 1 : version.version, version: version.version, paths: saved ? paths : [], approvedBefore,
          })
        }
        await this.keepIn(tx, to(version.version, joined !== null || !saved))
        return version.version
      }))
      this.bringing = null
    } catch (err) {
      const facts = problemOfSave(err)
      throw facts ? this.problem(facts.code, last, facts) : err
    }
  }

  /**
   * A yes in Studio holds for what stood in the pull request then. With a commit of somebody else on top nobody has said yes to what is there now, not even whoever
   * asked for it, and no tests have seen it: a protected branch waits until a person who may release the project merges it with their own account, or decides about this
   * commit. What the step of the target asks for is asked here once more, because the host knows nothing of it (../ways/conditions.ts).
   */
  private async saveBrought(tx: OrgTx, { row, headSha }: NonNullable<Round['bringing']>, by: StudioActor, wanted: Change): ReturnType<typeof saveVersion> {
    const { env, link } = this.o
    const isSeen = headSha !== null && headSha === row.request?.commit
    const writers = await (await Branches.of(tx, row.projectId)).writers({ branch: link.projectId, version: this.newest }, { branch: row.sourceId, version: row.sourceVersion })
    const letIn = async (): Promise<string | null> => {
      const { letInBy } = await conditionsOf(env, tx, {
        mainId: row.projectId, source: { ...(await placeOf(tx, row.projectId, row.sourceId, row.sourceName)), version: row.sourceVersion }, target: (await findBranch(tx, link.projectId))!,
        sayers: [...(isSeen ? [row.askedBy, ...yesOf(row)] : []), by.userId], askedBy: isSeen ? row.askedBy : by.userId, writers: async () => [...writers, ...row.deciders, ...(isSeen ? [] : [null])], isChanged: false,
      }, isSeen ? undefined : null)
      return letInBy
    }
    const decidedBy = by.decidedBy ?? (await letIn())
    await refuseProtected(tx, link.projectId, { userId: null, decidedBy })
    return saveVersion(env, tx, { ...by, userId: row.askedBy, decidedBy }, link.projectId, wanted, 'git', [...new Set([...writers, ...row.deciders])])
  }

  /** The member whose linked account pushed one of these commits. A name in a commit proves nothing, so without one the version names nobody. */
  private pusherOf(...commits: string[]): StudioActor {
    const { pushedBy, pushedCommit } = this.o.link
    const userId = pushedCommit !== null && commits.includes(pushedCommit) ? pushedBy : null
    return { userId, decidedBy: this.decider(commits), ...(userId ? { ...NOBODY, audit: { type: 'user', id: userId } } : NOBODY) }
  }

  /** Who decided that this commit comes in, when somebody did. A protected branch takes it from nobody else (BLD-8). */
  private decider(commits: readonly string[]): string | null {
    const { decision, decidedBy } = this.o.link
    return decision && commits.includes(decision.commit ?? '') && decision.version === this.newest ? decidedBy : null
  }

  // ── from Studio to Git ─────────────────────────────────────────────────────

  private async write(): Promise<void> {
    const { link, host, ref } = this.o
    const place = this.place as At
    if (this.inStep(place)) return
    if (link.mode === 'branch') return this.writeOn(link.branch, place, (at) => ({ place: at }), true)

    if (this.request && !this.request.open) {
      const decided = this.decided('request_closed', this.request.commit)
      if (decided?.take === 'git') {
        const head = await this.headOf(link.branch)
        await this.takeWhole(await this.folderAt(head.treeSha), head, (at) => ({ place: at, request: null }))
        return this.write()
      }
      if (!decided && this.newest === this.request.version) throw this.problem('request_closed', this.request.commit)
      await this.keep({ request: null })
    }
    if (!this.request) {
      if (same(await this.heldAt(place), await this.versions.of(this.newest))) return this.keep({ place: { ...place, version: this.newest, together: null } })
      // kept before there is a branch: a job that is stopped now finds the branch again
      await this.keep({ request: { ...place, branch: await this.freeBranch(), number: null, url: null, open: true } })
    }
    const request = this.request!
    const before = request.version
    await this.writeOn(request.branch, request, (at) => ({ request: { ...this.request!, ...(at as At) } }), request.number !== null || request.version !== place.version)
    const now = this.request!
    if (now.number !== null && now.version === before) return
    const rows = await this.o.inOrg(async (tx) => findVersions(tx, link.projectId, await versionNumbers(tx, link.projectId, place.version + 1, now.version)))
    const { title, body } = requestText(this.o.title, rows.reverse(), this.o.address)
    if (now.number !== null) return writing(() => host.updatePullRequestBody(ref, now.number!, body))
    const pull = (await host.findOpenPullRequest(ref, now.branch, link.branch)) ?? (await writing(() => host.openPullRequest(ref, { head: now.branch, base: link.branch, title, body })))
    await this.keep({ request: { ...now, ...pull } })
  }

  private inStep(at: Place): boolean {
    return at.together === null && at.version === this.newest
  }

  private freeBranch(): Promise<string> {
    return freeName(this.o, branchName(this.o.title, this.o.link.projectId, this.newest))
  }

  /** Writes what `branch` lacks: each version as a commit of its own, but those up to `together` as one. */
  private async writeOn(branch: string, from: At, to: (place: Place) => Kept, isThere: boolean): Promise<void> {
    let at = from
    let held = await this.heldAt(at)
    // an empty folder: nothing says yet how the ends of lines are kept there
    let fresh = held.size === 0 && this.o.link.folder !== '' && !(await this.hasAttributes(at.commit))
    for (const version of await this.o.inOrg((tx) => versionNumbers(tx, this.o.link.projectId, at.together ?? at.version + 1, this.newest))) {
      if (this.o.env.now() > this.o.until) throw new HandOver()
      const files = await this.versions.of(version)
      const { changed, gone } = changedBlobs(held, files)
      const texts = await this.versions.texts(version, changed)
      const secrets = [...texts].flatMap(([path, words]) => { const line = lineOfSecret(words); return line === null ? [] : [{ path, line }] })
      if (secrets.length > 0) {
        // It never gets into Git, where it would stay for good: the next version without it holds the rest of this one.
        if (version < this.newest) continue
        throw this.problem('secret', null, { files: secrets.slice(0, STUDIO_GIT_LIMITS.names), total: secrets.length })
      }
      const within = await this.between(at, version)
      let commit = at.commit
      if (changed.length + gone.length > 0) {
        if (fresh) texts.set(ATTRIBUTES_FILE, ATTRIBUTES_TEXT)
        commit = await this.commit(branch, isThere, at.commit, texts, gone, await this.textFor(version, within, at))
        isThere = true
        fresh = false
      }
      at = { version, commit, together: null }
      held = files
      await this.keep(to(at), { written: { version, commit, within } })
    }
  }

  private async hasAttributes(commit: string): Promise<boolean> {
    const tree = await this.o.host.getCommit(this.o.ref, commit)
    return tree !== null && (await this.folderAt(tree.treeSha)).hasAttributes
  }

  private async textFor(version: number, within: readonly number[], at: At): Promise<string> {
    const { inOrg, link, title } = this.o
    const [row, earlier] = await inOrg(async (tx) => [(await findVersion(tx, link.projectId, version))!, within.length > 0 ? await findVersions(tx, link.projectId, within) : []] as const)
    return commitText(row, title, earlier.reverse(), at.together !== null && row.madeBy === 'git' ? at.commit : null)
  }

  private commit(branch: string, isThere: boolean, parentSha: string, texts: ReadonlyMap<string, string>, gone: readonly string[], message: string): Promise<string> {
    const { host, ref, link } = this.o
    return commitOn({ host, ref, provider: link.provider, folder: link.folder }, { branch, isThere, parentSha, texts, gone, message })
  }

  // ── what is kept ───────────────────────────────────────────────────────────

  /** The folder at `commit` holds other files: one commit makes them those of version `to`. */
  private over(version: number, commit: string, to = this.newest): Place {
    return { version: Math.min(version, to - 1), commit, together: to }
  }

  private between(at: Place, version: number): Promise<number[]> {
    return this.o.inOrg((tx) => versionNumbers(tx, this.o.link.projectId, at.version + 1, version - 1))
  }

  /** What a person decided about this commit of the folder and the version that is the newest one still. */
  private decided(code: StudioGitProblemCode, commit: string | null): Decision | null {
    const { decision } = this.o.link
    return decision?.code === code && decision.commit === commit && decision.version === this.newest ? decision : null
  }

  /** The folder shall have Studio's files, whatever Git has there. */
  private wantsStudio(commit: string): boolean {
    return (['both_have_package', 'history_rewritten', 'folder_gone', 'not_readable', 'limit', 'protected_here'] as const).some((code) => this.decided(code, commit)?.take === 'studio')
  }

  private problem(code: StudioGitProblemCode, commit: string | null, facts: Partial<ProblemFacts> = {}): OutOfStep {
    return new OutOfStep({ version: this.newest, ...facts, code, commit })
  }

  private async keep(to: Kept, noted: { written?: { version: number; commit: string; within: number[] } } = {}): Promise<void> {
    await this.o.inOrg(async (tx) => {
      if (noted.written) await keepWritten(tx, this.o.link.projectId, noted.written.version, noted.written.commit, noted.written.within)
      await this.keepIn(tx, to)
    })
  }

  private async keepIn(tx: Parameters<typeof keepStep>[0], to: Kept): Promise<void> {
    const next = { place: to.place ?? this.place, request: to.request === undefined ? this.request : to.request, others: to.others ?? this.others }
    if (!(await keepStep(tx, this.o.link.projectId, this.o.leaseId, new Date(this.o.env.now()), { ...next, ...(to.started && { started: true }) }))) throw new LeaseLost()
    Object.assign(this, next)
  }
}

/** What a step changed of the connection. */
interface Kept {
  place?: Place
  request?: RequestPlace | null
  others?: LinkRow['others']
  /** What had to be done first with the branch is done. */
  started?: true
}
