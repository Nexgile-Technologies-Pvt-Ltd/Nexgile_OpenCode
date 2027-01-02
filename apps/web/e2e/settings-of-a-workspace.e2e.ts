/**
 * What an owner saves in the settings of a workspace, in a real one (#2305, docs/cloud-features.md). The app writes these files beside the settings of its runner,
 * and the same rules that keep the commands of an agent away from there once kept the app out too: Settings, Modes said "This path is not available to the agent
 * in the cloud." and lost what was typed. Here each setting is saved, is there after a reload, and is there for the next chat.
 */
import type { Page } from '@playwright/test'
import type { ElectronAPI } from '../../../packages/app-ui/src/shared/types.ts'
import { allMessagesText, systemPromptText } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { sleeperOf } from './support/opened-anew.ts'
import { RPC } from './support/runner-sockets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { createAndOpen, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(300_000)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const at = (page: Page, id: string) => page.getByTestId(id)
const openModes = async (page: Page, address: string) => {
  await page.goto(`${address}?route=settings%2Fmodes`)
  await expect(at(page, 'mode-fields')).toBeVisible({ timeout: 60_000 })
}
const pick = async (page: Page, slug: string) => {
  await at(page, 'mode-select-trigger').click()
  await at(page, `mode-option-${slug}`).click()
  await expect(at(page, 'mode-fields')).toHaveAttribute('data-mode', slug)
}
/** Typed as a person does, and saved as the field is left. */
const type = async (page: Page, id: string, words: string) => {
  await at(page, id).fill(words)
  await at(page, id).press('Tab')
}

