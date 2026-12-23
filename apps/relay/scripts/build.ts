/**
 * SRC-10 (#913): builds the relay as one program for each system it runs on, with the runtime in it, so that nothing has to be
 * installed beside it. Into `dist/relay/` of the repository:
 *
 *     nexgile-relay-linux-x64, nexgile-relay-linux-arm64, nexgile-relay-windows-x64.zip, nexgile-relay.service,
 *     THIRD_PARTY_LICENSES.txt, SHA256SUMS
 *
 * The one for Windows comes with the scripts that make it a service (../windows). Each archive and program has the notices of
 * what is in it (scripts/licenses). `bun scripts/build.ts [linux-x64 …]` builds some of them only.
 */
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { zipSync } from 'fflate'

export const TARGETS = { 'linux-x64': 'bun-linux-x64-baseline', 'linux-arm64': 'bun-linux-arm64', 'windows-x64': 'bun-windows-x64-baseline' } as const
export type Target = keyof typeof TARGETS

const HERE = resolve(import.meta.dir, '..')
const ROOT = resolve(HERE, '..', '..')
export const OUT = join(ROOT, 'dist', 'relay')

/** Beside the program for Windows. */
const WINDOWS_FILES = ['install-service.ps1', 'uninstall-service.ps1', 'Service.cs'] as const

/**
 * Without the two `--no-compile-autoload` a packed program takes over the `.env` of the folder that it is started in, and runs the
 * code that a `bunfig.toml` there names: with the relay's rights, and an administrator may stand in a folder where others can write.
 * `target` null: for this computer.
 */
export function compileArgs(target: Target | null, to: string): string[] {
  return ['build', '--compile', '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig', '--minify-syntax', ...(target ? [`--target=${TARGETS[target]}`] : []), join(HERE, 'src/main.ts'), '--outfile', to]
}

async function compile(target: Target, to: string): Promise<void> {
  const args = compileArgs(target, to)
  const made = Bun.spawn([process.execPath, ...args], { cwd: HERE, stdout: 'inherit', stderr: 'inherit' })
  if ((await made.exited) !== 0) throw new Error(`the program for ${target} could not be built`)
}

/** Each licence text of what is in the program. */
async function notices(to: string): Promise<void> {
  const made = Bun.spawn([process.execPath, join(ROOT, 'scripts/licenses/collect.ts'), '--entry', 'apps/relay', '--check', '--out', to], { cwd: ROOT, stdout: 'ignore', stderr: 'inherit' })
  if ((await made.exited) !== 0) throw new Error('the notices could not be collected')
  // the runtime is no package, and it is in the program
  const list = join(to, 'THIRD_PARTY_LICENSES.txt')
  const text = readFileSync(list, 'utf8').trimEnd()
  const [thick, thin] = ['='.repeat(80), '-'.repeat(80)]
  writeFileSync(list, `${text}\n\n${thick}\nPackage: bun\nVersion: ${Bun.version}\nLicence: MIT AND LGPL-2.0-or-later\nIncluded as: the runtime in the program (https://github.com/oven-sh/bun/tree/bun-v${Bun.version})\n${thick}\n\nLICENSE.md:\n${thin}\n\n${readFileSync(join(ROOT, 'scripts/licenses/texts/bun-LICENSE.md'), 'utf8')}`)
}

export async function build(targets: readonly Target[]): Promise<string[]> {
  rmSync(OUT, { recursive: true, force: true })
  const [work, texts] = [join(OUT, 'work'), join(OUT, 'work', 'notices')]
  mkdirSync(work, { recursive: true })
  await notices(texts)
  for (const target of targets) {
    if (target !== 'windows-x64') {
      const program = join(OUT, `nexgile-relay-${target}`)
      await compile(target, program)
      chmodSync(program, 0o755)
      continue
    }
    const folder = join(work, target)
    mkdirSync(folder)
    await compile(target, join(folder, 'nexgile-relay.exe'))
    for (const name of WINDOWS_FILES) cpSync(join(HERE, 'windows', name), join(folder, name))
    for (const name of readdirSync(texts)) cpSync(join(texts, name), join(folder, name))
    const files = Object.fromEntries(readdirSync(folder).map((name) => [`nexgile-relay/${name}`, new Uint8Array(readFileSync(join(folder, name)))]))
    writeFileSync(join(OUT, `nexgile-relay-${target}.zip`), zipSync(files, { level: 6 }))
  }
  if (targets.some((target) => target !== 'windows-x64')) cpSync(join(HERE, 'linux', 'nexgile-relay.service'), join(OUT, 'nexgile-relay.service'))
  renameSync(join(texts, 'THIRD_PARTY_LICENSES.txt'), join(OUT, 'THIRD_PARTY_LICENSES.txt'))
  rmSync(work, { recursive: true })
  const made = readdirSync(OUT).sort()
  writeFileSync(join(OUT, 'SHA256SUMS'), made.map((name) => `${createHash('sha256').update(readFileSync(join(OUT, name))).digest('hex')}  ${name}\n`).join(''))
  return [...made, 'SHA256SUMS']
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
