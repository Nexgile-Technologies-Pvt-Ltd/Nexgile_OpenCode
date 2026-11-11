/**
 * Background running (issue #77, CW-67): launch at login, keep running when
 * the last window closes, and the app-wide pause for scheduled automations.
 *
 * - Launch at login: `app.setLoginItemSettings` on macOS and Windows; on Linux
 *   (unsupported there) an XDG autostart `.desktop` entry, see login-item-linux.ts.
 * - Keep running: `window-all-closed` leaves the app alive (tray / menu bar),
 *   so the scheduler in the main process keeps firing while the computer is awake.
 * - Pause schedules: persisted in config.json and applied to every workspace's
 *   SchedulerService through the shared pause switch.
 */

import { app } from 'electron'
import type { BackgroundSettings } from '@nexgile/shared/config'
import {
  getKeepRunningInBackground,
  setKeepRunningInBackground,
  getSchedulesPaused,
  setSchedulesPaused as saveSchedulesPaused,
} from '@nexgile/shared/config/storage'
import { setSchedulerPaused } from '@nexgile/shared/automations'
import { isLinuxAutostartEnabled, setLinuxAutostart } from './login-item-linux'
import { mainLog } from './logger'

/** Passed on the command line when the OS starts the app at login (Windows, Linux). */
export const LAUNCHED_AT_LOGIN_ARG = '--launched-at-login'

type Listener = (settings: BackgroundSettings) => void
const listeners = new Set<Listener>()

/** Called whenever a background setting changes (tray menu, settings page). */
export function onBackgroundSettingsChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Apply the persisted pause to the scheduler. Call once config is available. */
export function initBackgroundMode(): void {
  const paused = getSchedulesPaused()
  setSchedulerPaused(paused)
  mainLog.info('[background] initialized', { keepRunningInBackground: getKeepRunningInBackground(), schedulesPaused: paused })
}

/** Program and arguments the OS runs at login. */
function loginLaunchCommand(): { path: string; args: string[] } {
  // AppImage: execPath points into a temporary mount; APPIMAGE is the real file.
  if (process.platform === 'linux' && process.env.APPIMAGE) return { path: process.env.APPIMAGE, args: [LAUNCHED_AT_LOGIN_ARG] }
  if (app.isPackaged) return { path: process.execPath, args: [LAUNCHED_AT_LOGIN_ARG] }
  // Unpackaged (development): Electron needs the app folder as its first argument.
  return { path: process.execPath, args: [app.getAppPath(), LAUNCHED_AT_LOGIN_ARG] }
}

export function isLaunchAtLoginEnabled(): boolean {
  try {
    if (process.platform === 'linux') return isLinuxAutostartEnabled()
    if (process.platform === 'win32') {
      // Windows matches the registry entry by path and arguments.
      return app.getLoginItemSettings(loginLaunchCommand()).openAtLogin
    }
    return app.getLoginItemSettings().openAtLogin
  } catch (err) {
    mainLog.warn('[background] Could not read launch-at-login state:', err instanceof Error ? err.message : err)
    return false
  }
}

export function setLaunchAtLogin(enabled: boolean): void {
  if (process.platform === 'linux') {
    const { path, args } = loginLaunchCommand()
    setLinuxAutostart(enabled, { name: app.getName(), command: [path, ...args] })
  } else if (process.platform === 'win32') {
    app.setLoginItemSettings({ openAtLogin: enabled, ...loginLaunchCommand() })
  } else {
    app.setLoginItemSettings({ openAtLogin: enabled })
  }
  mainLog.info('[background] launch at login', { enabled })
}

/** True when the OS started this process at login (so it can start in the tray). */
export function wasLaunchedAtLogin(): boolean {
  if (process.argv.includes(LAUNCHED_AT_LOGIN_ARG)) return true
  if (process.platform === 'darwin') {
    try {
      // Reported on macOS 12 and earlier; later versions always open a window.
      return app.getLoginItemSettings().wasOpenedAtLogin === true
    } catch {
      return false
    }
  }
  return false
}

/** Whether closing the last window should leave the app running. */
export function shouldKeepRunningInBackground(): boolean {
  return getKeepRunningInBackground()
}

export function getBackgroundSettings(): BackgroundSettings {
  return {
    keepRunningInBackground: getKeepRunningInBackground(),
    launchAtLogin: isLaunchAtLoginEnabled(),
    schedulesPaused: getSchedulesPaused(),
  }
}

export function setSchedulesPaused(paused: boolean): void {
  saveSchedulesPaused(paused)
  setSchedulerPaused(paused)
  mainLog.info('[background] schedules paused', { paused })
}

export function setBackgroundSettings(patch: Partial<BackgroundSettings>): BackgroundSettings {
  if (typeof patch.keepRunningInBackground === 'boolean') setKeepRunningInBackground(patch.keepRunningInBackground)
  if (typeof patch.launchAtLogin === 'boolean') setLaunchAtLogin(patch.launchAtLogin)
  if (typeof patch.schedulesPaused === 'boolean') setSchedulesPaused(patch.schedulesPaused)
  const settings = getBackgroundSettings()
  for (const listener of listeners) {
    try {
      listener(settings)
    } catch (err) {
      mainLog.warn('[background] settings listener failed:', err)
    }
  }
  return settings
}