test('the modes of a workspace: one of its own, a changed built-in one and what holds in all, saved and there for the next chat', async ({ page, org, fakeGithub, scriptedModel }) => {
  const heard: string[] = []
  const model = await scriptedModel((body) => {
    if (hasTools(body)) heard.push(systemPromptText(body) + allMessagesText(body))
    return { content: 'Fine.' }
  })
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await createAndOpen(page, org, { model }, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
  const address = new URL(page.url()).pathname
  const project = page.url()
  await openModes(page, address)

  await at(page, 'add-mode-button').click()
  const dialog = at(page, 'create-mode-dialog')
  await dialog.locator('#new-mode-name').fill('Docs Writer')
  await expect(dialog.locator('#new-mode-slug')).toHaveValue('docs-writer')
  await at(page, 'create-mode-source-global').check()
  await dialog.locator('#new-mode-role').fill('You write for people who have never seen this product.')
  await expectNoSeriousViolations(page)
  await at(page, 'create-mode-submit').click()
  await expect(dialog).toBeHidden()
  await expect(at(page, 'mode-fields')).toHaveAttribute('data-mode', 'docs-writer')
  await type(page, 'docs-writer-custom-instructions-textarea', 'One thought in each sentence.')

  await pick(page, 'code')
  await expect(at(page, 'code-prompt-textarea')).toHaveValue(/^You are Nexgile Code/)
  const builtIn = await at(page, 'code-prompt-textarea').inputValue()
  await type(page, 'code-prompt-textarea', 'You change as little as you can.')
  await type(page, 'global-custom-instructions-textarea', 'Say what you did not check.')

  // All of it was saved in the workspace, not only in this page
  await openModes(page, address)
  await pick(page, 'docs-writer')
  await expect(at(page, 'docs-writer-prompt-textarea')).toHaveValue('You write for people who have never seen this product.')
  await expect(at(page, 'docs-writer-custom-instructions-textarea')).toHaveValue('One thought in each sentence.')
  await expect(at(page, 'global-custom-instructions-textarea')).toHaveValue('Say what you did not check.')
  await at(page, 'preview-prompt-button').click()
  const prompt = at(page, 'system-prompt-text')
  for (const words of ['never seen this product', 'One thought in each sentence.', 'Say what you did not check.']) await expect(prompt).toContainText(words, { timeout: 30_000 })
  await page.keyboard.press('Escape')
  await pick(page, 'code')
  await expect(at(page, 'code-prompt-textarea')).toHaveValue('You change as little as you can.')
  await at(page, 'role-definition-reset').click()
  await expect(at(page, 'code-prompt-textarea')).toHaveValue(builtIn)

  // The next chat hears what holds in all modes
  await page.goto(project)
  await at(page, 'project-chat-input').fill('Say hello.')
  await at(page, 'project-chat-input').press('Enter')
  await expect.poll(() => heard.some(words => words.includes('Say what you did not check.')), { timeout: 60_000 }).toBe(true)

  await openModes(page, address)
  await pick(page, 'docs-writer')
  await at(page, 'delete-mode-button').click()
  await at(page, 'delete-mode-confirm').click()
  await expect(at(page, 'delete-mode-dialog')).toBeHidden()
  await openModes(page, address)
  await expect(at(page, 'code-prompt-textarea')).toHaveValue(builtIn)
  await at(page, 'mode-select-trigger').click()
  await expect(at(page, 'mode-option-code')).toBeVisible()
  await expect(at(page, 'mode-option-docs-writer')).toHaveCount(0)
})

/** Runs in the page: what each of these settings is now, by the app's own calls. */
const settingsNow = (page: Page) => page.evaluate(async () => {
  const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
  const id = (await api.getWorkspaces())[0]!.id
  const [steering, agents, hooks, skills, ignore, memory] = await Promise.all([
    api.listSteering(id), api.listCustomAgents(id), api.listHooks(id), api.getSkillsSettings(id), api.getAgentIgnoreSettings(), api.getMemoryOverview(id),
  ])
  return {
    steering: steering.files.filter(file => file.scope === 'global').map(file => `${file.name}: ${file.body.trim()}`),
    agents: agents.agents.filter(agent => agent.scope === 'user').map(agent => agent.id),
    hooks: hooks.hooks.filter(hook => hook.scope === 'global').map(hook => `${hook.id} ${hook.hook.enabled ? 'on' : 'off'}`),
    skills: skills!.skills.filter(skill => skill.slug === 'say-hello').map(skill => skill.source),
    ignored: ignore.globalFileContent,
    notes: memory.global.entries.map(entry => entry.content),
  }
})

test('every other setting for all projects of a workspace is saved there: steering, agents, hooks, skills, ignored files and notes', async ({ page, org, fakeGithub, scriptedModel }) => {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await createAndOpen(page, org, { model: await scriptedModel(() => ({ content: 'Fine.' })) }, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
  const address = new URL(page.url()).pathname
  const before = await settingsNow(page)
  expect(before).toEqual({ steering: [], agents: [], hooks: [], skills: [], ignored: '', notes: [] })

  // One after the other, and each says by itself whether it was saved
  const came = await page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const id = (await api.getWorkspaces())[0]!.id
    const saves: Record<string, () => Promise<unknown>> = {
      steering: () => api.createSteering(id, undefined, 'global', { name: 'style', inclusion: 'always', body: 'One.' }).then(() => api.saveSteering(id, undefined, 'global', 'style', { name: 'style', inclusion: 'always', body: 'Two.' })),
      agent: () => api.createCustomAgent(id, undefined, { scope: 'user', id: 'helper' }),
      hook: () => api.saveHook(id, { scope: 'global', id: 'says', hook: { name: 'Says', trigger: 'promptSubmit', action: { type: 'shell', command: 'true' } } }).then(() => api.setHookEnabled(id, 'global', 'says', false)),
      skill: () => api.createSkill(id, { name: 'say-hello', description: 'Says hello.', location: 'global' }).then(() => api.setSkillOverride(id, { name: 'say-hello', scope: 'machine', state: 'off' })),
      ignored: () => api.saveGlobalIgnoreFile('*.key\n'),
      notes: () => api.writePreferences(JSON.stringify({ notes: '- Drinks tea' })).then((saved) => { if (!saved.success) throw new Error(saved.error) }),
    }
    const answers: Record<string, string> = {}
    for (const [name, save] of Object.entries(saves)) answers[name] = await save().then(() => 'saved', (error: Error) => error.message)
    return answers
  })
  expect(came).toEqual({ steering: 'saved', agent: 'saved', hook: 'saved', skill: 'saved', ignored: 'saved', notes: 'saved' })
  await openModes(page, address)
  expect(await settingsNow(page)).toEqual({ steering: ['style: Two.'], agents: ['helper'], hooks: ['says off'], skills: ['global'], ignored: '*.key\n', notes: ['Drinks tea'] })

  // And taken away again
  await page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const id = (await api.getWorkspaces())[0]!.id
    await api.deleteSteering(id, undefined, 'global', 'style')
    await api.deleteHook(id, 'global', 'says')
    await api.deleteSkillAt(id, { slug: 'say-hello', source: 'global' })
    await api.saveGlobalIgnoreFile('')
    for (const entry of (await api.getMemoryOverview(id)).global.entries) await api.deleteMemoryEntry(id, { scope: 'global', id: entry.id })
  })
  expect(await settingsNow(page)).toEqual({ ...before, agents: ['helper'] })
})

