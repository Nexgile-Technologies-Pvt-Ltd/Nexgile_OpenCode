/**
 * The main log of a run from source: the debug lines of the shared packages stand in it beside the app's own
 * (`mirrorDebugTo`, packages/shared/src/utils/debug.ts), so that one file tells what happened.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'

test("the shared packages' debug lines stand in main.log", async ({ launch, profile }) => {
  const { app } = await launch()
  const { logs, name } = await app.evaluate(({ app }) => ({ logs: app.getPath('logs'), name: app.name }))
  // On a Mac the log goes to HOME, which is this test's own, while `logs` names the folder of whoever is signed in
  const file = join(process.platform === 'darwin' ? join(profile.home, 'Library/Logs', name) : logs, 'main.log')
  const messages = () => (existsSync(file) ? readFileSync(file, 'utf-8') : '')
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => String((JSON.parse(line) as { message: unknown[] }).message[0]))

  await expect.poll(() => messages().some(message => message.startsWith('[edition]'))).toBe(true)
  // A mirrored line begins with the time that the shared logger wrote into it
  await expect.poll(() => messages().filter(message => /^\d{4}-\d\d-\d\dT\S+Z \S/.test(message)).length).toBeGreaterThan(0)
})
