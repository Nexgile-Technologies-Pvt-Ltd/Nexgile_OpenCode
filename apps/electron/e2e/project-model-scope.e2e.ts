import { test, expect } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { startFakeLlmServer } from './support/fake-llm-server'
import { navigateTo } from './support/artifacts'

test('project model and effort picks leave new regular chat preferences and existing chats unchanged', async ({ launch }) => {
  const llm = await startFakeLlmServer({ reply: 'OK', model: 'regular-model', models: ['regular-model', 'project-model', 'other-project-model'] })
  try {
    const { window } = await launch()
    await setUpFakeModel(window, llm, 'regular-model')
    const fixture = await window.evaluate(async () => {
      const api = (window as any).electronAPI
      const ws = (await api.getWorkspaces())[0].id
      const connection = (await api.listLlmConnections())[0]
      await api.saveLlmConnection({ ...connection, models: ['regular-model', 'project-model', 'other-project-model'] })
      await api.setNewSessionModelChoice('last')
      await api.setModelChoice({ llmConnection: connection.slug, model: 'regular-model', thinkingLevel: 'low' })
      const before = await api.getModelChoice()
      const existing = await api.createSession(ws, { name: 'Existing regular chat', model: 'regular-model', llmConnection: connection.slug })
      await api.sendMessage(existing.id, 'Keep my regular model')
      await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false })
      const project = await api.createProject(ws, { name: 'Scoped models' })
      return { ws, before, existingId: existing.id, project }
    })
    await expect.poll(() => window.evaluate(async (id) => {
      const session = await (window as any).electronAPI.getSessionMessages(id)
      return session.messages.some((message: any) => message.role === 'assistant')
    }, fixture.existingId), { timeout: 60_000 }).toBe(true)
    await window.reload()
    await window.getByTestId('pinned-project-row').filter({ hasText: 'Scoped models' }).click()
    const picker = window.getByTestId('project-chat-coordinator-model')
    // The picker draws again after a model is saved, which can close its menu between the open and the click
    // (Ubuntu, Tests run 48861475829 for the effort; 48910207476 for the second model): open it and choose in one
    // retried step.
    for (const label of ['Project model', 'Other project model']) {
      const item = window.getByRole('menuitem', { name: new RegExp(`^${label} Image input`) })
      await expect(async () => {
        if (await picker.getAttribute('aria-expanded') !== 'true') await picker.click()
        await item.click({ timeout: 1500 })
      }).toPass({ timeout: 15_000 })
      await expect(picker).toContainText(label.toLowerCase().replaceAll(' ', '-'))
      await expect.poll(() => window.evaluate(async () => (window as any).electronAPI.getModelChoice())).toEqual(fixture.before)
    }
    const reasoning = window.getByRole('menuitem', { name: /Extended reasoning depth/ })
    await expect(async () => {
      if (await picker.getAttribute('aria-expanded') !== 'true') await picker.click()
      await reasoning.click({ timeout: 1500 })
      await window.getByRole('menuitem', { name: /^High/ }).click({ timeout: 1500 })
    }).toPass({ timeout: 15_000 })
    await expect(picker).toContainText('High')

    const result = await window.evaluate(async ({ ws, existingId, slug }) => {
      const api = (window as any).electronAPI
      const created = await api.createSession(ws, { name: 'New regular chat' })
      const existing = await api.getSessionMessages(existingId)
      const projects = await api.getProjects(ws)
      return { choice: await api.getModelChoice(), created, existing, project: projects.find((p: any) => p.config.slug === slug) }
    }, { ws: fixture.ws, existingId: fixture.existingId, slug: fixture.project.slug })
    expect(result.choice).toEqual(fixture.before)
    expect(result.created.model).toBe('regular-model')
    expect(result.created.thinkingLevel).toBe('low')
    expect(result.existing.model).toBe('regular-model')
    expect(result.existing.messages.some((message: any) => message.content === 'Keep my regular model')).toBe(true)
    expect(result.project.config.threadSettings.coordinator).toMatchObject({ model: 'other-project-model', effort: 'high' })
    await navigateTo(window, `allSessions/session/${result.created.id}`)
    await expect(window.getByRole('button').filter({ hasText: /regular[- ]model/i }).first()).toBeVisible()
  } finally {
    await llm.close()
  }
})

