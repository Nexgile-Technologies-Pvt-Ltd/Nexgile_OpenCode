/**
 * A script that the agent writes to prepare a table (`transform_data`) runs without a question, also while it only plans. So it has nothing of this computer that
 * somebody would have to be asked about: the whole way, from the model to the sandbox. Where a computer has no sandbox it is a command, and the person decides.
 */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { canIsolateAgentScripts } from '@nexgile/session-tools-core'
import { SETTLES_MS } from '../../src/screen/app'
import { KEY } from '../support/terminal'
import type { ScriptedToolCall } from '../../../electron/e2e/support/scripted-llm-server'
import { endWorlds, reply, STARTS_WITHIN, World } from './world'

setDefaultTimeout(120_000)
afterEach(endWorlds)

const SECRET = 'the made-up key of this person'
/** Makes a table, and says in it what else it got to see. */
const source = (home: string) => `
const fs = require('node:fs')
const look = (run) => { try { return String(run()) } catch (error) { return 'no: ' + error.code } }
const rows = [{ key: look(() => fs.readFileSync(${JSON.stringify(join(home, '.ssh', 'id_shop'))}, 'utf8')), home: look(() => fs.readdirSync(${JSON.stringify(join(home, 'work'))})), token: String(process.env.SHOP_SIGNING) }]
fs.writeFileSync(process.argv.at(-1), JSON.stringify({ title: 'What is there', columns: [], rows }))`

async function shop(): Promise<{ world: World; script: ScriptedToolCall[]; makes: ScriptedToolCall; table: () => Record<string, string> | null }> {
  const steps: ScriptedToolCall[] = []
  const world = await World.make({ script: steps })
  mkdirSync(join(world.home, '.ssh'))
  writeFileSync(join(world.home, '.ssh', 'id_shop'), SECRET)
  const makes: ScriptedToolCall = { toolPattern: /transform_data$/, arguments: { language: 'node', script: source(world.home), inputFiles: [], outputFile: 'seen.json' } }
  steps.push(makes, reply('The table is there.'))
  return {
    world, script: steps, makes,
    table: () => {
      const [file] = [...new Bun.Glob('**/data/seen.json').scanSync({ cwd: world.configDir, absolute: true, dot: true })]
      return file ? JSON.parse(readFileSync(file, 'utf8')).rows[0] : null
    },
  }
}

/** A computer whose sandboxes do not start. The engine that set the model up looked for them already. */
async function withoutSandbox(world: World): Promise<Record<string, string>> {
  await world.engineGone()
  const folder = join(world.home, 'bin')
  mkdirSync(folder)
  for (const name of ['bwrap', 'sandbox-exec', 'firejail']) {
    writeFileSync(join(folder, name), '#!/bin/sh\nexit 1\n')
    chmodSync(join(folder, name), 0o755)
  }
  return { PATH: `${folder}:${process.env.PATH}` }
}

describe('a script of the agent', () => {
  it.skipIf(!canIsolateAgentScripts())('makes its table while the agent only plans, and sees nothing of the person', async () => {
    const { world, table } = await shop()
    const done = await world.run(['-p', 'Show me a table', '--mode', 'plan'], { env: { SHOP_SIGNING: SECRET } })
    expect(done).toMatchObject({ code: 0, out: 'The table is there.\n' })
    expect(table()).toEqual({ key: 'no: ENOENT', home: 'no: ENOENT', token: 'undefined' })
    expect(world.asked.at(-1)).not.toContain(SECRET)
  })

  it.skipIf(process.platform === 'win32')('is a command where this computer has no sandbox: refused where nobody is there to ask', async () => {
    const { world, script, makes, table } = await shop()
    const env = await withoutSandbox(world)
    // As with any other command: Plan leaves it out and plans on, Manual would have to ask
    const plan = await world.run(['-p', 'Show me a table', '--mode', 'plan'], { env })
    expect(plan).toMatchObject({ code: 0, out: 'The table is there.\n' })
    expect(world.asked.at(-1)).toContain('This computer has no sandbox for scripts')
    expect(table()).toBeNull()
    script.push(makes, reply('I may not.'))
    const manual = await world.run(['-p', 'Show me a table', '--mode', 'manual'], { env })
    expect(manual).toMatchObject({ code: 4, out: 'I may not.\n' })
    expect(table()).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('and the person reads the whole script before they say yes', async () => {
    const { world, table } = await shop()
    const terminal = world.terminal(['--mode', 'manual'], { env: await withoutSandbox(world), rows: 60 })
    await terminal.see('Write a message', STARTS_WITHIN)
    await terminal.say('Show me a table')
    await terminal.see('can do whatever you can')
    expect(await terminal.see('node - seen.json')).toContain('id_shop')
    expect(table()).toBeNull()
    await Bun.sleep(SETTLES_MS + 50)
    terminal.send(KEY.enter)
    await terminal.see('The table is there.')
    expect(table()).toMatchObject({ key: SECRET, token: 'undefined' })
  })
})
