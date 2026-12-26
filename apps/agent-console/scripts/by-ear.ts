/**
 * Browser tests of the Console with a real screen reader: `bun run test:by-ear --project=firefox`. It makes an image with the browsers of Playwright and Orca (`e2e/by-ear/Dockerfile`),
 * starts it, and gives everything else to Playwright. It needs Docker, a built Console and what the other browser tests need (docs/agents/console.md).
 * `BY_EAR_LOG=<file>` keeps everything that Orca writes about its work: what the browser told it, and why it said nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const HERE = resolve(import.meta.dir, '../e2e/by-ear')
const { version } = (await import('@playwright/test/package.json')) as { version: string }
const image = `nexgile/by-ear:${version}`

async function run(command: string[], env: Record<string, string> = {}): Promise<number> {
  return Bun.spawn(command, { cwd: resolve(HERE, '../..'), env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'] }).exited
}
const textOf = async (command: string[]): Promise<string> => (await new Response(Bun.spawn(command, { stderr: 'inherit' }).stdout).text()).trim()

const proxies = ['HTTP_PROXY', 'HTTPS_PROXY'].filter((name) => process.env[name]).flatMap((name) => ['--build-arg', name])
if ((await run(['docker', 'build', '--quiet', ...(proxies.length > 0 ? ['--network', 'host', ...proxies] : []), '--build-arg', `PLAYWRIGHT=${version}`, '--tag', image, HERE])) !== 0) process.exit(1)

const folder = mkdtempSync(join(tmpdir(), 'by-ear-'))
const core = dirname(Bun.resolveSync('playwright-core/package.json', dirname(Bun.resolveSync('playwright/package.json', dirname(Bun.resolveSync('@playwright/test/package.json', HERE))))))
const container = await textOf(['docker', 'run', '--detach', '--init', '--shm-size=1g', '--publish', '127.0.0.1::3000', '--env', 'SAID=/said/said.jsonl', '--volume', `${folder}:/said`, '--volume', `${core}:/playwright-core:ro`, image])
if (container === '') process.exit(1)
let result = 1
try {
  const address = await textOf(['docker', 'port', container, '3000/tcp'])
  const deadline = Date.now() + 60_000
  while (!(await fetch(`http://${address}/`).then(() => true, () => false))) {
    if (Date.now() > deadline || (await textOf(['docker', 'ps', '--quiet', '--no-trunc', '--filter', `id=${container}`])) === '') {
      await run(['docker', 'logs', container])
      throw new Error('Orca did not start. Its container says above why.')
    }
    await Bun.sleep(200)
  }
  result = await run(['node', resolve(HERE, '../../../../node_modules/.bin/playwright'), 'test', '--config', 'e2e/by-ear/playwright.config.ts', ...process.argv.slice(2)], { BY_EAR_BROWSERS: `ws://${address}/by-ear`, BY_EAR_SAID: join(folder, 'said.jsonl') })
} finally {
  await textOf(['docker', 'rm', '--force', container])
  if (process.env.BY_EAR_LOG) await Bun.write(process.env.BY_EAR_LOG, Bun.file(join(folder, 'orca.log')))
  rmSync(folder, { recursive: true, force: true })
}
process.exit(result)
