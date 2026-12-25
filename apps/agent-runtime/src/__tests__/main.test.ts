import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import manifest from '../../package.json'
import { main } from '../main.ts'
import { DEFAULT_PORT } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

async function run(args: string[], env: Record<string, string> = {}) {
  const out: string[] = []
  const err: string[] = []
  return { code: await main(args, { out: (text) => out.push(text), err: (text) => err.push(text) }, env), out, err }
}

const file = (text: string): string => {
  const path = join(mkdtempSync(join(tmpdir(), 'agent-runtime-settings-')), 'runtime.yaml')
  writeFileSync(path, text)
  return path
}

describe('the program', () => {
  test('says its version', async () => {
    expect(await run(['version'])).toEqual({ code: 0, out: [manifest.version], err: [] })
  })

  test('refuses a command that it does not know, and no command, and says which there are', async () => {
    expect(await run(['fly'])).toEqual({ code: 2, out: [], err: ['Unknown command "fly". There are: run, check, migrate, version'] })
    expect(await run([])).toEqual({ code: 2, out: [], err: ['Name a command: run, check, migrate, version'] })
    for (const args of [['run', '--setting', 'x'], ['run', '--settings'], ['check', 'x'], ['check', '--settings', 'x', 'y']]) expect(await run(args)).toMatchObject({ code: 2, err: [`Usage: ${args[0]} [--settings <file>]`] })
  })

  test('its port is not one of the local stack', () => {
    expect(DEFAULT_PORT).toBe(4150)
  })

  test('check: reads the file that is named, or the one of the environment', async () => {
    const path = file(SOUND)
    const good = { code: 0, out: [`${path}: every setting can be read. 2 areas: finance, sales.`], err: [] }
    expect(await run(['check', '--settings', path], ENV)).toEqual(good)
    expect(await run(['check'], { ...ENV, NEXGILE_AGENTS_SETTINGS: path })).toEqual(good)
  })

  test('check and run: a wrong setting ends with 2 and names its field, and so does a file that is not there', async () => {
    const path = file(SOUND.replace('listen: 127.0.0.1:0', 'listen: nowhere'))
    for (const command of ['check', 'run', 'migrate']) {
      const { code, out, err } = await run([command, '--settings', path], ENV)
      expect({ code, out }).toEqual({ code: 2, out: [] })
      expect(err[0]).toStartWith(`${path}: a setting is wrong.\nlisten (line 3): is not an address with a port`)
    }
    const { code, err } = await run(['run', '--settings', '/not/there.yaml'])
    expect(code).toBe(2)
    expect(err[0]).toContain('/not/there.yaml: cannot be read (ENOENT)')
  })

  test('migrate: needs the login of the owner', async () => {
    const { code, err } = await run(['migrate', '--settings', file(SOUND.replace(/ {2}ownerUrl.*\n/, ''))], ENV)
    expect(code).toBe(2)
    expect(err[0]).toContain('database.ownerUrl: is missing')
  })
})
