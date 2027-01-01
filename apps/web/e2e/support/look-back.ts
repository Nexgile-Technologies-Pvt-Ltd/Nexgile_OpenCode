/** Chats for the tests of the look back (WIS-6): played with a scripted model, or written into the runner's files with their times and costs as the runner writes them. */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import type { StoredMessage } from '@nexgile/core/types'
import type { Proposal } from '@nexgile/shared/look-back'
import type { LookBackView, WorkstreamLookBack } from '@nexgile/shared/look-back/types'
import type { Chat } from '../../../../packages/shared/src/look-back/__tests__/chat.ts'
import { systemPromptText, type FakeResponder } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { expect } from './fixtures.ts'
import { goalAddress, inRunner, withGoalWorkspace, type GoalWorkspace } from './goals.ts'
import { containerOf, killAndStart } from './killed-runner.ts'
import { said } from './languages.ts'

export const LOOK_BACK_FLAG = 'cloud.look_back'
const DATABASES_FLAG = 'cloud.side_services'
/** Only answers cost something, so that a test can count: 1,000 tokens are a cent. */
export const PRICES = { inputPrice: 0, outputPrice: 10, contextWindow: 200_000, maxOutputTokens: 16_000 }

/** The database that the tests need runs until they used it: the next chat has to start it again. */
const SHOP = {
  'README.md': '# Shop\n\nThe tests need the database: run `bun run db` first.\n',
  'package.json': JSON.stringify({ name: 'shop', scripts: { db: 'touch .db', test: 'sh test.sh' } }, null, 2),
  'test.sh': '#!/bin/sh\nif [ -f .db ]; then rm .db; echo "Tests:       5 passed, 5 total"; exit 0; fi\necho "FAIL  test/cart.test.ts"\necho "Error: connect ECONNREFUSED 127.0.0.1:5432"\necho "Tests:       4 failed, 4 total"\nexit 1\n',
  'src/cart.ts': 'export const total = () => 0\n',
}

export const withLookWorkspace = (browser: Browser, web: string, worker: number, use: (workspace: GoalWorkspace) => Promise<void>, isOn = true): Promise<void> =>
  withGoalWorkspace(browser, web, worker, SHOP, async (looked) => {
    // A database beside the workspace is one of the things to take over
    await setFlag(DATABASES_FLAG, '--enabled', 'true', '--allow-org', looked.org.slug)
    try {
      await use(looked)
    } finally {
      await setFlag(DATABASES_FLAG, '--remove-allow-org', looked.org.slug).catch(() => '')
    }
  }, isOn, LOOK_BACK_FLAG, PRICES)

/** Whether a request to the model is the question of a look back. */
export const isLookingBack = (body: Parameters<FakeResponder>[0]): boolean => systemPromptText(body).includes('You look back at one chat in which an agent worked')

export interface SeededChat {
  name: string
  chat: Chat
  projectId?: string
  /** What a look back wrote down for it already. */
  look?: { good?: string; detour?: string; proposals: readonly Proposal[] }
}

