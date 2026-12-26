/**
 * Retry of a webhook that failed, on an automation's page (issue #1120): one press sends one request, by mouse (a
 * double click too) and by keyboard, and a schedule that has no words stands once.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection, openCustomizeEntry } from './support/setup'

let receiver: Server
let received = 0
/** Answers the requests that wait: a slow receiver is one that has not been told to go on yet */
let answer: Array<() => void> = []

test.beforeEach(async () => {
  received = 0
  answer = []
  receiver = createServer((request, response) => {
    request.resume()
    received += 1
    answer.push(() => { response.writeHead(400).end('no') })
  })
  await new Promise<void>(resolve => receiver.listen(0, '127.0.0.1', resolve))
})

test.afterEach(async () => {
  receiver.closeAllConnections()
  await new Promise(resolve => receiver.close(resolve))
})

test('Retry of a failed webhook sends it once, for a double click and for Enter', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const first = await launch()
  await enterWithoutConnection(first.window)
  await first.app.close()

  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: { rootPath: string }[] }
  writeFileSync(join(config.workspaces[0]!.rootPath, 'automations.json'), JSON.stringify({
    version: 2,
    automations: {
      SchedulerTick: [{
        name: 'New Year report',
        cron: '0 3 1 1 *',
        actions: [{ type: 'webhook', url: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/in`, method: 'POST', body: { text: 'hello' } }],
      }],
    },
  }))

  const { window, pageErrors } = await launch()
  await openCustomizeEntry(window, 'Automations')
  await window.getByText('New Year report').first().click()
  await expect(window.getByText('Schedule expression')).toBeVisible({ timeout: 30_000 })
  // "0 3 1 1 *" has no words: it stands as the expression only, not under Repeats too
  await expect(window.getByText('Repeats', { exact: true })).toHaveCount(0)

  /** Answers every request that waits, then checks that `count` came in all */
  const answered = async (count: number) => {
    await expect.poll(() => answer.length).toBeGreaterThan(0)
    for (const go of answer.splice(0)) go()
    await expect(window.getByText(`Last ${count} run${count === 1 ? '' : 's'}`)).toBeVisible({ timeout: 30_000 })
    expect(received).toBe(count)
  }

  await window.getByRole('button', { name: 'More', exact: true }).last().click()
  await window.getByRole('menuitem', { name: 'Run Test' }).click()
  await answered(1)

  const retry = window.getByRole('button', { name: 'Retry', exact: true })
  await retry.first().dblclick()
  await expect(retry.first()).toHaveAttribute('aria-disabled', 'true')
  await answered(2)
  await expect(retry.first()).not.toHaveAttribute('aria-disabled', 'true')

  // By keyboard: Enter went to the row, which opened its details, and nothing was sent
  await retry.first().press('Enter')
  await answered(3)
  await expect(window.getByText('The webhook was not sent: HTTP 400 Bad Request').first()).toBeVisible()
  expect(pageErrors).toEqual([])
})
