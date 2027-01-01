/**
 * LST-6 (#2406): docs/cloud/start-a-task.md carried out as it is written, in a real workspace. Each command of the guide is taken out of the page and run by a
 * shell, its instructions and its script are the task's, and what the guide says comes back. A command that somebody changes in the guide is tried here.
 */
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { parse } from 'yaml'
import { expect } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { putFiles } from './support/put-files.ts'
import { en } from './support/session-checks.ts'
import { askedWith, dialogOf, doneAtOnce, hex, makeAddress, makeTask, openTask, row, test } from './support/task-starts.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(240_000)

const guide = readFileSync(new URL('../../../docs/cloud/start-a-task.md', import.meta.url), 'utf8')
/** The blocks of the page in their order, each with its language. */
const all = [...guide.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map(([, language, text]) => ({ language, text: text! }))
const block = (language: string, words: string) => {
  const found = all.filter(one => one.language === language && one.text.includes(words))
  expect(found, `the guide has one block of ${language || 'words'} with ${words}`).toHaveLength(1)
  return found[0]!.text
}
/** Typed into a shell, with the variables that the guide names. */
const typed = async (command: string, variables: Record<string, string>) =>
  (await promisify(execFile)('bash', ['-euo', 'pipefail', '-c', command], { env: { PATH: process.env.PATH ?? '', no_proxy: 'localhost,127.0.0.1', NO_PROXY: 'localhost,127.0.0.1', ...variables }, timeout: 30_000 })).stdout

test('every command of the guide starts the task, or is refused, as the guide says', async ({ page, startsWorkspace: ws }, testInfo) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const words = block('', '{{event.title}}').trim()
  const id = await makeTask(page, ws, `Guide ${tag}`, `${words} ${tag}`)
  await openTask(page, ws, id)
  const TASK_ADDRESS = await makeAddress(page)

  // "Send a message": taken at once, and the second time it is the same one
  const first = block('sh', 'Idempotency-Key: build-1234')
  expect(JSON.parse(await typed(first, { TASK_ADDRESS }))).toEqual({ number: 1, repeated: false })
  expect(JSON.parse(await typed(first, { TASK_ADDRESS }))).toEqual({ number: 1, repeated: true })
  await expect(row(page, 1)).toContainText('Checkout answers 500', { timeout: 20_000 })
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  const [asked] = askedWith(ws, tag)
  // the field is named in the instructions, and its value stands below as something that came from outside
  expect(asked).toContain('Look into [event.title]. When [event.alert.severity] is high')
  expect(asked).toMatch(/alert\.severity\W+high/)

  // "Examples": what each tool would run, with what that tool puts into the variables
  const NEXGILE_TASK_ADDRESS = TASK_ADDRESS
  const github = parse(block('yaml', 'workflow_run')) as { jobs: { tell: { steps: Array<{ run: string }> } } }
  await typed(github.jobs.tell.steps[0]!.run, { NEXGILE_TASK_ADDRESS, TITLE: `Build of "main" ${tag}`, RUN: 'https://github.test/runs/7', GITHUB_REPOSITORY: 'acme/shop', GITHUB_RUN_ID: `7${tag}` })
  await expect(row(page, 2)).toContainText(`Build of "main" ${tag}`, { timeout: 20_000 })
  const gitlab = parse(block('yaml', 'CI_PIPELINE_ID')) as { tell: { script: string[] } }
  await typed(gitlab.tell.script[0]!, { NEXGILE_TASK_ADDRESS, CI_PIPELINE_ID: `8${tag}`, CI_PROJECT_PATH: 'acme/till', CI_COMMIT_REF_NAME: `main-${tag}`, CI_PIPELINE_URL: 'https://gitlab.test/p/8' })
  await expect(row(page, 3)).toContainText(`acme/till failed on main-${tag}`, { timeout: 20_000 })
  const jenkins = /sh '''([\s\S]*?)'''/.exec(block('groovy', 'withCredentials'))![1]!
  await typed(jenkins, { NEXGILE_TASK_ADDRESS, BUILD_TAG: `jenkins-${tag}`, JOB_NAME: `Nightly ${tag}`, BUILD_URL: 'https://jenkins.test/9' })
  await expect(row(page, 4)).toContainText(`Nightly ${tag} failed`, { timeout: 20_000 })

  // "A script": the file of the guide, and only what is severe starts a run
  putFiles(ws.workspace.id, 'checks', { 'severity.ts': new TextEncoder().encode(block('ts', 'checks/severity.ts')) })
  const check = page.locator('[data-task-check]')
  await check.getByRole('radio', { name: en('cloud.taskStarts.check.kind.script') }).click()
  await check.getByLabel(en('cloud.taskStarts.check.script.label')).fill('checks/severity.ts')
  await check.locator('[data-task-check-save]').click()
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)
  for (const severity of [2, 4]) await typed(`curl "$TASK_ADDRESS" -H 'Content-Type: application/json' -d '{"title": "Severity ${severity} ${tag}", "severity": ${severity}}'`, { TASK_ADDRESS })
  await expect(row(page, 5)).toHaveAttribute('data-task-message-state', 'skipped', { timeout: 60_000 })
  await expect(row(page, 5)).toContainText('severity 2')
  await expect(row(page, 6)).toHaveAttribute('data-task-message-state', /waits|running|finished|skipped/, { timeout: 60_000 })
  await expect(row(page, 6)).toContainText(`Severity 4 ${tag}`)
  await check.getByRole('radio', { name: en('cloud.taskStarts.check.kind.always') }).click()
  await check.locator('[data-task-check-save]').click()
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)

  // "Ask for a signature": from now on the first command is refused, and the one that signs is taken
  await page.locator('[data-task-change="signature"]').click()
  const dialog = dialogOf(page, 'signature')
  await dialog.getByRole('button', { name: en('cloud.taskStarts.signature.make') }).click()
  await expect(dialog).toBeHidden()
  const TASK_SECRET = (await page.locator('[data-task-secret] [data-task-told]').textContent())!
  const signed = block('sh', 'openssl dgst')
  expect(JSON.parse(await typed(first.replace('build-1234', `unsigned-${tag}`), { TASK_ADDRESS }))).toMatchObject({ error: { code: 'unauthenticated', details: { reason: 'signature_missing' } } })
  expect(JSON.parse(await typed(signed, { TASK_ADDRESS, TASK_SECRET: `${TASK_SECRET}x` }))).toMatchObject({ error: { details: { reason: 'signature_wrong' } } })
  expect(JSON.parse(await typed(signed, { TASK_ADDRESS, TASK_SECRET }))).toMatchObject({ number: 7, repeated: false })
  await expect(row(page, 7)).toBeVisible({ timeout: 20_000 })
  await page.screenshot({ path: testInfo.outputPath('after-the-guide.png'), fullPage: true })
})