/** Writes these chats beside those that are there, and starts the runner again, which reads them then. Resolves with their ids. */
export async function seedChats({ org, workspace }: GoalWorkspace, chats: readonly SeededChat[]): Promise<string[]> {
  const some = inRunner(workspace.id, 'ls -t $(find /data -name session.jsonl) | head -1')
  expect(some, 'a chat to write others after').not.toBe('')
  const like = JSON.parse(inRunner(workspace.id, `head -1 '${some}'`)) as Record<string, unknown>
  const { sdkSessionId: _, lastTurnStopped: __, hidden: ___, ...header } = like
  const run = randomBytes(3).toString('hex')
  const ids = chats.map((_chat, index) => `261228-look-${run}-${index}`)
  const folder = mkdtempSync(join(tmpdir(), 'look-back-chats-'))
  try {
    for (const [index, { name, chat, projectId, look }] of chats.entries()) {
      const id = ids[index]!
      const messages = chat.messages.map(({ role, ...message }, at) => ({ ...message, type: role, ...(role === 'tool' ? { toolUseId: `call-${id}-${at}` } : {}) }) as unknown as StoredMessage)
      const [first, last] = [messages[0]!, messages.at(-1)!]
      const lines = [{
        ...header, id, name, createdAt: first.timestamp, lastUsedAt: last.timestamp, lastMessageAt: last.timestamp, projectId,
        messageCount: messages.length, lastMessageRole: 'assistant', preview: first.content?.slice(0, 150), lastFinalMessageId: last.id, hasUnread: false,
        tokenUsage: { inputTokens: 1000, outputTokens: 1000, totalTokens: 2000, contextTokens: 0, costUsd: chat.total },
      }, ...messages]
      mkdirSync(join(folder, id))
      writeFileSync(join(folder, id, 'session.jsonl'), `${lines.map(line => JSON.stringify(line)).join('\n')}\n`)
      if (look) {
        const made = { at: new Date(last.timestamp!).toISOString(), last: last.id, about: 'seeded', state: 'made', good: look.good ?? '', detour: look.detour ?? '', proposals: look.proposals }
        writeFileSync(join(folder, id, 'look-back.json'), JSON.stringify({ version: 1, made, usd: 0 }))
      }
    }
    const packed = execFileSync('tar', ['-c', '-C', folder, '.'], { maxBuffer: 1024 ** 3 })
    execFileSync('docker', ['exec', '-i', '--user', '10001:10001', containerOf(workspace.id), 'tar', '-x', '--no-same-permissions', '-m', '-C', some.split('/').slice(0, -2).join('/')], { input: packed })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  await killAndStart(org, workspace.id)
  return ids
}

export const chatAddress = (looked: Pick<GoalWorkspace, 'org' | 'workspace'>, sessionId: string): string =>
  goalAddress(looked, '', false).replace(/route=.*$/, `route=${encodeURIComponent(`allSessions/session/${sessionId}`)}`)

/** Opens a chat, and **Look back** from the menu in its title row. */
export async function openLookBack(page: Page, address?: string, language = 'en'): Promise<void> {
  if (address) await page.goto(address)
  const [before, after] = said(language, 'session.actionsFor', { title: '\n' }).split('\n')
  const menu = page.locator('header, [data-panel-header]').getByRole('button', { name: new RegExp(`^${before}.+${after}$`) }).last()
  await menu.click({ timeout: 90_000 })
  // A drawer on a phone
  await page.getByTestId('session-menu-look-back').or(page.getByRole('dialog').getByRole('button', { name: 'Look back', exact: true })).click()
  await expect(page.getByTestId('look-back')).toBeVisible({ timeout: 30_000 })
}

type Api = {
  getWorkspaces(): Promise<Array<{ id: string }>>
  getProjects(id: string): Promise<Array<{ config: { id: string; slug: string; details?: string } }>>
  getLookBack(id: string, sessionId: string): Promise<LookBackView>
  getWorkstreamLookBack(id: string, projectId: string): Promise<WorkstreamLookBack>
}
/** What the page gets, as the app's own code asks for it. */
export const viewOf = (page: Page, sessionId: string): Promise<LookBackView> => page.evaluate(async (id) => {
  const { electronAPI: api } = window as unknown as { electronAPI: Api }
  return await api.getLookBack((await api.getWorkspaces())[0]!.id, id)
}, sessionId)
export const idsOf = (page: Page, slug: string): Promise<{ engineId: string; projectId: string }> => page.evaluate(async (project) => {
  const { electronAPI: api } = window as unknown as { electronAPI: Api }
  const [workspace] = await api.getWorkspaces()
  return { engineId: workspace!.id, projectId: (await api.getProjects(workspace!.id)).find(({ config }) => config.slug === project)!.config.id }
}, slug)
export const instructionsOf = (page: Page, slug: string): Promise<string> => page.evaluate(async (project) => {
  const { electronAPI: api } = window as unknown as { electronAPI: Api }
  return (await api.getProjects((await api.getWorkspaces())[0]!.id)).find(({ config }) => config.slug === project)!.config.details ?? ''
}, slug)
