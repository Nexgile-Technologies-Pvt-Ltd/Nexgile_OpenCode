/**
 * RPO-14: one look at a release branch after a push: which changes were made on it, and whether the repository's default
 * branch has them too (docs/specs/release-fixes.md).
 *
 * - **Which commits.** From the commit of the last look (`release_branches.head_commit`), else the one the push says the
 *   branch was at, along the branch's own line of commits (the first parent of a merge) back to where it left the default
 *   branch. So a branch that was just made says nothing about what it was made from, and a forced push is looked at from
 *   there. A merge of the default branch into it is no change of its own; a merge of another branch is one change. A push
 *   of more than `COMMITS` changes: the older ones are one change together. A branch that comes with more than that
 *   from its first push is another repository's or an old one: only its commit is kept.
 * - **A push that is told late.** Of two pushes close together the second may be looked at first. When it is the first one ever
 *   looked at, the look begins where the second push says the branch was, and the commits of the first are older. So a push
 *   that ends at a commit no newer than the last look has its own commits looked at too. A change that is known stays as it is.
 * - **Which change.** Each commit's diff, as places (`change.ts`): never a test, a text or a version number.
 * - **Is it on the default branch?** Each place is looked for in its files of now. What is there, or was picked there with
 *   another commit id, gets no row. Else one row for each change (`release_fixes`), whichever release branches it is on.
 * - **Taken back.** An open fix of the branch whose lines are no longer on it is closed.
 *
 * Each commit is saved by itself, the oldest first, under a lock of the branch's row, so a look that the host stopped goes
 * on where it was. When another look at the branch was faster this one starts again from there. The host's failures are
 * thrown (`pushes.ts` decides about another try).
 *
 * Logs: `specs.release_fixes.looked` with ids, short commits and counts; never a branch's name or a path.
 */
import type { OrgTx } from '@nexgile/db'
import { RELEASE_FIX_LIMITS } from '@nexgile/platform-client'
import { unreadable, type CoverageEnv } from '../design-docs/coverage.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { goneError } from '../repo-sync/host-errors.ts'
import { connectedRepository, type ConnectedRepository } from '../repo-sync/store.ts'
import { answered, cameElsewhere, changesBetween, FilesAt, renamesIn, type OtherBranch } from './answers.ts'
import { answerOfAll, changeKey, placesOf, type Place } from './change.ts'
import { recordOfPush, type ReleaseFixesEnv } from './events.ts'
import { addFix, closeFix, findAgain, fixOfChange, forgetOld, lockBranch, lookedBranch, openFixCount, openFixes, setBranches, setBranchHead, type NewFix, type StoredFix } from './store.ts'

export interface LookInput {
  orgId: string
  projectId: string
  /** The project's connection. */
  repositoryId: string
  branch: string
  /** The commit the branch was at before the push; null for one that was just made, or when the host does not say. */
  before: string | null
  /** The commit the push brought the branch to; null when the host does not say. */
  after?: string | null
  /** The push made the branch: nothing stands in for `before`. */
  made?: boolean
  /** The host failed on several tries: a comparison that it does not make is left out, so that it does not hold up the rest. */
  leaveOut?: boolean
}

/**
 * `gone`: the connection is no more. `paused`: its host is not read now. `no_branch`: the branch was deleted meanwhile.
 * `cannot`: the host does not list commits.
 */
export type LookOutcome = { result: 'gone' | 'paused' | 'no_branch' | 'cannot' } | { result: 'looked'; commits: number; found: number; takenBack: number; main: string; head: string }

/** Changes of one push that are looked at one by one. */
export const COMMITS = 20
/** Commits walked back for them, merges of the default branch included. */
const WALKED = 100
/** Files of one commit with their diffs. */
const DIFFS = 30
/** Looks that start again because another one was faster. */
const ROUNDS = 5

export interface HostNow {
  host: GitHostClient
  ref: RepoRef
  repo: ConnectedRepository
}

