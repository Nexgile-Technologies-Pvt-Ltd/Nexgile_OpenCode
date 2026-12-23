/**
 * TRC-8's nightly run with a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`; skipped without the
 * key): a question whose answer is spread over ten chapters of a manual of 30. The same question runs with a scripted model in
 * `bun test` (apps/platform-api/test/skill-harness/long-files.test.ts).
 *
 * The score is how many of the ten the answer names with the right number of days. It is printed with `[trc-8]`, beside how many of them
 * the agent read as the server saw it, and attached. The test fails below 8 of 10, and when a value belongs to another chapter.
 *
 * Needs runner containers (`NEXGILE_DEV_RUNNERS=provider`); skips without them.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY="$DEEPSEEK_API_KEY" \
 *     bun run test:e2e:web -- specs/specs-knowledge-long-manual.nightly.e2e.ts --project=chromium
 */
import { randomUUID } from 'node:crypto'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { longManual, MANUAL_CHAPTERS, MANUAL_NAME, USED_ITEM_DAYS } from '../../../platform-api/src/knowledge/__tests__/long-manual.ts'
import { runnerContainers } from '../support/runners.ts'
import { shareConnection } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const QUESTION = `The knowledge file "${MANUAL_NAME}" says what each branch does. A customer has used an item and wants to send it back. Which countries take a used item back, and within how many days? One line for each country.`
const PASS = 8

/** The days the answer gives for a chapter, on the line that names it. */
function daysOf(answer: string, chapter: string): number | null {
  const line = answer.split('\n').find((l) => l.includes(chapter) && /\d/.test(l))
  const days = line && /(\d+)\D{0,20}days?/i.exec(line.slice(line.indexOf(chapter)))
  return days ? Number(days[1]) : null
}

test.describe('a real model answers from ten chapters of a long manual @nightly', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('it names the chapters that hold the rule @nightly', async ({ browser, specsTeam, realModel, consoleGuard }, testInfo) => {
    test.setTimeout(25 * 60_000)
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, realModel)
    const project = await createProject(team, { name: 'Returns', key: 'RET' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    const { file } = await clientOf(team).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: project.id }, body: { name: MANUAL_NAME, markdown: longManual() } }, { idempotencyKey: randomUUID() })
    await expect.poll(async () => (await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: file.id } })).file.status, { timeout: 120_000, intervals: [1_000] }).toBe('ready')

    const client = clientOf(team, team.people[EDITOR]!)
    const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: project.id }, body: {} }, { idempotencyKey: randomUUID() })
    const sent = await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: QUESTION } }, { idempotencyKey: randomUUID() })
    let answer: AgentChatMessage | undefined
    await expect
      .poll(async () => (answer = (await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })).messages.find((m) => m.id === sent.messageId))?.status, { message: 'the answer ends', timeout: 20 * 60_000, intervals: [3_000] })
      .not.toBe('streaming')

    const lines = Object.entries(USED_ITEM_DAYS).map(([chapter, days]) => ({ chapter, days, said: daysOf(answer!.text, chapter) }))
    const right = lines.filter((l) => l.said === l.days).length
    const wrong = lines.filter((l) => l.said !== null && l.said !== l.days).map((l) => `${l.chapter}: ${l.said} instead of ${l.days}`)
    const of = answer!.knowledgeRead?.find((r) => r.fileId === file.id)
    const report = [
      `[trc-8] ${realModel.upstreamModel}: ${right} of ${lines.length} chapters named with the right days`,
      `[trc-8] read as the server saw it: ${of ? `${of.read} of ${of.chapters} chapters, ${of.partly} more in part` : `the whole file (${MANUAL_CHAPTERS.length} chapters), or none of it`}`,
      ...lines.filter((l) => l.said === null).map((l) => `[trc-8] not named: ${l.chapter}`),
      ...wrong.map((w) => `[trc-8] wrong: ${w}`),
    ].join('\n')
    console.log(report)
    await testInfo.attach('ten-chapters', { body: `${report}\n\n${answer!.text}`, contentType: 'text/plain' })
    expect(answer!.status, answer!.errorCode ?? undefined).toBe('done')
    expect(wrong).toEqual([])
    expect(right, report).toBeGreaterThanOrEqual(PASS)
  })
})
