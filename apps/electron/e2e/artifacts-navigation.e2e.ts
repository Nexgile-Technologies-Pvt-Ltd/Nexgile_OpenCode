/**
 * ART-30 (#263): finding artifacts fast, end to end, with a scripted model.
 *
 * - The search palette (Ctrl/Cmd+K) finds artifacts by name ("launch" lists "Launch plan") and by
 *   description, with their type, project and age; Enter opens the viewer, Alt+Enter opens it beside
 *   the chat. The Artifacts tab lists only artifacts. Baselines in light and dark.
 * - Ctrl+] (Control on macOS too) opens the artifact changed last: from Settings (the pop-up closes),
 *   beside the chat on screen, and does nothing (types nothing) while the composer has focus.
 * - Pinning from the chat card's menu moves the card first in the gallery and shows it in the
 *   palette's Pinned group; both survive a restart.
 * - Open in chat on the viewer goes to the chat and turn that made the current version and scrolls
 *   to that version's card, past the later turns.
 * - Rebinding the key in Settings > Shortcuts works at once and after a restart.
 * - A thread's artifact: Open in chat opens the project with the thread's pane, at the turn that made
 *   the current version (v2, the second turn), past a later turn.
 *
 * Baselines (Linux) are in `artifacts-navigation.e2e.ts-snapshots/`.
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, closeSessionDetails } from './support/chat'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openSettingsPage, closeSettings, useInterFont } from './support/settings-dialog'
import { formatViolations, scanAccessibility } from './support/axe'
import { startThreadsWithoutAsking } from './support/project-page'
import {
  allMessagesText,
  lastMessageRole,
  lastUserText,
  offeredToolName,
  startFakeLlmServer,
  type FakeLlmServer,
  type FakeTurn,
} from './support/fake-llm-server'
import {
  ArtifactScript,
  artifactCard,
  createFixtureCall,
  currentWorkspace,
  expectLightAndDark,
  navigateTo,
  openArtifactPage,
  openArtifactsHome,
  seedArtifact,
  versionsOnDisk,
  waitForArtifact,
  waitForRestoredPlace,
} from './support/artifacts'

/** A long answer, so later turns push an earlier one out of view. */
const LONG = Array.from({ length: 36 }, (_, i) => `Note ${i + 1} on the launch, kept for later.`).join('\n\n')
const LAST_LINE = 'Note 36 on the launch, kept for later.'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const sidePanel = (window: Page) => window.getByTestId('artifact-side-panel')
const viewer = (window: Page) => window.getByTestId('artifact-view')
const galleryItems = (window: Page) => window.getByTestId('artifacts-gallery-item')

async function openPalette(window: Page) {
  await window.keyboard.press('ControlOrMeta+K')
  const palette = window.getByRole('dialog').filter({ has: window.getByRole('listbox', { name: 'Results' }) })
  await expect(palette).toBeVisible()
  return palette
}

/** Blurs the composer, so keys reach the app rather than the text box. */
const blur = (window: Page) => window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

