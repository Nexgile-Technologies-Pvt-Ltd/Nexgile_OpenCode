/**
 * SAG-04's code-push trigger (step 4): a subscriber of PLT-05's Git event bus for GitHub `push` deliveries (the worker,
 * where the `github.webhook` job runs). For a push to a branch (not a tag, not a deleted branch) of a repository, every
 * code-push automation of the organisation that is on, whose project still has the repository connected and whose
 * branch globs match the branch (none: the repository's default branch) gets one `automations.push` job, keyed by the
 * delivery id, so GitHub's redelivery of the same delivery starts no second run. The run records the delivery id and
 * the pushed commit, never the branch name or the commit messages.
 *
 * Branch globs: `*` is any run of characters but `/`, `**` any run including `/`, `?` one character but `/`.
 */
import type { Db } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import type { Logger } from '../../observability/logger.ts'
import { startRun, type AutomationsEnv } from '../service.ts'
import { readAutomation } from '../store.ts'
import { enqueuePush } from './queue.ts'
import { automationsForPush, defaultBranchOf } from './store.ts'

export const AUTOMATIONS_PUSH_SUBSCRIBER = 'automations.code_push'

/** Whether a branch glob matches a branch name. Pure. */
export function branchMatches(glob: string, branch: string): boolean {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*'
      i++
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`).test(branch)
}

const COMMIT = /^[0-9a-f]{40}$/

/** The branch and commit of a push delivery (null: a tag, a deleted branch, or not a push GitHub sent). Pure. */
export function pushedBranch(payload: unknown): { branch: string; commit: string | null; defaultBranch: string | null } | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as { ref?: unknown; after?: unknown; deleted?: unknown; repository?: { default_branch?: unknown } }
  if (typeof p.ref !== 'string' || !p.ref.startsWith('refs/heads/') || p.deleted === true) return null
  const after = typeof p.after === 'string' && COMMIT.test(p.after) && !/^0+$/.test(p.after) ? p.after : null
  const defaultBranch = typeof p.repository?.default_branch === 'string' ? p.repository.default_branch : null
  return { branch: p.ref.slice('refs/heads/'.length), commit: after, defaultBranch }
}

/** The automations one push delivery starts: enqueues their jobs, returns their ids. Idempotent by delivery id. */
export async function pushesFor(db: Db, e: GitEvent): Promise<string[]> {
  if (e.provider !== 'github' || e.event !== 'push' || !e.repositoryId) return []
  const pushed = pushedBranch(e.payload)
  if (!pushed) return []
  const repositoryId = e.repositoryId
  return db.withOrg(
    e.orgId,
    async (tx) => {
      const out: string[] = []
      let defaultBranch: string | null | undefined
      for (const automation of await automationsForPush(tx, repositoryId)) {
        if (automation.trigger.type !== 'code_push') continue
        let match: boolean
        if (automation.trigger.branches.length === 0) {
          // GitHub's payload names the default branch as it was at the push; the synced column is the fallback
          if (defaultBranch === undefined) defaultBranch = pushed.defaultBranch ?? (await defaultBranchOf(tx, repositoryId))
          match = defaultBranch !== null && pushed.branch === defaultBranch
        } else {
          match = automation.trigger.branches.some((g) => branchMatches(g, pushed.branch))
        }
        if (!match) continue
        await enqueuePush(tx, automation.id, e.deliveryId, pushed.commit)
        out.push(automation.id)
      }
      return out
    },
    { name: 'automations.pushes' },
  )
}

/** `automations.push`: one run of an automation for one push delivery. */
export async function runPushJob(env: AutomationsEnv, db: Db, orgId: string, payload: { automationId: string; deliveryId: string; commit: string | null }): Promise<'started' | 'gone'> {
  return db.withOrg(
    orgId,
    async (tx) => {
      const automation = await readAutomation(tx, payload.automationId, { forUpdate: true })
      if (!automation) return 'gone'
      await startRun(tx, env, automation, { summary: { type: 'code_push', deliveryId: payload.deliveryId, commit: payload.commit }, chainDepth: 0 })
      return 'started'
    },
    { name: 'automations.push' },
  )
}

const registered = new WeakMap<GitEventBus, () => void>()

/**
 * Subscribes the code-push trigger to the bus (worker role). Registering again on the same bus replaces the earlier
 * subscription (a test that starts platform-api twice in one process). Returns the function that removes it.
 */
export function registerAutomationPushes(o: { bus: GitEventBus; db: Db; logger: Logger }): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(AUTOMATIONS_PUSH_SUBSCRIBER, { provider: 'github', events: ['push'] }, async (e) => {
    const started = await pushesFor(o.db, e)
    if (started.length > 0) o.logger.info('A push starts automations', { event: 'automations.push_matched', org_id: e.orgId, repository_id: e.repositoryId, delivery_id: e.deliveryId, automations: started.length })
  })
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    off()
    if (registered.get(o.bus) === remove) registered.delete(o.bus)
  }
  registered.set(o.bus, remove)
  return remove
}
