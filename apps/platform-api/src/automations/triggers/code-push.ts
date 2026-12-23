/**
 * SAG-04's code-push trigger (step 4): a subscriber of PLT-05's Git event bus (the worker, where the webhook jobs run) for
 * the pushes of every host (RPO-2.2, `modules/git/push.ts`). For a push to a branch (not a tag, not a deleted branch) of a
 * repository, every code-push automation of the organisation that is on, whose project still has the repository connected
 * and whose branch globs match the branch (none: the repository's default branch) gets one `automations.push` job, keyed by
 * the delivery id, so a redelivery starts no second run. The run records the delivery id, the repository (`repositoryId`,
 * the trigger's), the pushed commit and the commit before it (`before`, absent for a new branch), never the branch name, a
 * path or the commit messages: an agent reads the changes with `get_push_changes`.
 *
 * SYNC-1.1, a trigger with `linkedFilesOnly`: when no live document of the automation's project links a file the push
 * changed or a folder above it (specs/design-docs/linking.ts, documents whose links are resolved against this repository)
 * nor has a rule whose evidence lies in one (RUL-1.2), the run is recorded skipped `no_linked_documents`: no action, no model turn, no cost. The files are read from the host's
 * message when the push arrives, in the transaction that queues the job. A message that may not list every changed file
 * (push.ts says when: on GitHub 20 commits or more, a new branch and a forced push; on GitLab and Azure DevOps always) settles it only when a
 * file it lists is linked. Else a push to GitHub runs as without the setting; for one to GitLab or Azure DevOps, whose
 * messages are never whole, the job first asks the host to compare the two commits (`compare`, specs/repo-sync/push-files.ts), and the action runs
 * as without the setting only when the host cannot tell either (a new branch, a comparison it cut, a repository not read).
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
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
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

/** The automations one push delivery starts: enqueues their jobs, returns their ids. Idempotent by delivery id. */
export async function pushesFor(db: Db, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  if (!push || push.branch === null || push.change === 'deleted' || !e.repositoryId) return []
  const { branch, before, after } = push
  const repositoryId = e.repositoryId
  return db.withOrg(
    e.orgId,
    async (tx) => {
      const out: string[] = []
      let defaultBranch: string | null | undefined
      for (const automation of await automationsForPush(tx, repositoryId)) {
        const matches: Array<{ index: number; trigger: PushTrigger }> = []
        for (const [index, trigger] of automation.triggers.entries()) {
          if (trigger.type !== 'code_push' || trigger.repositoryId !== repositoryId) continue
          let match: boolean
          if (trigger.branches.length === 0) {
            // the host's message names the default branch as it was at the push; the synced column is the fallback
            if (defaultBranch === undefined) defaultBranch = push.defaultBranch ?? (await defaultBranchOf(tx, repositoryId))
            match = defaultBranch !== null && branch === defaultBranch
          } else {
            match = trigger.branches.some((g) => branchMatches(g, branch))
          }
          if (match) matches.push({ index, trigger })
        }
        const first = matches[0]
        if (!first) continue
        // SYNC-1.1: whether a document of the project links a file the push changed (null: not asked, or not known yet)
        let linked: boolean | null = null
        let compare = false
        if (matches.every((m) => m.trigger.linkedFilesOnly)) {
          const connection = await connectionOf(tx, automation.projectId, repositoryId)
          if (connection) {
            const found = await anyDocumentLinks(tx, { projectId: automation.projectId, repositoryId: connection, paths: push.files })
            linked = push.complete || found ? found : null
            compare = linked === null && e.provider !== 'github' && before !== null && after !== null
          }
        }
        await enqueuePush(tx, automation.id, e.deliveryId, { commit: after, before, linked, compare, triggerIndex: first.index, repositoryId })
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
  /** RPO-2.2: `linked` is not known from the host's message: its comparison of the two commits is asked first. */
  compare?: boolean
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
 * RPO-2.2: whether a document links a file the push changed, by the host's comparison of its commits; null when the host
 * cannot tell. A host that may answer later throws, so the job is tried again; the last attempt runs without the answer.
 */
async function linkedByComparison(env: AutomationsEnv, db: Db, orgId: string, payload: PushJobPayload, lastAttempt: boolean): Promise<boolean | null> {
  const { before, commit: after, repositoryId } = payload
  if (!env.pushedPaths || !before || !after || !repositoryId) return null
  const of = await db.withOrg(
    orgId,
    async (tx) => {
      const automation = await readAutomation(tx, payload.automationId)
      const connectionId = automation && (await connectionOf(tx, automation.projectId, repositoryId))
      return automation && connectionId ? { projectId: automation.projectId, connectionId } : null
    },
    { name: 'automations.push_connection' },
  )
  if (!of) return null
  let paths: readonly string[] | null
  try {
    paths = await env.pushedPaths(orgId, { ...of, before, after })
  } catch (err) {
    if (!lastAttempt) throw err
    env.log.warn('The files a push changed are not known: its automation runs without them', { event: 'automations.push_not_compared', org_id: orgId, automation_id: payload.automationId, repository_id: repositoryId, delivery_id: payload.deliveryId })
    return null
  }
  if (paths === null) return null
  return db.withOrg(orgId, (tx) => anyDocumentLinks(tx, { projectId: of.projectId, repositoryId: of.connectionId, paths }), { name: 'automations.push_linked' })
}

/**
 * `automations.push`: one run of an automation for one push delivery, with the repository and the commits in its
 * summary (`before` only when known); skipped `no_linked_documents` when the push changed no linked file.
 */
export async function runPushJob(env: AutomationsEnv, db: Db, orgId: string, payload: PushJobPayload, o: { lastAttempt?: boolean } = {}): Promise<'started' | 'gone'> {
  const linked = payload.compare && payload.linked === null ? await linkedByComparison(env, db, orgId, payload, o.lastAttempt ?? true) : payload.linked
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
      const skip = linked === false && of?.trigger.linkedFilesOnly ? 'no_linked_documents' : null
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
  const off = o.bus.subscribe(AUTOMATIONS_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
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
