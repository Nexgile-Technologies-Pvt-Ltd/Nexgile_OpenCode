/** MCH-11 (#2336): what a machine without containers has: its processors, its memory, its disk, the tools that only its system has, and what macOS still asks a person for. */
import { cpus, freemem, release, totalmem, version } from 'node:os'
import type { MachineConsent, MachineFacts, MachineLoad } from '@nexgile/platform-client/schemas/own-machines'
import { diskOf, percent } from '../facts.ts'
import { Problem, type Settings } from '../settings.ts'
import { run, startedAs, type Account, type Run } from './account.ts'
import type { RunnerPackage } from './packages.ts'
import type { NativeSystem } from './system.ts'

export async function systemVersion(system: NativeSystem | null, ran: Run = run): Promise<string> {
  if (system === 'macos') return `macOS ${(await ran(['/usr/bin/sw_vers', '-productVersion'])).out}`.slice(0, 100)
  // "Windows 11 Pro 10.0.26100"
  return `${version()} ${release()}`.slice(0, 100)
}

export function architectureHere(): 'x64' | 'arm64' {
  if (process.arch !== 'x64' && process.arch !== 'arm64') throw new Problem(`This machine has a processor of the kind ${process.arch}. x86-64 or ARM64 is needed.`)
  return process.arch
}

export function factsOf(folder: string, architecture: 'x64' | 'arm64', { processors, memoryGiB }: Settings['limits'], more: Pick<MachineFacts, 'tools' | 'missingConsents'>): MachineFacts {
  const memoryMiB = Math.floor(totalmem() / 1024 ** 2)
  return { architecture, processors: Math.min(cpus().length, processors ?? Infinity), memoryMiB: Math.min(memoryMiB, memoryGiB ? memoryGiB * 1_024 : Infinity), diskGiB: diskOf([folder]).totalGiB, graphicsCards: [], ...more }
}

/** The tools that somebody chooses such a machine for. */
export async function toolsOf(system: NativeSystem | null, ran: Run = run): Promise<string[]> {
  const said = async (argv: string[]): Promise<string> => {
    const r = await ran(argv, { timeoutMs: 20_000 }).catch(() => null)
    return r?.code === 0 ? r.out : ''
  }
  const found: string[] = []
  if (system === 'macos') {
    const xcode = /^Xcode (\S+)/.exec(await said(['/usr/bin/xcodebuild', '-version']))?.[1]
    if (xcode) found.push(`Xcode ${xcode}`)
    else if (await said(['/usr/bin/xcode-select', '-p'])) found.push('Xcode Command Line Tools')
  }
  if (system === 'windows') {
    const where = `${process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'}\\Microsoft Visual Studio\\Installer\\vswhere.exe`
    for (const line of (await said([where, '-products', '*', '-property', 'displayName'])).split(/\r?\n/)) if (line.trim()) found.push(line.trim())
  }
  const dotnet = /^\d+\.\d+/.exec(await said([system === 'windows' ? 'dotnet.exe' : 'dotnet', '--version']))?.[0]
  if (dotnet) found.push(`.NET SDK ${dotnet}`)
  return [...new Set(found.map((name) => name.slice(0, 60)))].slice(0, 20)
}

/** Asks macOS in the name of the program that works for the agent: a person gives the consent to that one (System Settings, Privacy & Security). */
const ASK_CONSENTS = `import{dlopen}from"bun:ffi";const f="/System/Library/Frameworks/";const s=dlopen(f+"CoreGraphics.framework/CoreGraphics",{CGPreflightScreenCaptureAccess:{returns:"bool"}}).symbols.CGPreflightScreenCaptureAccess();const c=dlopen(f+"ApplicationServices.framework/ApplicationServices",{AXIsProcessTrusted:{returns:"bool"}}).symbols.AXIsProcessTrusted();console.log(JSON.stringify({screen:s,control:c}))`

/** What a person at the machine still has to allow before a workspace can show its screen; null: nothing is asked for on this system. */
export async function missingConsents(system: NativeSystem | null, account: Account, runner: RunnerPackage | null): Promise<MachineConsent[] | null> {
  if (system !== 'macos') return null
  const all: MachineConsent[] = ['screen', 'control']
  if (!runner || !(await account.isSignedIn())) return all
  const { argv, env, cwd, uid, gid } = startedAs(account.facts(), { argv: [runner.bun, '--no-env-file', '-e', ASK_CONSENTS], env: { PATH: '/usr/bin:/bin' }, cwd: '/' }, true)
  try {
    const child = Bun.spawn(argv, { env, cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 20_000, ...(uid !== undefined && { uid, gid }) })
    const has = JSON.parse(await new Response(child.stdout).text()) as Record<MachineConsent, boolean>
    return all.filter((one) => !has[one])
  } catch {
    return all
  }
}

const times = (): { busy: number; all: number } =>
  cpus().reduce((sum, { times: t }) => {
    const all = t.user + t.nice + t.sys + t.idle + t.irq
    return { busy: sum.busy + all - t.idle, all: sum.all + all }
  }, { busy: 0, all: 0 })

/** What macOS would give a program at once: it calls hardly any memory free, as it keeps files in what nobody uses. From `vm_stat`. */
export function availableOnMac(text: string): number | null {
  const size = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  const pages = ['free', 'inactive', 'speculative', 'purgeable'].map((kind) => Number(new RegExp(`^Pages ${kind}:\\s+(\\d+)\\.`, 'm').exec(text)?.[1] ?? NaN))
  return size > 0 && !pages.some(Number.isNaN) ? pages.reduce((sum, n) => sum + n, 0) * size : null
}

function availableMemory(): number {
  if (process.platform !== 'darwin') return freemem()
  const said = Bun.spawnSync(['/usr/bin/vm_stat'], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 5_000 })
  return availableOnMac(said.stdout.toString()) ?? freemem()
}

export class NativeLoad {
  private before = times()
  constructor(private readonly folder: string) {}
  now(): MachineLoad {
    const now = times()
    const all = now.all - this.before.all
    const processors = all > 0 ? ((now.busy - this.before.busy) / all) * 100 : 0
    this.before = now
    const disk = diskOf([this.folder])
    return { processors: percent(processors), memory: percent(((totalmem() - availableMemory()) / totalmem()) * 100), disk: percent(disk.used), diskFreeGiB: disk.freeGiB }
  }
}