test('on a slow line no text of a mode lands in the next one, and no change undoes the one before', async ({ page, org, fakeGithub, scriptedModel }) => {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await createAndOpen(page, org, { model: await scriptedModel(() => ({ content: 'Fine.' })) }, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
  const held: Array<() => void> = []
  let isSlow = false
  await page.routeWebSocket(RPC, (fromPage) => {
    const runner = fromPage.connectToServer()
    fromPage.onMessage((message) => {
      if (isSlow && typeof message === 'string' && message.includes('"modes:save')) held.push(() => runner.send(message))
      else runner.send(message)
    })
  })
  const address = new URL(page.url()).pathname
  await openModes(page, address)
  await page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const mode = { slug: 'docs-writer', name: 'Docs Writer', roleDefinition: 'You write.', groups: ['read', 'edit', 'command', 'mcp'], source: 'global' } as const
    await api.saveCustomMode((await api.getWorkspaces())[0]!.id, undefined, mode.slug, { ...mode, groups: [...mode.groups] }, { isNew: true })
  })
  await openModes(page, address)

  await pick(page, 'code')
  isSlow = true
  await type(page, 'code-prompt-textarea', 'You change little.')
  await type(page, 'code-description-textfield', 'Small changes')
  await type(page, 'code-custom-instructions-textarea', 'Name each file.')
  // Nothing is saved yet: the other mode still has its own texts
  await pick(page, 'docs-writer')
  const own = at(page, 'docs-writer-custom-instructions-textarea')
  await expect(own).toHaveValue('')
  await expect(at(page, 'docs-writer-prompt-textarea')).toHaveValue('You write.')
  await at(page, 'edit-tools-button').click()
  // `uncheck` looks at the box right after the press: it shows at once what was pressed
  for (const group of ['command', 'mcp']) await at(page, `tool-group-${group}`).getByRole('checkbox').uncheck()
  await type(page, 'docs-writer-custom-instructions-textarea', 'One.')
  await own.fill('One. Two.')

  isSlow = false
  expect(held.length).toBeGreaterThan(0)
  for (const send of held.splice(0)) send()
  const saved = () => page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const { customModes, modePrompts } = await api.listModes((await api.getWorkspaces())[0]!.id)
    const [mode] = customModes
    return { code: modePrompts.code, groups: mode?.groups, words: mode?.customInstructions }
  })
  const code = { roleDefinition: 'You change little.', description: 'Small changes', customInstructions: 'Name each file.' }
  await expect.poll(saved, { timeout: 30_000 }).toEqual({ code, groups: ['read', 'edit'], words: 'One.' })
  // What was typed since is still there, and is saved with the next step
  await expect(own).toHaveValue('One. Two.')
  await own.press('Tab')
  await expect.poll(saved, { timeout: 30_000 }).toEqual({ code, groups: ['read', 'edit'], words: 'One. Two.' })
})

