/**
 * Whether the number of a program that a file names belongs to another program by now. After a restart of the machine it mostly
 * does, and whoever stops "the service that was left behind" stops a stranger (once `cloud:dev` itself).
 */
import { spawnSync } from 'node:child_process'

/** When the program with this number began; null when nobody has it, or the system does not say. */
export function beganAt(pid: number): number | null {
  const [command, ...args] = process.platform === 'win32'
    ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('s') + 'Z'`]
    : ['ps', '-o', 'lstart=', '-p', String(pid)]
  const { status, stdout } = spawnSync(command!, args, { encoding: 'utf8', timeout: 10_000, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } })
  const at = status === 0 ? Date.parse(stdout.trim()) : Number.NaN
  return Number.isNaN(at) ? null : at
}

/** `writtenAt`: when the file was written, the program ran already. One that began later has only got its number. */
export function isRecycled(pid: number, writtenAt: number): boolean {
  const at = beganAt(pid)
  // the system works the time out from the start of the machine: a clock that was set in between is a little beside it
  return at !== null && at > writtenAt + 60_000
}
