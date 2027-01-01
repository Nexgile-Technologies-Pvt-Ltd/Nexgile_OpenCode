/** A command of a build gets the secrets that the description names, also on a runner that has no sandbox (MCH-3). */
import { afterEach, describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { setExtraCommandEnv } from '@nexgile/shared/agent/extra-env'
import { getCommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { runCommand } from '../run-command.ts'

const said = async (line: string, env: Record<string, string> = {}): Promise<string> => {
  let output = ''
  const run = runCommand({ line, strict: true }, { cwd: tmpdir(), env: { PATH: process.env.PATH ?? '', ...env }, writable: [], timeoutMs: 20_000, onOutput: (chunk) => { output += Buffer.from(chunk).toString('utf8') } })
  expect(await run.ended).toEqual({ exitCode: 0, timedOut: false, stopped: false })
  return output.trim()
}

describe.skipIf(process.platform === 'win32')('a command without a sandbox', () => {
  afterEach(() => setExtraCommandEnv(null))

  test('gets the secrets of this moment, and none when there are none', async () => {
    expect(getCommandLauncher()).toBeNull()
    let now: Record<string, string> = {}
    setExtraCommandEnv(() => now)
    expect(await said('echo "<${PACKAGES_TOKEN-none}>"')).toBe('<none>')
    now = { PACKAGES_TOKEN: 'made-up-for-this-test' }
    expect(await said('echo "<$PACKAGES_TOKEN> $SHOP_REGION"', { SHOP_REGION: 'north' })).toBe('<made-up-for-this-test> north')
    now = {}
    expect(await said('echo "<${PACKAGES_TOKEN-none}>"')).toBe('<none>')
  })
})
