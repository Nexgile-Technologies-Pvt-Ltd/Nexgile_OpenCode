/**
 * PRJ-10 (issue #212): a project's Usage section and its cost limit.
 *
 * - Spend is the sum of the project's sessions' cost; the ledger breaks it down by model and day.
 * - Reaching the limit stops the next turn and the next scheduled run, each saying why;
 *   raising the limit lets work go on.
 *
 * The e2e model's custom endpoint costs nothing, so the session's spend is set in its saved
 * header while the app is closed (the number each session shows and the project adds up).
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { findSessionDirs } from './support/session-dirs'

const REPLY = 'Draft ready.'
const PROJECT = 'Budget'
const TASK = 'Weekly report'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
  return String(config.workspaces[0].rootPath).replace(/^~(?=$|[\\/])/, home)
}

const chatRequests = () => llm.requests.filter(r => r.body?.stream === true).length

test('Usage: spend is the sum of the sessions; a reached cost limit stops the next turn and scheduled run, and raising it goes on (PRJ-10)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const first = await launch()
  let window = first.window
  await completeOnboardingWithFakeLlm(window, llm)

  // A project with a scheduled task, and a session that has done one turn.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()

  await window.getByRole('button', { name: 'Scheduled tasks', exact: true }).click()
  await window.getByRole('button', { name: 'New scheduled task' }).click()
  const dialog = window.getByRole('dialog')
  await dialog.getByPlaceholder('Weekly status report').fill(TASK)
  await dialog.getByPlaceholder('Summarize what changed', { exact: false }).fill('Write the weekly report')
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect(dialog).toBeHidden()

  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).filter({ hasText: `New session in ${PROJECT}` }).click()
  await sendPrompt(window, 'Write the first draft')
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })

  // The turn is in the project's ledger.
  const root = workspaceRoot(profile.configDir, profile.home)
  const projectDir = join(root, 'projects', readdirSync(join(root, 'projects'))[0]!)
  await expect.poll(() => {
    try { return readFileSync(join(projectDir, 'usage.jsonl'), 'utf-8').trim().split('\n').length } catch { return 0 }
  }, { timeout: 20_000 }).toBeGreaterThan(0)
  const ledger = readFileSync(join(projectDir, 'usage.jsonl'), 'utf-8').trim().split('\n').map(l => JSON.parse(l))
  expect(ledger[0]).toMatchObject({ inputTokens: expect.any(Number), outputTokens: expect.any(Number) })
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // The session has spent $2.50 (its saved header is what each session shows).
  const sessionDir = findSessionDirs(profile.configDir).find(dir => {
    const header = JSON.parse(readFileSync(join(dir, 'session.jsonl'), 'utf-8').split('\n')[0]!)
    return !!header.projectId
  })!
  const lines = readFileSync(join(sessionDir, 'session.jsonl'), 'utf-8').split('\n')
  const header = JSON.parse(lines[0]!)
  header.tokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, ...header.tokenUsage, costUsd: 2.5 }
  lines[0] = JSON.stringify(header)
  writeFileSync(join(sessionDir, 'session.jsonl'), lines.join('\n'))

  const second = await launch()
  window = second.window
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: new RegExp(`^${PROJECT} [A-Z][a-z]{2} \\d`) }).click()
  const settingsTab = window.getByRole('button', { name: 'Settings', exact: true }).filter({ hasText: 'Settings' })
  await settingsTab.click()

  // Usage: the spend is the session's $2.50, listed by session, and the ledger's day and model.
  const usage = window.getByTestId('project-usage')
  await expect(window.getByTestId('project-usage-spent')).toHaveText('$2.50')
  const bySession = usage.getByRole('table', { name: 'By session' })
  await expect(bySession.getByRole('row')).toHaveCount(2)
  await expect(bySession).toContainText('$2.50')
  await expect(usage.getByRole('table', { name: 'By model' })).toBeVisible()
  await expect(usage.getByRole('table', { name: 'By day' })).toBeVisible()

  // A bad limit is refused with why; $2 is saved and is reached at once.
  const limit = window.getByLabel('Cost limit in US dollars')
  await limit.fill('0')
  await expect(usage.getByRole('alert')).toHaveText('Enter an amount of dollars above 0, such as 25.')
  await limit.fill('2')
  await usage.getByRole('button', { name: 'Save limit' }).click()
  await expect(window.getByText('Cost limit set to $2.00')).toBeVisible()
  await expect(window.getByTestId('project-usage-spent')).toHaveText('$2.50 of the $2.00 limit')
  await expect(usage.getByRole('status')).toContainText('The limit is reached.')
  expect(JSON.parse(readFileSync(join(projectDir, 'config.json'), 'utf-8')).costLimitUsd).toBe(2)
  await usage.getByRole('table', { name: 'By day' }).scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('usage-limit-reached.png') })

  // The next turn is refused, and the session says why. Nothing reaches the model.
  const sessionName = (await bySession.getByRole('button').first().textContent())!.trim()
  await bySession.getByRole('button', { name: sessionName }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  const before = chatRequests()
  await sendPrompt(window, 'Now the second draft')
  await expect(window.getByText('has reached its $2.00 cost limit ($2.50 spent)', { exact: false }).first()).toBeVisible({ timeout: 20_000 })
  await window.screenshot({ path: test.info().outputPath('usage-turn-refused.png') })
  expect(chatRequests()).toBe(before)

  // The next scheduled run is refused too, with the same reason.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: new RegExp(`^${PROJECT} [A-Z][a-z]{2} \\d`) }).click()
  await window.getByRole('button', { name: 'Scheduled tasks', exact: true }).click()
  const sessionsBefore = findSessionDirs(profile.configDir).length
  await window.getByRole('button', { name: `Run ${TASK} now` }).click()
  // THR-20: a run that cannot start is Skipped with its reason, not Failed.
  await expect(window.getByText(`${TASK} did not run`)).toBeVisible()
  await expect(window.getByText('has reached its $2.00 cost limit', { exact: false }).first()).toBeVisible()
  expect(findSessionDirs(profile.configDir).length).toBe(sessionsBefore)
  expect(chatRequests()).toBe(before)

  // Raising the limit lets work go on.
  await settingsTab.click()
  await limit.fill('5')
  await usage.getByRole('button', { name: 'Save limit' }).click()
  await expect(window.getByTestId('project-usage-spent')).toHaveText('$2.50 of the $5.00 limit')
  await expect(usage.getByRole('status')).toHaveCount(0)
  await bySession.getByRole('button', { name: sessionName }).click()
  await sendPrompt(window, 'Now the third draft')
  await expect.poll(() => chatRequests(), { timeout: 60_000 }).toBeGreaterThan(before)

  expect(second.pageErrors).toEqual([])
})
