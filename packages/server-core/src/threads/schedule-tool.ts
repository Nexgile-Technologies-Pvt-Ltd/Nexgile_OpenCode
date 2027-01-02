/**
 * The coordinator's `schedule_task` (THR-20, issue #161): the project's scheduled tasks, made,
 * changed and listed from the project chat ("Every weekday at 9, check the dependency audit").
 *
 * A task is the same SchedulerTick automation the Scheduled tasks tab makes (PRJ-06): it is written
 * to the workspace's automations.json under the same lock as the tab's own changes, so the tab
 * shows it at once, in words, with its next run. Each run starts a thread while Threads is on.
 */

import { nextCronRun } from '@nexgile/shared/automations'
import {
  applyScheduleEdit,
  buildScheduleMatcher,
  uniqueScheduleName,
} from '@nexgile/shared/automations/project-schedules'
import { generateShortId } from '@nexgile/shared/automations/resolve-config-path'
import { knownTimeZone } from '@nexgile/shared/utils/time-zone'
import { plainDateTime, scheduleInEnglish, scheduleToolTiming, type ScheduleTiming } from '@nexgile/shared/threads/scheduled-tasks'
import type { ScheduleTaskToolInput, ScheduleTaskToolResult, ScheduleTaskToolRow } from '@nexgile/session-tools-core'
import { updateAutomationsFile } from '../handlers/rpc/automations'

type Matcher = Record<string, unknown>

/**
 * This computer's time zone: a task's times are its local times. A `TZ` the runtime knows comes first, as it was
 * written (RUN-08: the cloud runner runs with the workspace's `TZ`, and Bun 1.3 resolves some names to an older
 * alias, `Asia/Kolkata` to `Asia/Calcutta`).
 */
export function localTimeZone(): string | undefined {
  const tz = process.env.TZ?.trim()
  if (tz && !tz.startsWith(':')) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz })
      return tz
    } catch {
      // Not a zone name: the runtime's own answer below
    }
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

function promptOf(task: Matcher): string {
  const actions = Array.isArray(task.actions) ? (task.actions as Matcher[]) : []
  const prompt = actions.find(a => a?.type === 'prompt')?.prompt
  return typeof prompt === 'string' ? prompt : ''
}

/** When the task runs next, or null (off, a Once time that passed, no next run). */
export function nextRunOf(task: Matcher, now: number = Date.now()): number | null {
  if (task.enabled === false) return null
  if (typeof task.runAt === 'string') {
    const at = Date.parse(task.runAt)
    return Number.isFinite(at) && at > now ? at : null
  }
  if (typeof task.cron !== 'string') return null
  const next = nextCronRun(task.cron, typeof task.timezone === 'string' ? task.timezone : undefined, new Date(now))
  return next ? next.getTime() : null
}

/** A task as the tool shows it. */
export function scheduleTaskRow(task: Matcher, now: number = Date.now()): ScheduleTaskToolRow {
  const on = task.enabled !== false
  const next = nextRunOf(task, now)
  // Its own zone, which the person who asks may not be in
  const zone = typeof task.timezone === 'string' ? task.timezone : localTimeZone()
  return {
    id: String(task.id ?? ''),
    name: typeof task.name === 'string' ? task.name : '',
    schedule: scheduleInEnglish(typeof task.cron === 'string' ? task.cron : undefined, typeof task.runAt === 'string' ? task.runAt : undefined, zone),
    state: on ? 'on' : 'off',
    nextRun: next !== null ? `${plainDateTime(next, zone)}${zone ? ` (${zone})` : ''}` : on ? (typeof task.cron === 'string' || typeof task.runAt === 'string' ? 'none (its time has passed)' : 'none (it has no times of its own)') : 'none (it is off)',
    instructions: promptOf(task),
  }
}

/**
 * What `schedule_task` does for a project, on the workspace's automations.json. `theirZone`: where the person is for whom a task is made, when that is known
 * and may be another zone than this computer's. A task that exists keeps its zone: nine o'clock in Kolkata does not become nine o'clock in New York.
 */
