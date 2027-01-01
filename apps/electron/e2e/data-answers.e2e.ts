/**
 * An answer about data in the desktop app (WIS-5, docs/cloud/data-questions.md). It is made in a workspace of the cloud, and it comes here with a chat that somebody goes on
 * with on their computer. The app cannot ask the database, so:
 *
 * - the card has its number, its check, its chart, its statement and "As a file", and none of the buttons that ask or keep;
 * - a page that somebody kept says that it is opened in the web app, and shows no number;
 * - a card whose file did not come along says so;
 * - a card that an agent wrote itself into the folder of the chat says that nobody can tell where it comes from, and not that it was counted in two ways (USE-1).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cardOf, type AnswerCard } from '@nexgile/shared/databases/answer'
import { signed } from '../../../packages/server-core/src/sessions/own-answers'
import { formatViolations, scanAccessibility } from './support/axe'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'

const CARD: AnswerCard = {
  version: 1, kind: 'number', question: 'How many orders came last week?', connection: 'sales', value: '4312', unit: 'orders', period: '21 to 27 December', dataUntil: null, askedAt: '2026-12-31T08:00:00.000Z',
  change: { percent: 4, value: '4146', label: 'Week 51' }, points: { labels: ['Week 51', 'Week 52'], series: [{ name: 'orders', values: ['4146', '4312'] }], isCut: false }, why: null,
  statement: 'SELECT week, count(*) AS orders FROM sales.orders GROUP BY 1', tables: ['sales.orders'], bytes: 81_920, usd: null,
  check: { state: 'same', statement: 'SELECT sum(n) FROM sales.days', value: '4312', how: 'from the days', because: null }, notes: [], asked: null, checked: null, look: null,
}

let llm: FakeLlmServer
let answer = ''
test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hello from the fake model.', respond: (body) => (lastUserText(body).includes('SHOW_ANSWERS') ? { content: answer } : undefined) })
})
test.afterEach(async () => { await llm.close() })

test('WIS-5: an answer about data keeps its number and its statement, and a kept page says where it is opened', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  expect(cardOf(JSON.parse(JSON.stringify(CARD)))).not.toBeNull()
  const { window } = await launch()
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Say hello')
  await expect(transcriptMessage(window, 'Hello from the fake model.')).toBeVisible({ timeout: 60_000 })
  const folder = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: { getSessions(): Promise<Array<{ id: string; hidden?: boolean }>>; getSessionMessages(id: string): Promise<{ sessionFolderPath?: string } | null> } }).electronAPI
    const [chat] = (await api.getSessions()).filter(({ hidden }) => !hidden)
    return (await api.getSessionMessages(chat!.id))?.sessionFolderPath
  })
  expect(folder).toBeTruthy()
  mkdirSync(join(folder!, 'data'), { recursive: true })
  const file = join(folder!, 'data', 'answer-0123456789ab.json')
  // as the app writes it when a chat comes from the cloud (`chat-moves/chat.ts`)
  writeFileSync(file, JSON.stringify(signed('card', CARD, profile.configDir)))
  const forged = join(folder!, 'data', 'answer-00000000beef.json')
  writeFileSync(forged, JSON.stringify({ ...CARD, value: '9999999', checkedNumber: 'orders' }))
  answer = [
    'Here they are.', `\`\`\`data-answer\n${JSON.stringify({ src: file })}\n\`\`\``, `\`\`\`data-page\n${JSON.stringify({ page: '0197b7a0-0000-7000-8000-0000000000aa', title: 'Orders of a week' })}\n\`\`\``,
    `\`\`\`data-answer\n${JSON.stringify({ src: join(folder!, 'data', 'answer-ffffffffffff.json') })}\n\`\`\``, `\`\`\`data-answer\n${JSON.stringify({ src: forged })}\n\`\`\``, 'That is all.',
  ].join('\n\n')

  await sendPrompt(window, 'SHOW_ANSWERS please')
  const card = window.locator('[data-answer-card="number"]').first()
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card.locator('[data-answer-number]')).toContainText('4,312')
  await expect(card.locator('[data-answer-check="same"]')).toHaveText('Counted in two ways')
  await expect(card.locator('[data-point]')).toHaveCount(2)
  await expect(card.locator('[data-answer-statement]')).toContainText('SELECT week')
  await expect(card.getByRole('button', { name: 'As a file' })).toBeVisible()
  for (const name of ['Keep as a page', 'Each Monday at 8', 'Ask again']) await expect(window.getByRole('button', { name })).toHaveCount(0)

  const notOurs = window.locator('[data-answer-card="number"]').nth(1)
  await expect(notOurs.locator('[data-answer-not-ours]')).toContainText('cannot tell where this card comes from')
  await expect(notOurs.locator('[data-answer-check], [data-answer-checked-number]')).toHaveCount(0)
  await expect(card.locator('[data-answer-not-ours]')).toHaveCount(0)

  const kept = window.locator('[data-kept-page="none"]')
  await expect(kept).toContainText('Orders of a week')
  await expect(kept.locator('[data-elsewhere]')).toContainText('Open it in the web app')
  await expect(window.getByText('This answer is not here any more, or it cannot be read.')).toBeVisible()
  const findings = await scanAccessibility(window)
  expect(findings, formatViolations(findings)).toEqual([])
  if (process.env.WIS5_SHOTS) await window.screenshot({ path: `${process.env.WIS5_SHOTS}/desktop.png` })
})
