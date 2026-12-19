/**
 * GRN-5.2 (#686): applying a feature reorganisation end to end, the flow of story GRN-5 (#684) in the browser, with a
 * scripted model in runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them). The project
 * "Tool library" has four feature documents: Borrowing and Loans overlap, Due-date reminders belongs under them, and
 * Tool catalogue holds the photos of a tool as well.
 *
 * - Ana, a project Admin, asks to organise the features. The answer draws the structure it proposes as a tree and ends
 *   with the Questions card (Apply all, Apply some, Change); nothing is proposed and nothing moves. She answers Change
 *   with a note: the next answer draws the changed tree and asks again, and still proposes nothing.
 * - She answers Apply all by keyboard. The next answer lists its proposals under it: Borrowing renamed Lending, Loans'
 *   requirements as a suggestion in it, Due-date reminders moved under it, Loans deleted, and a new feature Tool photos
 *   under Tool catalogue, whose photo requirement goes there as a suggestion. The feature tree, the titles and the texts
 *   are as they were until each proposal is applied.
 * - Applied one at a time: a double click renames once, and the move's card and dialog then name Borrowing by its new
 *   title; the move and the delete each ask in a dialog naming the feature, and Cancel changes nothing; Create makes
 *   Tool photos under Tool catalogue with its text as suggestions. The Features page shows the tree after each. axe on
 *   the answer, the card and the dialog; 320 px without a sideways scroll.
 * - Ben, a project Editor, may rename, move and create but not delete: his "Apply all" gets three proposals, and the
 *   server refuses the deletion for his role (the agent is told to say so). A Viewer's gets none: every proposal is
 *   refused, and the tree does not change. Once Borrowing was put under Due-date reminders meanwhile, Ben's move of
 *   Due-date reminders under Borrowing says why it can no longer be made (it said "Something went wrong"), and nothing
 *   moves.
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const BEN = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const QUESTION = 'Organise the features of the tool library.'
const CARD_QUESTION = 'How should I go on with this structure?'
const OPTIONS = ['Apply all', 'Apply some', 'Change']
const CHANGE_NOTE = 'Keep reminders at the top for now 🔔'

/** The features as made: name, title, Markdown. */
const FEATURES = {
  borrowing: { title: 'Borrowing', markdown: ['# Borrowing', '', '## Overview', '', 'A neighbour borrows a tool from its owner.', '', '## Requirements', '', '1. WHEN a neighbour asks for a tool THEN THE system SHALL tell its owner', ''].join('\n') },
  loans: { title: 'Loans', markdown: ['# Loans', '', '## Overview', '', 'A tool lent out is a loan until it comes back.', '', '## Requirements', '', '1. WHEN a tool comes back THEN THE system SHALL end its loan', ''].join('\n') },
  'due-date-reminders': { title: 'Due-date reminders', markdown: ['# Due-date reminders', '', '## Overview', '', 'A reminder the day before a loan is due.', ''].join('\n') },
  'tool-catalogue': { title: 'Tool catalogue', markdown: ['# Tool catalogue', '', '## Overview', '', 'Every tool a neighbour lends.', '', '## Requirements', '', '1. WHEN an owner adds a tool THEN THE system SHALL list it', '2. WHEN an owner adds a photo of a tool THEN THE system SHALL show it on the tool page', ''].join('\n') },
} as const
type FeatureName = keyof typeof FEATURES
const LOAN_LINE = '2. WHEN a tool comes back THEN THE system SHALL end its loan'
const PHOTO_LINE = '2. WHEN an owner adds a photo of a tool THEN THE system SHALL show it on the tool page'
const PHOTOS_MARKDOWN = ['## Overview', '', 'The photos of a tool.', '', '## Requirements', '', '1. WHEN an owner adds a photo of a tool THEN THE system SHALL show it on the tool page', ''].join('\n')

