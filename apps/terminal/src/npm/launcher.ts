/**
 * `nexgile` as npm installs it. The package holds no program, because one is larger than npm takes: its first start fetches the version of the package
 * with the usual install script, held against the checksum that stands in the package, into the usual place (update/place.ts). After that it only
 * starts what `current` leads to. So `npm install -g`, `npx` and `nexgile update` all work with the same files.
 *
 * It runs on Node 18 or later. scripts/package-managers.ts makes one file of it.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { compareVersions } from '@nexgile/shared/version/manifest'

/** `files.json` of the package */
export interface PackageFiles { version: string; sha256: Record<string, string> }

const isWindows = process.platform === 'win32'

function read(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** As scripts/install-terminal.sh and .ps1 choose it */
function rootHere(env: NodeJS.ProcessEnv): string {
  if (env.NEXGILE_INSTALL_DIR) return env.NEXGILE_INSTALL_DIR
  return isWindows ? join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Programs', 'nexgile') : join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'nexgile')
}

/** The program to start, or null when there is none and none could be fetched. */
export function programFor(folder: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const { version, sha256 } = JSON.parse(readFileSync(join(folder, 'files.json'), 'utf8')) as PackageFiles
  const root = rootHere(env)
  const program = join(root, 'current', 'bin', isWindows ? 'nexgile.exe' : 'nexgile')
  // The version that this package brought last: who went back to an older one with `nexgile update` stays there until npm has a newer package
  const mark = join(root, 'npm-package')
  const has = existsSync(program)
  if (has && read(mark) === version) return program
  const used = (JSON.parse(read(join(root, 'current', 'lib', 'version.json')) ?? '{}') as { version?: string }).version
  if (!has || !used || compareVersions(used, version) < 0) {
    const system = `${process.platform}-${process.arch}`
    const sum = sha256[system]
    if (!sum) {
      process.stderr.write(`There is no nexgile for ${system}.\n`)
      return null
    }
    const own = { ...env, NEXGILE_VERSION: version, NEXGILE_SHA256: sum, NEXGILE_INSTALL_DIR: root, NEXGILE_NO_PATH: '1' }
    // What it says goes to the errors, so that the output of `nexgile -p` stays clean
    const done = isWindows
      ? spawnSync(programOnPath('powershell'), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(folder, 'install-terminal.ps1')], { env: own, stdio: ['ignore', 2, 2] })
      : spawnSync('sh', [join(folder, 'install-terminal.sh')], { env: own, stdio: ['ignore', 2, 2] })
    if (done.status !== 0) {
      if (!has) return null
      process.stderr.write(`nexgile ${version} could not be installed now, so this is still ${used ?? 'the one before'}.\n`)
      return program
    }
  }
  mkdirSync(root, { recursive: true })
  writeFileSync(mark, version)
  return program
}

export function start(program: string, args: string[]): void {
  // Ctrl+C reaches the program by itself, from the terminal; these two come to this process alone. It listens before the program
  // starts: a signal in between would end this process only, and leave the program behind.
  const passOn = (signal: NodeJS.Signals) => { child.kill(signal) }
  const wait = () => {}
  process.on('SIGINT', wait).on('SIGTERM', passOn).on('SIGHUP', passOn)
  const child = spawn(program, args, { stdio: 'inherit' })
  child.on('error', (error) => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
  child.on('exit', (code, signal) => {
    process.off('SIGINT', wait).off('SIGTERM', passOn).off('SIGHUP', passOn)
    if (signal) process.kill(process.pid, signal)
    else process.exitCode = code ?? 1
  })
}

export function main(folder = join(dirname(fileURLToPath(import.meta.url)), '..')): void {
  const program = programFor(folder)
  if (program) start(program, process.argv.slice(2))
  else process.exitCode = 1
}