/** The connection's host; or why nothing is read of it now. */
export async function hostOf(env: CoverageEnv, at: { orgId: string; projectId: string; repositoryId: string }): Promise<HostNow | 'gone' | 'paused'> {
  const { orgId } = at
  let repo: ConnectedRepository
  try {
    repo = await env.db.withOrg(orgId, (tx) => connectedRepository(tx, at.projectId, at.repositoryId), { name: 'specs.release_fixes.repository' })
  } catch (err) {
    if ((err as { code?: unknown }).code === 'not_found') return 'gone'
    throw err
  }
  if (unreadable(env, orgId, repo)) return 'paused'
  return { host: env.host(orgId, repo), ref: { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, repo }
}

export async function mainHead({ host, ref, repo }: HostNow): Promise<string> {
  const head = await host.getBranchHead(ref, repo.defaultBranch ?? 'main')
  if (!head) throw goneError(repo.provider, 'the default branch is gone')
  return head.commitSha
}

/** A change to look at: what `commit` has that `parent` has not. */
interface Step {
  commit: string
  parent: string
}

interface Walk {
  /** The oldest first. */
  steps: Step[]
  /** The default branch was merged into it on the way, or the walk did not reach the last look: more changed than the steps say. */
  more: boolean
}

/** The changes made on the branch itself, from its head back to the last look or to where it left the default branch. */
export async function walkBack(h: HostNow, o: { head: string; from: string | null; main: string }): Promise<Walk> {
  const { host, ref } = h
  const parentsOf = (sha: string) => host.parentsOf!(ref, sha)
  const partedAt = (sha: string) => host.mergeBaseOf!(ref, o.main, sha)
  const steps: Step[] = []
  if (o.head === o.from) return { steps, more: false }
  let base = await partedAt(o.head)
  let more = false
  let at = o.head
  let walked = 0
  while (at !== o.from && at !== base && steps.length < COMMITS && walked++ < WALKED) {
    const [first, ...merged] = (await parentsOf(at)) ?? []
    if (!first) return { steps: steps.reverse(), more: true }
    let ofMain = false
    for (const m of merged) ofMain ||= (await partedAt(m)) === m
    if (ofMain) {
      // what came with it is the default branch's; the branch's own line goes on before it
      more = true
      base = await partedAt(first)
    } else steps.push({ commit: at, parent: first })
    at = first
  }
  if (at !== o.from && at !== base) {
    // the rest of a long push; a branch nobody looked at before has only its commit kept
    if (o.from === null) return { steps: [], more: true }
    if ((await host.mergeBaseOf!(ref, o.from, at)) === o.from) steps.push({ commit: at, parent: o.from })
    more = true
  }
  return { steps: steps.reverse(), more: more || (o.from !== null && at !== o.from) }
}

/** The changes of the push itself when it is older than the last look, which may have begun after them; none when this look had them. */
async function lateSteps(h: HostNow, o: { input: LookInput; last: string | null; head: string; main: string; steps: readonly Step[] }): Promise<Step[]> {
  const { before, after = null, made = false } = o.input
  if (o.last === null || o.last === before || after === null || (before === null && !made) || o.steps.some((s) => s.commit === after)) return []
  // a later push took them off the branch
  if (after !== o.head && (await h.host.mergeBaseOf!(h.ref, o.head, after)) !== after) return []
  return (await walkBack(h, { head: after, from: before, main: o.main })).steps
}

/** The places of a change; those of a file without a diff with the file they left. */
async function placesIn(h: HostNow, files: FilesAt, step: Step, leaveOut: boolean): Promise<{ places: Place[]; paths: string[] } | null> {
  const changes = await changesBetween(h.host, h.ref, { from: step.parent, to: step.commit, diffs: DIFFS, leaveOut })
  if (!changes) return null
  const places = await Promise.all(
    placesOf(changes.files).map(async (p) => (p.blob === undefined ? p : { ...p, blob: (await files.file(step.commit, p.path))?.blob ?? null })),
  )
  return { places, paths: changes.files.flatMap((f) => (f.previousPath ? [f.path, f.previousPath] : [f.path])) }
}

/** Where the default branch may have a file: by the renames of both branches since they parted and by the files that came, read once. */
function otherNames(h: HostNow, main: string, head: string, leaveOut: boolean): Pick<OtherBranch, 'otherPaths' | 'elsewhere'> {
  let read: Promise<{ names(path: string): string[]; came(path: string): string[] }> | null = null
  const load = async () => {
    const base = await h.host.mergeBaseOf!(h.ref, main, head)
    if (!base) return { names: () => [], came: () => [] }
    const [here, there] = [await changesBetween(h.host, h.ref, { from: base, to: head, diffs: 0, leaveOut }), await changesBetween(h.host, h.ref, { from: base, to: main, diffs: 0, leaveOut })]
    const back = new Map([...renamesIn(here)].map(([was, is]) => [is, was]))
    const on = renamesIn(there)
    return {
      names(path: string) {
        const then = back.get(path) ?? path
        return [on.get(then), then].filter((p): p is string => p !== undefined && p !== path)
      },
      came: (path: string) => cameElsewhere(there, path),
    }
  }
  return { otherPaths: async (path) => (await (read ??= load())).names(path), elsewhere: async (path) => (await (read ??= load())).came(path) }
}

/** Writes one change that the default branch does not have; false when there is no room for it. */
async function record(tx: OrgTx, env: ReleaseFixesEnv, f: NewFix): Promise<'found' | 'known' | 'full'> {
  const known = await fixOfChange(tx, f.repositoryId, f.changeKey)
  if (known && known.closedAt === null) {
    if (known.branch === f.branch || known.alsoOn.includes(f.branch)) return 'known'
    await setBranches(tx, known.id, known.branch, [...known.alsoOn, f.branch])
    return 'known'
  }
  // a person said that the default branch does not need it
  if (known?.outcome === 'not_needed') return 'known'
  if ((await openFixCount(tx, f.projectId)) >= RELEASE_FIX_LIMITS.open) return 'full'
  if (known) await findAgain(tx, known.id, f)
  const id = known?.id ?? (await addFix(tx, f))
  await recordOfPush(tx, env.events, { ...f, id }, 'specs.release_fixes.found')
  return 'found'
}

/** The branch no longer has any of the fix's lines. */
async function isTakenBack(files: FilesAt, head: string, fix: StoredFix): Promise<boolean> {
  const own = fix.places.map(({ at: _at, ...p }) => p)
  const now = (await answered(own, { files, commit: head, madeOn: null, otherPaths: async () => [], elsewhere: async () => [] })).map((p) => p.answer)
  return !now.includes('there') && now.includes('missing')
}

async function closeOnBranch(tx: OrgTx, env: ReleaseFixesEnv, fix: StoredFix, branch: string): Promise<boolean> {
  const others = [fix.branch, ...fix.alsoOn].filter((b) => b !== branch)
  // still on another release branch
  if (others.length > 0) {
    await setBranches(tx, fix.id, others[0]!, others.slice(1))
    return false
  }
  if (!(await closeFix(tx, fix.id, { outcome: 'taken_back' }, new Date(env.now())))) return false
  await recordOfPush(tx, env.events, fix, 'specs.release_fixes.taken_back')
  return true
}

/** One look; null when another one was faster. */
async function lookOnce(env: ReleaseFixesEnv, input: LookInput): Promise<LookOutcome | null> {
  const { orgId, projectId, repositoryId, branch, leaveOut = false } = input
  const at = { projectId, repositoryId, branch }
  const h = await hostOf(env, input)
  if (typeof h === 'string') return { result: h }
  const { host, ref } = h
  if (!host.parentsOf || !host.mergeBaseOf || !host.compareCommits) return { result: 'cannot' }

  const { row, open } = await env.db.withOrg(orgId, async (tx) => ({ row: await lookedBranch(tx, repositoryId, branch), open: await openFixes(tx, repositoryId) }), { name: 'specs.release_fixes.read' })
  const head = (await host.getBranchHead(ref, branch))?.commitSha
  if (!head) return { result: 'no_branch' }
  const main = await mainHead(h)
  let last = row?.head ?? null
  const from = last ?? input.before
  const { steps, more } = await walkBack(h, { head, from, main })

  const files = new FilesAt(host, ref, h.repo)
  const others = otherNames(h, main, head, leaveOut)
  const now = () => new Date(env.now())
  /** Writes under the lock of the branch, and says how far this look is; false when another one came first. */
  const save = (commit: string, write: (tx: OrgTx) => Promise<void>) =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        if ((await lockBranch(tx, at, now())).head !== last) return false
        await write(tx)
        await setBranchHead(tx, at, commit, now())
        last = commit
        return true
      },
      { name: 'specs.release_fixes.save' },
    )

  const counts = { found: 0, known: 0, full: 0, unread: 0 }
  const changed = new Set<string>()
  const seen = new Set<string>()
  let whole = !more
  /** One change, compared with the default branch and saved with the commit the branch is looked at up to; false when another look was faster. */
  const lookAt = async (step: Step, upTo: string): Promise<boolean> => {
    const change = await placesIn(h, files, step, leaveOut)
    if (!change) {
      whole = false
      counts.unread++
    }
    for (const p of change?.paths ?? []) changed.add(p)
    const places = change && change.places.length > 0 ? await answered(change.places, { files, commit: main, madeOn: head, ...others }) : []
    const answer = answerOfAll(places.map((p) => p.answer))
    const key = changeKey(places)
    // taken back again in the same push
    const undone = answer !== 'there' && (await isTakenBack(files, head, { places } as StoredFix))
    return save(upTo, async (tx) => {
      if (answer === 'there' || undone) return
      counts[await record(tx, env, { projectId, repositoryId, branch, commit: step.commit, changeKey: key, places, answer, mainCommit: main, foundAt: now() })]++
      seen.add(key)
    })
  }
  for (const step of steps) if (!(await lookAt(step, step.commit))) return null

  const mine = open.filter((f) => (f.branch === branch || f.alsoOn.includes(branch)) && !seen.has(f.changeKey) && (!whole || f.places.some((p) => changed.has(p.path))))
  const back: StoredFix[] = []
  if (head !== from) for (const fix of mine) if (await isTakenBack(files, head, fix)) back.push(fix)
  let takenBack = 0
  const saved = await save(head, async (tx) => {
    for (const fix of back) if (await closeOnBranch(tx, env, fix, branch)) takenBack++
    await forgetOld(tx, projectId, now())
  })
  if (!saved) return null

  const late = await lateSteps(h, { input, last: row?.head ?? null, head, main, steps })
  for (const step of late) if (!(await lookAt(step, head))) return null
  env.logger.info('The changes of a release branch were compared with the default branch', {
    event: 'specs.release_fixes.looked',
    org_id: orgId,
    project_id: projectId,
    repository_id: repositoryId,
    commit: head.slice(0, 12),
    main_commit: main.slice(0, 12),
    commits: steps.length + late.length,
    ...counts,
    taken_back: takenBack,
  })
  return { result: 'looked', commits: steps.length + late.length, found: counts.found, takenBack, main, head }
}

export async function lookAtReleaseBranch(env: ReleaseFixesEnv, input: LookInput): Promise<LookOutcome> {
  for (let round = 0; round < ROUNDS; round++) {
    const outcome = await lookOnce(env, input)
    if (outcome) return outcome
  }
  throw new Error('Other looks at the branch were faster each time')
}
