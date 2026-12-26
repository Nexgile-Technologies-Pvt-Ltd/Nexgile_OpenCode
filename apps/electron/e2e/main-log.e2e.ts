/**
 * The main log of a run from source: the debug lines of the shared packages stand in it beside the app's own
 * (`mirrorDebugTo`, packages/shared/src/utils/debug.ts), so that one file tells what happened.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'

test("the shared packages' debug lines stand in main.log", async ({ launch }) => {
  const { app } = await launch()
  const file = join(await app.evaluate(({ app }) => app.getPath('logs')), 'main.log')
  const messages = () => (existsSync(file) ? readFileSync(file, 'utf-8') : '')
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => String((JSON.parse(line) as { message: unknown[] }).message[0]))

  await expect.poll(() => messages().some(message => message.startsWith('[edition]'))).toBe(true)
  // A mirrored line begins with the time that the shared logger wrote into it
  await expect.poll(() => messages().filter(message => /^\d{4}-\d\d-\d\dT\S+Z \S/.test(message)).length).toBeGreaterThan(0)
})
