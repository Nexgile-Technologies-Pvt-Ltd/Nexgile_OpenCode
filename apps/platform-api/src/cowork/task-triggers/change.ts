/**
 * AUT-2: a person adds, changes or removes a trigger of a task. Whoever saves one last is the person whose rights count, from that moment on: what was
 * there before is no news to it. Switching one off changes nothing of that, so whoever manages the workspace may do it for one that they cannot open.
 */
import type { OrgTx } from '@nexgile/db'
import { type GitPlace, hasEvent, isRepositoryTrigger, sourceIdOf, TASK_TRIGGER_LIMITS, type ShownTaskTrigger, TaskTrigger, type TaskTriggerLook, type UpdateTaskTriggerBody } from '@nexgile/platform-client'
import { phaseOfProject, repositoryOfProject, specOfProject, themeOfProject } from '../../automations/store.ts'
import { ApiError } from '../../http/errors.ts'
import { canonicalJson } from '../../http/middleware/idempotency.ts'
import { auditedBy, type Actor, type TaskStartsEnv } from '../task-starts/env.ts'
import { planStart } from '../task-starts/start.ts'
import { iso, mayGoAtOnce, readTask, type TaskKey } from '../task-starts/store.ts'
import { planLook } from '../repository-news/look.ts'
import { patternProblem } from '../repository-news/match.ts'
import { PART_OF } from '../repository-news/shape.ts'
import { looksOf, wantLook, type LookState } from '../repository-news/store.ts'
import { Access, placeOf } from './access.ts'
import { changeTrigger, dropTrigger, insertTrigger, isTriggerType, readTrigger, triggersOfTask, type TriggerRow } from './store.ts'

