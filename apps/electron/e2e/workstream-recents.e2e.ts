/**
 * Where a workstream's chats are listed while Threads is on (as in Claude's projects).
 *
 * The fake model plays the coordinator (starts one thread) and the thread (starts a helper chat
 * with spawn_session, then reports finished). A plain chat is moved into the workstream from its
 * menu. Then:
 * - the sidebar's Recents and Search's Recents hold neither the thread, its helper chat nor the
 *   moved chat; a query still finds the thread, labelled with its workstream, and opens it in its
 *   thread pane, which lists the helper chat;
 * - archived, the workstream keeps them (Recents still holds none of them);
 * - deleted (its dialog says so), the thread's chat, its helper chat and the coordinator's chat go
 *   with it, and the moved chat is kept, unlinked, back in Recents.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { openProjectSettings, startThreadsWithoutAsking } from './support/project-page'

const TASK = 'Build the todo CLI'
const HELPER = 'Helper: write the tests'
const PLAIN = 'Moved plain chat'
const LOOSE = 'Loose plain chat'
let llm: FakeLlmServer

function coordinator(body: any, startThread: string): FakeTurn {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes(TASK)) {
    return { toolCalls: [{ name: startThread, arguments: { title: TASK, task: 'Write todo.js with add, list and done.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn {
  const spawn = offeredToolName(body, /spawn_session$/)
  const all = JSON.stringify(body.messages ?? [])
  const spawned = /spawn_session/.test(all.replace(/"name":"[^"]*spawn_session[^"]*","description/g, ''))
  const reported = all.includes('report_to_project","arguments') || all.includes('"outcome"')
  if (lastMessageRole(body) === 'user' && spawn && !spawned) {
    return { toolCalls: [{ name: spawn, arguments: { name: HELPER, prompt: 'Reply with: ok' } }] }
  }
  if (!reported && lastMessageRole(body) === 'tool') {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'todo.js written.', asked: 'todo CLI', did: 'Wrote todo.js.', assumed: [], could_not_reach: [], done_when: [] } }] }
  }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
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
})
test.afterEach(async () => { await llm.close() })

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

const api = <T,>(window: Page, fn: string, ...args: unknown[]) => window.evaluate(async ({ fn, args }) => {
  const a = (window as unknown as { electronAPI: any }).electronAPI
  const [workspace] = await a.getWorkspaces()
  const parts = fn.split('.')
  const target = parts.length > 1 ? a[parts[0]] : a
  return await target[parts[parts.length - 1]](...args.map((x: unknown) => (x === '$ws' ? workspace.id : x)))
}, { fn, args }) as Promise<T>

interface SessionRow { id: string; name?: string; projectId?: string; parentSessionId?: string; hidden?: boolean }
const sessions = (window: Page) => api<SessionRow[]>(window, 'getSessions')

/** The session ids the sidebar lists under Recents (none while it has no Recents section). */
const sidebarRecents = (window: Page) => window.evaluate(() => {
  for (const section of Array.from(document.querySelectorAll('section'))) {
    const head = section.querySelector(':scope > div > button[aria-expanded]')
    if (head && (head.textContent ?? '').trim() === 'Recents') {
      return Array.from(section.querySelectorAll('[data-session-id]')).map(r => r.getAttribute('data-session-id') ?? '')
    }
  }
  return []
})

/** The titles Search lists, by section (empty query unless one is given). */
async function searchSections(window: Page, query = ''): Promise<Record<string, string[]>> {
  await window.getByRole('button', { name: /^Search/ }).first().click()
  await expect(window.getByRole('listbox')).toBeVisible()
  if (query) await window.keyboard.type(query)
  await window.waitForTimeout(500)
  const sections = await window.evaluate(() => {
    const out: Record<string, string[]> = {}
    const box = document.querySelector('[role="listbox"]')
    for (const row of Array.from(box?.querySelectorAll('[data-palette-index]') ?? [])) {
      const heading = row.parentElement?.firstElementChild?.textContent?.trim() ?? ''
      const title = row.querySelector('[role="option"] .truncate')?.textContent?.trim() ?? ''
      ;(out[heading] ??= []).push(title)
    }
    return out
  })
  return sections
}
const closeSearch = async (window: Page) => {
  await window.keyboard.press('Escape')
  await expect(window.getByRole('listbox')).toHaveCount(0)
}

