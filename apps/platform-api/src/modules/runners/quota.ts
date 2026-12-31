/**
 * The limits a workspace create or start checks, under the organisation's limits lock (`lockOrgLimits`). By default
 * the deployment's settings (PLATFORM_DEFAULT_MAX_WORKSPACES, PLATFORM_DEFAULT_MAX_RUNNING); PLT-11 passes its plan
 * limits instead (usage/runner-quota.ts: `workspaces.max`, `runners.running.max`, `runner.resource_classes`,
 * `runner.seconds.monthly`). Each throws 402 `quota_exceeded` when the limit is reached. A workspace given another
 * resource class checks that class then, not first at its next start.
 */
import type { OrgTx } from '@nexgile/db'
import { PLAIN_RESOURCE_CLASS_NAMES, type ResourceClassName } from '@nexgile/platform-client'
import type { RunnersConfig } from '../../config.ts'
import { quotaExceeded } from './errors.ts'
import { countRunning, countWorkspaces, type WorkspaceRow } from './store.ts'

/** `isElsewhere`: on a machine of the organisation, whose graphics card needs no plan (MCH-10). */
export interface RunnerQuota {
  /** A stopped reservation counts toward workspace and size limits, but uses no runner. */
  beforeCreate(tx: OrgTx, resourceClass: string, start?: boolean, isElsewhere?: boolean): Promise<void>
  /** This workspace starts (or wakes). */
  beforeRun(tx: OrgTx, ws: WorkspaceRow, isElsewhere?: boolean): Promise<void>
  /** Whether one more may run beside those that run now; `except` is the workspace to start. */
  mayRun(tx: OrgTx, except: string | null): Promise<boolean>
  /** The most that may run at once; null: the plan has no limit. `lock: false` only to show it. */
  runningMax(tx: OrgTx, opts?: { lock?: boolean }): Promise<number | null>
  /** The limits of a start that no waiting changes (the size, the hours of the month): what `beforeRun` checks besides how many run. */
  beforeLine(tx: OrgTx, ws: Pick<WorkspaceRow, 'resourceClass'>, isElsewhere?: boolean): Promise<void>
  /** A workspace is given this resource class. */
  beforeResize(tx: OrgTx, resourceClass: string, isElsewhere?: boolean): Promise<void>
  /** The resource classes that the plan has, only to show them. */
  classes(tx: OrgTx): Promise<readonly ResourceClassName[]>
}

export function settingsRunnerQuota(config: Pick<RunnersConfig, 'maxWorkspaces' | 'maxRunning'>): RunnerQuota {
  return {
    async beforeCreate(tx, _resourceClass, start = true) {
      if ((await countWorkspaces(tx)) >= config.maxWorkspaces) throw quotaExceeded('workspaces', config.maxWorkspaces)
      if (start && (await countRunning(tx, null)) >= config.maxRunning) throw quotaExceeded('running', config.maxRunning)
    },
    async beforeRun(tx, ws) {
      if ((await countRunning(tx, ws.id)) >= config.maxRunning) throw quotaExceeded('running', config.maxRunning)
    },
    async mayRun(tx, except) {
      return (await countRunning(tx, except)) < config.maxRunning
    },
    async runningMax() {
      return config.maxRunning
    },
    async beforeLine() {},
    async beforeResize() {},
    classes: async () => PLAIN_RESOURCE_CLASS_NAMES,
  }
}
