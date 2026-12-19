/**
 * SAG-04's code-push trigger (step 4): a subscriber of PLT-05's Git event bus for GitHub `push` deliveries (the worker,
 * where the `github.webhook` job runs). For a push to a branch (not a tag, not a deleted branch) of a repository, every
 * code-push automation of the organisation that is on, whose project still has the repository connected and whose
 * branch globs match the branch (none: the repository's default branch) gets one `automations.push` job, keyed by the
 * delivery id, so GitHub's redelivery of the same delivery starts no second run. The run records the delivery id, the
 * repository (`repositoryId`, the trigger's), the pushed commit and the commit before it (`before`, absent for a new
 * branch), never the branch name, a path or the commit messages: an agent reads the changes with `get_push_changes`.
 *
 * SYNC-1.1, a trigger with `linkedFilesOnly`: the files the push changed are read from GitHub's push payload (each
 * commit's `added`, `removed` and `modified`; a rename is its old and new path), and when no live document of the
 * automation's project links one of them or a folder above it (specs/design-docs/linking.ts, documents whose links
 * are resolved against this repository), the run is recorded skipped `no_linked_documents`: no action, no model turn,
 * no cost. When the payload may not list every changed file the action runs as without the setting: a new branch, a
 * forced push, 20 commits or more (GitHub lists only some of a large push's commits), a commit listing 3,000 files
 * (GitHub's limit per commit), more than 5,000 paths, or a payload without its lists. Decided when the push arrives, in
 * the transaction that queues the job.
 *
 * AUTO-3: an automation may have several code-push triggers (other repositories or branches). A push starts one run
 * when any of them matches; the run names the first (`triggerIndex`) and its repository. `linkedFilesOnly` skips the
 * run only when every trigger that matched asks for it.
 *
 * Branch globs: `*` is any run of characters but `/`, `**` any run including `/`, `?` one character but `/`.
 */
import type { Db } from '@nexgile/db'
import type { AutomationTrigger } from '@nexgile/platform-client'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import type { Logger } from '../../observability/logger.ts'
import { anyDocumentLinks } from '../../specs/design-docs/linking.ts'
import { startRun, type AutomationsEnv } from '../service.ts'
import { readAutomation } from '../store.ts'
import { firedIndex } from './activity.ts'
import { enqueuePush } from './queue.ts'
import { automationsForPush, connectionOf, defaultBranchOf } from './store.ts'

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

/** A commit id of the payload, or null (absent, all zeros, not 40 hexadecimal characters). */
const commitOf = (v: unknown): string | null => (typeof v === 'string' && COMMIT.test(v) && !/^0+$/.test(v) ? v : null)

/**
 * The branch and commits of a push delivery (null: a tag, a deleted branch, or not a push GitHub sent); `before` is
 * null for a new branch. Pure.
 */
export function pushedBranch(payload: unknown): { branch: string; commit: string | null; before: string | null; defaultBranch: string | null } | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as { ref?: unknown; after?: unknown; before?: unknown; deleted?: unknown; repository?: { default_branch?: unknown } }
  if (typeof p.ref !== 'string' || !p.ref.startsWith('refs/heads/') || p.deleted === true) return null
  const defaultBranch = typeof p.repository?.default_branch === 'string' ? p.repository.default_branch : null
  return { branch: p.ref.slice('refs/heads/'.length), commit: commitOf(p.after), before: commitOf(p.before), defaultBranch }
}

/** A payload listing this many commits or more may not list them all (SYNC-1.1): GitHub cuts a large push's list. */
export const PUSH_PAYLOAD_COMMITS_MAX = 20
/** A commit listing this many files may not list them all: GitHub lists at most 3,000 per commit. */
export const PUSH_PAYLOAD_FILES_PER_COMMIT = 3000
/** More changed paths than this are not looked up: the action runs. */
export const PUSH_PAYLOAD_PATHS_MAX = 5000

/**
 * The paths a push changed, from its payload's commits (added, removed and modified, so a rename is both its paths),
 * each once; null when the payload may not list them all (see the file comment). Pure.
 */
