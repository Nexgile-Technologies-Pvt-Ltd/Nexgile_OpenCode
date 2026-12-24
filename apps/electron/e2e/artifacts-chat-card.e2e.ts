/**
 * ART-21 (#254): an artifact card in the chat for every artifact a turn makes or changes, with a
 * scripted model on the Pi backend.
 *
 * - create_artifact: a card under the reply with the name, the type, "Created" and a preview;
 *   Open opens the artifact at that version.
 * - update_artifact: a second card says "Version 2"; the first one still opens v1 and says a newer
 *   version is there.
 * - A turn that makes two artifacts shows two cards.
 * - A reload and an app restart keep every card.
 * - Deleting the artifact turns both of its cards into "Deleted".
 * - The Markdown export has the cards' titles and the doc's text.
 * - The preview of a page fills its card: the frame is no shorter than the box that shows it.
 *
 * Set ART21_SHOTS to a folder to keep screenshots.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage, closeSessionDetails } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { scanAccessibility, formatViolations } from './support/axe'

const T = (name: string) => `mcp__session__${name}`
const PLAN_V1 = '# Launch plan\n\nShip the beta on Friday.\n\n## Steps\n\n1. Freeze the branch.\n2. Tell the design partners.\n'
const PLAN_V2 = `${PLAN_V1}\n## Risks\n\nThe payment provider may slip.\n`
/** A page far taller than its card */
const PAGE = `<!doctype html><html lang="en"><head><title>Launch page</title></head><body><h1>Launch page</h1>${'<p>One more line about the launch.</p>'.repeat(40)}</body></html>`

let llm: FakeLlmServer
let planId = ''

