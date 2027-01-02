import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ChildProcess } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { COMMANDS } from '../commands/index.ts'
import { buildCli, type TestCli } from './cli.ts'
import { EXIT_CASES } from './exit-codes.ts'
import { startRefusing, startSilent, type Listening } from './database-double.ts'
import { KEY, startDouble } from './runtime-double.ts'
import { typeInto } from './terminal.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

let cli: TestCli
let database: Listening
beforeAll(async () => {
  cli = await buildCli()
  database = await startRefusing('28P01', 'password authentication failed for user "mia"')
})
afterAll(() => {
  database.close()
  cli.remove()
})

test('every exit code of every command has a case, and no case is left over', () => {
  const said = COMMANDS.flatMap(({ name, exits }) => Object.keys(exits).map((exit) => `${name} ${exit}`))
  expect([...new Set(EXIT_CASES.map(({ command, exit }) => `${command} ${exit}`))].sort()).toEqual(said.sort())
})

describe.each(EXIT_CASES.map((one, at) => [`${one.command} ends with ${one.exit}: ${one.says}`, { ...one, at }] as const))('%s', (_, { args, exit, make, runtime, company, env, typed, interrupted, reads, at }) => {
  if (typed) {
    test('for a person who types', async () => {
      const cwd = join(cli.folder, `case ${at}`)
      mkdirSync(cwd)
      await make?.(cwd)
      const ended = await typeInto(cwd, args, typed)
      expect(ended).toMatchObject({ exit })
      expect(ended.out + ended.error).toMatch(reads)
    })
    return
  }
  // on Windows nobody can send the Ctrl+C of a person to another program: this one would end at once, without a word
  test.skipIf(process.platform === 'win32' && !!interrupted)('for a person, and with --json', async () => {
    const folder = join(cli.folder, `case ${at}`)
    for (const json of [false, true]) {
      const double = runtime && (await startDouble(runtime))
      const server = await company?.()
      let child: ChildProcess | undefined
      const silent = interrupted && (await startSilent(() => child!.kill('SIGINT')))
      const cwd = join(folder, json ? 'json' : 'text')
      mkdirSync(cwd, { recursive: true })
      await make?.(cwd)
      const ended = await cli.call([...args, ...(server ? [server.address] : []), ...(json ? ['--json'] : [])], { cwd, env: { ...(double ? { NEXGILE_RUNTIME: double.address, NEXGILE_ACCESS_KEY: KEY } : {}), ...env?.((silent ?? database).address) }, started: (process) => (child = process) })
      expect({ exit: ended.exit, error: ended.error }).toEqual({ exit, error: json ? '' : expect.any(String) })
      expect(ended.out + ended.error).not.toContain('hidden-word')
      if (json) expect(ended.json.ok).toBe(exit === 0)
      else expect(ended.out + ended.error).toMatch(reads)
      // no colour and no moving sign: nothing below a space but the end of a line
      expect(ended.out + ended.error).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
      double?.close()
      server?.close()
      silent?.close()
    }
  })
})