/** The structure proposed, as a nested Markdown list (the first answer), and as changed after "Change". */
const TREE = ['I propose this structure:', '', '- Lending (Borrowing and Loans merged)', '  - Due-date reminders', '- Tool catalogue', '  - Tool photos (new, split from Tool catalogue)', ''].join('\n')
const TREE_CHANGED = ['Changed as you asked:', '', '- Lending (Borrowing and Loans merged)', '- Due-date reminders', '- Tool catalogue', '  - Tool photos (new, split from Tool catalogue)', ''].join('\n')

const SUMMARIES = {
  rename: 'Borrowing becomes Lending',
  move: 'Due-date reminders go under Lending',
  remove: 'Loans is merged into Lending',
  create: 'Tool photos split from Tool catalogue',
}

const chat = (page: Page) => page.locator('[data-agent-chat]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const card = (page: Page) => chat(page).locator('[data-chat-questions]').last()
const proposal = (page: Page, summary: string) => answer(page).locator('[data-chat-proposal]').filter({ hasText: summary })
const dialog = (page: Page) => page.locator('[data-settings-dialog="agent-chat-proposal"]')

/** The organisation's shared AI connection to the scripted model. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** The project's feature tree as `name@level title`, depth first. */
async function treeOf(team: SpecsTeam, projectId: string): Promise<string[]> {
  return (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId } })).items.map((n) => `${n.name}@${n.level} ${n.title}`)
}

async function pendingOf(team: SpecsTeam, documentId: string): Promise<string[]> {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items.map((s) => s.afterText)
}

async function ask(page: Page, text: string): Promise<void> {
  await chat(page).locator('[data-chat-question]').fill(text)
  await chat(page).locator('[data-chat-send]').click()
}

/** The Tool library: the four features with their text; the people with their project roles. */
async function toolLibrary(team: SpecsTeam, key: string) {
  const project = await createProject(team, { name: 'Tool library', key })
  await addProjectMember(team, project.id, ANA, 'admin')
  await addProjectMember(team, project.id, BEN, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const ids = {} as Record<FeatureName, string>
  for (const [name, f] of Object.entries(FEATURES) as Array<[FeatureName, (typeof FEATURES)[FeatureName]]>) {
    const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name, title: f.title } })
    await seedDocument(team, doc.id, f.markdown)
    ids[name] = doc.id
  }
  return { project, ids }
}

/** What the model's calls answered in this turn (the tool results after the person's last message). */
function resultsOfTurn(body: unknown): string[] {
  const messages = ((body as { messages?: Array<{ role?: string }> })?.messages ?? [])
  const lastUser = messages.map((m) => m?.role).lastIndexOf('user')
  return toolResultTexts({ messages: messages.slice(lastUser + 1) })
}

/** The tree as made: the features at the top, in the order they were made. */
const BEFORE = ['borrowing@1 Borrowing', 'loans@1 Loans', 'due-date-reminders@1 Due-date reminders', 'tool-catalogue@1 Tool catalogue']