function chatTurn(text: string): FakeToolCall[] | undefined {
  if (text.includes('CARD_PLAN')) {
    return [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Launch plan', description: 'The one-page launch plan for the beta.', icon: 'list', content: PLAN_V1 } }]
  }
  if (text.includes('CARD_RISKS')) {
    return [{ name: T('update_artifact'), arguments: { id: planId, base: 1, content: PLAN_V2, changeNote: 'Added risks' } }]
  }
  if (text.includes('CARD_PAGE')) {
    return [{ name: T('create_artifact'), arguments: { type: 'html', name: 'Launch page', description: 'The page of the launch.', icon: 'browser', content: PAGE } }]
  }
  if (text.includes('CARD_TWO')) {
    return [
      { name: T('create_artifact'), arguments: { type: 'code', name: 'Release script', description: 'Tags and pushes the release.', icon: 'code', language: 'bash', content: 'git tag v1.0\ngit push --tags\n' } },
      { name: T('create_artifact'), arguments: { type: 'mermaid', name: 'Release flow', description: 'The release steps as a flow.', icon: 'flow', content: 'flowchart LR\n  Freeze --> Tag --> Ship\n' } },
    ]
  }
  return undefined
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') {
    // Answer once every call of the turn has its result
    return { content: 'Done. The artifact is below.' }
  }
  if (last?.role !== 'user') return undefined
  const calls = chatTurn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

test.beforeEach(async () => {
  planId = ''
  llm = await startFakeLlmServer({ reply: 'Hello from the fake model.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

type Api = Record<string, (...args: any[]) => Promise<any>>

const api = <T,>(window: Page, fn: string, ...args: unknown[]): Promise<T> =>
  window.evaluate(({ fn, args }) => (globalThis as unknown as { electronAPI: Api }).electronAPI[fn]!(...args), { fn, args }) as Promise<T>

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART21_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

const cards = (window: Page) => window.getByTestId('artifact-card')
const cardFor = (window: Page, id: string, version: number) =>
  window.locator(`[data-testid="artifact-card"][data-artifact-id="${id}"][data-artifact-version="${version}"]`)

async function openSession(window: Page, sessionId: string): Promise<void> {
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, `allSessions/session/${sessionId}`)
}

test('ART-21: cards for created and updated artifacts, kept across reload and restart, deleted, exported', async ({ launch }) => {
  test.setTimeout(360_000)
  let running = await launch()
  let { window } = running
  await setUpFakeModel(window, llm)
  const [workspace] = await api<Array<{ id: string }>>(window, 'getWorkspaces')

  // 1. create_artifact → one card with name, type, Created and a preview
  await sendPrompt(window, 'Write a one-page launch plan CARD_PLAN')
  await expect(cards(window)).toHaveCount(1, { timeout: 90_000 })
  const first = cards(window).first()
  // While the tool runs the card is the "writing" one, with no id yet (Windows runner, run 48829404574)
  await expect(first).toHaveAttribute('data-artifact-id', /.+/, { timeout: 30_000 })
  planId = (await first.getAttribute('data-artifact-id'))!
  expect(planId).toBeTruthy()
  await expect(first.getByTestId('artifact-card-name')).toHaveText('Launch plan')
  await expect(first.getByTestId('artifact-card-status')).toHaveText('Document · Created')
  await expect(first.getByTestId('artifact-card-description')).toHaveText('The one-page launch plan for the beta.')
  await expect(first.getByTestId('artifact-card-preview')).toBeVisible()
  await expect(first.getByTestId('artifact-card-preview')).toContainText('Ship the beta on Friday.')
  await expect(transcriptMessage(window, 'Done. The artifact is below.')).toBeVisible({ timeout: 30_000 })
  await shot(window, 'art21-card-created')
  const sessions = await api<Array<{ id: string; hidden?: boolean }>>(window, 'getSessions')
  const sessionId = sessions.find(s => !s.hidden)!.id

  // The card is reached with Tab and opened with Enter, in the side panel beside the chat (ART-22)
  await first.focus()
  await window.keyboard.press('Enter')
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', planId)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-surface', 'panel')
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  await openSession(window, sessionId)
  await expect(cards(window)).toHaveCount(1)

  // 2. update_artifact → a second card, Version 2; the first still opens v1 and says v2 is newer
  await sendPrompt(window, 'Add a risks section CARD_RISKS')
  await expect(cards(window)).toHaveCount(2, { timeout: 90_000 })
  const second = cardFor(window, planId, 2)
  await expect(second.getByTestId('artifact-card-status')).toHaveText('Document · Version 2')
  await expect(cardFor(window, planId, 1).getByTestId('artifact-card-version')).toHaveText('v1 · newer v2 available')
  await expect(transcriptMessage(window, 'Done. The artifact is below.').last()).toBeVisible({ timeout: 30_000 })
  await shot(window, 'art21-card-version-2')
  // With the artifact beside the chat, Session details is drawn over the transcript's right side, the card's buttons
  await closeSessionDetails(window)
  await cardFor(window, planId, 1).getByRole('button', { name: 'Open Launch plan' }).click()
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await openSession(window, sessionId)

  // 3. Two artifacts in one turn → two cards under that reply
  await sendPrompt(window, 'Write the release script and draw the flow CARD_TWO')
  await expect(cards(window)).toHaveCount(4, { timeout: 90_000 })
  const lastTurnCards = window.getByTestId('artifact-cards').last().getByTestId('artifact-card')
  await expect(lastTurnCards).toHaveCount(2)
  await expect(lastTurnCards.nth(0).getByTestId('artifact-card-name')).toHaveText('Release script')
  await expect(lastTurnCards.nth(1).getByTestId('artifact-card-name')).toHaveText('Release flow')
  await expect(lastTurnCards.nth(0).getByTestId('artifact-card-status')).toHaveText('Code · Created')
  // The answer is complete before the app is closed below: a stopped answer keeps only the cards it had saved
  await expect(window.getByRole('paragraph').filter({ hasText: 'Done. The artifact is below.' })).toHaveCount(3, { timeout: 30_000 })
  await shot(window, 'art21-two-cards')
  if (process.env.ART21_SHOTS) {
    await running.app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
    await expect(window.locator('html')).toHaveClass(/dark/)
    await window.waitForTimeout(300)
    await shot(window, 'art21-two-cards-dark')
    await running.app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
  }

  // The card's menu: arrow keys move through Copy, Download as, Show in Artifacts, Rename
  await cardFor(window, planId, 2).getByRole('button', { name: 'More for Launch plan' }).click()
  await expect(window.getByRole('menuitem', { name: 'Copy', exact: true })).toBeVisible()
  await window.keyboard.press('ArrowDown')
  await window.keyboard.press('ArrowDown')
  await expect(window.getByRole('menuitem').filter({ hasText: /^(Download as \.md|Show in Artifacts)$/ }).first()).toBeVisible()
  await window.keyboard.press('Escape')

  const violations = await scanAccessibility(window, '[data-testid="artifact-cards"]')
  expect(violations, formatViolations(violations)).toEqual([])

  // 4. Reload keeps every card
  await window.reload()
  await expect(cards(window)).toHaveCount(4, { timeout: 60_000 })
  await expect(cardFor(window, planId, 2).getByTestId('artifact-card-status')).toHaveText('Document · Version 2')
  // The chat stands at its end, also once the last cards have drawn their pictures (#1113)
  await expect.poll(() => cards(window).last().evaluate(card => {
    let pane = card.parentElement
    while (pane && !(/auto|scroll/.test(getComputedStyle(pane).overflowY) && pane.scrollHeight > pane.clientHeight)) pane = pane.parentElement
    return pane ? Math.round(pane.scrollHeight - pane.scrollTop - pane.clientHeight) : 0
  }), { timeout: 10_000 }).toBeLessThan(20)

  // ... and so does an app restart
  await running.app.close()
  running = await launch()
  window = running.window
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  await openSession(window, sessionId)
  await expect(cards(window)).toHaveCount(4, { timeout: 60_000 })
  await expect(cardFor(window, planId, 1).getByTestId('artifact-card-version')).toHaveText('v1 · newer v2 available')

  // 5. The Markdown export has the cards' titles and the doc's text
  const exported = await api<{ success: boolean; markdown: string }>(window, 'sessionCommand', sessionId, { type: 'exportMarkdown' })
  expect(exported.success).toBe(true)
  expect(exported.markdown).toContain(`**Artifact: [Launch plan](nexgilecode://artifacts/${planId}/v/1)** · Document, created`)
  expect(exported.markdown).toContain(`**Artifact: [Launch plan](nexgilecode://artifacts/${planId}/v/2)** · Document, version 2`)
  expect(exported.markdown).toContain('The payment provider may slip.')
  expect(exported.markdown).toContain('**Artifact: [Release script]')

  // 6. Deleting the artifact turns both of its cards into Deleted, with no actions
  await api(window, 'deleteArtifact', workspace!.id, planId)
  for (const version of [1, 2]) {
    const card = cardFor(window, planId, version)
    await expect(card).toHaveAttribute('data-state', 'deleted', { timeout: 10_000 })
    await expect(card.getByTestId('artifact-card-version')).toHaveText('Deleted')
    await expect(card.getByTestId('artifact-card-actions')).toHaveCount(0)
  }
  // The other turn's cards are untouched
  await expect(window.getByTestId('artifact-cards').last().getByTestId('artifact-card').nth(0)).toHaveAttribute('data-state', 'ready')
  await cardFor(window, planId, 2).scrollIntoViewIfNeeded()
  await shot(window, 'art21-deleted')
  expect(running.pageErrors).toEqual([])
})

test('the preview of a page fills its card, and no strip of the paper is left under it', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Make a page for the launch CARD_PAGE')
  const preview = cards(window).first().getByTestId('artifact-card-preview')
  const frame = preview.locator('iframe')
  await expect(frame).toBeVisible({ timeout: 90_000 })
  const box = (await preview.boundingBox())!
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0, { message: 'the height of the frame on the screen' }).toBeGreaterThanOrEqual(box.height)
  await shot(window, 'art21-page-card')
  expect(pageErrors).toEqual([])
})