test('remembered regular chat picks leave unstarted coordinators and an existing empty chat independent', async ({ launch }) => {
  const llm = await startFakeLlmServer({ reply: 'Independent coordinator reply.', model: 'regular-model', models: ['regular-model', 'chat-model'] })
  try {
    const { window } = await launch()
    await setUpFakeModel(window, llm, 'regular-model')
    const fixture = await window.evaluate(async () => {
      const api = (window as any).electronAPI
      const ws = (await api.getWorkspaces())[0].id
      const connection = (await api.listLlmConnections())[0]
      await api.saveLlmConnection({ ...connection, models: ['regular-model', 'chat-model'] })
      await api.setNewSessionModelChoice('last')
      const copied = await api.duplicateLlmConnection(connection.slug, 'Other model connection')
      if (!copied.success) throw new Error(copied.error)
      const otherConnection = await api.getLlmConnection(copied.slug)
      await api.saveLlmConnection({ ...otherConnection, models: ['chat-model'], defaultModel: 'chat-model' })
      await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false })
      const alpha = await api.createProject(ws, { name: 'Alpha coordinator' })
      await api.createProject(ws, { name: 'Beta coordinator' })
      const draft = await api.createSession(ws, { name: 'Independent empty chat' })
      const other = await api.createSession(ws, { name: 'Other empty chat' })
      return { ws, alpha, draftId: draft.id, otherId: other.id, slug: copied.slug }
    })
    await window.reload()
    await window.getByTestId('pinned-project-row').filter({ hasText: 'Alpha coordinator' }).click()
    const picker = window.getByTestId('project-chat-coordinator-model')
    await expect(picker).toContainText('regular-model')

    // This is the same model-setting RPC used by the regular chat picker.
    await window.evaluate(async ({ ws, otherId, slug }) => {
      await (window as any).electronAPI.setSessionModel(otherId, ws, 'chat-model', slug)
    }, fixture)
    await window.getByTestId('pinned-project-row').filter({ hasText: 'Beta coordinator' }).click()
    await expect(picker).toContainText('regular-model')
    await window.getByTestId('pinned-project-row').filter({ hasText: 'Alpha coordinator' }).click()
    await expect(picker).toContainText('regular-model')
    const draft = await window.evaluate(async (id) => (window as any).electronAPI.getSessionMessages(id), fixture.draftId)
    expect(draft.model).toBe('regular-model')

    // Verify the coordinator's actual first request as well as its displayed model.
    const input = window.getByTestId('project-chat-input')
    await input.fill('Confirm the independent coordinator model')
    await input.press('Enter')
    await expect(transcriptMessage(window, 'Independent coordinator reply.')).toBeVisible({ timeout: 60_000 })
    const request = llm.requests.find(r => Array.isArray(r.body?.tools) && JSON.stringify(r.body?.messages).includes('Confirm the independent coordinator model'))
    expect(request?.body.model).toBe('regular-model')
    const choice = await window.evaluate(async () => (window as any).electronAPI.getModelChoice())
    expect(choice.model).toBe('chat-model')
    await window.reload()
    await window.getByTestId('pinned-project-row').filter({ hasText: 'Alpha coordinator' }).click()
    await expect(picker).toContainText('regular-model')
  } finally {
    await llm.close()
  }
})

test('the Settings default model starts both new regular chats and new coordinators', async ({ launch }) => {
  const llm = await startFakeLlmServer({ reply: 'Settings default confirmed.', model: 'regular-model', models: ['regular-model', 'settings-model'] })
  try {
    const { window } = await launch()
    await setUpFakeModel(window, llm, 'regular-model')
    const fixture = await window.evaluate(async () => {
      const api = (window as any).electronAPI
      const ws = (await api.getWorkspaces())[0].id
      const connection = (await api.listLlmConnections())[0]
      // The same save used by Settings > AI > Default model.
      await api.saveLlmConnection({ ...connection, defaultModel: 'settings-model', models: ['regular-model', 'settings-model'] })
      await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false })
      const project = await api.createProject(ws, { name: 'Settings default project' })
      const chat = await api.createSession(ws, { name: 'Settings default chat' })
      return { chat, setting: await api.getNewSessionModelChoice(), project }
    })
    expect(fixture.setting).toBe('default')
    expect(fixture.chat.model).toBe('settings-model')
    await window.reload()
    await window.getByTestId('pinned-project-row').filter({ hasText: 'Settings default project' }).click()
    await expect(window.getByTestId('project-chat-coordinator-model')).toContainText('settings-model')
    const input = window.getByTestId('project-chat-input')
    await input.fill('Check Settings default model')
    await input.press('Enter')
    await expect(transcriptMessage(window, 'Settings default confirmed.')).toBeVisible({ timeout: 60_000 })
    const request = llm.requests.find(r => Array.isArray(r.body?.tools) && JSON.stringify(r.body?.messages).includes('Check Settings default model'))
    expect(request?.body.model).toBe('settings-model')
  } finally {
    await llm.close()
  }
})