test('what one window changes in the settings of a workspace, the windows that stand open beside it show without a reload, and none of them takes out what the other added', async ({ page, org, fakeGithub, scriptedModel }) => {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const model = await scriptedModel(() => undefined, { reply: 'Fine.' })
  await createAndOpen(page, org, { model }, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
  const [address, project] = [new URL(page.url()).pathname, page.url()]

  // one window in an empty chat, as a colleague has it, and one in the same settings
  const chat = await page.context().newPage()
  await chat.goto(project)
  await at(chat, 'project-threads-button').click({ timeout: 60_000 })
  await at(chat, 'threads-panel-new-chat').click()
  await expect(chat.locator('[contenteditable="true"]').first()).toBeVisible()
  const beside = await page.context().newPage()
  for (const one of [page, beside]) await one.goto(`${address}?route=settings%2Fworkspace`)
  const workflows = (on: Page) => on.getByRole('switch', { name: en('settings.workspace.useWorkflows') })
  for (const one of [page, beside]) await expect(workflows(one)).toBeChecked({ timeout: 60_000 })
  await workflows(page).click()
  await expect(workflows(beside)).not.toBeChecked()
  await workflows(beside).click()
  await expect(workflows(page)).toBeChecked()

  // the suggestions for a first message are saved as one list
  for (const one of [page, beside]) await one.goto(`${address}?route=settings%2Fai`)
  const label = (on: Page) => on.getByLabel(en('settings.ai.chatStarters.label'), { exact: true })
  for (const one of [page, beside]) {
    await one.getByRole('button', { name: en('settings.ai.advancedDesc') }).click({ timeout: 60_000 })
    await expect(label(one)).toBeVisible()
  }
  const starter = (on: Page, words: string) => on.getByRole('dialog').getByText(words, { exact: true })
  for (const [one, words] of [[page, 'Open questions'], [beside, 'What is new']] as const) {
    await label(one).fill(words)
    await one.getByRole('textbox', { name: en('settings.ai.chatStarters.prompt'), exact: true }).fill(`${words}, please`)
    await one.getByRole('button', { name: en('settings.ai.chatStarters.add') }).click()
    for (const other of [page, beside]) await expect(starter(other, words)).toBeVisible()
    await expect(chat.getByText(words, { exact: true })).toBeVisible()
  }
  for (const one of [page, beside]) await expect(starter(one, 'Open questions')).toBeVisible()
  await expect(chat.getByText('Open questions', { exact: true })).toBeVisible()
})

test('a window whose computer slept while others worked shows what they changed once it is awake: the chats, the modes, the commands', async ({ page, org, fakeGithub, scriptedModel }) => {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const model = await scriptedModel(() => undefined, { reply: 'Fine.' })
  await createAndOpen(page, org, { model }, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
  const address = new URL(page.url()).pathname
  const old = await page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    return (await api.createSession((await api.getWindowWorkspace())!, { name: 'Notes of March' })).id
  })

  const open = async (route: string) => {
    const tab = await page.context().newPage()
    const sleeps = await sleeperOf(tab)
    await tab.goto(`${address}?route=${encodeURIComponent(route)}`)
    return { tab, sleeps }
  }
  const [chats, modes, commands] = [await open('allSessions'), await open('settings/modes'), await open('settings/slash-commands')]
  const chat = (name: string) => chats.tab.getByText(name, { exact: true })
  const command = at(commands.tab, 'slash-command-row').filter({ hasText: 'tidy-up' })
  await expect(chat('Notes of March').first()).toBeVisible({ timeout: 60_000 })
  await expect(at(modes.tab, 'mode-fields')).toBeVisible({ timeout: 60_000 })
  await expect(at(commands.tab, 'builtin-commands')).toBeVisible({ timeout: 60_000 })
  for (const { sleeps } of [chats, modes, commands]) await sleeps(true)

  await page.evaluate(async (gone) => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const workspace = (await api.getWindowWorkspace())!
    await api.deleteSession(gone)
    await api.createSession(workspace, { name: 'Notes of April' })
    await api.saveCustomMode(workspace, undefined, 'night-shift', { slug: 'night-shift', name: 'Night shift', roleDefinition: 'You work while others sleep.', groups: ['read'], source: 'global' }, { isNew: true })
    await api.createCommandFile(workspace, undefined, { name: 'tidy-up', scope: 'global', description: 'Tidies up', body: 'Tidy up.' } as never)
  }, old)
  await expect(chat('Notes of March').first()).toBeVisible()
  await expect(command).toHaveCount(0)

  for (const { sleeps } of [chats, modes, commands]) await sleeps(false)
  await expect(chat('Notes of April').first()).toBeVisible({ timeout: 30_000 })
  await expect(chat('Notes of March')).toHaveCount(0)
  await expect(command).toBeVisible()
  await at(modes.tab, 'mode-select-trigger').click()
  await expect(at(modes.tab, 'mode-option-night-shift')).toBeVisible()
})