const HOST_OF: Readonly<Record<GitPlace, string>> = { github: 'GitHub', gitlab: 'GitLab', azure_devops: 'Azure DevOps', bitbucket_cloud: 'Bitbucket Cloud', bitbucket_server: 'Bitbucket Data Center' }
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.trigger.${path}`, message }] })

/** Whether this person may listen to that, and what it names is there. One that waits for its tracker or its address may be saved: its line says so. */
export async function checkTaskTrigger(tx: OrgTx, access: Access, trigger: TaskTrigger): Promise<void> {
  const problem = await access.problem(trigger)
  if (trigger.type === 'chat_marked') {
    const listens = (await access.chatRoom(trigger.roomId))?.kind?.listens
    if (listens && !listens.hasMarks) throw invalid('type', 'is nothing that this chat program tells: it does not say who marks a message')
  }
  if (problem === 'off') throw new ApiError('feature_disabled')
  if (problem === 'maker_left') throw new ApiError('forbidden')
  if ('roomId' in trigger) {
    // one that was asked for in the list, whose chat program did not say yet that they read it, is no channel of theirs
    if (problem === 'gone' || problem === 'rights') throw invalid('roomId', 'is not a channel that you may open')
    if (problem === 'not_linked') throw invalid('roomId', 'is in a chat program in which your account is not connected')
    return
  }
  if ('watchId' in trigger) {
    if (problem === 'gone' || problem === 'rights') throw invalid('watchId', 'is not a number that you watch')
    return
  }
  if (isRepositoryTrigger(trigger)) {
    if (problem === 'gone' || problem === 'rights') throw invalid('repositoryId', 'is not a repository that you may open')
    const repository = (await access.repository(trigger.repositoryId))!
    const place = placeOf(repository.provider, await access.serverOf(repository.installationId))
    if (!place || !hasEvent(place, trigger.type)) throw invalid('type', `is nothing that ${HOST_OF[place ?? 'github']} has`)
    for (const [i, { op, value }] of trigger.filters.entries()) {
      const wrong = op === 'pattern' ? patternProblem(value) : null
      if (wrong) throw invalid(`filters.${i}.value`, `is not a pattern: ${wrong}`)
    }
    return
  }
  if (problem === 'gone' || problem === 'rights') {
    const isOfProject = trigger.type === 'code_push' && trigger.projectId && typeof (await access.project(trigger.projectId)) === 'string'
    if ('trackerId' in trigger) throw invalid('trackerId', 'is not a tracker that you may open')
    if (trigger.type === 'code_push' && !isOfProject) throw invalid('repositoryId', 'is not a repository that you may open')
    throw invalid('projectId', 'is not a project that you may open as a whole')
  }
  if ('trackerId' in trigger) return
  const { projectId } = trigger
  if (!projectId) return
  if (trigger.type === 'code_push' && !(await repositoryOfProject(tx, projectId, trigger.repositoryId))) throw invalid('repositoryId', 'is not a repository connected to this project')
  const at = trigger as { specId?: string; phaseId?: string; themeId?: string }
  if (at.specId && !(await specOfProject(tx, projectId, at.specId))) throw invalid('specId', 'is not a spec of this project')
  if (at.phaseId && !(await phaseOfProject(tx, projectId, at.phaseId))) throw invalid('phaseId', 'is not a phase of this project')
  if (at.themeId && !(await themeOfProject(tx, projectId, at.themeId))) throw invalid('themeId', 'is not a feedback theme of this project')
}

/**
 * The triggers of a task for whoever reads the page. What it listens to is shown to those who may open that themselves; the others see that there
 * is one, of which kind and whose, and why it starts nothing now, which is asked for the person whose rights count.
 */
export async function shownTriggers(tx: OrgTx, env: Pick<TaskStartsEnv, 'flags' | 'chat' | 'rights' | 'now'>, readerId: string, rows: readonly TriggerRow[], now: Date): Promise<ShownTaskTrigger[]> {
  const reader = new Access(tx, env, readerId)
  const makers = new Map<string, Access>([[readerId, reader]])
  const out: ShownTaskTrigger[] = []
  const looks = await looksBehind(tx, rows, now)
  for (const row of rows) {
    // a type of a later release: there is no word for it here
    if (!isTriggerType(row.event)) continue
    const read = TaskTrigger.safeParse(row.trigger)
    let problem: ShownTaskTrigger['problem'] = null
    let source: ShownTaskTrigger['source'] = null
    if (read.success) {
      source = await reader.source(read.data)
      if (row.madeBy === null) problem = 'maker_left'
      else {
        const maker = makers.get(row.madeBy) ?? new Access(tx, env, row.madeBy)
        makers.set(row.madeBy, maker)
        problem = await maker.problem(read.data)
      }
    }
    const look = read.success && source ? lookBehind(read.data, looks) : null
    out.push({
      id: row.id,
      type: row.event,
      trigger: read.success && source ? read.data : null,
      enabled: row.enabled,
      source,
      problem,
      ...(look ? { look } : {}),
      madeAt: iso(row.madeAt),
      madeBy: row.madeBy ? { id: row.madeBy, name: row.madeByName ?? '' } : null,
      lastUsedAt: row.lastUsedAt && iso(row.lastUsedAt),
      version: row.version,
    })
  }
  return out
}

const looksBehind = (tx: OrgTx, rows: readonly TriggerRow[], now: Date): Promise<LookState[]> => {
  const repositories = rows.flatMap((row) => {
    const read = TaskTrigger.safeParse(row.trigger)
    return read.success && isRepositoryTrigger(read.data) && row.enabled ? [read.data.repositoryId] : []
  })
  return looksOf(tx, [...new Set(repositories)], now)
}
function lookBehind(trigger: TaskTrigger, looks: readonly LookState[]): TaskTriggerLook | null {
  const found = isRepositoryTrigger(trigger) ? looks.find((l) => l.repositoryId === trigger.repositoryId && l.part === PART_OF[trigger.type]) : undefined
  if (!found) return null
  const { lookedAt, problem, about, missedFrom, missedTo } = found
  return { at: lookedAt && iso(lookedAt), problem, about: problem && about, missed: missedFrom && missedTo ? { from: iso(missedFrom), to: iso(missedTo) } : null }
}
/** AUT-3: it listens to a repository from now on. */
async function listens(tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, trigger: TaskTrigger, now: Date): Promise<void> {
  if (!isRepositoryTrigger(trigger)) return
  const key = { repositoryId: trigger.repositoryId, part: PART_OF[trigger.type] }
  await wantLook(tx, key, now)
  await planLook(tx, env, key, now.getTime())
}

type Changes = 'workspace.task_trigger_added' | 'workspace.task_trigger_changed' | 'workspace.task_trigger_removed'
async function audited(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, action: Changes, triggerId: string, type: string, details: Record<string, unknown> = {}): Promise<void> {
  await env.audit.record(
    { action, orgId: tx.orgId, ...auditedBy(actor), target: { type: 'workspace', id: key.workspaceId }, outcome: 'success', details: { task_id: key.taskId, trigger_id: triggerId, type, ...details } },
    tx,
  )
}

/** The same trigger twice would never start more than one: the second is a mistake of whoever adds it. */
function checkTwice(there: readonly TriggerRow[], trigger: TaskTrigger): void {
  const text = canonicalJson(trigger)
  if (there.some((one) => canonicalJson(one.trigger) === text)) throw new ApiError('conflict', 'This task has the same start already.', { details: { reason: 'same' } })
}

export async function addTrigger(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, trigger: TaskTrigger): Promise<string> {
  // the task's row, so that two who add one are one after the other
  if (!(await readTask(tx, key, { lock: true }))) throw new ApiError('not_found')
  const there = await triggersOfTask(tx, key)
  if (there.length >= TASK_TRIGGER_LIMITS.perTask) throw new ApiError('limit_reached', `A task has at most ${TASK_TRIGGER_LIMITS.perTask} of these starts.`, { details: { limit: TASK_TRIGGER_LIMITS.perTask } })
  checkTwice(there, trigger)
  await checkTaskTrigger(tx, new Access(tx, env, actor.userId), trigger)
  const now = new Date(env.now())
  const id = await insertTrigger(tx, key, trigger, actor.userId, now)
  await listens(tx, env, trigger, now)
  await audited(tx, env, actor, key, 'workspace.task_trigger_added', id, trigger.type, { source_id: sourceIdOf(trigger) })
  return id
}

export async function updateTrigger(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, id: string, body: UpdateTaskTriggerBody): Promise<void> {
  if (!(await readTask(tx, key, { lock: true }))) throw new ApiError('not_found')
  const there = await readTrigger(tx, key, id, { lock: true })
  if (!there) throw new ApiError('not_found')
  if (there.version !== body.version) throw new ApiError('stale', 'Somebody changed this start since you opened the page. Nothing of yours was saved.', { details: { field: 'version' } })
  const isOther = body.trigger !== undefined && canonicalJson(body.trigger) !== canonicalJson(there.trigger)
  const enabled = body.enabled ?? there.enabled
  // saved as it is by somebody else, it is theirs from now on: so one whose maker has left goes on
  const isTakenOver = there.madeBy !== actor.userId && (body.trigger !== undefined || (enabled && !there.enabled))
  const changed = [...(isOther ? ['trigger'] : []), ...(enabled === there.enabled ? [] : ['enabled']), ...(isTakenOver ? ['made_by'] : [])]
  if (changed.length === 0) return
  const listensAnew = isOther || isTakenOver || (enabled && !there.enabled)
  const now = new Date(env.now())
  if (listensAnew) {
    const read = body.trigger ?? TaskTrigger.safeParse(there.trigger).data
    if (!read) throw new ApiError('conflict', 'This start is of a kind that this version does not know.', { details: { reason: 'unknown' } })
    if (isOther) checkTwice((await triggersOfTask(tx, key)).filter((one) => one.id !== id), read)
    await checkTaskTrigger(tx, new Access(tx, env, actor.userId), read)
    if (enabled) await listens(tx, env, read, now)
  }
  await changeTrigger(tx, id, { trigger: isOther ? body.trigger! : null, enabled, madeBy: listensAnew ? actor.userId : null }, now)
  await audited(tx, env, actor, key, 'workspace.task_trigger_changed', id, (isOther ? body.trigger!.type : there.event), { changed, enabled })
  // what waited because its maker may start nothing here any more goes on with the rights of the new one
  if (isTakenOver && (await mayGoAtOnce(tx, key.workspaceId, now))) await planStart(tx, env, key.workspaceId, now)
}

/** It listens no more at once. What came through it stays in the list, and what waits still starts. */
export async function removeTrigger(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, id: string): Promise<void> {
  if (!(await readTask(tx, key, { lock: true }))) throw new ApiError('not_found')
  const there = await readTrigger(tx, key, id, { lock: true })
  if (!there) throw new ApiError('not_found')
  await dropTrigger(tx, id)
  await audited(tx, env, actor, key, 'workspace.task_trigger_removed', id, there.event)
}
