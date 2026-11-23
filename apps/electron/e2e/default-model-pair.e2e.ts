import { test, expect } from './support/fixtures'
import { setUpFakeModel, sendPrompt, startNewSession, transcriptMessage } from './support/chat'
import { startFakeLlmServer } from './support/fake-llm-server'

test('Settings changes update an untouched new-chat connection/model pair and preserve explicit or started chats', async ({ launch }) => {
  const original = await startFakeLlmServer({ reply: 'Original reply.', model: 'original-model' })
  const replacement = await startFakeLlmServer({ reply: 'Replacement reply.', model: 'replacement-model', models: ['replacement-model', 'updated-model'] })
  try {
    const { window } = await launch()
    await setUpFakeModel(window, original, 'original-model')
    await sendPrompt(window, 'Started before the Settings change')
    await expect(transcriptMessage(window, 'Original reply.')).toBeVisible({ timeout: 60_000 })
    const startedId = new URL(window.url()).searchParams.get('route')!.split('/').at(-1)!
    const fixture = await window.evaluate(async (baseUrl) => {
      const api = (window as any).electronAPI
      const ws = (await api.getWorkspaces())[0].id
      const first = (await api.listLlmConnections())[0]
      const copy = await api.duplicateLlmConnection(first.slug, 'Replacement default')
      if (!copy.success) throw new Error(copy.error)
      const target = await api.getLlmConnection(copy.slug)
      const saved = await api.saveLlmConnection({ ...target, baseUrl, models: ['replacement-model', 'updated-model'], defaultModel: 'replacement-model' })
      if (!saved.success) throw new Error(saved.error)
      const explicit = await api.createSession(ws, { name: 'Explicit original choice', llmConnection: first.slug, model: 'original-model' })
      return { ws, firstSlug: first.slug, firstName: first.name, replacementSlug: copy.slug, explicitId: explicit.id }
    }, replacement.baseUrl)
    await startNewSession(window)
    await expect(window.getByRole('button').filter({ hasText: 'original-model' }).first()).toBeVisible()
    const changed = await window.evaluate(async (slug) => (window as any).electronAPI.setDefaultLlmConnection(slug), fixture.replacementSlug)
    expect(changed.success).toBe(true)
    // No navigation/restart: the existing untouched New chat must immediately follow Settings.
    await expect(window.getByRole('button').filter({ hasText: 'replacement-model' }).first()).toBeVisible()
    await sendPrompt(window, 'Use the replacement default')
    await expect(transcriptMessage(window, 'Replacement reply.')).toBeVisible({ timeout: 60_000 })
    const request = replacement.requests.find(r => r.body?.model === 'replacement-model' && JSON.stringify(r.body?.messages).includes('Use the replacement default'))
    expect(request).toBeDefined()

    const preserved = await window.evaluate(async ({ startedId, explicitId }) => {
      const api = (window as any).electronAPI
      return [await api.getSessionMessages(startedId), await api.getSessionMessages(explicitId)]
    }, { startedId, explicitId: fixture.explicitId })
    for (const chat of preserved) {
      expect(chat.model).toBe('original-model')
      expect(chat.llmConnection).toBe(fixture.firstSlug)
    }

    await startNewSession(window)
    await window.evaluate(async (slug) => {
      const api = (window as any).electronAPI
      const target = await api.getLlmConnection(slug)
      await api.saveLlmConnection({ ...target, defaultModel: 'updated-model' })
    }, fixture.replacementSlug)
    await expect(window.getByRole('button').filter({ hasText: 'updated-model' }).first()).toBeVisible()
    await window.reload()
    await expect(window.getByRole('button').filter({ hasText: 'updated-model' }).first()).toBeVisible()

    // A pick in the chat changes both pieces together, and then stays independent of Settings.
    const picker = window.getByRole('button').filter({ hasText: 'updated-model' }).first()
    const originalProfile = window.getByRole('menuitem', { name: fixture.firstName, exact: true })
    await expect(async () => {
      if (await picker.getAttribute('aria-expanded') !== 'true') await picker.click()
      await expect(originalProfile).toBeVisible({ timeout: 1500 })
    }).toPass({ timeout: 15_000 })
    await originalProfile.hover()
    await window.getByRole('menuitem', { name: /^Original model Image input/ }).click()
    await expect(window.getByRole('button').filter({ hasText: 'original-model' }).first()).toBeVisible()
    const currentId = new URL(window.url()).searchParams.get('route')!.split('/').at(-1)!
    await expect.poll(() => window.evaluate(async (id) => {
      const chat = await (window as any).electronAPI.getSessionMessages(id)
      return { model: chat.model, connection: chat.llmConnection }
    }, currentId)).toEqual({ model: 'original-model', connection: fixture.firstSlug })
    await window.evaluate(async (slug) => {
      const api = (window as any).electronAPI
      const target = await api.getLlmConnection(slug)
      await api.saveLlmConnection({ ...target, defaultModel: 'replacement-model' })
    }, fixture.replacementSlug)
    await expect(window.getByRole('button').filter({ hasText: 'original-model' }).first()).toBeVisible()
  } finally {
    await original.close()
    await replacement.close()
  }
})
