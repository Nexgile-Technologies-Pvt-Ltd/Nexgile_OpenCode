/**
 * Diagnostics: where the logs are, "Export logs" (a debug zip), and pushing
 * Output panel lines to the renderer (#87, KR-117 / KR-133).
 *
 * Log locations:
 * - The app's main log (electron-log `main.log` + `main.old.log`), in the
 *   platform log folder (macOS ~/Library/Logs/<app>, Windows %APPDATA%/<app>/logs,
 *   Linux ~/.config/<app>/logs).
 * - `<config>/logs/`: the Output panel channels (output-mcp.log, output-hooks.log),
 *   and auto-update.log (+ their `.1` rotations).
 *
 * The debug zip holds those files (text redacted for credential-looking
 * values), a system-info.json (versions, OS, update state, workspaces and
 * their sources without URLs or credentials) and a README.txt.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs'
import { arch, cpus, freemem, platform, release, totalmem, type as osType } from 'os'
import { dirname, join } from 'path'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { getOutputLogStore, type OutputLogEntry } from '@nexgile/shared/output-logs'
import type { ExportLogsResult, LogsInfo } from '@nexgile/shared/protocol'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { EventSink } from '@nexgile/server-core/transport'

/** `<config>/logs` */
export function getConfigLogsFolder(): string {
  return join(CONFIG_DIR, 'logs')
}

/** Files that look like logs in a folder (one level, no sub-folders). */
export function listLogFiles(folder: string | null | undefined): Array<{ name: string; path: string; bytes: number }> {
  if (!folder || !existsSync(folder)) return []
  const files: Array<{ name: string; path: string; bytes: number }> = []
  for (const name of readdirSync(folder)) {
    if (!/\.(log|jsonl)(\.\d+)?$/.test(name)) continue
    const path = join(folder, name)
    try {
      const stat = statSync(path)
      if (stat.isFile()) files.push({ name, path, bytes: stat.size })
    } catch {
      // Vanished between readdir and stat
    }
  }
  return files.sort((a, b) => a.name.localeCompare(b.name))
}

export function getLogsInfo(mainLogFile: string | undefined): LogsInfo {
  // Flush queued Output panel lines so sizes and the zip are current
  getOutputLogStore().flush()
  const appLogsFolder = mainLogFile ? dirname(mainLogFile) : null
  const logsFolder = getConfigLogsFolder()
  const files = [
    ...listLogFiles(appLogsFolder),
    ...(appLogsFolder !== logsFolder ? listLogFiles(logsFolder) : []),
  ]
  return { appLogsFolder, logsFolder, files }
}

/** A file name for the zip: `nexgile-code-logs-YYYYMMDD-HHMMSS.zip` (local time). */
export function debugZipFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `nexgile-code-logs-${stamp}.zip`
}

/** Biggest log file put in the zip as is; bigger ones keep their last part. */
const MAX_FILE_BYTES_IN_ZIP = 8 * 1024 * 1024

export interface DebugZipInput {
  /** Log files to include, grouped by folder name inside the zip. */
  groups: Array<{ folder: string; files: Array<{ name: string; path: string }> }>
  /** JSON-serializable system information. */
  systemInfo: Record<string, unknown>
}

