import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { COMMANDS } from '../commands/index.ts'
import { buildCli, type TestCli } from './cli.ts'
import { EXIT_CASES } from './exit-codes.ts'
import { KEY, startDouble } from './runtime-double.ts'

let cli: TestCli
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())

test('every exit code of every command has a case, and no case is left over', () => {
  const said = COMMANDS.flatMap(({ name, exits }) => Object.keys(exits).map((exit) => `${name} ${exit}`))
  expect([...new Set(EXIT_CASES.map(({ command, exit }) => `${command} ${exit}`))].sort()).toEqual(said.sort())
})

describe.each(EXIT_CASES.map((one, at) => [`${one.command} ends with ${one.exit}: ${one.says}`, { ...one, at }] as const))('%s', (_, { args, exit, make, runtime, reads, at }) => {
  test('for a person, and with --json', async () => {
    const folder = join(cli.folder, `case ${at}`)
    const double = runtime && (await startDouble(runtime))
    for (const json of [false, true]) {
      const cwd = join(folder, json ? 'json' : 'text')
      mkdirSync(cwd, { recursive: true })
      await make?.(cwd)
      const ended = await cli.call(json ? [...args, '--json'] : args, { cwd, ...(double ? { env: { NEXGILE_RUNTIME: double.address, NEXGILE_ACCESS_KEY: KEY } } : {}) })
      expect({ exit: ended.exit, error: ended.error }).toEqual({ exit, error: json ? '' : expect.any(String) })
      if (json) expect(ended.json.ok).toBe(exit === 0)
      else expect(ended.out + ended.error).toMatch(reads)
      // no colour and no moving sign: nothing below a space but the end of a line
      expect(ended.out + ended.error).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    }
    double?.close()
  })
})
