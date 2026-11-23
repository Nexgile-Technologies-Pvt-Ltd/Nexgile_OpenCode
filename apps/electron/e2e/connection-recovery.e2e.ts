import { test, expect } from './support/fixtures'
import { setUpFakeModel, sendPrompt, transcriptMessage } from './support/chat'
import { startFakeLlmServer } from './support/fake-llm-server'
import { navigateTo } from './support/artifacts'
import type { Page } from '@playwright/test'

async function replaceConnection(window: Page, baseUrl: string) {
  return window.evaluate(async ({ baseUrl }) => {
    const api = (window as any).electronAPI
    const original = (await api.listLlmConnections()).find((c: any) => c.defaultModel === 'original-model')
    const copied = await api.duplicateLlmConnection(original.slug, 'Replacement provider')
    if (!copied.success) throw new Error(copied.error)
    const target = await api.getLlmConnection(copied.slug)
    const saved = await api.saveLlmConnection({ ...target, baseUrl, models: ['replacement-model'], defaultModel: 'replacement-model' })
    if (!saved.success) throw new Error(saved.error)
    // Deleting the current default must promote the remaining connection and
    // immediately move existing chats onto its model as well.
    return await api.deleteLlmConnection(original.slug)
  }, { baseUrl })
}

test('deleting a started chat connection immediately selects the default and continues the conversation', async ({ launch }) => {
  const old = await startFakeLlmServer({ reply: 'Original provider replied.', model: 'original-model' })
  const replacement = await startFakeLlmServer({ reply: 'Replacement provider replied.', model: 'replacement-model' })
  try {
    const { window } = await launch()
    await setUpFakeModel(window, old, 'original-model')
    await sendPrompt(window, 'Remember my blue project')
    await expect(transcriptMessage(window, 'Original provider replied.')).toBeVisible({ timeout: 60_000 })
    await expect(window.getByRole('button', { name: 'Stop response' })).toBeHidden()

    const result = await replaceConnection(window, replacement.baseUrl)
    expect(result.success).toBe(true)
    await expect(window.getByText('Unavailable', { exact: true })).toBeHidden()
    await expect(window.getByRole('button').filter({ hasText: 'replacement-model' }).first()).toBeVisible()
    await expect(transcriptMessage(window, 'Original provider replied.')).toBeVisible()

    await sendPrompt(window, 'Continue my project')
    await expect(transcriptMessage(window, 'Replacement provider replied.')).toBeVisible({ timeout: 60_000 })
    const continuation = replacement.requests.find(r => r.body?.model === 'replacement-model' && JSON.stringify(r.body?.messages).includes('Continue my project'))
    expect(continuation).toBeDefined()
    expect(JSON.stringify(continuation!.body.messages)).toContain('blue project')

    await window.reload()
    await expect(window.getByText('Unavailable', { exact: true })).toBeHidden()
    await expect(window.getByRole('button').filter({ hasText: 'replacement-model' }).first()).toBeVisible()
    await expect(transcriptMessage(window, 'Replacement provider replied.')).toBeVisible()
  } finally {
    await old.close()
    await replacement.close()
  }
})

test('an open project coordinator updates immediately and continues on the default', async ({ launch }) => {
  const old = await startFakeLlmServer({ reply: 'Original coordinator replied.', model: 'original-model' })
  const replacement = await startFakeLlmServer({ reply: 'Replacement coordinator replied.', model: 'replacement-model' })
  try {
    const { window } = await launch()
    await setUpFakeModel(window, old, 'original-model')
    const project = await window.evaluate(async () => {
      const api = (window as any).electronAPI
      const ws = (await api.getWorkspaces())[0].id
      const connection = (await api.listLlmConnections()).find((c: any) => c.defaultModel === 'original-model')
      await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false })
      const project = await api.createProject(ws, { name: 'Recovery project' })
      await api.threads.updateProjectSettings(ws, project.slug, {
        coordinator: { connection: connection.slug, model: 'original-model' },
        threads: { connection: connection.slug, model: 'original-model' },
      })
      return project
    })
    await navigateTo(window, `projects/project/${project.slug}`)
    const input = window.getByTestId('project-chat-input')
    await input.fill('Remember my green project')
    await input.press('Enter')
    await expect(transcriptMessage(window, 'Original coordinator replied.')).toBeVisible({ timeout: 60_000 })
    expect((await replaceConnection(window, replacement.baseUrl)).success).toBe(true)
    await expect(window.getByTestId('project-chat-coordinator-model')).toContainText('replacement-model')
    await input.fill('Continue the green project')
    await input.press('Enter')
    await expect(transcriptMessage(window, 'Replacement coordinator replied.')).toBeVisible({ timeout: 60_000 })
    await expect(transcriptMessage(window, 'Original coordinator replied.')).toBeVisible()
    const continuation = replacement.requests.find(r => r.body?.model === 'replacement-model' && JSON.stringify(r.body?.messages).includes('Continue the green project'))
    expect(continuation).toBeDefined()
    expect(JSON.stringify(continuation!.body.messages)).toContain('Remember my green project')
  } finally {
    await old.close()
    await replacement.close()
  }
})