test.describe('GRN-5.2: a feature reorganisation applied, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the tree and the card first, nothing proposed; Change asks again; after Apply all the proposals are listed and nothing moves until each is applied, the move and the delete confirmed', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    const ids = {} as Record<FeatureName, string>
    let asked = 0
    let afterCard = 0
    const results: string[][] = []
    const model = await scriptedModel((body) => {
      const history = JSON.stringify((body as { messages?: unknown })?.messages ?? [])
      if (!history.includes(QUESTION)) return undefined
      const role = lastMessageRole(body)
      const said = lastUserText(body)
      const name = (tool: string) => offeredToolName(body, new RegExp(`__${tool}$`))
      if (role === 'tool') {
        // the card ends the turn: a request after its result must not reach the answer
        if (!said.includes('Apply all')) {
          afterCard++
          return { content: 'TEXT AFTER THE CARD' }
        }
        results.push(resultsOfTurn(body))
        return { content: 'I proposed the new structure: apply each proposal under this answer. Nothing has moved yet.' }
      }
      if (role !== 'user') return undefined
      const askAgain = (text: string) => {
        const tool = name('ask_questions')
        if (!tool) return { content: `${text}\n\nask_questions was not offered.` }
        asked++
        return { content: text, toolCalls: [{ name: tool, arguments: { questions: [{ question: CARD_QUESTION, options: OPTIONS, recommended: 0, other: true }] } }] }
      }
      if (!said.includes('My answers to your questions:')) return askAgain(TREE)
      if (said.includes('Answer: Change')) return askAgain(TREE_CHANGED)
      if (!said.includes('Answer: Apply all')) return { content: 'Tell me what to apply.' }
      const [suggest, rename, move, remove, propose] = [name('suggest_spec_change'), name('propose_rename'), name('propose_move'), name('propose_delete'), name('propose_document')]
      if (!suggest || !rename || !move || !remove || !propose) return { content: 'The proposal tools were not offered.' }
      return {
        toolCalls: [
          { name: suggest, arguments: { document: ids.borrowing, kind: 'insert', at: 'end', text: LOAN_LINE, note: 'Merge: the requirement of Loans moves to Lending' } },
          { name: rename, arguments: { document: ids.borrowing, title: 'Lending', summary: SUMMARIES.rename } },
          { name: move, arguments: { feature: ids['due-date-reminders'], parent: ids.borrowing, summary: SUMMARIES.move } },
          { name: remove, arguments: { document: ids.loans, summary: SUMMARIES.remove } },
          { name: propose, arguments: { type: 'feature', title: 'Tool photos', parent: 'tool-catalogue', markdown: PHOTOS_MARKDOWN, summary: SUMMARIES.create } },
          { name: suggest, arguments: { document: ids['tool-catalogue'], kind: 'delete', quote: { exact: PHOTO_LINE }, note: 'Split: the photo requirement moves to Tool photos' } },
        ],
      }
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [
      { email: ANA, orgRole: 'editor' },
      { email: BEN, orgRole: 'editor' },
      { email: VIEWER, orgRole: 'viewer' },
    ])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    // the second click of the double click is answered 409, as it should be (the test's checks say what it did)
    team.people[ANA]!.consoleGuard.allow(/\/agent-chats\/[^/]+\/messages\/[^/]+\/apply$/)
    await shareConnection(team, model)
    const lib = await toolLibrary(team, 'TL')
    Object.assign(ids, lib.ids)
    const projectId = lib.project.id
    expect(await treeOf(team, projectId)).toEqual(BEFORE)
    const texts = async () => Promise.all((Object.keys(FEATURES) as FeatureName[]).map((n) => storedMarkdown(team, ids[n])))
    const textsBefore = await texts()

    const ana = team.people[ANA]!.page
    await ana.goto(`${specsPaths.project(team.orgSlug, 'TL')}/ask`)
    await ask(ana, QUESTION)

    // the first answer: the tree and the card; no proposal, nothing changed
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    await expect(answer(ana)).toContainText('Lending (Borrowing and Loans merged)')
    await expect(answer(ana)).toContainText('Tool photos (new, split from Tool catalogue)')
    await expect(answer(ana)).not.toContainText('TEXT AFTER THE CARD')
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'open')
    await expect(card(ana).locator('[data-question-recommended]')).toHaveCount(1)
    await expect(card(ana).locator('[data-question-option="q1:a"]')).toContainText(`Apply all ${en('specs.agent.chat.questions.recommended')}`)
    await expect(chat(ana).locator('[data-chat-proposal]')).toHaveCount(0)
    expect(await treeOf(team, projectId)).toEqual(BEFORE)
    await expectNoSeriousViolations(ana)

    // Change, with a note: the tree drawn again and a new card; still nothing proposed
    await card(ana).locator('[data-question-option="q1:c"] input').check()
    await card(ana).locator('[data-questions-note]').fill(CHANGE_NOTE)
    await card(ana).locator('[data-questions-submit]').click()
    await expect(chat(ana).locator('[data-chat-questions]')).toHaveCount(2, { timeout: 420_000 })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    await expect(answer(ana)).toContainText('Changed as you asked')
    await expect(chat(ana).locator('[data-chat-questions]').first()).toHaveAttribute('data-questions-state', 'answered')
    await expect(card(ana)).toHaveAttribute('data-questions-state', 'open')
    await expect(chat(ana).locator('[data-chat-proposal]')).toHaveCount(0)
    expect(await treeOf(team, projectId)).toEqual(BEFORE)
    expect(asked).toBe(2)

    // Apply all, by keyboard (the recommended option, then Submit)
    await card(ana).locator('[data-question-option="q1:a"] input').focus()
    await ana.keyboard.press('Space')
    await expect(card(ana).locator('[data-question-option="q1:a"] input')).toBeChecked()
    await card(ana).locator('[data-questions-submit]').focus()
    await ana.keyboard.press('Enter')
    await expect(chat(ana).locator('[data-chat-message="agent"]')).toHaveCount(3, { timeout: 60_000 })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    await expect(answer(ana)).toContainText('Nothing has moved yet')

    // the proposals, listed under the answer; every call accepted; nothing moved, renamed, made, deleted or written
    expect(results.at(-1)?.length, 'the six calls answered').toBe(6)
    for (const text of results.at(-1) ?? []) expect(text).not.toMatch(/forbidden|invalid_input|not_found|refused/i)
    await expect(answer(ana).locator('[data-chat-proposal]')).toHaveCount(4)
    await expect(answer(ana).locator('[data-proposal-apply]')).toHaveCount(4)
    for (const summary of Object.values(SUMMARIES)) await expect(proposal(ana, summary)).toBeVisible()
    await expect(proposal(ana, SUMMARIES.move)).toContainText(en('specs.agent.chat.proposal.move', { label: 'Due-date reminders', to: 'Borrowing' }))
    await expect(proposal(ana, SUMMARIES.remove)).toContainText('Loans')
    expect(await treeOf(team, projectId)).toEqual(BEFORE)
    expect(await texts()).toEqual(textsBefore)
    expect(await pendingOf(team, ids.borrowing)).toEqual([expect.stringContaining('WHEN a tool comes back')])
    expect(await pendingOf(team, ids['tool-catalogue'])).toHaveLength(1)
    await expectNoSeriousViolations(ana)

    // the Features page in a second tab: the tree as it was
    const features = await ana.context().newPage()
    await features.goto(`${specsPaths.project(team.orgSlug, 'TL')}/features`)
    const row = (name: string) => features.locator(`[data-feature-row="${name}"]`)
    await expect(row('loans')).toBeVisible({ timeout: 30_000 })
    await expect(row('due-date-reminders')).toHaveAttribute('aria-level', '1')

    // rename, a double click: one rename
    await proposal(ana, SUMMARIES.rename).locator('[data-proposal-apply]').dblclick()
    await expect(proposal(ana, SUMMARIES.rename).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    expect(await treeOf(team, projectId)).toEqual(['borrowing@1 Lending', 'loans@1 Loans', 'due-date-reminders@1 Due-date reminders', 'tool-catalogue@1 Tool catalogue'])

    // the move names Borrowing by its new title now (it named Borrowing when proposed), on its card and in its dialog
    await expect(proposal(ana, SUMMARIES.move)).toContainText(en('specs.agent.chat.proposal.move', { label: 'Due-date reminders', to: 'Lending' }))
    // the move asks first, naming the feature; Cancel moves nothing; the confirmation, by keyboard, moves it
    await proposal(ana, SUMMARIES.move).locator('[data-proposal-apply]').click()
    await expect(dialog(ana)).toContainText(en('specs.agent.chat.confirm.moveTitle', { label: 'Due-date reminders' }))
    await expect(dialog(ana)).toContainText(en('specs.agent.chat.confirm.moveUnder', { to: 'Lending' }))
    await expectNoSeriousViolations(ana, { include: '[data-settings-dialog="agent-chat-proposal"]' })
    await dialog(ana).getByRole('button', { name: en('cloud.common.cancel') }).click()
    await expect(dialog(ana)).toHaveCount(0)
    expect(await treeOf(team, projectId)).toEqual(['borrowing@1 Lending', 'loans@1 Loans', 'due-date-reminders@1 Due-date reminders', 'tool-catalogue@1 Tool catalogue'])
    await proposal(ana, SUMMARIES.move).locator('[data-proposal-apply]').focus()
    await ana.keyboard.press('Enter')
    await dialog(ana).locator('button[type="submit"]').focus()
    await ana.keyboard.press('Enter')
    await expect(proposal(ana, SUMMARIES.move).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    expect(await treeOf(team, projectId)).toEqual(['borrowing@1 Lending', 'due-date-reminders@2 Due-date reminders', 'loans@1 Loans', 'tool-catalogue@1 Tool catalogue'])
    await expect(row('due-date-reminders')).toHaveAttribute('aria-level', '2', { timeout: 30_000 })

    // Create: Tool photos under Tool catalogue, its text as suggestions
    await proposal(ana, SUMMARIES.create).locator('[data-proposal-apply]').click()
    await expect(proposal(ana, SUMMARIES.create).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    expect(await treeOf(team, projectId)).toEqual(['borrowing@1 Lending', 'due-date-reminders@2 Due-date reminders', 'loans@1 Loans', 'tool-catalogue@1 Tool catalogue', 'tool-photos@2 Tool photos'])
    const photos = (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId } })).items.find((n) => n.name === 'tool-photos')!
    expect(await storedMarkdown(team, photos.id)).toBe('# Tool photos\n')
    expect((await pendingOf(team, photos.id)).map((t) => t.split('\n')[0])).toEqual(['Overview', 'Requirements'])

    // the delete asks first, naming Loans; Cancel keeps it; the confirmation deletes it
    await proposal(ana, SUMMARIES.remove).locator('[data-proposal-apply]').click()
    await expect(dialog(ana)).toContainText('Loans')
    await dialog(ana).getByRole('button', { name: en('cloud.common.cancel') }).click()
    expect(await treeOf(team, projectId)).toContain('loans@1 Loans')
    await proposal(ana, SUMMARIES.remove).locator('[data-proposal-apply]').click()
    await dialog(ana).locator('button[type="submit"]').click()
    await expect(proposal(ana, SUMMARIES.remove).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    expect(await treeOf(team, projectId)).toEqual(['borrowing@1 Lending', 'due-date-reminders@2 Due-date reminders', 'tool-catalogue@1 Tool catalogue', 'tool-photos@2 Tool photos'])
    await expect(row('loans')).toHaveCount(0, { timeout: 30_000 })
    await expect(row('tool-photos')).toHaveAttribute('aria-level', '2')
    // the moved requirements are still suggestions for the team to accept
    expect(await pendingOf(team, ids.borrowing)).toHaveLength(1)
    expect(await storedMarkdown(team, ids['tool-catalogue'])).toContain(PHOTO_LINE.slice(3))
    await features.close()

    // 320 px: the answer, its proposals and the cards without a sideways scroll
    await ana.setViewportSize({ width: 320, height: 800 })
    await expect(answer(ana).locator('[data-proposal-applied]')).toHaveCount(4)
    expect(await ana.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await expectNoSeriousViolations(ana)
    console.log(`[grn-5.2] cards asked ${asked}; requests after a card ${afterCard}; the Apply all turn's results: ${(results.at(-1) ?? []).map((t) => t.slice(0, 60)).join(' | ')}`)
  })

  test("an Editor's Apply all gets the rename, the move and the new feature, and the deletion is refused for their role; a Viewer's gets nothing; the tree does not change", async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(480_000)
    const ids = {} as Record<FeatureName, string>
    const results: Record<string, string[]> = {}
    const model = await scriptedModel((body) => {
      const said = lastUserText(body)
      const who = /\b(Ben|Vic) applies all/.exec(said)?.[1]
      if (!who) return undefined
      if (lastMessageRole(body) === 'tool') {
        results[who] = resultsOfTurn(body)
        return { content: `Done what your role allows, ${who}.` }
      }
      if (lastMessageRole(body) !== 'user') return undefined
      const name = (tool: string) => offeredToolName(body, new RegExp(`__${tool}$`))
      const [rename, move, remove, propose] = [name('propose_rename'), name('propose_move'), name('propose_delete'), name('propose_document')]
      if (!rename || !move || !remove || !propose) return { content: 'The proposal tools were not offered.' }
      return {
        toolCalls: [
          { name: rename, arguments: { document: ids.borrowing, title: 'Lending', summary: SUMMARIES.rename } },
          { name: move, arguments: { feature: ids['due-date-reminders'], parent: ids.borrowing, summary: SUMMARIES.move } },
          { name: remove, arguments: { document: ids.loans, summary: SUMMARIES.remove } },
          { name: propose, arguments: { type: 'feature', title: 'Tool photos', parent: 'tool-catalogue', markdown: PHOTOS_MARKDOWN, summary: SUMMARIES.create } },
        ],
      }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [
      { email: ANA, orgRole: 'editor' },
      { email: BEN, orgRole: 'editor' },
      { email: VIEWER, orgRole: 'viewer' },
    ])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const lib = await toolLibrary(team, 'TR')
    Object.assign(ids, lib.ids)

    // Ben, a project Editor: three proposals; the deletion refused, naming who may
    const ben = team.people[BEN]!.page
    await ben.goto(`${specsPaths.project(team.orgSlug, 'TR')}/ask`)
    await ask(ben, `Ben applies all of the structure. ${QUESTION}`)
    await expect(answer(ben)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    expect(results.Ben).toHaveLength(4)
    expect(results.Ben!.filter((t) => /forbidden/.test(t))).toEqual([expect.stringContaining('delete specs or documents (a project Admin or Owner may)')])
    await expect(answer(ben).locator('[data-chat-proposal]')).toHaveCount(3)
    await expect(proposal(ben, SUMMARIES.remove)).toHaveCount(0)
    await expectNoSeriousViolations(ben)

    // the Viewer: every proposal refused for their role, none listed
    const viewer = team.people[VIEWER]!.page
    await viewer.goto(`${specsPaths.project(team.orgSlug, 'TR')}/ask`)
    await ask(viewer, `Vic applies all of the structure. ${QUESTION}`)
    await expect(answer(viewer)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    expect(results.Vic).toHaveLength(4)
    for (const text of results.Vic!) expect(text).toMatch(/forbidden|not allow/i)
    await expect(answer(viewer).locator('[data-chat-proposal]')).toHaveCount(0)

    // nothing applied: the tree as it was
    expect(await treeOf(team, lib.project.id)).toEqual(BEFORE)

    // Borrowing put under Due-date reminders meanwhile: Ben's move of Due-date reminders under Borrowing would now put
    // it under itself; refused with why, not "try again", and nothing moves
    await clientOf(team).call('specs.features.move', { params: { orgId: team.orgId, documentId: ids.borrowing }, body: { parentId: ids['due-date-reminders'] } })
    const moved = ['loans@1 Loans', 'due-date-reminders@1 Due-date reminders', 'borrowing@2 Borrowing', 'tool-catalogue@1 Tool catalogue']
    expect(await treeOf(team, lib.project.id)).toEqual(moved)
    team.people[BEN]!.consoleGuard.allow(/\/agent-chats\/[^/]+\/messages\/[^/]+\/apply$/)
    await proposal(ben, SUMMARIES.move).locator('[data-proposal-apply]').click()
    await dialog(ben).locator('button[type="submit"]').click()
    await expect(chat(ben).locator('[data-chat-problem="specs.agent.chat.errors.treeInvalid"]')).toHaveText(en('specs.agent.chat.errors.treeInvalid'), { timeout: 30_000 })
    await expect(proposal(ben, SUMMARIES.move).locator('[data-proposal-applied]')).toHaveCount(0)
    expect(await treeOf(team, lib.project.id)).toEqual(moved)
  })
})
