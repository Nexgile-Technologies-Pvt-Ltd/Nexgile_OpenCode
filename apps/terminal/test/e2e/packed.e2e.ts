/** What lies beside the program in its package: that the agent and the engine find it, on a computer that has none of it. */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { EngineConnection } from '../../src/engine/connection'
import { bash, endWorlds, reply, World } from './world'

setDefaultTimeout(90_000)
afterEach(endWorlds)

const HEIC = /HEIC_FIXTURE_BASE64 =\s*'([^']+)'/.exec(readFileSync(resolve(import.meta.dir, '../../../../packages/server-core/src/services/heic.test.ts'), 'utf8'))![1]!
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe.skipIf(!process.env.NEXGILE_TERMINAL)('the installed program', () => {
  // On Windows a shell writes these paths in ways of its own
  it.skipIf(process.platform === 'win32')('gives the agent the commands for documents, uv and a runtime, before those of the computer', async () => {
    const world = await World.make({ script: [bash('command -v docx-tool; command -v uv; uv --version; "$NEXGILE_BUN" --version; ls "$NEXGILE_SCRIPTS/docx_tool.py"'), reply('There.')] })
    const done = await world.run(['-p', 'What is there?', '--mode', 'bypass'])
    expect(done.code).toBe(0)
    const seen = world.asked.at(-1)!
    // What is typed is a link to the version that is used
    const lib = resolve(realpathSync.native(process.env.NEXGILE_TERMINAL!), '..', '..', 'lib')
    expect(seen).toContain(join(lib, 'resources', 'bin', 'docx-tool'))
    expect(seen).toContain(join(lib, 'resources', 'bin', `${process.platform}-${process.arch}`, 'uv'))
    expect(seen).toMatch(/uv \d+\.\d+\.\d+/)
    expect(seen).toContain(join(lib, 'resources', 'scripts', 'docx_tool.py'))
  })

  it('reads pictures, also those of a phone', async () => {
    const world = await World.make()
    const engine = new EngineConnection({ configDir: world.configDir, openPage: async () => {} })
    try {
      await world.run(['doctor'])
      for (const picture of [PNG, HEIC]) {
        const small = await engine.invoke(RPC_CHANNELS.file.GENERATE_THUMBNAIL, picture, '') as string | null
        expect(Buffer.from(small ?? '', 'base64').subarray(1, 4).toString()).toBe('PNG')
      }
    } finally {
      engine.close()
    }
  })

  // Linux has the sandbox only where bubblewrap is installed
  it.skipIf(process.platform === 'win32' || (process.platform === 'linux' && !existsSync('/usr/bin/bwrap')))('keeps the commands of the agent in the sandbox', async () => {
    const world = await World.make({ script: [bash(`echo in > inside.txt; echo out > ${'"$HOME"'}/outside.txt; echo done`), reply('Tried.')] })
    expect((await world.run(['config', 'sandbox', 'on'])).code).toBe(0)
    const done = await world.run(['-p', 'Try to write outside', '--mode', 'bypass'])
    expect(done.code).toBe(0)
    expect(world.read('inside.txt')).toBe('in\n')
    expect(existsSync(join(world.home, 'outside.txt'))).toBe(false)
  })
})