test('ART-30: the palette finds artifacts, Ctrl+] opens the latest, pins come first, Open in chat goes to the turn', async ({ launch }) => {
  test.setTimeout(300_000)
  const script = new ArtifactScript('Here is the launch plan.').on('MAKE_PLAN', createFixtureCall('doc'))
  llm = await startFakeLlmServer({ reply: LONG, respond: script.responder })
  const first = await launch()
  const { app, window } = first
  await setUpFakeModel(window, llm)
  // Its baselines draw the app's text in Inter: pick the font the app ships, so the machine's system font does not count
  await useInterFont(window)
  const ws = await currentWorkspace(window)

  // A chat makes "Launch plan", then talks on: three long answers push its card out of view
  await sendPrompt(window, 'MAKE_PLAN for the beta, please.')
  const plan = await waitForArtifact(window, ws, a => a.name === 'Launch plan')
  await expect(artifactCard(window, plan.id, 1)).toBeVisible({ timeout: 60_000 })
  for (const n of [1, 2, 3]) {
    await sendPrompt(window, `Tell me more, part ${n}.`)
    await expect(window.getByText(LAST_LINE)).toHaveCount(n, { timeout: 60_000 })
  }
  const sessionRoute = await window.evaluate(() => location.hash || location.href)
  // Two more, made after it: "Trip budget" last
  await seedArtifact(window, ws, 'mermaid')
  const budget = await seedArtifact(window, ws, 'sheet')

  // ── The search palette ──
  let palette = await openPalette(window)
  const search = palette.getByRole('textbox', { name: 'Search' })
  await search.fill('launch')
  const planOption = palette.getByRole('option', { name: /Launch plan/ })
  await expect(planOption).toBeVisible()
  await expect(planOption).toContainText('Document')
  await expect(planOption).toContainText('ago')
  await expectLightAndDark(app, window, palette, 'art30-palette', { mask: [palette.getByTestId('search-palette-artifact-meta')] })
  await screenshot(window, 'art30-1-palette')
  const axe = await scanAccessibility(window, '[role="dialog"]')
  expect(axe, formatViolations(axe)).toEqual([])
  // By its description too
  await search.fill('one-page')
  await expect(palette.getByRole('option', { name: /Launch plan/ })).toBeVisible()
  // The Artifacts tab: artifacts only
  await search.fill('')
  await palette.getByRole('tab', { name: 'Creations' }).click()
  await expect(palette.getByRole('option')).toHaveCount(3)
  await expect(palette.getByRole('option').first()).toContainText('Trip budget')
  // Enter opens the viewer
  await search.fill('launch')
  await expect(palette.getByRole('option').first()).toContainText('Launch plan')
  await search.press('Enter')
  await expect(viewer(window)).toHaveAttribute('data-artifact-id', plan.id)
  await expect(palette).toBeHidden()

  // ── Ctrl+] opens the artifact changed last: from Settings, the pop-up closes ──
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await expect(window.getByRole('dialog').getByRole('navigation', { name: 'Settings' })).toBeVisible()
  await window.keyboard.press('Control+BracketRight')
  await expect(window.getByRole('dialog')).toBeHidden()
  await expect(viewer(window)).toHaveAttribute('data-artifact-id', budget.config.id)

  // In the chat: inside the composer it types nothing and does nothing
  await navigateTo(window, `allSessions/session/${plan.provenance.sessionId}`)
  const composer = window.locator('[contenteditable="true"]').first()
  // The chat's own new artifact opened beside it as it was made (ART-22)
  const panelShows = () => window.evaluate(() => document.querySelector('[data-testid="artifact-side-panel"]')?.getAttribute('data-artifact-id') ?? null)
  const before = await panelShows()
  expect(before).not.toBe(budget.config.id)
  await composer.click()
  await window.keyboard.press('Control+BracketRight')
  await window.waitForTimeout(800)
  expect(await panelShows()).toBe(before)
  await expect(composer).toHaveText('')
  expect(await window.evaluate(() => location.hash || location.href)).toBe(sessionRoute)
  // Outside it, the latest opens beside the chat
  await blur(window)
  await window.keyboard.press('Control+BracketRight')
  await expect(sidePanel(window)).toHaveAttribute('data-artifact-id', budget.config.id)
  await screenshot(window, 'art30-2-ctrl-bracket-beside-chat')

  // Alt+Enter in the palette opens one beside the chat
  palette = await openPalette(window)
  await palette.getByRole('textbox', { name: 'Search' }).fill('sign-in flow')
  await expect(palette.getByRole('option').first()).toContainText('Sign-in flow')
  await window.keyboard.press('Alt+Enter')
  await expect(palette).toBeHidden()
  await expect(sidePanel(window)).toHaveAttribute('data-artifact-id', /.+/)
  await expect(sidePanel(window)).not.toHaveAttribute('data-artifact-id', budget.config.id)

  // ── Pin from the chat card's menu: first in the gallery and in the palette's Pinned group ──
  const card = artifactCard(window, plan.id, 1)
  await card.scrollIntoViewIfNeeded()
  // The panel beside the chat draws Session details on top of the transcript, over the card's buttons
  await closeSessionDetails(window)
  await card.getByRole('button', { name: 'More for Launch plan' }).click()
  await window.getByRole('menuitem', { name: 'Add to Favorites', exact: true }).click()
  await expect.poll(async () => (await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: { getArtifact(ws: string, id: string): Promise<{ pinned?: boolean } | null> } }).electronAPI
    return (await api.getArtifact(ws, id))?.pinned
  }, { ws: ws.id, id: plan.id }))).toBe(true)
  await openArtifactsHome(window)
  await expect(galleryItems(window).first()).toHaveAttribute('data-artifact-id', plan.id)
  palette = await openPalette(window)
  await expect(palette.getByText('Favorites', { exact: true })).toBeVisible()
  await expect(palette.getByRole('option').first()).toContainText('Launch plan')
  await screenshot(window, 'art30-3-pinned')
  await window.keyboard.press('Escape')

  // ── Open in chat: the chat and turn that made the current version, at its card ──
  await openArtifactPage(window, plan.id)
  await viewer(window).getByRole('button', { name: 'Open in chat', exact: true }).click()
  await expect(artifactCard(window, plan.id, 1)).toBeInViewport({ timeout: 15_000 })
  await expect(window.getByText(LAST_LINE).last()).not.toBeInViewport()
  await screenshot(window, 'art30-4-open-in-chat')

  // ── Rebind Ctrl+] in Settings > Shortcuts ──
  await openSettingsPage(window, 'Shortcuts')
  const dialog = window.getByRole('dialog')
  const cell = window.getByTestId('shortcut-artifacts.openLatest').locator('[data-shortcut-keys]')
  await expect(cell).toContainText(']')
  await dialog.getByRole('button', { name: 'Change shortcut for Open Latest Creation', exact: true }).click()
  await window.keyboard.press('ControlOrMeta+Alt+J')
  await expect(dialog.getByText(/^Also assigned to/)).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(cell).toContainText('J')
  await closeSettings(window)
  await openArtifactsHome(window)
  await window.keyboard.press('Control+BracketRight')
  await window.waitForTimeout(800)
  await expect(viewer(window)).toHaveCount(0)
  await window.keyboard.press('ControlOrMeta+Alt+J')
  await expect(viewer(window)).toHaveAttribute('data-artifact-id', /.+/)
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // ── After a restart: the pin and the new key are still there ──
  const second = await launch()
  const win2 = second.window
  await waitForRestoredPlace(win2)
  // The app reopens where it was (the viewer); go to the gallery once the shell is up
  await expect(async () => {
    await navigateTo(win2, 'artifacts')
    await expect(win2.getByTestId('artifacts-gallery')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await expect(galleryItems(win2).first()).toHaveAttribute('data-artifact-id', plan.id)
  const palette2 = await openPalette(win2)
  await expect(palette2.getByRole('option').first()).toContainText('Launch plan')
  await win2.keyboard.press('Escape')
  await expect(palette2).toBeHidden()
  await expect(async () => {
    await win2.keyboard.press('ControlOrMeta+Alt+J')
    await expect(viewer(win2)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  expect(second.pageErrors).toEqual([])
})

// ─── A thread's artifact ──────────────────────────────────────────────────────

const PLAN_V1 = '# Rollout plan\n\n1. Beta to staff.\n2. Beta to 10% of users.\n3. Everyone.\n'
const PLAN_V2 = '# Rollout plan\n\n1. Beta to staff.\n2. Everyone.\n'

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Plan the rollout')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Rollout plan', task: 'Write the rollout plan as a doc artifact and report it.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function artifactIdIn(body: any): string | undefined {
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool')
  for (const message of tools.reverse()) {
    const text = typeof message.content === 'string' ? message.content : (message.content ?? []).map((p: any) => p?.text ?? '').join('')
    try {
      const json = JSON.parse(text)
      if (typeof json?.id === 'string') return json.id
    } catch { /* not a write result */ }
  }
  return undefined
}

function lastToolCalled(body: any): string | undefined {
  const calls = ((body.messages ?? []) as any[]).filter(m => m.role === 'assistant' && m.tool_calls?.length)
  return calls.at(-1)?.tool_calls.at(-1)?.function?.name
}

/** The thread: v1, then "Make it shorter" → v2, then "Tell me more" → a long answer. */
function thread(body: any, report: string): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Rollout plan"')) return undefined
  const create = offeredToolName(body, /create_artifact$/)
  const update = offeredToolName(body, /update_artifact$/)
  if (!create || !update) return undefined
  const text = lastUserText(body)
  if (lastMessageRole(body) === 'user') {
    if (text.includes('Tell me more')) return { content: LONG }
    if (text.includes('Make it shorter')) return { toolCalls: [{ name: update, arguments: { id: artifactIdIn(body), base: 1, content: PLAN_V2, changeNote: 'Shorter' } }] }
    return { toolCalls: [{ name: create, arguments: { type: 'doc', name: 'Rollout plan', description: 'Who gets the beta when.', icon: 'rocket', content: PLAN_V1 } }] }
  }
  const last = lastToolCalled(body)
  if (lastMessageRole(body) === 'tool' && (last === create || last === update)) {
    const shorter = last === update
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: shorter ? 'Made it shorter.' : 'Wrote the rollout plan.', did: 'Wrote the artifact.', artifacts: [artifactIdIn(body)] } }] }
  }
  return { content: 'Reported.' }
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

