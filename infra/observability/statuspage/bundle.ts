/**
 * The status page updater as Synthetic Monitoring runs it: updater.js with plan.js and components.js in one ES module
 * (a scripted check is one file), k6's own modules left as imports, and the page's settings written in. The same
 * settings give the same bytes from any working directory, so `apply.ts synthetics` sees an unchanged check as
 * unchanged.
 */
import { join } from 'node:path'
import type { SyntheticCheck } from '../synthetics/checks.ts'

export const STATUSPAGE_DIR = import.meta.dir
/** Statuspage's API (developer.statuspage.io). */
export const STATUSPAGE_API = 'https://api.statuspage.io/v1'

export interface UpdaterSettings {
  /** The Statuspage API, `https://api.statuspage.io/v1` (a local stand-in in the checks). */
  api: string
  /** The page's id (Statuspage > API info). */
  pageId: string
  /** Alertmanager's v2 alerts list: production's stack `<NEXGILE_OBS_ALERTMANAGER_URL>/alertmanager/api/v2/alerts`. */
  alertsUrl: string
  /** Its basic-auth user, the stack's instance id; empty for none (the local stand-in). */
  alertsUser: string
}

/** https, or http on this machine only (the local stand-ins): a token never leaves in the clear. */
const isUrl = (value: string) => /^(https:\/\/[a-z0-9.-]+|http:\/\/(127\.0\.0\.1|localhost))(:\d{1,5})?(\/[\w./-]*)?$/i.test(value)

/**
 * Refuses settings that are not what their names say (each is written into the script as it is). `local`: the
 * stand-in Alertmanager has no user.
 */
export function checkSettings(s: UpdaterSettings, options: { local?: boolean } = {}): void {
  if (!isUrl(s.api)) throw new Error(`the Statuspage API ${JSON.stringify(s.api)} is not an https URL`)
  if (!/^[a-z0-9]{4,40}$/i.test(s.pageId)) throw new Error('the Statuspage page id is not one (letters and digits)')
  if (!isUrl(s.alertsUrl) || !s.alertsUrl.endsWith('/api/v2/alerts')) throw new Error(`the Alertmanager URL ${JSON.stringify(s.alertsUrl)} is not an https URL of /api/v2/alerts`)
  if (!/^[\w.-]{0,64}$/.test(s.alertsUser)) throw new Error('the Alertmanager user is not an instance id')
  if (options.local !== true && !s.alertsUser) throw new Error("the Alertmanager user (the stack's instance id) is required")
}

/** The bundled script. */
export async function bundleUpdater(settings: UpdaterSettings, options: { local?: boolean } = {}): Promise<string> {
  checkSettings(settings, options)
  const result = await Bun.build({
    entrypoints: [join(STATUSPAGE_DIR, 'updater.js')],
    root: STATUSPAGE_DIR,
    external: ['k6', 'k6/*'],
    format: 'esm',
    target: 'browser',
    minify: false,
    define: { __NEXGILE_STATUSPAGE__: JSON.stringify({ api: settings.api, pageId: settings.pageId, alertsUrl: settings.alertsUrl, alertsUser: settings.alertsUser }) },
  })
  if (!result.success || result.outputs.length !== 1) throw new Error(`bundling updater.js failed: ${result.logs.map((l) => l.message).join('; ')}`)
  return withoutModuleMarkers(await result.outputs[0]!.text())
}

/**
 * Bun marks where each module starts with its path from the working directory: left out, so the bytes do not depend
 * on where apply.ts runs. On Windows, from another drive, that path names the drive (`../../D:/a/…`), and the folders
 * on the way may have spaces in their names (`C:/Users/First Last/…`, DSK-06 step 6). A comment of the code itself
 * that names a file without a folder (`// see plan.js`) stays.
 */
export function withoutModuleMarkers(text: string): string {
  return text.replace(/^\/\/ (?:[^\n]*\/)?[\w.-]+\.js\n/gm, '')
}

/** The job of the updater's check (not a customer check: its failures open a ticket, StatusPageUpdaterFailing). */
export const UPDATER_JOB = 'nexgile-statuspage'

/** The updater as production's check: the bundle as its script, every 60 s, its target the page. */
export function updaterCheck(source: string, settings: UpdaterSettings): SyntheticCheck {
  return { job: UPDATER_JOB, script: 'statuspage/updater.js', kind: 'scripted', path: '', frequencyMs: 60_000, timeoutMs: 30_000, source, target: `${settings.api}/pages/${settings.pageId}` }
}
