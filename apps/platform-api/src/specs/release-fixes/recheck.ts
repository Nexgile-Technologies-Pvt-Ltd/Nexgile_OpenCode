/**
 * RPO-14: after a push to the default branch, the open fixes of the repository's release branches are looked for on it
 * again. One that is there now, picked with another commit id or written again, is closed (`on_main`) with the commit the
 * default branch is at. Only fixes in files that changed since their last answer are read again; after a forced push, or
 * when the host cannot list what changed, all are.
 *
 * Logs: `specs.release_fixes.rechecked` with ids, a short commit and counts.
 */
import { answered, cameElsewhere, changesBetween, FilesAt, renamesIn } from './answers.ts'
import { answerOfAll } from './change.ts'
import { recordOfPush, type ReleaseFixesEnv } from './events.ts'
import { hostOf, mainHead, type HostNow } from './look.ts'
import { closeFix, lookedBranch, openFixes, setAnswer, stillSo, type AnsweredPlace, type StoredFix } from './store.ts'

export interface RecheckInput {
  orgId: string
  projectId: string
  repositoryId: string
  /** As a look's (`look.ts`). */
  leaveOut?: boolean
}

export type RecheckOutcome = { result: 'gone' | 'paused' | 'nothing' } | { result: 'looked'; read: number; closed: number }

interface Since {
  /** The paths that changed; null for all. */
  paths: ReadonlySet<string> | null
  renames: ReadonlyMap<string, string>
  /** The files that came with the name of this one, in other folders. */
  elsewhere(path: string): string[]
}

async function changedSince(h: HostNow, from: string, to: string, leaveOut: boolean): Promise<Since> {
  const c = await changesBetween(h.host, h.ref, { from, to, diffs: 0, leaveOut })
  // the host compares from the last common commit: that is `from` only when the branch moved forward
  const whole = c !== null && !c.truncated && (c.status === 'ahead' || c.status === 'identical')
  return { paths: whole ? new Set(c.files.flatMap((f) => (f.previousPath ? [f.path, f.previousPath] : [f.path]))) : null, renames: renamesIn(c), elsewhere: (path) => cameElsewhere(c, path) }
}

const pathsOf = (p: AnsweredPlace): string[] => [p.path, ...(p.was ? [p.was] : []), ...(p.at ? [p.at] : [])]

export async function recheckFixes(env: ReleaseFixesEnv, input: RecheckInput): Promise<RecheckOutcome> {
  const { orgId, projectId, repositoryId, leaveOut = false } = input
  const h = await hostOf(env, input)
  if (typeof h === 'string') return { result: h }
  const { open, heads } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const open = await openFixes(tx, repositoryId)
      const heads = new Map<string, string | null>()
      for (const branch of new Set(open.map((f) => f.branch))) heads.set(branch, (await lookedBranch(tx, repositoryId, branch))?.head ?? null)
      return { open, heads }
    },
    { name: 'specs.release_fixes.read' },
  )
  if (open.length === 0) return { result: 'nothing' }
  const main = await mainHead(h)
  const since = new Map<string, Since>()
  for (const from of new Set(open.map((f) => f.mainCommit))) if (from !== main) since.set(from, await changedSince(h, from, main, leaveOut))

  const files = new FilesAt(h.host, h.ref, h.repo)
  const same: string[] = []
  const again: Array<{ fix: StoredFix; places: AnsweredPlace[] }> = []
  for (const fix of open) {
    const changes = since.get(fix.mainCommit)
    if (!changes) continue
    if (changes.paths && !fix.places.some((p) => pathsOf(p).some((path) => changes.paths!.has(path)) || (p.file === 'added' && changes.elsewhere(p.path).length > 0))) {
      same.push(fix.id)
      continue
    }
    const otherPaths = async (path: string) => {
      const at = fix.places.find((p) => p.path === path)?.at ?? path
      const now = changes.renames.get(at)
      return now === undefined ? [] : [now]
    }
    again.push({ fix, places: await answered(fix.places, { files, commit: main, madeOn: heads.get(fix.branch) ?? null, otherPaths, elsewhere: async (path) => changes.elsewhere(path) }) })
  }
  const at = new Date(env.now())
  const closed = await env.db.withOrg(
    orgId,
    async (tx) => {
      await stillSo(tx, same, main)
      let n = 0
      for (const { fix, places } of again) {
        const answer = answerOfAll(places.map((p) => p.answer))
        if (answer !== 'there') await setAnswer(tx, fix.id, places, answer, main)
        else if (await closeFix(tx, fix.id, { outcome: 'on_main', commit: main }, at)) {
          await recordOfPush(tx, env.events, fix, 'specs.release_fixes.on_main')
          n++
        }
      }
      return n
    },
    { name: 'specs.release_fixes.save_recheck' },
  )
  env.logger.info('The open fixes of release branches were looked for on the default branch', {
    event: 'specs.release_fixes.rechecked',
    org_id: orgId,
    project_id: projectId,
    repository_id: repositoryId,
    main_commit: main.slice(0, 12),
    open: open.length,
    read: again.length,
    closed,
  })
  return { result: 'looked', read: again.length, closed }
}
