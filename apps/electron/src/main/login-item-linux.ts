/**
 * Launch at login on Linux, through an XDG autostart entry
 * (`$XDG_CONFIG_HOME/autostart/<name>.desktop`, default `~/.config/autostart`).
 *
 * Electron's `app.setLoginItemSettings` only works on macOS and Windows, so on
 * Linux the app writes the desktop entry itself. Kept free of Electron imports
 * so it can be unit tested.
 */

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** File name of the autostart entry. */
export const AUTOSTART_DESKTOP_FILE = 'nexgile-code.desktop'

/** `$XDG_CONFIG_HOME/autostart`, or `~/.config/autostart` when it is unset. */
export function autostartDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const configHome = env.XDG_CONFIG_HOME?.trim() || join(home, '.config')
  return join(configHome, 'autostart')
}

export function autostartFilePath(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  return join(autostartDir(env, home), AUTOSTART_DESKTOP_FILE)
}

/**
 * Quote one Exec argument per the Desktop Entry spec: arguments with reserved
 * characters go in double quotes, with `"`, `` ` ``, `$` and `\` escaped.
 */
export function quoteExecArg(arg: string): string {
  if (arg !== '' && !/[\s"'`$\\<>~|&;*?#()]/.test(arg)) return arg
  return `"${arg.replace(/(["`$\\])/g, '\\$1')}"`
}

export interface AutostartEntryOptions {
  /** Display name of the app. */
  name: string
  /** Program and arguments that start the app at login. */
  command: string[]
  comment?: string
}

/** Contents of the autostart `.desktop` file. */
export function buildAutostartDesktopEntry({ name, command, comment }: AutostartEntryOptions): string {
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    `Name=${name}`,
    ...(comment ? [`Comment=${comment}`] : []),
    `Exec=${command.map(quoteExecArg).join(' ')}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
  ]
  return `${lines.join('\n')}\n`
}

export function isLinuxAutostartEnabled(filePath: string = autostartFilePath()): boolean {
  return existsSync(filePath)
}

/** Write (enabled) or remove (disabled) the autostart entry. */
export function setLinuxAutostart(enabled: boolean, entry: AutostartEntryOptions, filePath: string = autostartFilePath()): void {
  if (enabled) {
    mkdirSync(join(filePath, '..'), { recursive: true })
    writeFileSync(filePath, buildAutostartDesktopEntry(entry), 'utf-8')
  } else {
    rmSync(filePath, { force: true })
  }
}