test('a workstream keeps its chats out of Recents, opens its threads in place and deletes them with it', async ({ launch, profile }) => {
  test.setTimeout(6 * 60_000)
  const pageErrors: string[] = []
  const folder = join(profile.home, 'code', 'todo')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'README.md'), '# todo\n')
  const git = (...a: string[]) => execFileSync('git', a, { cwd: folder, env: { ...process.env, GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@example.com' } })
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'start')

  const { app, window } = await launch()
  window.on('pageerror', error => pageErrors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
  await completeOnboardingWithFakeLlm(window, llm)
  await api(window, 'threads.setSettings', { enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
  // Two plain chats, named (the fake model's titles would all read "ok")
  const chatIds: string[] = []
  for (const name of [LOOSE, PLAIN]) {
    if (chatIds.length > 0) {
      await window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New\b/ }).click()
      await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
    }
    await sendPrompt(window, name)
    let id = ''
    await expect.poll(async () => {
      const fresh = (await sessions(window)).filter(s => !s.hidden && !s.projectId && !chatIds.includes(s.id) && (s as { lastMessageRole?: string }).lastMessageRole === 'assistant')
      id = fresh[0]?.id ?? ''
      return fresh.length
    }, { timeout: 30_000 }).toBe(1)
    await window.evaluate(async ({ id, name }) => {
      await (window as unknown as { electronAPI: any }).electronAPI.sessionCommand(id, { type: 'rename', name })
    }, { id, name })
    chatIds.push(id)
  }
  const [looseId, plainId] = chatIds as [string, string]
  const loose = { id: looseId }
  const plain = { id: plainId }
  await expect.poll(async () => (await sessions(window)).filter(s => chatIds.includes(s.id)).map(s => s.name).sort()).toEqual([LOOSE, PLAIN].sort())

  // A workstream on the folder, trusted, asked for one thread
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  await startThreadsWithoutAsking(window)
  const [project] = await api<Array<{ config: { id: string; slug: string; name: string } }>>(window, 'getProjects', '$ws')
  const { id: projectId, slug, name: workstreamName } = project!.config
  await window.getByTestId('project-chat-input').fill(TASK)
  await window.getByTestId('project-chat-input').press('Enter')

  let threadSession = ''
  let coordinatorSession = ''
  let helperSession = ''
  await expect.poll(async () => {
    const state = await api<{ threads: Array<{ sessionId?: string; lastReport?: unknown }>; coordinatorSessionId?: string }>(window, 'threads.getProject', '$ws', slug)
    const th = state.threads[0]
    const helper = th?.sessionId ? (await sessions(window)).find(s => s.parentSessionId === th.sessionId) : undefined
    threadSession = th?.sessionId ?? ''
    coordinatorSession = state.coordinatorSessionId ?? ''
    helperSession = helper?.id ?? ''
    return !!(threadSession && helperSession && coordinatorSession && th?.lastReport)
  }, { timeout: 120_000, intervals: [2000] }).toBe(true)
  expect((await sessions(window)).find(s => s.id === threadSession)?.projectId).toBe(projectId)

  // The plain chat moves into the workstream from its menu
  await window.locator(`[data-session-id="${plain.id}"]`).first().click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Workstreams' }).hover()
  await window.getByRole('menuitem', { name: workstreamName, exact: true }).click()
  await expect.poll(async () => (await sessions(window)).find(s => s.id === plain.id)?.projectId).toBe(projectId)

  // Sidebar Recents: only the loose chat
  await expect.poll(() => sidebarRecents(window)).toEqual([loose.id])

  // Search's Recents: neither the thread, its helper nor the moved chat
  const empty = await searchSections(window)
  expect(empty.Recents ?? []).toContain(LOOSE)
  for (const title of [TASK, HELPER, PLAIN]) expect(empty.Recents ?? []).not.toContain(title)
  await closeSearch(window)

  // A query finds the thread, labelled with its workstream; it opens in its thread pane
  await window.getByRole('button', { name: /^Search/ }).first().click()
  await window.keyboard.type('todo CLI')
  const row = window.locator('[data-palette-index]').filter({ hasText: TASK }).first()
  await expect(row).toBeVisible()
  await expect(row.getByTestId('search-palette-session-workstream')).toHaveText(workstreamName)
  await row.click()
  await expect(window.getByRole('listbox')).toHaveCount(0)
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  await expect(pane).toContainText(TASK)
  // On the workstream's page, beside its chat
  await expect(window.getByRole('heading', { name: workstreamName, level: 1 })).toBeVisible()
  await expect(window.getByTestId('project-chat')).toBeVisible()

  // The pane lists the helper chat it started; it opens as a chat
  const helpers = pane.getByTestId('thread-helper-chats')
  await expect(helpers).toBeVisible()
  const helperRow = helpers.locator(`[data-testid="thread-helper-chat"][data-session-id="${helperSession}"]`)
  await expect(helperRow).toContainText(HELPER)
  await helperRow.click()
  await expect(pane).toHaveCount(0)
  await expect(transcriptMessage(window, 'Reply with: ok')).toBeVisible()

  // A loose chat still opens as a chat from Search
  await window.getByRole('button', { name: /^Search/ }).first().click()
  await window.keyboard.type(LOOSE)
  const looseRow = window.locator('[data-palette-index]').filter({ hasText: LOOSE }).first()
  await expect(looseRow.getByTestId('search-palette-session-workstream')).toHaveCount(0)
  await looseRow.click()
  await expect(transcriptMessage(window, LOOSE)).toBeVisible()

  // Archived: the workstream keeps its chats; Recents still holds none of them
  await api(window, 'archiveProject', '$ws', slug)
  await expect.poll(async () => (await api<Array<{ config: { archivedAt?: number } }>>(window, 'getProjects', '$ws'))[0]?.config.archivedAt).toBeTruthy()
  await window.waitForTimeout(800)
  expect(await sidebarRecents(window)).toEqual([loose.id])
  const archived = await searchSections(window)
  for (const title of [TASK, HELPER, PLAIN]) expect(archived.Recents ?? []).not.toContain(title)
  await closeSearch(window)
  await api(window, 'unarchiveProject', '$ws', slug)
  await expect.poll(async () => (await api<Array<{ config: { archivedAt?: number } }>>(window, 'getProjects', '$ws'))[0]?.config.archivedAt).toBeFalsy()

  // Deleted: the dialog says which chats go and which stay
  await window.getByTestId('pinned-project-row').first().click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await openProjectSettings(window, 'advanced')
  await window.getByRole('button', { name: 'Delete Workstream' }).click()
  const confirm = window.getByTestId('project-delete-dialog')
  await expect(confirm.getByText("Its threads' chats, the coordinator's chat, and chats they started", { exact: true })).toBeVisible()
  await expect(confirm.getByText('Other chats, unlinked from the workstream', { exact: true })).toBeVisible()
  await confirm.getByRole('checkbox', { name: 'Also delete worktrees with unpushed work' }).check()
  await confirm.getByRole('button', { name: 'Delete Workstream' }).click()
  await expect(confirm).toBeHidden()

  await expect.poll(async () => (await api<unknown[]>(window, 'getProjects', '$ws')).length).toBe(0)
  await expect.poll(async () => {
    const ids = new Set((await sessions(window)).map(s => s.id))
    return [threadSession, helperSession, coordinatorSession].filter(id => ids.has(id))
  }).toEqual([])
  const after = await sessions(window)
  expect(after.find(s => s.id === plain.id)?.projectId ?? null).toBeNull()
  expect(after.some(s => s.id === loose.id)).toBe(true)
  // The moved chat is back in Recents, in this window and on disk
  await expect.poll(async () => [...await sidebarRecents(window)].sort()).toEqual([loose.id, plain.id].sort())
  const back = await searchSections(window)
  expect(back.Recents ?? []).toEqual(expect.arrayContaining([LOOSE, PLAIN]))
  for (const title of [TASK, HELPER]) expect(Object.values(back).flat()).not.toContain(title)
  await closeSearch(window)

  expect(pageErrors).toEqual([])
})
