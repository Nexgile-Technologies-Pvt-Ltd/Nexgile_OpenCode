/**
 * A file of the app that breaks (#2305; docs/desktop/files-that-break.md): the chats and workspaces are still there after the start, the person reads which files
 * could not be read, and what they held is kept beside them.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

let llm: FakeLlmServer
test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: 'Here is the answer.' }) })
test.afterEach(async () => { await llm.close() })

test('after a power cut everything is there, and a notice names the files that broke', async ({ launch, profile }) => {
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  await sendPrompt(first.window, 'Plan the summer party')
  await expect(transcriptMessage(first.window, 'Here is the answer.')).toBeVisible()
  await first.app.close()

  const config = join(profile.configDir, 'config.json')
  const { workspaces } = JSON.parse(readFileSync(config, 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const root = workspaces[0]!.rootPath.replace(/^~(?=$|[\\/])/, profile.home)
  const labels = join(root, 'labels', 'config.json')
  const halfOfThem = readFileSync(labels, 'utf-8').slice(0, 60)
  writeFileSync(config, '\0'.repeat(600))
  writeFileSync(labels, halfOfThem)

  const { window, pageErrors } = await launch()
  // The workspace, its AI connection and its chat: no onboarding, and no new and empty workspace
  await expect(transcriptMessage(window, 'Plan the summer party')).toBeVisible()
  await expect(transcriptMessage(window, 'Here is the answer.')).toBeVisible()
  const notice = window.getByRole('listitem').filter({ hasText: '2 files of the app could not be read' })
  await expect(notice).toBeVisible({ timeout: 20_000 })
  await expect(notice.getByText('config.json', { exact: true })).toBeVisible()
  await expect(notice.getByText('labels/config.json', { exact: true })).toBeVisible()
  await expect(notice.getByRole('button', { name: /^Show in / })).toBeVisible()
  const kept = readdirSync(profile.configDir).filter(name => name.startsWith('config.json.broken-'))
  expect(kept.map(name => readFileSync(join(profile.configDir, name), 'utf-8'))).toEqual(['\0'.repeat(600)])
  expect(readFileSync(labels, 'utf-8')).toBe(halfOfThem)
  await sendPrompt(window, 'And the winter one')
  await expect(transcriptMessage(window, 'And the winter one')).toBeVisible()
  expect(pageErrors).toEqual([])
})
