/**
 * Background running (issue #77, CW-67): tray / menu-bar menu and the Linux
 * launch-at-login (XDG autostart) entry.
 */

import { describe, it, expect, afterEach } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildTrayMenuTemplate, formatNextRunTime, TRAY_MENU_IDS, type TrayStatus } from '../tray-menu'
import {
  autostartDir,
  autostartFilePath,
  buildAutostartDesktopEntry,
  isLinuxAutostartEnabled,
  quoteExecArg,
  setLinuxAutostart,
} from '../login-item-linux'

const t = (key: string, options?: Record<string, unknown>) =>
  options ? `${key}(${Object.entries(options).map(([k, v]) => `${k}=${v}`).join(',')})` : key

function build(status: Partial<TrayStatus>, calls: string[] = []) {
  return buildTrayMenuTemplate(
    { runningSessions: 0, scheduledCount: 0, nextRunAt: null, schedulesPaused: false, ...status },
    {
      openWindow: () => calls.push('open'),
      newSession: () => calls.push('new'),
      setSchedulesPaused: (paused) => calls.push(`pause:${paused}`),
      quit: () => calls.push('quit'),
    },
    t,
    () => '10:00',
  )
}

const byId = (template: ReturnType<typeof build>, id: string) => template.find(item => item.id === id)

describe('tray menu', () => {
  it('offers open window, new session, status, pause schedules and quit', () => {
    const calls: string[] = []
    const template = build({}, calls)
    expect(template.filter(item => item.id).map(item => item.id)).toEqual([
      TRAY_MENU_IDS.openWindow,
      TRAY_MENU_IDS.newSession,
      TRAY_MENU_IDS.runningStatus,
      TRAY_MENU_IDS.scheduleStatus,
      TRAY_MENU_IDS.pauseSchedules,
      TRAY_MENU_IDS.quit,
    ])
    for (const id of [TRAY_MENU_IDS.openWindow, TRAY_MENU_IDS.newSession, TRAY_MENU_IDS.quit]) {
      ;(byId(template, id)!.click as () => void)()
    }
    expect(calls).toEqual(['open', 'new', 'quit'])
    expect(byId(template, TRAY_MENU_IDS.quit)!.label).toBe('menu.quitCraftAgents')
  })

  it('shows idle status when nothing runs or is scheduled', () => {
    const template = build({})
    expect(byId(template, TRAY_MENU_IDS.runningStatus)).toMatchObject({ label: 'tray.noRunningSessions', enabled: false })
    expect(byId(template, TRAY_MENU_IDS.scheduleStatus)!.label).toBe('tray.noScheduledAutomations')
    expect(byId(template, TRAY_MENU_IDS.nextRun)).toBeUndefined()
  })

  it('shows running sessions, scheduled automations and the next run', () => {
    const template = build({ runningSessions: 2, scheduledCount: 3, nextRunAt: Date.now() + 60_000 })
    expect(byId(template, TRAY_MENU_IDS.runningStatus)!.label).toBe('tray.runningSessions(count=2)')
    expect(byId(template, TRAY_MENU_IDS.scheduleStatus)!.label).toBe('tray.scheduledAutomations(count=3)')
    expect(byId(template, TRAY_MENU_IDS.nextRun)!.label).toBe('tray.nextRun(time=10:00)')
  })

  it('shows paused schedules as checked and toggles through the action', () => {
    const calls: string[] = []
    const template = build({ scheduledCount: 3, nextRunAt: Date.now(), schedulesPaused: true }, calls)
    const pause = byId(template, TRAY_MENU_IDS.pauseSchedules)!
    expect(pause).toMatchObject({ type: 'checkbox', checked: true })
    expect(byId(template, TRAY_MENU_IDS.scheduleStatus)!.label).toBe('tray.schedulesPausedStatus')
    expect(byId(template, TRAY_MENU_IDS.nextRun)).toBeUndefined()
    // Electron flips `checked` before calling click.
    ;(pause.click as (item: { checked: boolean }) => void)({ checked: false })
    expect(calls).toEqual(['pause:false'])
  })

  it('formats the next run as a time today and with the weekday otherwise', () => {
    const now = new Date(2026, 10, 9, 9, 0, 0)
    expect(formatNextRunTime(new Date(2026, 10, 9, 14, 5).getTime(), 'en-GB', now)).toBe('14:05')
    expect(formatNextRunTime(new Date(2026, 10, 10, 9, 0).getTime(), 'en-GB', now)).toBe('Tue 09:00')
  })
})

describe('Linux launch at login (XDG autostart)', () => {
  let dir: string | null = null
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = null
  })

  it('uses XDG_CONFIG_HOME, falling back to ~/.config', () => {
    expect(autostartDir({ XDG_CONFIG_HOME: '/x/cfg' }, '/home/u')).toBe(join('/x/cfg', 'autostart'))
    expect(autostartDir({}, '/home/u')).toBe(join('/home/u', '.config', 'autostart'))
    expect(autostartFilePath({}, '/home/u')).toBe(join('/home/u', '.config', 'autostart', 'nexgile-code.desktop'))
  })

  it('quotes Exec arguments per the Desktop Entry spec', () => {
    expect(quoteExecArg('/opt/Nexgile/nexgile')).toBe('/opt/Nexgile/nexgile')
    expect(quoteExecArg('/home/u/My Apps/Nexgile.AppImage')).toBe('"/home/u/My Apps/Nexgile.AppImage"')
    expect(quoteExecArg('a"b$c')).toBe('"a\\"b\\$c"')
  })

  it('builds a desktop entry that starts the app with the login flag', () => {
    const entry = buildAutostartDesktopEntry({ name: 'Nexgile Code', command: ['/opt/Nexgile Code/nexgile', '--launched-at-login'] })
    expect(entry).toContain('[Desktop Entry]\nType=Application\n')
    expect(entry).toContain('Name=Nexgile Code\n')
    expect(entry).toContain('Exec="/opt/Nexgile Code/nexgile" --launched-at-login\n')
    expect(entry).toContain('X-GNOME-Autostart-enabled=true\n')
  })

  it('writes the entry when enabled and removes it when disabled', () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-autostart-'))
    const file = autostartFilePath({ XDG_CONFIG_HOME: dir }, '/unused')
    const entry = { name: 'Nexgile Code', command: ['/usr/bin/nexgile', '--launched-at-login'] }

    expect(isLinuxAutostartEnabled(file)).toBe(false)
    setLinuxAutostart(true, entry, file)
    expect(isLinuxAutostartEnabled(file)).toBe(true)
    expect(readFileSync(file, 'utf-8')).toContain('Exec=/usr/bin/nexgile --launched-at-login')
    setLinuxAutostart(false, entry, file)
    expect(existsSync(file)).toBe(false)
    // Disabling twice is harmless.
    setLinuxAutostart(false, entry, file)
  })
})
