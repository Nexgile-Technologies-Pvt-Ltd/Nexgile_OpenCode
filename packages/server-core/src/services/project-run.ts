/**
 * **Run** and **Run setup** on a project's page (PRJ-07).
 *
 * The command runs in the project's folder through the desktop app's dev-server host
 * (`packages/shared/src/dev-servers`, a named terminal per command), with the project's
 * variables, secrets and PORT (the base port). The page reads the state back: running
 * or not, the last lines of output, and the app's address read from that output.
 *
 * Runs are kept under a terminal owner of their own, `project-<projectId>`, so they
 * never mix with a session's dev servers and outlive the page that started them.
 */

import { existsSync, statSync } from 'node:fs'
import type { DevServerHost, DevServerInfo } from '@nexgile/shared/dev-servers'
import type { ProjectConfig, ProjectRunKind, ProjectRunStatus } from '@nexgile/shared/projects/types'
import { findServerAddress } from '@nexgile/shared/projects/environment'
import { expandPath } from '@nexgile/shared/utils'
import { portAnswers } from '../threads/apps'

/** Lines of output the page shows */
const OUTPUT_LINES = 40
/** Lines searched for the address (a busy server pushes its banner up fast) */
const ADDRESS_SEARCH_LINES = 2_000

export function projectRunOwner(projectId: string): string {
  return `project-${projectId}`
}

/** The command a kind runs, or a readable error. */
export function projectRunCommand(config: Pick<ProjectConfig, 'environment'>, kind: ProjectRunKind): string {
  const command = kind === 'setup' ? config.environment?.setupCommand : config.environment?.runCommand
  if (!command?.trim()) {
    throw new Error(kind === 'setup' ? 'Add a setup command in Settings → Environment first' : 'Add a run command in Settings → Environment first')
  }
  return command.trim()
}

/** The project's folder (absolute), or a readable error. */
export function projectRunFolder(config: Pick<ProjectConfig, 'workingDirectory'>): string {
  const folder = config.workingDirectory?.trim() ? expandPath(config.workingDirectory.trim()) : ''
  if (!folder) throw new Error("Set the project's folder in Settings first")
  let ok = false
  try {
    ok = existsSync(folder) && statSync(folder).isDirectory()
  } catch {
    ok = false
  }
  if (!ok) throw new Error(`The project's folder ${folder} does not exist`)
  return folder
}

/** Which kind each started terminal is (the host knows commands, not kinds). */
const kinds = new Map<string, ProjectRunKind>()

function kindOf(config: Pick<ProjectConfig, 'environment'>, server: DevServerInfo): ProjectRunKind {
  const known = kinds.get(server.id)
  if (known) return known
  return config.environment?.setupCommand?.trim() === server.command.trim() ? 'setup' : 'run'
}

async function statusOf(
  host: DevServerHost,
  owner: string,
  config: Pick<ProjectConfig, 'environment'>,
  server: DevServerInfo,
): Promise<ProjectRunStatus> {
  const full = await host.output(owner, server.id, { maxLines: ADDRESS_SEARCH_LINES })
  const latest = full?.server ?? server
  const lines = (full?.text ?? '').split('\n')
  const output = lines.slice(-OUTPUT_LINES).join('\n').trimEnd()
  const kind = kindOf(config, latest)
  const found = full ? findServerAddress(full.text) : null
  const port = config.environment?.basePort
  const expected = !found && latest.running && kind === 'run' ? port : undefined
  const answers = expected ? await (host.answers ? host.answers(expected) : portAnswers(expected)) : false
  const address = found ?? (answers ? `http://localhost:${expected}` : undefined)
  return {
    kind,
    command: latest.command,
    cwd: latest.cwd,
    running: latest.running,
    exitCode: latest.exitCode,
    startedAt: latest.startedAt,
    ...(address ? { address } : {}),
    ...(expected && !answers ? { silentPort: expected } : {}),
    output,
  }
}

/** Start the run (or setup) command; a command that already runs is reused. */
export async function startProjectRun(
  host: DevServerHost,
  config: Pick<ProjectConfig, 'id' | 'workingDirectory' | 'environment'>,
  kind: ProjectRunKind,
  env: Record<string, string>,
): Promise<ProjectRunStatus> {
  const command = projectRunCommand(config, kind)
  const cwd = projectRunFolder(config)
  const owner = projectRunOwner(config.id)
  const result = await host.start(owner, { command, cwd, env })
  kinds.set(result.server.id, kind)
  return statusOf(host, owner, config, result.server)
}

/**
 * The project's runs, newest first: what is running, else what ran last. Empty when
 * nothing was started since the app opened.
 */
export async function getProjectRunStatus(
  host: DevServerHost,
  config: Pick<ProjectConfig, 'id' | 'environment'>,
): Promise<ProjectRunStatus[]> {
  const owner = projectRunOwner(config.id)
  const servers = (await host.list(owner)).sort((a, b) => b.startedAt - a.startedAt)
  return Promise.all(servers.map(server => statusOf(host, owner, config, server)))
}

/** Stop every running command of the project (or only one kind). Returns how many stopped. */
export async function stopProjectRun(
  host: DevServerHost,
  config: Pick<ProjectConfig, 'id' | 'environment'>,
  kind?: ProjectRunKind,
): Promise<number> {
  const owner = projectRunOwner(config.id)
  let stopped = 0
  for (const server of await host.list(owner)) {
    if (!server.running || (kind && kindOf(config, server) !== kind)) continue
    if (await host.stop(owner, server.id)) stopped++
  }
  return stopped
}