export function pushedPaths(payload: unknown): string[] | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as { before?: unknown; after?: unknown; created?: unknown; forced?: unknown; commits?: unknown }
  if (p.created === true || p.forced === true) return null
  const before = commitOf(p.before)
  const after = commitOf(p.after)
  if (!before || !after || !Array.isArray(p.commits)) return null
  if (p.commits.length === 0) return before === after ? [] : null
  if (p.commits.length >= PUSH_PAYLOAD_COMMITS_MAX) return null
  const paths = new Set<string>()
  for (const c of p.commits as Array<{ added?: unknown; removed?: unknown; modified?: unknown }>) {
    if (!c || typeof c !== 'object') return null
    const lists = [c.added, c.removed, c.modified]
    if (!lists.every(Array.isArray)) return null
    const files = (lists as unknown[][]).flat()
    if (files.length >= PUSH_PAYLOAD_FILES_PER_COMMIT) return null
    for (const f of files) if (typeof f === 'string' && f.length > 0) paths.add(f)
    if (paths.size > PUSH_PAYLOAD_PATHS_MAX) return null
  }
  return [...paths]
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
      let paths: string[] | null | undefined
      for (const automation of await automationsForPush(tx, repositoryId)) {
        const matches: Array<{ index: number; trigger: PushTrigger }> = []
        for (const [index, trigger] of automation.triggers.entries()) {
          if (trigger.type !== 'code_push' || trigger.repositoryId !== repositoryId) continue
          let match: boolean
          if (trigger.branches.length === 0) {
            // GitHub's payload names the default branch as it was at the push; the synced column is the fallback
            if (defaultBranch === undefined) defaultBranch = pushed.defaultBranch ?? (await defaultBranchOf(tx, repositoryId))
            match = defaultBranch !== null && pushed.branch === defaultBranch
          } else {
            match = trigger.branches.some((g) => branchMatches(g, pushed.branch))
          }
          if (match) matches.push({ index, trigger })
        }
        const first = matches[0]
        if (!first) continue
        // SYNC-1.1: whether a document of the project links a file the push changed (null: not asked, or not known)
        let linked: boolean | null = null
        if (matches.every((m) => m.trigger.linkedFilesOnly)) {
          if (paths === undefined) paths = pushedPaths(e.payload)
          const connection = paths === null ? null : await connectionOf(tx, automation.projectId, repositoryId)
          if (paths !== null && connection) linked = await anyDocumentLinks(tx, { projectId: automation.projectId, repositoryId: connection, paths })
        }
        await enqueuePush(tx, automation.id, e.deliveryId, { commit: pushed.commit, before: pushed.before, linked, triggerIndex: first.index, repositoryId })
        out.push(automation.id)
      }
      return out
    },
    { name: 'automations.pushes' },
  )
}

export interface PushJobPayload {
  automationId: string
  deliveryId: string
  commit: string | null
  before: string | null
  /** SYNC-1.1: false skips the run `no_linked_documents`; true or null runs it. */
  linked: boolean | null
  /** AUTO-3: the first code-push trigger that matched, and the pushed repository (absent in a job queued before AUTO-3). */
  triggerIndex?: number | null
  repositoryId?: string | null
}

type PushTrigger = Extract<AutomationTrigger, { type: 'code_push' }>

/** The code-push trigger a push job names: at its index when that is still a code-push trigger of its repository, else the first of the repository (or the first at all). */
function pushTriggerOf(triggers: readonly AutomationTrigger[], payload: Pick<PushJobPayload, 'triggerIndex' | 'repositoryId'>): { index: number; trigger: PushTrigger } | null {
  const fits = (t: AutomationTrigger | undefined): t is PushTrigger => t?.type === 'code_push' && (!payload.repositoryId || t.repositoryId === payload.repositoryId)
  const at = payload.triggerIndex ?? -1
  if (fits(triggers[at])) return { index: at, trigger: triggers[at] as PushTrigger }
  const index = triggers.findIndex(fits)
  return index >= 0 ? { index, trigger: triggers[index] as PushTrigger } : null
}

/**
 * `automations.push`: one run of an automation for one push delivery, with the repository and the commits in its
 * summary (`before` only when known); skipped `no_linked_documents` when the push changed no linked file.
 */
export async function runPushJob(env: AutomationsEnv, db: Db, orgId: string, payload: PushJobPayload): Promise<'started' | 'gone'> {
  return db.withOrg(
    orgId,
    async (tx) => {
      const automation = await readAutomation(tx, payload.automationId, { forUpdate: true })
      if (!automation) return 'gone'
      const of = pushTriggerOf(automation.triggers, payload)
      const repositoryId = payload.repositoryId ?? of?.trigger.repositoryId ?? null
      const summary = {
        type: 'code_push',
        ...(of ? firedIndex(automation.triggers, of.index) : {}),
        deliveryId: payload.deliveryId,
        ...(repositoryId ? { repositoryId } : {}),
        commit: payload.commit,
        ...(payload.before ? { before: payload.before } : {}),
      }
      // the trigger may have lost the setting since the push arrived: then the run goes on
      const skip = payload.linked === false && of?.trigger.linkedFilesOnly ? 'no_linked_documents' : null
      await startRun(tx, env, automation, { summary, chainDepth: 0, skip })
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