const threadOf = (window: Page, projectSlug: string) => window.evaluate(async (slug) => {
  const api = (window as unknown as { electronAPI: any }).electronAPI
  const [workspace] = await api.getWorkspaces()
  const state = await api.threads.getProject(workspace.id, slug)
  return state.threads[0] as { id: string; running?: unknown }
}, projectSlug)

test('ART-30: Open in chat on a thread\'s artifact opens the thread pane at the turn that made the current version', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report)
      return undefined
    },
  })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  // A git folder, trusted, so the thread works in a worktree of its own
  const folder = join(profile.home, 'code', 'rollout')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  git(folder, ['config', 'user.email', 'dev@example.com'])
  git(folder, ['config', 'user.name', 'Dev'])
  writeFileSync(join(folder, 'README.md'), '# Rollout\n')
  git(folder, ['add', '.'])
  git(folder, ['commit', '-qm', 'init'])

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await startThreadsWithoutAsking(window)
  const ws = await currentWorkspace(window)
  const project = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    return { id: projects[0].config.id as string, slug: projects[0].config.slug as string }
  })

  // The thread writes v1; in its pane, asked for a shorter one it writes v2; then a long answer
  const input = window.getByTestId('project-chat-input')
  await input.fill('Plan the rollout, please.')
  await input.press('Enter')
  const rollout = await waitForArtifact(window, ws, a => a.name === 'Rollout plan', 90_000)
  expect(rollout.provenance).toMatchObject({ place: 'thread', projectId: project.id })
  await expect.poll(async () => !!(await threadOf(window, project.slug)).running, { timeout: 60_000 }).toBe(false)
  await window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Rollout plan' }).getByText('Rollout plan', { exact: true }).first().click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  const say = async (words: string) => {
    await pane.locator('[contenteditable="true"]').first().click()
    await window.keyboard.type(words)
    await pane.getByRole('button', { name: 'Send message' }).click()
  }
  await say('Make it shorter, please.')
  await expect.poll(() => versionsOnDisk(ws, rollout.id), { timeout: 60_000 }).toEqual([1, 2])
  await expect.poll(async () => !!(await threadOf(window, project.slug)).running, { timeout: 60_000 }).toBe(false)
  await say('Tell me more about the risks.')
  await expect(pane.getByText(LAST_LINE)).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => !!(await threadOf(window, project.slug)).running, { timeout: 60_000 }).toBe(false)

  // Away from the project, the viewer's Open in chat comes back to the thread pane at v2's card
  await openArtifactPage(window, rollout.id)
  await viewer(window).getByRole('button', { name: 'Open in chat', exact: true }).click()
  await expect(window.getByTestId('project-workspace')).toHaveAttribute('data-project-slug', project.slug)
  await expect(pane).toBeVisible()
  // The transcript's card (the pane's header lists the artifact too, above the chat)
  const v2Card = pane.locator(`[data-testid="artifact-card"][data-artifact-id="${rollout.id}"][data-artifact-version="2"]`).last()
  await expect(pane.locator(`[data-testid="artifact-card"][data-artifact-id="${rollout.id}"][data-artifact-version="2"]`)).toHaveCount(2)
  await expect(v2Card).toBeInViewport({ timeout: 15_000 })
  await expect(pane.getByText(LAST_LINE)).not.toBeInViewport()
  await screenshot(window, 'art30-5-thread-open-in-chat')
  expect(pageErrors).toEqual([])
})
