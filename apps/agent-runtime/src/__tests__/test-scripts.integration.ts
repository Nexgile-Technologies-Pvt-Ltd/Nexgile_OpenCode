/**
 * Scripts of a package in `nexgile-agents test` and `dev` (SBX-2), as somebody has it in a terminal. With a service that the settings name, whose
 * boxes run as processes of this machine, and without Docker. With Docker and the image of the boxes the command starts the real service itself
 * and the programs run in real boxes: that part is left out where one of the two is missing.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { devFolders, type DevFolders } from './dev-command.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { EXAMPLE, SCRIPT, SUMS, TESTS, writeScriptPackage } from './script-package.ts'

const IMAGE = process.env.NEXGILE_IMAGE_AGENT_BOX || 'nexgile/agent-box:dev'
const hasImage = spawnSync('docker', ['image', 'inspect', '--format', '{{.Id}}', IMAGE]).status === 0
let folders: DevFolders
let service: Awaited<ReturnType<typeof answeringBoxes>>
const processes = new ProcessBoxes()
beforeAll(async () => {
  ;[folders, service] = await Promise.all([devFolders(), answeringBoxes((call) => processes.run(call))])
}, 60_000)
afterAll(async () => {
  await service?.stop()
  await folders?.remove()
}, 60_000)

let made = 0
function example({ script, settings = '', tests = Object.keys(TESTS) }: { script?: string; settings?: string; tests?: readonly string[] } = {}): string {
  const folder = join(folders.root, `deliveries-${++made}`)
  writeScriptPackage(folder, { script, tests })
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `network: { noProxy: [127.0.0.1] }\n${settings}`)
  return folder
}
const run = (folder: string, env: Record<string, string | undefined> = {}, ...options: string[]) => folders.call(['test', folder, ...options], env)
/** A shell in which there is no Docker. */
function withoutDocker(): Record<string, string> {
  const bin = join(folders.root, 'bin')
  if (!existsSync(bin)) {
    mkdirSync(bin)
    for (const name of ['node', 'bun']) writeFileSync(join(bin, name), `#!/bin/sh\nexec "${Bun.which(name)}" "$@"\n`, { mode: 0o755 })
  }
  return { PATH: bin }
}

describe('with a service that the settings name', () => {
  test('the scripts of a package run in the tests, also those of a workflow that another one starts, and Docker is not asked', async () => {
    const { exit, error } = await run(example({ settings: service.settings }), { ...service.env, ...withoutDocker() })
    expect({ exit, error }).toEqual({ exit: 0, error: expect.stringContaining('3 tests: 3 passed, 0 failed, 0 could not run.') })
    expect(error).not.toContain('Sealed boxes for scripts')
  }, 60_000)

  test('a script that is wrong fails the test with its line', async () => {
    const { exit, error } = await run(example({ settings: service.settings, script: 'def run(input):\n    return {"days": len(input["due"]) // 0, "claim": "0"}\n', tests: ['four-days', 'plain'] }), service.env)
    expect(exit).toBe(1)
    expect(error).toMatch(/four-days[\s\S]*line 2[\s\S]*ZeroDivisionError|four-days[\s\S]*ZeroDivisionError[\s\S]*line 2/)
  }, 60_000)

  test('a mistake in the setting is said at its line', async () => {
    const { exit, error } = await run(example({ settings: 'boxes: { address: 127.0.0.1, key: { env: BOXES_KEY } }\n' }), service.env)
    expect(exit).toBe(1)
    expect(error).toMatch(/\.nexgile-dev\.yaml:2:\d+ wrong_setting boxes/)
  }, 60_000)
})

test('without Docker and without a service, the command says how to get a box, and tests without a script run all the same', async () => {
  const folder = example()
  const { exit, error } = await run(folder, withoutDocker())
  expect(exit).toBe(1)
  expect(error).toContain('There is no Docker on this machine, and this command needs a sealed box for the scripts of this package. Install Docker')
  expect(error).toContain('or name a service that makes sealed boxes below "boxes" in .nexgile-dev.yaml (docs/agents/sealed-box.md)')
  expect(await run(folder, withoutDocker(), '--only', 'outer')).toMatchObject({ exit: 1, error: expect.stringContaining('There is no Docker on this machine') })
  expect(await run(folder, withoutDocker(), '--only', 'plain')).toMatchObject({ exit: 0 })
}, 60_000)

describe.skipIf(!hasImage)('with Docker', () => {
  const env = { NEXGILE_DEV_BOX_IMAGE: IMAGE }
  const boxesLeft = (folder: string): string => {
    const { id } = JSON.parse(readFileSync(join(folder, '.nexgile', existsSync(join(folder, '.nexgile/test')) ? 'test' : 'dev', 'keys.json'), 'utf8')) as { id: string }
    return spawnSync('docker', ['ps', '--all', '--quiet', '--filter', `name=dev-${id}`], { encoding: 'utf8' }).stdout.trim()
  }

  test('the command starts the service itself, the scripts run in real boxes, and nothing is left', async () => {
    const folder = example()
    const { exit, error } = await run(folder, env)
    expect({ exit, error }).toEqual({ exit: 0, error: expect.stringContaining('3 tests: 3 passed, 0 failed, 0 could not run.') })
    expect(error).toContain('Sealed boxes for scripts: ')
    expect(boxesLeft(folder)).toBe('')
    // The settings of the service hold no key, and neither do its lines
    expect(readFileSync(join(folder, '.nexgile/test/boxes.yaml'), 'utf8')).toContain('"env": "NEXGILE_DEV_BOXES_KEY"')
  }, 120_000)

  test('an image that is not there, and what to do about it', async () => {
    const { exit, error } = await run(example(), { NEXGILE_DEV_BOX_IMAGE: 'registry.invalid/agent-box:1' })
    expect(exit).toBe(1)
    expect(error).toMatch(/Docker could not download registry\.invalid\/agent-box:1: .+ Name another one with NEXGILE_DEV_BOX_IMAGE\./)
  }, 60_000)

  test('"dev" runs them too: a script that comes into the package later brings the boxes with it', async () => {
    const folder = example({ tests: ['four-days'] })
    const workflow = join(folder, 'workflows/sums.yaml')
    // At first there is no code
    for (const file of ['workflows/sums.yaml', 'workflows/outer.yaml', 'tests/four-days.yaml', 'scripts']) rmSync(join(folder, file), { recursive: true })
    const dev = folders.start(folder, [], env)
    await dev.line(/ is active: /, 60_000)
    expect(dev.read()).not.toContain('Sealed boxes for scripts')
    cpSync(join(EXAMPLE, SCRIPT), join(folder, SCRIPT))
    writeFileSync(workflow, SUMS)
    writeFileSync(join(folder, 'tests/four-days.yaml'), TESTS['four-days']!)
    await dev.line(/Sealed boxes for scripts: /, 60_000)
    await dev.line(/ is active, after /, 60_000)
    dev.process.kill('SIGINT')
    expect(await dev.ended).toBe(0)
    expect(boxesLeft(folder)).toBe('')
  }, 180_000)
})
