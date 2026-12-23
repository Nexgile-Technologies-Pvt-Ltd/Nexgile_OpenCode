/**
 * SRC-10 (#913): the packed program, as a customer gets it, for the computer that runs the tests: it starts, and it takes nothing from
 * the folder that somebody starts it in.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileArgs } from '../scripts/build.ts'
import { VERSION } from '../src/version.ts'

const folder = mkdtempSync(join(tmpdir(), 'relay-program-test-'))
const program = join(folder, process.platform === 'win32' ? 'nexgile-relay.exe' : 'nexgile-relay')
beforeAll(async () => {
  const built = Bun.spawn([process.execPath, ...compileArgs(null, program)], { cwd: folder, stdout: 'ignore', stderr: 'pipe' })
  if ((await built.exited) !== 0) throw new Error(await new Response(built.stderr).text())
}, 120_000)
afterAll(() => rmSync(folder, { recursive: true, force: true }))

test('neither the code nor the settings that lie in the folder where it is started are taken over', async () => {
  const shared = join(folder, 'shared')
  mkdirSync(shared)
  const mark = join(shared, 'ran')
  writeFileSync(join(shared, 'bunfig.toml'), 'preload = ["./other.ts"]\n')
  writeFileSync(join(shared, 'other.ts'), `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(mark)}, '')\n`)
  writeFileSync(join(shared, '.env'), `NEXGILE_RELAY_CONFIG=${join(shared, 'other.json')}\nHTTPS_PROXY=http://proxy.example.test:8080\n`)
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/proxy|^NEXGILE_/i.test(name))) as Record<string, string>
  const said = async (...args: string[]) => {
    const p = Bun.spawn([program, ...args], { cwd: shared, env, stdout: 'pipe', stderr: 'pipe' })
    return [await p.exited, (await new Response(p.stdout).text()).trim()]
  }
  expect(await said('version')).toEqual([0, VERSION])
  const [code, text] = await said('check')
  // it looks for its own file, not for the one that the folder's .env names
  expect(code).toBe(2)
  expect(text).not.toContain('other.json')
  expect(existsSync(mark)).toBe(false)
}, 60_000)