/** Build the zip in memory. Text is redacted; unreadable files are noted in README.txt. */
export function buildDebugZip(input: DebugZipInput): { data: Uint8Array; files: string[] } {
  const zippable: Zippable = {}
  const files: string[] = []
  const skipped: string[] = []

  for (const group of input.groups) {
    for (const file of group.files) {
      const entryName = `${group.folder}/${file.name}`
      try {
        let text = readFileSync(file.path, 'utf-8')
        if (text.length > MAX_FILE_BYTES_IN_ZIP) {
          text = `[first ${text.length - MAX_FILE_BYTES_IN_ZIP} characters cut]\n` + text.slice(-MAX_FILE_BYTES_IN_ZIP)
        }
        zippable[entryName] = strToU8(redactSecretsInText(text))
        files.push(entryName)
      } catch (error) {
        skipped.push(`${entryName}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  zippable['system-info.json'] = strToU8(JSON.stringify(input.systemInfo, null, 2))
  files.push('system-info.json')

  const readme = [
    'Nexgile Code debug logs',
    '',
    'Created by Help → Export Logs (or Settings → Output → Export logs).',
    'Values that look like API keys, tokens and passwords were replaced with [REDACTED].',
    '',
    'app-logs/      the app\'s main log (main.log, main.old.log)',
    'nexgile-logs/  Output panel channels (output-mcp.log, output-hooks.log) and the auto-update log',
    'system-info.json  app and OS versions, update state, workspaces and their sources (no URLs or credentials), Work items counts',
    ...(skipped.length > 0 ? ['', 'Files that could not be read:', ...skipped.map(s => `  ${s}`)] : []),
    '',
  ].join('\n')
  zippable['README.txt'] = strToU8(readme)
  files.push('README.txt')

  return { data: zipSync(zippable, { level: 6 }), files }
}

export interface SystemInfoInput {
  appVersion: string
  versions: NodeJS.ProcessVersions
  isPackaged: boolean
  isDebugMode: boolean
  locale: string
  updateInfo: unknown
  workspaces: Array<{ id: string; name: string; rootPath: string }>
  loadSources: (rootPath: string) => Array<{ config: Record<string, unknown> }>
  /** HND-03: the Work items' counts (calls that changed items, the outbox's size and sends, runs going); no keys or text. */
  workItems?: { syncCalls: number; outboxSize: number; outboxSends: number; activeRuns: number } | null
}

/** System information for the zip. Sources are listed without URLs, headers or credentials. */
export function buildSystemInfo(input: SystemInfoInput): Record<string, unknown> {
  const workspaces = input.workspaces.map(ws => {
    let sources: unknown[] = []
    try {
      sources = input.loadSources(ws.rootPath).map(({ config }) => {
        const mcp = config.mcp as Record<string, unknown> | undefined
        return {
          slug: config.slug,
          type: config.type,
          ...(mcp ? { transport: mcp.transport, ...(mcp.transport === 'stdio' ? { command: mcp.command } : {}) } : {}),
          enabled: config.enabled,
          connectionStatus: config.connectionStatus,
          ...(typeof config.connectionError === 'string' ? { connectionError: redactSecretsInText(config.connectionError) } : {}),
        }
      })
    } catch (error) {
      sources = [{ error: error instanceof Error ? error.message : String(error) }]
    }
    return { id: ws.id, name: ws.name, sources }
  })

  return {
    createdAt: new Date().toISOString(),
    app: {
      version: input.appVersion,
      packaged: input.isPackaged,
      debugMode: input.isDebugMode,
      locale: input.locale,
      electron: input.versions.electron,
      chrome: input.versions.chrome,
      node: input.versions.node,
    },
    os: {
      platform: platform(),
      type: osType(),
      release: release(),
      arch: arch(),
      cpus: cpus().length,
      totalMemoryMb: Math.round(totalmem() / 1024 / 1024),
      freeMemoryMb: Math.round(freemem() / 1024 / 1024),
    },
    update: input.updateInfo,
    workspaces,
    ...(input.workItems ? { workItems: input.workItems } : {}),
  }
}

/** Write the zip to `targetDir` (created if missing). */
/**
 * Where "Export logs" saves the zip: the Downloads folder. On Linux without an
 * XDG Downloads entry Electron reports the home folder itself; use
 * `<home>/Downloads` then so the zip doesn't land loose in home.
 */
export function resolveExportFolder(downloadsPath: string, homePath: string): string {
  const norm = (p: string) => p.replace(/[\\/]+$/, '')
  if (!downloadsPath || norm(downloadsPath) === norm(homePath)) return join(homePath, 'Downloads')
  return downloadsPath
}

export function writeDebugZip(targetDir: string, input: DebugZipInput, now: Date = new Date()): ExportLogsResult {
  mkdirSync(targetDir, { recursive: true })
  const { data, files } = buildDebugZip(input)
  const path = join(targetDir, debugZipFileName(now))
  writeFileSync(path, data)
  return { path, bytes: data.byteLength, files }
}

/** The groups of log files for the zip (main log folder + `<config>/logs`). */
export function collectLogGroups(mainLogFile: string | undefined): DebugZipInput['groups'] {
  const info = getLogsInfo(mainLogFile)
  const groups: DebugZipInput['groups'] = []
  if (info.appLogsFolder) {
    const appFiles = listLogFiles(info.appLogsFolder)
    if (appFiles.length > 0) groups.push({ folder: 'app-logs', files: appFiles })
  }
  if (info.appLogsFolder !== info.logsFolder) {
    const configFiles = listLogFiles(info.logsFolder)
    if (configFiles.length > 0) groups.push({ folder: 'nexgile-logs', files: configFiles })
  }
  return groups
}

// ============================================================================
// Output panel → renderer
// ============================================================================

const BROADCAST_INTERVAL_MS = 250

/**
 * Push new Output panel lines to every window, batched every 250 ms so a
 * chatty server does not send one event per line. Returns an unsubscribe.
 */
export function startOutputLogBroadcast(sink: EventSink): () => void {
  let pending: OutputLogEntry[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const send = () => {
    timer = null
    if (pending.length === 0) return
    const batch = pending
    pending = []
    try {
      sink(RPC_CHANNELS.output.APPENDED, { to: 'all' }, batch)
    } catch {
      // A window going away must not break logging
    }
  }
  const unsubscribe = getOutputLogStore().subscribe(entry => {
    pending.push(entry)
    if (pending.length > 1000) pending = pending.slice(-1000)
    if (!timer) timer = setTimeout(send, BROADCAST_INTERVAL_MS)
  })
  return () => {
    unsubscribe()
    if (timer) clearTimeout(timer)
    timer = null
    pending = []
  }
}
