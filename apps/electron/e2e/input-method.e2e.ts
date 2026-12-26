/**
 * A person who writes Japanese (`packages/ui/src/lib/input-method.ts`): the name of a new workstream creates it with
 * Enter, and the Enter that only picks the word of the input method used to create it with the half of its name.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { useExistingFolder } from './support/new-project'

let llm: FakeLlmServer
test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: 'ok' }) })
test.afterEach(async () => { await llm.close() })

test('the Enter that picks a Japanese word creates nothing; the next one creates the workstream with its whole name', async ({ launch, profile }) => {
  test.setTimeout(120_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const projects = join(config.workspaces[0]!.rootPath, 'projects')
  const names = () => existsSync(projects)
    ? readdirSync(projects).filter((slug) => existsSync(join(projects, slug, 'config.json')))
      .map((slug) => (JSON.parse(readFileSync(join(projects, slug, 'config.json'), 'utf-8')) as { name: string }).name)
    : []

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, 'code', 'shop-app'))
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeEnabled()
  const name = dialog.getByPlaceholder('Workstream name')
  await name.fill('')

  const system = await window.context().newCDPSession(window)
  await system.send('Input.imeSetComposition', { text: 'みせ', selectionStart: 2, selectionEnd: 2 })
  await window.keyboard.press('Enter')
  await system.send('Input.insertText', { text: '店' })
  await expect(name).toHaveValue('店')
  expect(names()).toEqual([])
  await window.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await expect.poll(names).toEqual(['店'])
  expect(pageErrors).toEqual([])
})
