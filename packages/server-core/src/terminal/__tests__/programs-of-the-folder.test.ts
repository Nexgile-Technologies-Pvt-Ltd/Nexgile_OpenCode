import { expect, test } from 'bun:test'
import { join } from 'node:path'

const NAME = 'NoDefaultCurrentDirectoryInExePath'
/** In the order in which the desktop app loads them (apps/electron/src/main/index.ts): what this file is about happens while they load. */
const PROGRAM = `
  await import('@nexgile/shared/sandbox/own-system')
  await import('@anthropic-ai/claude-agent-sdk')
  const { buildShellEnv } = await import(${JSON.stringify(join(import.meta.dir, '../shell.ts'))})
  console.log(JSON.stringify([process.env.${NAME} ?? null, buildShellEnv().${NAME} ?? null]))`

function asked(env: Record<string, string>): unknown {
  const without = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== NAME.toLowerCase()))
  const child = Bun.spawnSync([process.execPath, '-e', PROGRAM], { cwd: import.meta.dir, env: { ...without, ...env } })
  const said = child.stdout.toString().trim()
  return said ? JSON.parse(said) : child.stderr.toString()
}

// `build.cmd`, typed into the Command Prompt of the desktop app, was "not recognized": the library of the Claude program sets this for the whole app
test("a person's terminal on Windows finds a program of its folder by its name, as in every other window", () => {
  expect(asked({})).toEqual(['1', null])
}, 30_000)

test('whoever keeps the programs of a folder out on their computer keeps them out in the terminal too', () => {
  expect(asked({ [NAME]: 'yes' })).toEqual(['1', '1'])
}, 30_000)
