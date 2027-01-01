/**
 * MCH-11 (#2336): a small package of the runner (scripts/runner-package.ts makes the real one) for the tests: the real gateway of the network, and a stand-in for the runner.
 * - `alone`: ./fixtures-runner.ts, which answers what the tests ask it.
 * - `joins`: the stand-in of the Docker provider's tests, which speaks with its platform, and keeps on its disk each runner that began there (`workspace/boots`).
 */
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { linkPackages } from '../src/native/packages.ts'

const REPO = resolve(import.meta.dir, '../../..')
const exe = process.platform === 'win32' ? '.exe' : ''
const JOINS = `import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
const disk = join(process.env.NEXGILE_RUNNER_DATA_DIR, 'workspace')
mkdirSync(disk, { recursive: true })
appendFileSync(join(disk, 'boots'), process.env.NEXGILE_RUNNER_ID + '\\n')
process.stdin.on('end', () => process.exit(0)).resume()
await import('./stub.ts')
`

/** Into `folder`, which every account of the machine may read: the agent's account starts programs from it. */
export async function stubPackage(folder: string, kind: 'alone' | 'joins'): Promise<void> {
  const at = (...parts: string[]) => join(folder, ...parts)
  const source = at('app', 'apps', 'cloud-runner', 'src')
  const scripts = at('app', 'apps', 'cloud-runner', 'scripts')
  for (const inner of [source, scripts, at('bin'), at('helpers'), at('resources')]) mkdirSync(inner, { recursive: true })
  // the one that runs this may lie in a home folder that nobody else reads
  copyFileSync(process.execPath, at('bin', `bun${exe}`))
  chmodSync(at('bin', `bun${exe}`), 0o755)
  const built = await Bun.build({ entrypoints: [join(REPO, 'apps/cloud-runner/src/egress-gateway.ts')], target: 'bun' })
  if (!built.success) throw new AggregateError(built.logs, 'the gateway could not be built')
  await Bun.write(join(source, 'egress-gateway.ts'), built.outputs[0]!)
  if (kind === 'alone') copyFileSync(join(import.meta.dir, 'fixtures-runner.ts'), join(source, 'index.ts'))
  else {
    copyFileSync(join(REPO, 'apps/platform-api/test/fixtures/runner-stub/stub.ts'), join(source, 'stub.ts'))
    writeFileSync(join(source, 'index.ts'), JOINS)
  }
  writeFileSync(join(scripts, 'own-system-check.ts'), "process.stdout.write('ok\\n')\n")
  writeFileSync(at('links.json'), '[]')
  linkPackages(folder)
}
