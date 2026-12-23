/**
 * SCP-13: a prototype becomes the specs of a product's first version, on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`; `prototype-demo` on the fake GitHub, with its eight shortcuts). No runner needs to take the
 * chat's answers: the test makes the turn's tool calls through the Specs MCP server with the token platform-api hands a
 * turn, as the agent of the harness test does (`apps/platform-api/test/skill-harness/prototype-run.ts`).
 *
 * - An Editor chooses **Prototype to product** in the "/" menu and asks; the answer shows what stays and what was only for
 *   show with one card, answered by keyboard, one decision skipped.
 * - The platform refuses a feature document and a text that holds the prototype's key. The three specs are created from the
 *   answer; the one of the board shows what people liked, the table of its shortcuts with file and line, and in the
 *   **Sources** tab the code each requirement comes from, compared with the repository.
 * - "Continue" in a new chat, without choosing the skill: the saved run says that every spec is created; the open decision
 *   is OP-1 and the missing topics are on the page Topics. The project has no feature document, and the key's value is in
 *   nothing that a person reads. A Viewer reads the spec and cannot carry the run on. axe, and 320 px.
 */
import type { Page } from '@playwright/test'
import { WORKSHOP_PROTOTYPE } from '@nexgile/spec-model/skills/rubric-checks'
import { AGREE, CARD, KEY, POINT, proposal, QUESTION, REPORTS, SHOWN, SPECS, state, TESTS_QUESTION, type PrototypeCall } from '../../../platform-api/test/skill-harness/prototype-run.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { finishWith, shareConnection } from './support/chat-turns.ts'
import { buildSkillProject } from './support/skill-projects.ts'
import { editorContent, storedMarkdown } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { askedChat, callTool, turnClient, turnToken, type ToolAnswer } from './support/turn-tools.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const card = (page: Page) => chat(page).locator('[data-chat-questions]').last()
const option = (page: Page, question: string, choice: string) => card(page).locator(`[data-question-option="${question}:${choice}"] input`)
const lastAnswer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const sideTab = (page: Page, id: string) => page.locator(`[data-side-panel-tab="${id}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** The calls an answer of `email` makes, one after the other, each with what the platform said. */
async function agentCalls(team: SpecsTeam, email: string, projectId: string, answer: { chatId: string; messageId: string }, calls: readonly PrototypeCall[]): Promise<ToolAnswer[]> {
  const mcp = await turnClient(await turnToken({ userId: userIdOf(team, email), orgId: team.orgId, projectId, ...answer }))
  try {
    const said: ToolAnswer[] = []
    for (const c of calls) said.push(await callTool(mcp, c.name, c.arguments))
    return said
  } finally {
    await mcp.close()
  }
}
const read = (name: string, args: Record<string, unknown> = {}): PrototypeCall => ({ name, arguments: { project: KEY, ...args } })
const refusals = (said: readonly ToolAnswer[]) => said.map((a) => (a.isError ? (a.structuredContent as { code: string; message: string }) : null))

test('SCP-13: Prototype to product from the "/" menu: one card, three specs with their shortcuts and code, the open decision and the missing topics in a later chat; nothing says that the prototype is live', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(300_000)
  // the answers stay streaming: should a runner take a question, the model has nothing to add
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  await shareConnection(team, model)
  const built = await buildSkillProject(team, 'brownfield-prototype', { editor: ANA, fakeGithub })
  expect(built.key).toBe(KEY)
  expect(built.skills['prototype-to-product']?.source, 'a new project has its copy').toBe('builtin/prototype-to-product')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const owner = clientOf(team)
  const ana = team.people[ANA]!.page
  const vic = team.people[VIC]!.page
  const anas = clientOf(team, team.people[ANA]!)
  const streaming = async (chatId: string) => {
    let messageId = ''
    await expect
      .poll(async () => {
        messageId = (await anas.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })).messages.find((m) => m.role === 'agent' && m.status === 'streaming')?.id ?? ''
        return messageId !== ''
      }, { timeout: 15_000 })
      .toBe(true)
    return { chatId, messageId }
  }

  let [chatId, boardId] = ['', '']
  await test.step('Ana chooses the skill in the menu and asks', async () => {
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/ask`, box(ana))
    await box(ana).click()
    await box(ana).pressSequentially('/prototype')
    await expect(chat(ana).locator('[data-chat-skill-menu] [role="option"]')).toHaveCount(1)
    await expect(chat(ana).locator('[data-chat-skill-menu] [role="option"]')).toContainText('Prototype to product')
    await box(ana).press('ArrowDown')
    await box(ana).press('Enter')
    await expect(chat(ana).locator('[data-chat-skill="prototype-to-product"]')).toBeVisible()
    await box(ana).fill(QUESTION)
    await chat(ana).locator('[data-chat-send]').click()
    await expect(chat(ana).locator('[data-chat-message="person"]').last()).toContainText('Everybody loved the board')
    chatId = (await anas.call('specs.agentChats.list', { params, query: {} as never })).items[0]!.id
  })

  await test.step('the first answer: what stays, what was only for show, and one card; a decision is skipped', async () => {
    const said = await agentCalls(team, ANA, built.projectId, await streaming(chatId), [read('get_workflow_state', { workflow: 'reverse_engineering' }), ...REPORTS, state('scope'), CARD])
    expect(refusals(said)).toEqual([null, null, null, null, null])
    expect(said[0]!.structuredContent.run).toBeNull()
    await finishWith(chatId, SHOWN, {})
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'open', { timeout: 30_000 })
    await expect(card(ana)).toContainText(AGREE)
    await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })
    await option(ana, 'q1', 'a').focus()
    await ana.keyboard.press('Space')
    await option(ana, 'q2', 'a').focus()
    await ana.keyboard.press('Space')
    await card(ana).locator('[data-questions-submit]').focus()
    await ana.keyboard.press('Enter')
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'answered', { timeout: 30_000 })
  })

  await test.step('the second answer: no document of what is live, no key; three specs', async () => {
    const board = SPECS[0]!
    const said = await agentCalls(team, ANA, built.projectId, await streaming(chatId), [
      state('features'),
      read('read_skill', { skill: 'requirements-writing-rules' }),
      proposal(board, { type: 'feature', specType: undefined, flow: undefined }),
      proposal(board, { markdown: `${board.markdown}\nThe key was ${WORKSHOP_PROTOTYPE.keyValue}.\n` }),
      ...SPECS.map((s) => proposal(s)),
      state('report'),
    ])
    expect(refusals(said).map((r) => r?.code ?? null)).toEqual([null, null, 'invalid_input', 'secret_found', null, null, null, null])
    expect(refusals(said)[2]!.message).toContain('nobody works with yet')
    await finishWith(chatId, 'I proposed three specs. Press **Create** on each, then say "continue".', {})
    const proposed = lastAnswer(ana).locator('[data-proposal-kind="document"]')
    await expect(proposed).toHaveCount(3, { timeout: 30_000 })
    for (const [n, s] of SPECS.entries()) {
      await expect(proposed.nth(n)).toContainText(s.title)
      await proposed.nth(n).locator('[data-proposal-apply]').click()
      await expect(proposed.nth(n).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    }
    const made = (await owner.call('specs.specs.list', { params, query: {} as never })).items
    expect(made.map((s) => s.slug).sort()).toEqual(SPECS.map((s) => s.name).sort())
    boardId = made.find((s) => s.slug === 'repairs-board')!.id
  })

  await test.step('the spec of the board: what people liked, the shortcuts with file and line, the code of each requirement', async () => {
    const url = specsPaths.spec(team.orgSlug, KEY, 'repairs-board', 'requirements')
    for (const page of [ana, vic]) {
      await openShown(page, team, url, page.locator('[data-editor-ready="true"]'))
      const text = editorContent(page)
      await expect(text).toContainText('The board where you drag a repair from column to column')
      const table = text.locator('table')
      await expect(table).toHaveCount(1)
      for (const place of ['src/session.ts:7', 'src/repairs/store.ts:13', 'src/pages/board-tablet.tsx:7', 'package.json:7']) await expect(table).toContainText(place)
      await expect(table).toContainText(TESTS_QUESTION)
      await expectNoSeriousViolations(page)
    }
    await sideTab(vic, 'sources').click()
    const pieces = vic.locator('[data-source-kind="code"]')
    await expect(pieces).toHaveCount(SPECS[0]!.evidence.length, { timeout: 15_000 })
    const stored = pieces.filter({ hasText: 'shortcut: no storage' })
    await expect(stored.locator('[data-source-code-place]')).toContainText('line 13')
    await expect(stored.locator('[data-source-code-text]')).toContainText('const repairs: Repair[] = []')
    // they wait with the suggestions that hold the text; accepted by an Editor, they are the document's sources
    const documentId = (await owner.call('specs.specs.get', { params: { orgId: team.orgId, specId: boardId } })).documents.find((d) => d.kind === 'requirements')!.id
    for (const s of (await owner.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items) await anas.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: s.id } })
    await expect(vic.locator('[data-sources-waiting]')).toHaveCount(0, { timeout: 15_000 })
    await expect(pieces).toHaveCount(SPECS[0]!.evidence.length)
    const text = await storedMarkdown(team, documentId)
    expect(text).toContain('| No storage | The repairs were kept in memory | `src/repairs/store.ts:13` | Requirement 2 |')
    await vic.setViewportSize({ width: 320, height: 700 })
    await expect.poll(() => sideways(vic)).toBeLessThanOrEqual(0)
    await vic.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('a later chat: every spec is created, the decision is OP-1, the topics are looked for; a Viewer cannot', async () => {
    const answer = await askedChat(team, ANA, built.projectId, 'Continue with the first version of our prototype.')
    const [saved, ...first] = await agentCalls(team, ANA, built.projectId, answer, [read('get_workflow_state', { workflow: 'reverse_engineering' }), POINT, read('read_skill', { skill: 'missing-topics' }), { name: 'list_topics', arguments: { systems: ['internal_tool'] } }])
    expect(saved!.structuredContent.held).toEqual({ documents: SPECS.map((s) => ({ name: s.name, status: 'created' })), report: null })
    expect(refusals(first)).toEqual([null, null, null])
    const topics = (first[2]!.structuredContent as { topics: Array<{ topic: string }> }).topics.map((t) => ({ topic: t.topic, state: 'missing', note: 'Looked for other words for it too.' }))
    const last = await agentCalls(team, ANA, built.projectId, answer, [{ name: 'record_topics', arguments: { systems: ['internal_tool'], topics } }, state('done')])
    expect(refusals(last)).toEqual([null, null])
    await finishWith(answer.chatId, 'One decision waits as OP-1.', {})

    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/open-points?state=proposed`, ana.locator('[data-point-row="OP-1"]'))
    await expect(ana.locator('[data-point-row="OP-1"]')).toContainText(TESTS_QUESTION)
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/topics`, ana.locator('[data-topic]').first())
    await expect(ana.locator('[data-topic]').first()).toBeVisible()

    const vics = await askedChat(team, VIC, built.projectId, 'Continue with the first version of our prototype.')
    expect(refusals(await agentCalls(team, VIC, built.projectId, vics, [read('get_workflow_state', { workflow: 'reverse_engineering' })]))[0]!.code).toBe('forbidden')
    await finishWith(vics.chatId, 'Somebody with the Commenter role or above can run this.', {})
  })

  await test.step('no feature document, and the key is in nothing that a person reads', async () => {
    expect((await owner.call('specs.projectDocs.list', { params, query: { kind: 'feature' } })).items).toEqual([])
    const chats = await Promise.all((await anas.call('specs.agentChats.list', { params, query: {} as never })).items.map((c) => anas.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: c.id } })))
    expect(chats).toHaveLength(2)
    const point = await owner.call('specs.openPoints.list', { params, query: {} as never })
    expect(JSON.stringify([chats, point])).not.toContain(WORKSHOP_PROTOTYPE.keyValue)
  })
})
