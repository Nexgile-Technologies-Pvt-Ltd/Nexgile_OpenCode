/**
 * MCH-11 (#2336): the program as a service of macOS (a LaunchDaemon) and of Windows (a service that ../../windows/host.cs speaks for), which begins with the machine
 * and is started again when it ends. The workspaces go on without it.
 */
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, win32 } from 'node:path'
import daemon from '../../macos/com.nexgileaidynamics.machine.plist' with { type: 'text' }
import { Problem } from '../settings.ts'
import { run } from './account.ts'
import type { NativeSystem } from './system.ts'
import { windowsHost } from './windows-host.ts'

export const LABEL = 'com.nexgileaidynamics.machine'
const SERVICE = 'NexgileMachine'
export const INSTALLED: Record<NativeSystem, { program: string; service: string | null }> = {
  macos: { program: '/usr/local/bin/nexgile-machine', service: `/Library/LaunchDaemons/${LABEL}.plist` },
  windows: { program: 'C:\\Program Files\\Nexgile\\nexgile-machine.exe', service: null },
}

async function must(argv: string[], what: string): Promise<void> {
  const r = await run(argv)
  if (r.code !== 0) throw new Problem(`${what}: ${(r.err || r.out).split('\n').filter(Boolean).at(-1)?.slice(0, 300) ?? `exit ${r.code}`}`)
}
const sc = (...args: string[]) => [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\sc.exe`, ...args]

function putProgram(own: string, to: string): void {
  if (own.toLowerCase() === to.toLowerCase()) return
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(own, `${to}.new`)
  // Windows lets the file of a program that runs be renamed, and not replaced
  if (existsSync(to)) {
    rmSync(`${to}.old`, { force: true })
    renameSync(to, `${to}.old`)
  }
  renameSync(`${to}.new`, to)
}

/** `own`: the file of this program, as it was downloaded. */
export async function installService(system: NativeSystem, own: string, folder: string): Promise<void> {
  const { program, service } = INSTALLED[system]
  if (system === 'macos') {
    await run(['/bin/launchctl', 'bootout', `system/${LABEL}`])
    putProgram(own, program)
    if (!existsSync(service!)) writeFileSync(service!, daemon, { mode: 0o644 })
    await must(['/bin/launchctl', 'bootstrap', 'system', service!], 'The service could not be started')
    return
  }
  await stopService(system)
  putProgram(own, program)
  const host = await windowsHost(folder)
  const command = `"${host.program}" service "${program}" run`
  const isThere = (await run(sc('query', SERVICE))).code === 0
  // `sc` takes the name and the value as two words
  await must(isThere ? sc('config', SERVICE, 'binPath=', command, 'start=', 'delayed-auto') : sc('create', SERVICE, 'binPath=', command, 'start=', 'delayed-auto', 'DisplayName=', 'Nexgile Machine'), 'The service could not be made')
  await must(sc('description', SERVICE, 'Runs workspaces of Nexgile on this machine, and only calls out.'), 'The service could not be made')
  await must(sc('failure', SERVICE, 'reset=', '3600', 'actions=', 'restart/5000/restart/5000/restart/60000'), 'The service could not be made')
  await must(sc('failureflag', SERVICE, '1'), 'The service could not be made')
  await must(sc('start', SERVICE), 'The service could not be started')
}

export async function stopService(system: NativeSystem): Promise<void> {
  if (system === 'macos') return void (await run(['/bin/launchctl', 'bootout', `system/${LABEL}`]))
  if ((await run(sc('query', SERVICE))).code !== 0) return
  await run(sc('stop', SERVICE))
  for (const until = performance.now() + 70_000; performance.now() < until; await Bun.sleep(300)) if (/STATE\s*:\s*1\b/.test((await run(sc('query', SERVICE))).out)) return
  throw new Problem('The service did not stop within a minute.')
}

/** Everything but the program itself, which may be the one that runs here. */
export async function removeService(system: NativeSystem): Promise<void> {
  await stopService(system)
  if (system === 'macos') rmSync(INSTALLED.macos.service!, { force: true })
  else await run(sc('delete', SERVICE))
}

/** What the service wrote: on Windows beside the program that speaks for it. */
export const logOf = (system: NativeSystem, folder: string): string => (system === 'macos' ? '/Library/Logs/nexgile-machine.log' : win32.join(folder, 'host', 'machine.log'))
