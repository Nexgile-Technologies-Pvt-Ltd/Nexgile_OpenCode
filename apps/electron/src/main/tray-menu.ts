/**
 * Tray / menu-bar menu template (issue #77, CW-67).
 *
 * Pure: builds the menu from the current status, so it can be unit tested
 * without Electron. `tray.ts` turns it into a native menu.
 */

import type { MenuItemConstructorOptions } from 'electron'

/** What the menu shows about work running in the background. */
export interface TrayStatus {
  /** Sessions currently processing a turn. */
  runningSessions: number
  /** Enabled scheduled (SchedulerTick) automations across workspaces. */
  scheduledCount: number
  /** Epoch ms of the next scheduled run, or null. */
  nextRunAt: number | null
  /** Scheduled automations are paused app-wide. */
  schedulesPaused: boolean
}

export interface TrayMenuActions {
  openWindow(): void
  newSession(): void
  setSchedulesPaused(paused: boolean): void
  quit(): void
}

export type Translate = (key: string, options?: Record<string, unknown>) => string

/** Stable menu item ids (also used by the end-to-end tests to click items). */
export const TRAY_MENU_IDS = {
  openWindow: 'tray-open-window',
  newSession: 'tray-new-session',
  runningStatus: 'tray-running-status',
  scheduleStatus: 'tray-schedule-status',
  nextRun: 'tray-next-run',
  pauseSchedules: 'tray-pause-schedules',
  quit: 'tray-quit',
} as const

export function buildTrayMenuTemplate(
  status: TrayStatus,
  actions: TrayMenuActions,
  t: Translate,
  formatTime: (epochMs: number) => string,
): MenuItemConstructorOptions[] {
  const runningLabel = status.runningSessions > 0
    ? t('tray.runningSessions', { count: status.runningSessions })
    : t('tray.noRunningSessions')

  let scheduleLabel: string
  if (status.schedulesPaused) scheduleLabel = t('tray.schedulesPausedStatus')
  else if (status.scheduledCount === 0) scheduleLabel = t('tray.noScheduledAutomations')
  else scheduleLabel = t('tray.scheduledAutomations', { count: status.scheduledCount })

  const showNextRun = !status.schedulesPaused && status.scheduledCount > 0 && status.nextRunAt !== null

  return [
    { id: TRAY_MENU_IDS.openWindow, label: t('tray.openWindow'), click: () => actions.openWindow() },
    { id: TRAY_MENU_IDS.newSession, label: t('tray.newSession'), click: () => actions.newSession() },
    { type: 'separator' },
    { id: TRAY_MENU_IDS.runningStatus, label: runningLabel, enabled: false },
    { id: TRAY_MENU_IDS.scheduleStatus, label: scheduleLabel, enabled: false },
    ...(showNextRun
      ? [{ id: TRAY_MENU_IDS.nextRun, label: t('tray.nextRun', { time: formatTime(status.nextRunAt!) }), enabled: false }]
      : []),
    {
      id: TRAY_MENU_IDS.pauseSchedules,
      label: t('tray.pauseSchedules'),
      type: 'checkbox',
      checked: status.schedulesPaused,
      click: (item) => actions.setSchedulesPaused(item.checked),
    },
    { type: 'separator' },
    { id: TRAY_MENU_IDS.quit, label: t('menu.quitCraftAgents'), click: () => actions.quit() },
  ]
}

/** "14:05", or "Tue 09:00" when the run is not today. */
export function formatNextRunTime(epochMs: number, locale: string, now: Date = new Date()): string {
  const at = new Date(epochMs)
  const sameDay = at.toDateString() === now.toDateString()
  try {
    return at.toLocaleString(locale, sameDay
      ? { hour: '2-digit', minute: '2-digit' }
      : { weekday: 'short', hour: '2-digit', minute: '2-digit' })
  } catch {
    return at.toLocaleString(undefined, { hour: '2-digit', minute: '2-digit' })
  }
}
