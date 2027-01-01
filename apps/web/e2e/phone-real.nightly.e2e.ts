/**
 * MCH-8's normal way with a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`; skipped without the key):
 * an agent builds a phone app from the repository, tries it on a phone of the workspace, finds the wrong word on a button, repairs it and
 * shows the film. `phone-panel.e2e.ts` has the same way with a scripted model, step by step, and says what the phone is here.
 *
 * It prints the calls, the tokens and the seconds. In runner containers only (`NEXGILE_DEV_RUNNERS=provider`).
 */
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { phoneWorkspace, readFile, setLicence, shot, turnOff, turnOn } from './support/workspace-phone.ts'
import { deleteWorkspaces } from './support/workspace.ts'

const TASK = 'This repository is a phone app: "sh build.sh" builds it to build/notes.apk, and app/notes.json says what it shows. One of its buttons has a wrong word. Try the app on a phone of this workspace to find it, repair it, build the app again and install it. Then make a film on the phone in which you sign in with the test account mia@notes.test and the password notes-2026 and add a note with the title Bread, and tell me what you did.'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.beforeEach(async ({ org }) => {
  await turnOn(org)
  await setLicence(org, true)
})
test.afterEach(async ({ org }) => {
  await turnOff(org)
  await deleteWorkspaces(org)
})

test('a real model tries a phone app, finds its wrong word, repairs it and shows the film @nightly', async ({ page, org, fakeGithub, realModel }) => {
  test.setTimeout(15 * 60_000)
  const { folder } = await phoneWorkspace(page, org, { fakeGithub, model: { ...realModel, seesImages: true } })
  const from = Date.now()
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(TASK)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()

  const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
  let asked = 0
  await expect(async () => {
    if (await allow.count() > 0) {
      asked++
      await allow.click()
    }
    await expect(page.getByTestId('screen-film').last()).toBeVisible({ timeout: 500 })
    // The film's card is there and the agent has said its last word
    expect(realModel.proxy.responses.at(-1)).toMatchObject({ toolCalls: 0 })
  }).toPass({ timeout: 12 * 60_000, intervals: [500] })
  const calls = realModel.proxy.responses
  const sum = (of: 'input' | 'cached' | 'output') => calls.reduce((all, call) => all + (call.usage?.[of] ?? 0), 0)
  console.log(`[mch-8] ${realModel.upstreamModel}: ${calls.length} calls, ${sum('input')} tokens read (${sum('cached')} of them from the cache), ${sum('output')} written, ${Math.round((Date.now() - from) / 1000)} s, ${asked} questions to the person`)
  await page.getByTestId('screen-film').last().scrollIntoViewIfNeeded()
  await shot(page, 'phone-real-model')

  expect(calls.map(call => call.status).filter(status => status !== 200)).toEqual([])
  expect(JSON.parse(await readFile(page, `${folder}/app/notes.json`))).toMatchObject({ signIn: 'Sign in' })
})
