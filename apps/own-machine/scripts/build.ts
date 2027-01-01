/**
 * MCH-9 (#2334): builds `nexgile-machine` as one program for each kind of processor, with the runtime in it, so that nothing but Docker has to be installed beside
 * it. Into `dist/machine/` of the repository: `nexgile-machine-linux-x64`, `nexgile-machine-linux-arm64`, those for Windows and macOS (MCH-11), and
 * `THIRD_PARTY_LICENSES.txt`. `bun scripts/build.ts [linux-x64 …]` builds some of them only. ./release.ts makes and signs what an installation serves from it.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const TARGETS = { 'linux-x64': 'bun-linux-x64-baseline', 'linux-arm64': 'bun-linux-arm64', 'windows-x64': 'bun-windows-x64-baseline', 'macos-arm64': 'bun-darwin-arm64', 'macos-x64': 'bun-darwin-x64-baseline' } as const
export type Target = keyof typeof TARGETS

const HERE = resolve(import.meta.dir, '..')
const ROOT = resolve(HERE, '..', '..')
export const OUT = join(ROOT, 'dist', 'machine')

/**
 * Without the two `--no-compile-autoload` a packed program takes over the `.env` of the folder that it is started in, and runs the code that a `bunfig.toml` there names:
 * as root. `target` null: for this computer. `version`: another one than package.json's, for the tests of an update.
 */
export function compileArgs(target: Target | null, to: string, version?: string): string[] {
  return ['build', '--compile', '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig', '--minify-syntax', ...(version ? ['--define', `NEXGILE_MACHINE_VERSION=${JSON.stringify(version)}`] : []), ...(target ? [`--target=${TARGETS[target]}`] : []), join(HERE, 'src/main.ts'), '--outfile', to]
}

export async function compile(target: Target | null, to: string, version?: string): Promise<void> {
  const made = Bun.spawn([process.execPath, ...compileArgs(target, to, version)], { cwd: HERE, stdout: 'ignore', stderr: 'inherit' })
  if ((await made.exited) !== 0) throw new Error(`the program for ${target ?? 'this computer'} could not be built`)
  // Bun gives a program for Windows its ending; the release calls all of them alike, and platform-api serves it with the ending (`releases.ts`)
  if (!to.endsWith('.exe') && existsSync(`${to}.exe`)) renameSync(`${to}.exe`, to)
  chmodSync(to, 0o755)
}

/** Each licence text of what is in the program, and that of the runtime. */
async function notices(work: string): Promise<void> {
  const made = Bun.spawn([process.execPath, join(ROOT, 'scripts/licenses/collect.ts'), '--entry', 'apps/own-machine', '--check', '--out', work], { cwd: ROOT, stdout: 'ignore', stderr: 'inherit' })
  if ((await made.exited) !== 0) throw new Error('the notices could not be collected')
  const list = join(work, 'THIRD_PARTY_LICENSES.txt')
  const [thick, thin] = ['='.repeat(80), '-'.repeat(80)]
  writeFileSync(list, `${readFileSync(list, 'utf8').trimEnd()}\n\n${thick}\nPackage: bun\nVersion: ${Bun.version}\nLicence: MIT AND LGPL-2.0-or-later\nIncluded as: the runtime in the program (https://github.com/oven-sh/bun/tree/bun-v${Bun.version})\n${thick}\n\nLICENSE.md:\n${thin}\n\n${readFileSync(join(ROOT, 'scripts/licenses/texts/bun-LICENSE.md'), 'utf8')}`)
  renameSync(list, join(OUT, 'THIRD_PARTY_LICENSES.txt'))
}

export async function build(targets: readonly Target[]): Promise<string[]> {
  rmSync(OUT, { recursive: true, force: true })
  const work = join(OUT, 'work')
  mkdirSync(work, { recursive: true })
  await notices(work)
  rmSync(work, { recursive: true })
  const made = targets.map((target) => `nexgile-machine-${target}`)
  for (const [i, target] of targets.entries()) await compile(target, join(OUT, made[i]!))
  cpSync(join(HERE, 'linux', 'nexgile-machine.service'), join(OUT, 'nexgile-machine.service'))
  return [...made, 'nexgile-machine.service', 'THIRD_PARTY_LICENSES.txt']
}

if (import.meta.main) {
  const asked = process.argv.slice(2)
  const unknown = asked.filter((t) => !(t in TARGETS))
  if (unknown.length > 0) {
    console.error(`unknown: ${unknown.join(', ')}. There are ${Object.keys(TARGETS).join(', ')}.`)
    process.exit(2)
  }
  const made = await build(asked.length > 0 ? (asked as Target[]) : (Object.keys(TARGETS) as Target[]))
  console.log(made.map((name) => join(OUT, name)).join('\n'))
}
