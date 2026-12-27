/**
 * What a workspace's settings may be set to (`workspaces.create`, `workspaces.update`), and the words of its choices:
 *
 * - Size: the platform's resource classes with their processors and memory. The disk is made with the workspace and
 *   never grows, so it is named only where a workspace is made.
 * - Stop when idle: a few times between PLT-07's 5 and 240 minutes, and the workspace's own when it is another one.
 *
 * A new size and time zone apply when the workspace next starts; the name and the idle time apply at once.
 */
import {
  IDLE_STOP_MINUTES_DEFAULT,
  IDLE_STOP_MINUTES_MAX,
  IDLE_STOP_MINUTES_MIN,
  RESOURCE_CLASS_NAMES,
  RESOURCE_CLASS_SIZES,
  type ResourceClassName,
  type Workspace,
} from '@nexgile/platform-client'
import { codeOf, invalidFields } from '../../shell/errors'
import { agentsProblem, type AgentsProblem } from './agents-errors'

type Translate = (key: string, values?: Record<string, string | number>) => string

export const SIZE_NAME_KEYS: Readonly<Record<ResourceClassName, string>> = {
  small: 'cloud.workspace.size.small',
  medium: 'cloud.workspace.size.medium',
  large: 'cloud.workspace.size.large',
}

/** The sizes as a select's options: "Medium: 2 CPUs, 4 GB of memory". */
export function sizeOptions(t: Translate, opts: { disk: boolean }): { value: ResourceClassName; label: string }[] {
  return RESOURCE_CLASS_NAMES.map((value) => {
    const { cpus, memoryMiB, diskGiB } = RESOURCE_CLASS_SIZES[value]
    const values = { size: t(SIZE_NAME_KEYS[value]), count: cpus, memory: memoryMiB / 1024, disk: diskGiB }
    return { value, label: opts.disk ? t('cloud.workspace.size.choiceWithDisk', values) : t('cloud.workspace.size.choice', values) }
  })
}

const IDLE_CHOICES = [IDLE_STOP_MINUTES_MIN, 15, IDLE_STOP_MINUTES_DEFAULT, 60, 120, IDLE_STOP_MINUTES_MAX]

/** The idle times to choose from, in order, with the workspace's own. */
export function idleOptions(t: Translate, current: number): { value: number; label: string }[] {
  return [...new Set([...IDLE_CHOICES, current])]
    .sort((a, b) => a - b)
    .map(value => ({
      value,
      label: value % 60 === 0 ? t('cloud.workspace.settings.hours', { count: value / 60 }) : t('cloud.workspace.settings.minutes', { count: value }),
    }))
}

export interface WorkspaceSettingsValues {
  name: string
  size: ResourceClassName
  idleStopMinutes: number
  timeZone: string
}

export function settingsOf(ws: Pick<Workspace, 'name' | 'resourceClass' | 'idleStopMinutes' | 'timeZone'>): WorkspaceSettingsValues {
  return { name: ws.name, size: ws.resourceClass, idleStopMinutes: ws.idleStopMinutes, timeZone: ws.timeZone }
}

/** `workspaces.update`'s body: only what differs from the workspace, or null when nothing does. */
export function settingsChanges(before: WorkspaceSettingsValues, after: WorkspaceSettingsValues): { name?: string; resourceClass?: ResourceClassName; idleStopMinutes?: number; timeZone?: string } | null {
  const name = after.name.trim()
  const body = {
    ...(name !== before.name ? { name } : {}),
    ...(after.size !== before.size ? { resourceClass: after.size } : {}),
    ...(after.idleStopMinutes !== before.idleStopMinutes ? { idleStopMinutes: after.idleStopMinutes } : {}),
    ...(after.timeZone !== before.timeZone ? { timeZone: after.timeZone } : {}),
  }
  return Object.keys(body).length > 0 ? body : null
}

/** Whether the workspace, which runs now, needs a stop and a start before all of the change applies. */
export function needsRestart(ws: Pick<Workspace, 'desiredState'>, before: WorkspaceSettingsValues, after: WorkspaceSettingsValues): boolean {
  return ws.desiredState === 'running' && (after.size !== before.size || after.timeZone !== before.timeZone)
}

export type SettingsFieldProblem = AgentsProblem & { field?: 'name' | 'timeZone' }

/** The words for a refused `workspaces.update`. */
export function updateProblem(error: unknown): SettingsFieldProblem {
  if (codeOf(error) === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.includes('name')) return { field: 'name', key: 'cloud.newWorkspace.name.invalid' }
    if (fields.includes('timeZone')) return { field: 'timeZone', key: 'cloud.newWorkspace.timeZone.invalid' }
  }
  return agentsProblem(error, { onWorkspace: true })
}