export async function runScheduleTool(
  workspaceRoot: string,
  projectId: string,
  input: ScheduleTaskToolInput,
  now: number = Date.now(),
  theirZone?: string,
): Promise<ScheduleTaskToolResult> {
  const action = input?.action
  if (!['create', 'update', 'pause', 'resume', 'delete', 'list'].includes(action)) {
    throw new Error('action must be create, update, pause, resume, delete or list')
  }
  const named = input.time_zone?.trim()
  const givenZone = named ? knownTimeZone(named) : undefined
  if (givenZone === null) throw new Error(`There is no time zone "${named}": give an IANA name such as "Europe/Berlin"`)
  const timingIn = (zone: string | undefined): ScheduleTiming | null => (input.schedule ? scheduleToolTiming(input, now, zone) : null)

  return updateAutomationsFile(workspaceRoot, (config) => {
    const automations = (config.automations ??= {})
    const scheduled = (automations.SchedulerTick ??= []) as Matcher[]
    const ofProject = (m: Matcher) => m && m.projectId === projectId
    const unchanged = <T>(result: T) => ({ changed: false, result })

    if (action === 'list') {
      const tasks = scheduled.filter(ofProject).map(m => scheduleTaskRow(m, now))
      return unchanged<ScheduleTaskToolResult>({
        message: tasks.length === 0 ? 'This project has no scheduled tasks.' : `${tasks.length} scheduled task(s).`,
        tasks,
      })
    }

    if (action === 'create') {
      const name = input.name?.replace(/\s+/g, ' ').trim()
      const instructions = input.instructions?.trim()
      if (!name) throw new Error('create needs a name')
      if (!instructions) throw new Error('create needs instructions')
      const timezone = givenZone ?? theirZone ?? localTimeZone()
      const timing = timingIn(timezone)
      if (!timing) throw new Error('create needs a schedule')
      const taken = scheduled.filter(ofProject).map(m => (typeof m.name === 'string' ? m.name : '')).filter(Boolean)
      const matcher = buildScheduleMatcher({
        projectId,
        name: uniqueScheduleName(name, taken),
        prompt: instructions,
        cron: 'cron' in timing ? timing.cron : '',
        ...('runAt' in timing ? { runAt: timing.runAt } : {}),
        ...(timezone ? { timezone } : {}),
        ...(input.run_mode ? { runMode: input.run_mode } : {}),
      }, generateShortId(), now) as unknown as Matcher
      scheduled.push(matcher)
      const task = scheduleTaskRow(matcher, now)
      return {
        changed: true,
        result: { message: `Scheduled “${task.name}”: ${task.schedule}. Next run: ${task.nextRun}. It is in the workstream's Scheduled tasks panel (More options, Scheduled tasks).`, task },
      }
    }

    const id = input.task_id?.trim()
    if (!id) throw new Error(`${action} needs task_id (from action "list")`)
    const index = scheduled.findIndex(m => ofProject(m) && m.id === id)
    if (index < 0) throw new Error(`This project has no scheduled task ${id}`)
    const existing = scheduled[index]!

    if (action === 'delete') {
      const task = scheduleTaskRow(existing, now)
      scheduled.splice(index, 1)
      if (scheduled.length === 0) delete automations.SchedulerTick
      return { changed: true, result: { message: `Deleted “${task.name}”. The threads it started stay.` } }
    }

    if (action === 'pause' || action === 'resume') {
      if (action === 'pause') existing.enabled = false
      else delete existing.enabled
      const task = scheduleTaskRow(existing, now)
      return {
        changed: true,
        result: { message: action === 'pause' ? `Paused “${task.name}”.` : `Resumed “${task.name}”. Next run: ${task.nextRun}.`, task },
      }
    }

    // update: only what is given changes
    if (givenZone && !input.schedule) throw new Error('To change the time zone, give schedule and its fields too')
    const keptZone = typeof existing.timezone === 'string' ? existing.timezone : undefined
    const timezone = input.schedule ? givenZone ?? keptZone ?? theirZone ?? localTimeZone() : keptZone
    const timing = timingIn(timezone)
    const keptRunAt = typeof existing.runAt === 'string' ? existing.runAt : undefined
    const name = input.name?.replace(/\s+/g, ' ').trim()
    const taken = scheduled.filter((m, i) => i !== index && ofProject(m)).map(m => (typeof m.name === 'string' ? m.name : '')).filter(Boolean)
    const next = applyScheduleEdit(existing, {
      name: name ? uniqueScheduleName(name, taken) : (typeof existing.name === 'string' ? existing.name : undefined),
      prompt: input.instructions?.trim() || promptOf(existing),
      cron: timing ? ('cron' in timing ? timing.cron : '') : (typeof existing.cron === 'string' ? existing.cron : ''),
      ...(timing
        ? ('runAt' in timing ? { runAt: timing.runAt } : {})
        : keptRunAt ? { runAt: keptRunAt } : typeof existing.cron === 'string' ? {} : { noTimes: true }),
      ...(timezone ? { timezone } : {}),
      ...(input.run_mode ? { runMode: input.run_mode } : {}),
    }, timing && 'runAt' in timing ? now : undefined)
    scheduled[index] = next
    const task = scheduleTaskRow(next, now)
    return { changed: true, result: { message: `Updated “${task.name}”: ${task.schedule}. Next run: ${task.nextRun}.`, task } }
  })
}
