/**
 * MCH-11 (#2336): a machine with Windows or macOS has no container for a workspace: its runner is a program that an account of its own on the machine runs, and its disk is a
 * folder. docs/cloud/own-machines-windows-macos.md is the guide for administrators.
 *
 *     run ── work ── the line to Nexgile, a door for each workspace (./doors.ts)
 *              └──── keep, one for each workspace, which goes on without `work` (./keeper.ts)
 *                      ├─ the gateway of its network (the runner's own program `egress-gateway.ts`)
 *                      └─ the runner, as the agent's account (./account.ts)
 */
import { join } from 'node:path'
import type { MachineSystem } from '@nexgile/platform-client/schemas/workspaces'
import { runnerNameOf, workspaceNameOf } from './names.ts'

export type NativeSystem = Exclude<MachineSystem, 'linux'>

export const systemHere = (platform: NodeJS.Platform = process.platform): MachineSystem => (platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : 'linux')

/** Where this program keeps its settings and everything else, on each system. */
export const PLACES: Record<MachineSystem, { settings: string; folder: string }> = {
  linux: { settings: '/etc/nexgile-machine/settings.json', folder: '/var/lib/nexgile-machine' },
  // short: a workspace is below it, and Windows has programs that take 260 letters in all
  windows: { settings: 'C:\\ProgramData\\Nexgile\\settings.json', folder: 'C:\\ProgramData\\Nexgile\\machine' },
  macos: { settings: '/etc/nexgile-machine/settings.json', folder: '/opt/nexgile-machine' },
}

/** The folders below that of the program. */
export const foldersIn = (folder: string) => ({
  /** The disks, one for each workspace, which belong to the agent's account. */
  disk: (workspaceId: string) => join(folder, 'w', workspaceNameOf(workspaceId)),
  disks: join(folder, 'w'),
  /** Which workspace each disk is of: beside them, where no agent changes it. */
  owners: join(folder, 'owners'),
  /** What a keeper reads and writes, for root alone. */
  runner: (runnerInstanceId: string) => join(folder, 'runners', runnerNameOf(runnerInstanceId)),
  runners: join(folder, 'runners'),
  /** The programs of the runner, by version. */
  packages: join(folder, 'packages'),
  /** What a runner gets for one start (its token, its certificate), which the agent's account may read until the runner has it. */
  given: (runnerInstanceId: string) => join(folder, 'given', runnerNameOf(runnerInstanceId)),
  givens: join(folder, 'given'),
  snapshots: join(folder, 'snapshots'),
  /** What is being taken away: out of everybody's reach first. */
  gone: join(folder, 'gone'),
})
