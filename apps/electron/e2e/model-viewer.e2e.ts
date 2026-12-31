/** SHW-8 in the desktop app: a 3D model in the chat's folder opens from the explorer in the viewer, and what is seen goes to the message box. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { glbOf, gltfOf, housing } from '../../../packages/shared/src/model-3d/__tests__/samples'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let llm: FakeLlmServer
test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: 'Noted.' }) })
test.afterEach(async () => { await llm.close() })

test('a 3D model opens from the explorer, says its size, and its picture goes to the chat', async ({ launch, profile }) => {
  const folder = join(profile.home, 'parts')
  mkdirSync(folder)
  writeFileSync(join(folder, 'housing.glb'), glbOf(gltfOf(housing(48))))
  writeFileSync(join(folder, 'damaged.stl'), 'solid')
  // The machines of the tests have no graphics card
  const { app, window, pageErrors } = await launch({ args: ['--enable-unsafe-swiftshader'] })
  await setUpFakeModel(window, llm)
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, folder)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByText('Choose Folder...').click()
  await expect(window.getByText('parts', { exact: true }).first()).toBeVisible()
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  await window.keyboard.press(`${MOD}+Shift+E`)
  const row = (name: string) => window.getByRole('tree').getByRole('treeitem', { name })
  await row('damaged.stl').click()
  await expect(window.getByText('This model cannot be shown')).toBeVisible()
  await window.keyboard.press('Escape')
  await row('housing.glb').click()
  const viewer = window.getByTestId('model-viewer')
  await expect(viewer.getByRole('button', { name: 'From above' })).toBeVisible()
  await expect(viewer.getByTestId('model-facts')).toHaveText('156 triangles · 120 × 84 × 32 mm')
  await viewer.getByRole('button', { name: 'From above' }).click()
  await viewer.getByRole('button', { name: 'Picture for the chat' }).click()
  await window.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(window.getByRole('img', { name: 'housing.png' })).toBeAttached()
  expect(pageErrors).toEqual([])
})
