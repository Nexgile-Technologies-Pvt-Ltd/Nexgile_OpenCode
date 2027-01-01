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
  /** Folders of this computer are open to the person's chats in the cloud (CLI-7). */
  localFolders?: TrayLocalFolders | null
}

/** Already in words, but for the time. */
export interface TrayLocalFolders {
  until: string
  isReached: boolean
  last: { what: string; ago: string } | null
  /** A question waits for the person. */
  isAsking: boolean
}

export interface TrayMenuActions {
  openWindow(): void
  newSession(): void
  setSchedulesPaused(paused: boolean): void
  stopLocalFolders?(): void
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
  localFolders: 'tray-local-folders',
  localFoldersLast: 'tray-local-folders-last',
  localFoldersQuestion: 'tray-local-folders-question',
  stopLocalFolders: 'tray-stop-local-folders',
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

  const folders = status.localFolders
  // First, because it is the one thing here that somebody else uses
  const open: MenuItemConstructorOptions[] = folders ? [
    { id: TRAY_MENU_IDS.localFolders, label: folders.isReached ? t('tray.localFolders', { time: folders.until }) : t('tray.localFoldersWaits'), enabled: false },
    ...(folders.last ? [{ id: TRAY_MENU_IDS.localFoldersLast, label: menuText(t('tray.localFoldersLast', folders.last)), enabled: false }] : []),
    ...(folders.isAsking ? [{ id: TRAY_MENU_IDS.localFoldersQuestion, label: t('tray.localFoldersQuestion'), click: () => actions.openWindow() }] : []),
    { id: TRAY_MENU_IDS.stopLocalFolders, label: t('tray.stopLocalFolders'), click: () => actions.stopLocalFolders?.() },
    { type: 'separator' },
  ] : []

  return [
    ...open,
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

/** One line that is no longer than a menu, in which `&` is a letter and not the sign of a key. */
const menuText = (words: string): string => (words.length > 80 ? `${words.slice(0, 79).trimEnd()}…` : words).replaceAll('&', '&&')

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
