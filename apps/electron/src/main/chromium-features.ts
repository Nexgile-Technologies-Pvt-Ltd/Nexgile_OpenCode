/**
 * Chromium features the app sets at startup, before `ready` (Electron reads `--enable-features`
 * once the main script has run, so `app.commandLine` must have them by then).
 *
 * **Subframe processes are not kept for reuse (#555).** On macOS and Windows Chromium keeps a
 * subframe's renderer process alive after the subframe's last frame is removed (10 s in
 * Chromium 156), and hands that process to the next frame of the same site. Artifact and app
 * frames are sandboxed `srcdoc` frames of the app window, so they are all one site: after a person
 * left an app that never stops looping, the next app's frame was given the looping process, never
 * loaded, and stayed blank until Chromium ended that process more than 20 s later. Linux Chromium
 * never keeps these processes (the process ends with its last frame, a hung one too), and there
 * the next app opened at once. A delay of 0 makes macOS and Windows do as Linux does. The cost is
 * the reuse Chromium hoped for: a removed subframe's site starts a new process next time, as on
 * Linux.
 *
 * An entry is left out when the command line already names its feature, in `--enable-features`
 * or `--disable-features`, so a person's own setting wins.
 */
import type { CommandLine } from 'electron'

/** `--enable-features` entries the app adds. */
export const APP_CHROMIUM_FEATURES: readonly string[] = [
  // content/public/common/content_features.cc: kSubframeProcessShutdownDelay, "delay_seconds"
  'SubframeProcessShutdownDelay:delay_seconds/0',
]

/** The feature an entry names: `*Name<Study.Group:param/value` is `Name`. */
export function featureNameOf(entry: string): string {
  return entry.trim().replace(/^\*/, '').split(/[<.:]/, 1)[0]!.trim()
}

function entriesOf(list: string): string[] {
  return list.split(',').map(entry => entry.trim()).filter(Boolean)
}

/** The `--enable-features` value with each of `entries` whose feature neither list names yet. */
export function withAppFeatures(enabled: string, disabled: string, entries: readonly string[] = APP_CHROMIUM_FEATURES): string {
  const named = new Set([...entriesOf(enabled), ...entriesOf(disabled)].map(featureNameOf))
  const added = entries.filter(entry => !named.has(featureNameOf(entry)))
  return [...entriesOf(enabled), ...added].join(',')
}

/** Adds the app's features to `--enable-features`; returns the value Chromium will read. */
export function applyAppChromiumFeatures(commandLine: Pick<CommandLine, 'getSwitchValue' | 'appendSwitch'>): string {
  const enabled = commandLine.getSwitchValue('enable-features')
  const next = withAppFeatures(enabled, commandLine.getSwitchValue('disable-features'))
  if (next !== enabled) commandLine.appendSwitch('enable-features', next)
  return next
}
