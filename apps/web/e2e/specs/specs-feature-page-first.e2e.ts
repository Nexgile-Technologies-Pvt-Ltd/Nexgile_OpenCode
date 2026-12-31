/**
 * DPH-7: a new product with one page for each feature, `specs.full_depth` on (docs/specs/features.md#one-page-for-each-feature).
 *
 * - With runner containers, from an idea to a build: **New change** offers a page of the feature and never a spec beside it, the
 *   requirements come into that page as suggestions, a person decides, the work items come from the page with its criteria, the page
 *   says which one Cowork can build, and Cowork builds it. The tree has the name once.
 * - **Get started** with a brief of six features: six pages with all their requirements, no spec, and each name once in the tree.
 * - Written by the person: an idea about a feature that is there leads to its page.
 * - The words: the card of a requirement page, the empty pages, the window of a new feature and the start of a new product in the agent's
 *   panel say that a feature has one page; with the switch off they are the ones of before.
 * - What comes next on the page, by hand and without an AI key; who is offered it; and nothing of it with the switch off.
 */
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { askedBy, gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { deleteWorkspaces } from '../support/workspace.ts'
import { agentThat, type Step } from './support/agent-steps.ts'
import { shareConnection } from './support/chat-turns.ts'
import { firstUserText } from './support/run-thread.ts'
import { editorContent, seedDocuments, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { treeLines, treeOf } from './support/tree-shop.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'SHOP'
const IDEA = 'Customers should find their basket again on every device. They sign in and go on where they stopped.'

const w = (key: string, values?: Record<string, string | number>) => en(`specs.newChange.${key}`, values)
const next = (key: string, values?: Record<string, string | number>) => en(`specs.onePage.next.${key}`, values)
const at = (team: SpecsTeam, path: string) => `${specsPaths.project(team.orgSlug, KEY)}/${path}`
const field = (page: Page) => page.locator('[data-change-form] textarea')
const go = (page: Page, how: 'draft' | 'write') => page.locator(`[data-change-go="${how}"]`)
const card = (page: Page) => page.locator('[data-change-card]')
/** What the page of a feature offers next stands beside its text. */
const offer = (page: Page) => page.locator('[data-document-alert="feature-next"]')
const turn = (team: SpecsTeam, isOn: boolean) => setFlag('specs.full_depth', '--enabled', 'true', ...(isOn ? ['--allow-org', team.orgSlug] : ['--deny-org', team.orgSlug]))
const shot = async (page: Page, name: string) => {
  if (process.env.NEXGILE_SHOTS) await page.screenshot({ path: `${process.env.NEXGILE_SHOTS}/${name}.png` })
}

const BASKET = [
  '### REQ-BSK-001: Find the basket again', '',
  '**User Story:** As a customer, I want to find my basket again, so that I can go on where I stopped.', '', '#### Acceptance Criteria', '',
  '1. **AC-BSK-001.1** WHEN a customer signs in THEN the shop SHALL show the basket they had.', '2. **AC-BSK-001.2** IF a product is sold out THEN the shop SHALL say so in the basket.', '',
].join('\n')
const PAGE = `# Saved basket\n\n## Overview\n\nCustomers find their basket again.\n\n## Requirements\n\n${BASKET}`

const contentsOf = async (team: SpecsTeam, projectId: string) => {
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId }
  return {
    specs: (await client.call('specs.specs.list', { params, query: {} })).items.map((one) => one.title),
    features: (await client.call('specs.projectDocs.list', { params, query: { kind: 'feature' } })).items.map((one) => one.title),
  }
}

/** The agent that builds the first item: one file, one pull request. `task` is what it was given. */
function builder(key: string) {
  const got = { task: '' }
  const answers = (body: unknown): FakeTurn | undefined => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) === 'coordinator') return { content: 'NO_REPLY' }
    if (askedBy(body) !== 'thread') return undefined
    const step = toolResultTexts(body).length
    got.task ||= firstUserText(body)
    const branch = /on the branch `([^`]+)`/.exec(got.task)?.[1]
    const bash = (command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
    const done: FakeTurn = { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The basket is kept.', did: 'Wrote it, and opened the pull request.' } }] }
    // the push stands alone: Auto mode leaves one that is chained after a commit to the person
    if (step === 0) return bash(`printf 'kept\\n' > basket.txt && git add basket.txt && git commit -qm '${key}: keep the basket'`)
    if (step === 1) return bash(`git push -u origin ${branch}`)
    if (step === 2) return bash(`printf 'Keeps the basket.\\n' | gh pr create --base main --head ${branch} --title '${key}: Keep the basket' --body-file -`)
    if (step === 3) return done
    // it is asked once to try its change out: nothing here can be started, and it reports again
    if (step === 4 && lastMessageRole(body) === 'user') return { toolCalls: [{ name: offeredToolName(body, /try_it_out$/)!, arguments: {} }] }
    return step === 5 ? done : { content: 'Reported.' }
  }
  return { got, answers }
}

/** What **Get started** makes of a brief: a page for each of its features. */
const BRIEF: ReadonlyArray<[title: string, letters: string, does: string]> = [
  ['Inbox', 'INB', 'collect the invoices of the mailbox'], ['Reading an invoice', 'REA', 'read the number and the sum'], ['Matching', 'MAT', 'compare the invoice with its order'],
  ['Approval', 'APP', 'ask the person who ordered'], ['Payment run', 'PAY', 'pay what was approved'], ['Archive', 'ARC', 'keep the invoice for ten years'],
]
const pageOfBrief = ([title, letters, does]: (typeof BRIEF)[number]) =>
  `## Overview\n\n${title}: what the bookkeeper needs.\n\n## Requirements\n\n${[1, 2].map((n) => `### REQ-${letters}-00${n}: Part ${n} of it\n\n**User Story:** As a bookkeeper, I want the program to ${does}, so that I do not do it by hand.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice arrives THEN the program SHALL ${does}.\n2. IF that fails THEN the program SHALL say why.\n`).join('\n')}`

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('from an idea to a finished build in Cowork, all of it from the one page of the feature', async ({ page, browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const cowork = builder(`${KEY}-1`)
    const { model, script } = await agentThat(scriptedModel, cowork.answers)
    const team = await specsTeam(browser, [])
    await turn(team, true)
    const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'organisation' })
    await shareConnection(team, model)
    const client = clientOf(team)
    const pending = async (documentId: string) => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
    const lastAgent = page.locator('[data-chat-message="agent"]').last()

    await test.step('the card is a page of the feature, and has nothing to choose but its name', async () => {
      script.turn = [{ calls: [['propose_document', { type: 'feature', title: 'Saved basket', markdown: '', summary: 'A page for Saved basket', change: { why: 'It is something new: you say what customers should find.' } }]] }, { text: 'I would make this page.' }]
      await openShown(page, team, at(team, 'new'), field(page))
      await field(page).fill(IDEA)
      await go(page, 'draft').click()
      await expect(card(page)).toHaveAttribute('data-change-card', 'new', { timeout: 300_000 })
      await expect(page.locator('[data-change-says]')).toHaveText(w('card.newFeature', { name: 'Saved basket' }))
      // the agent was told how features stand here
      expect(script.seen[0]).toContain(IDEA)
      await page.locator('[data-change-edit]').click()
      const fields = page.locator('[data-change-fields]')
      await expect(fields.locator('input')).toBeFocused()
      await expect(fields.locator('select')).toHaveCount(0)
      await fields.locator('input').fill('Basket on every device')
      await expect(page.locator('[data-change-says]')).toHaveText(w('card.newFeature', { name: 'Basket on every device' }))
      await expectNoSeriousViolations(page)
      await shot(page, 'first-card')
      expect(await contentsOf(team, project.id), 'nothing is made before the person agrees').toEqual({ specs: [], features: [] })
    })

    const featureId = await test.step('its requirements come into the page as suggestions; a person takes them over', async () => {
      const isMade = gate()
      script.turn = [{ calls: [['list_spec_documents', { project: KEY }]], turn: { holdUntil: isMade.promise } }]
      await card(page).getByRole('button', { name: w('card.agree') }).click()
      await expect(page).toHaveURL(/\/SHOP\/features\/basket-on-every-device/, { timeout: 60_000 })
      expect(await contentsOf(team, project.id)).toEqual({ specs: [], features: ['Basket on every device'] })
      const id = (await client.call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: { kind: 'feature' } })).items[0]!.id
      const steps: Step[] = [
        { calls: [['read_skill', { project: KEY, skill: 'requirements-writing-rules' }]] },
        // a model that writes a spec of the same name all the same is refused, with the page to write into
        { calls: [['propose_document', { type: 'spec', title: 'Basket on every device', markdown: `# Requirements\n\n${BASKET}`, summary: 'A second page' }]] },
        // and so is one whose requirement would stand in no section, where the page counts none
        { calls: [['suggest_spec_change', { document: id, kind: 'insert', at: 'end', text: `\n${BASKET}`, note: 'The first draft.' }]] },
        { calls: [['suggest_spec_change', { document: id, kind: 'insert', at: 'end', text: `\n## Overview\n\nCustomers find their basket again.\n\n## Requirements\n\n${BASKET}`, note: 'The first draft.' }]] },
        { text: 'The first draft is on the page. Accept what is right.' },
      ]
      script.turn.push(...steps)
      isMade.open()
      await expect(lastAgent).toContainText('The first draft is on the page', { timeout: 300_000 })
      const waiting = await pending(id)
      expect(waiting.map((one) => one.afterText.includes('Customers find their basket again.'))).toEqual([true])
      expect(await storedMarkdown(team, id), 'the page is as the person left it until they accept').not.toContain('SHALL')
      expect(await contentsOf(team, project.id)).toEqual({ specs: [], features: ['Basket on every device'] })
      // the one card is the page that they agreed to; the second page was refused
      await expect(page.locator('[data-chat-proposal]')).toHaveCount(1)
      await expect(page.locator('[data-chat-proposal]')).not.toContainText('A second page')
      // nothing comes next while the page has no requirement of its own
      await expect(offer(page)).toHaveCount(0)
      await shot(page, 'first-draft')
      for (const one of waiting) await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: one.id } })
      await expect.poll(() => storedMarkdown(team, id)).toContain('AC-BSK-001.2')
      return id
    })

    const key = await test.step('its work items come from the page, with its criteria, and the first one is what Cowork can build', async () => {
      await openShown(page, team, at(team, 'features/basket-on-every-device'), editorContent(page))
      await page.locator('[data-frame-tab="comments"]').click()
      await expect(offer(page)).toContainText(next('items.title'), { timeout: 30_000 })
      await expectNoSeriousViolations(page)
      await shot(page, 'first-next-items')
      script.turn = [
        { calls: [['read_skill', { project: KEY, skill: 'work-item-writing-rules' }]] },
        { calls: [['propose_work_items', { source: featureId, summary: 'Two items', items: [{ title: 'Keep the basket', purpose: 'Customers wait for it.', criteria: ['AC-BSK-001.1'] }, { title: 'Say what is sold out', purpose: 'Customers wait for it.', criteria: ['AC-BSK-001.2'] }] }]] },
        { text: 'Two work items. Press Create.' },
      ]
      await page.locator('[data-next-work-items]').click()
      const proposal = page.locator('[data-chat-proposal]').last()
      await expect(proposal).toBeVisible({ timeout: 300_000 })
      await proposal.locator('[data-proposal-apply]').click()
      await expect(proposal.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
      const { items } = await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
      expect(items.map((one) => one.title).sort()).toEqual(['Keep the basket', 'Say what is sold out'])
      const first = items.find((one) => one.title === 'Keep the basket')!
      const detail = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: first.key }, query: {} })
      expect(detail.criteria?.map((one) => one.id)).toEqual(['AC-BSK-001.1'])
      return first.key
    })

    await openShown(page, team, at(team, 'features/basket-on-every-device'), editorContent(page))
    await page.locator('[data-frame-tab="comments"]').click()
    await expect(offer(page)).toContainText(next('build.title'), { timeout: 30_000 })
    await expect(page.locator('[data-next-build]')).toHaveAttribute('data-next-build', key)
    await shot(page, 'first-next-build')
    await page.locator('[data-next-build]').click()
    await expect(page).toHaveURL(new RegExp(`/${key}(\\?|#|$)`))
    await expect(page.locator('[data-item-criteria="1"]')).toContainText('show the basket they had')
    await shot(page, 'first-item')

    // the tree: the name once, its requirement under it; and Requirements has no second page to offer
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, at(team, 'features/basket-on-every-device'), treeOf(page))
    const names = (await treeLines(page)).map((line) => line.trim())
    expect(names.filter((name) => name.includes('Basket on every device'))).toHaveLength(1)
    await openShown(page, team, at(team, 'requirements'), page.locator('main h1').first())
    await expect(page.locator('[data-pairs-card]')).toHaveCount(0)

    await test.step('Cowork builds it: the agent has the criterion of the page, and the item is done with the merge', async () => {
      const { repositories: [repository] } = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
      await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repository!.id } })
      try {
        await page.goto(specsPaths.item(team.orgSlug, KEY, key))
        await page.locator('[data-run-in-cloud="run"]').click()
        await page.locator('[data-run-start]').click({ timeout: 60_000 })
        await page.locator('[data-trust]').getByRole('button', { name: en('cloud.trust.trust') }).click({ timeout: 180_000 })
        await expect.poll(async () => (await fakeGithub.pullRequests(repository!.fullName)).map((one) => one.title), { message: 'the pull request of the item', timeout: 180_000, intervals: [2_000] }).toEqual([`${KEY}-1: Keep the basket`])
        expect(cowork.got.task).toContain('WHEN a customer signs in THEN the shop SHALL show the basket they had.')
        expect(cowork.got.task).not.toContain('sold out')
        await fakeGithub.mergePullRequest(repository!.fullName, 1)
        await expect.poll(async () => (await client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })).status, { timeout: 60_000 }).toBe('done')
        await openShown(page, team, at(team, 'features/basket-on-every-device'), editorContent(page))
        await page.locator('[data-frame-tab="comments"]').click()
        // the next one of the page
        await expect(page.locator('[data-next-build]')).toHaveAttribute('data-next-build', `${KEY}-2`, { timeout: 30_000 })
        await shot(page, 'first-built')
        expect(await contentsOf(team, project.id), 'no spec was made on the whole way').toEqual({ specs: [], features: ['Basket on every device'] })
      } finally {
        await page.goto('about:blank')
        await deleteWorkspaces(team.org)
      }
    })
  })

  test('Get started with a brief of six features: six pages with all their requirements, no spec, and each name once in the tree', async ({ page, browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const { model, script } = await agentThat(scriptedModel)
    const team = await specsTeam(browser, [])
    await turn(team, true)
    const project = await createProject(team, { name: 'Invoices', key: KEY, visibility: 'organisation' })
    await shareConnection(team, model)
    const client = clientOf(team)
    const params = { orgId: team.orgId, projectId: project.id }
    const { chat } = await client.call('specs.agentChats.create', { params, body: {} }).then((made) => ({ chat: 'chat' in made ? made.chat : made }))
    script.turn = [
      { calls: [['read_skill', { project: KEY, skill: 'get-started' }], ['read_skill', { project: KEY, skill: 'requirements-writing-rules' }]] },
      { calls: BRIEF.map((one) => ['propose_document', { type: 'feature', title: one[0], markdown: pageOfBrief(one), summary: `The page of ${one[0]}` }]) },
      // the second page that Get started wrote before: refused, whatever a copy of an older skill says
      { calls: BRIEF.map((one) => ['propose_document', { type: 'spec', flow: 'requirements-first', title: one[0], markdown: pageOfBrief(one), summary: `The spec of ${one[0]}` }]) },
      { text: 'Six features, a page for each. Press Create on those that you want.' },
    ]
    await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'Get started with the brief: invoices are collected, read, matched, approved, paid and kept.' } })
    const answer = async () => (await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })).messages.at(-1)!
    await expect.poll(async () => (await answer()).status, { timeout: 300_000, intervals: [1_000] }).toBe('done')
    const { id: messageId, proposals } = await answer()
    // calls of one step run beside each other
    expect(proposals?.map((one) => one.kind === 'document' && `${one.documentType}: ${one.title}`).toSorted()).toEqual(BRIEF.map(([title]) => `feature: ${title}`).toSorted())
    for (const one of proposals!) await client.call('specs.agentChats.apply', { params: { orgId: team.orgId, chatId: chat.id, messageId }, body: { proposalId: one.id } })
    const { items: pages } = await client.call('specs.projectDocs.list', { params, query: { kind: 'feature' } })
    for (const { id } of pages) for (const one of (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: id }, query: { status: 'pending' } })).items) await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: one.id } })
    const made = await contentsOf(team, project.id)
    expect([made.specs, made.features.toSorted()]).toEqual([[], BRIEF.map(([title]) => title).toSorted()])
    for (const { id } of pages) expect((await storedMarkdown(team, id)).match(/SHALL/g)).toHaveLength(4)

    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, at(team, 'features/matching'), treeOf(page))
    const lines = (await treeLines(page)).map((line) => line.trim())
    for (const [title] of BRIEF) expect(lines.filter((line) => line.replace(/ \(.*$/, '') === title), title).toHaveLength(1)
    await expect(editorContent(page)).toContainText('compare the invoice with its order')
    await expectNoSeriousViolations(page)
    await shot(page, 'first-six')
    await openShown(page, team, at(team, 'requirements'), page.getByText(en('specs.onePage.features_other', { count: BRIEF.length })))
    await expect(page.getByText(en('specs.onePage.changesHere'))).toBeVisible()
    await shot(page, 'first-six-requirements')
    await expect(page.locator('[data-pairs-card]')).toHaveCount(0)
  })
})

test('written by the person: an idea about a feature that is there leads to its page, and another page is made only when they say so', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'organisation' })
  await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'saved-basket', title: 'Saved basket' } })
  await openShown(page, team, at(team, 'new'), field(page))
  await field(page).fill('Saved baskets')
  await go(page, 'write').click()
  const there = page.locator('[data-change-twin="saved-basket"]')
  await expect(there).toContainText(w('twin.there', { name: 'Saved basket' }))
  expect(await contentsOf(team, project.id)).toEqual({ specs: [], features: ['Saved basket'] })
  await shot(page, 'first-twin')
  await there.getByRole('link', { name: w('twin.open') }).click()
  await expect(page).toHaveURL(/\/features\/saved-basket$/)

  // with the switch off it is as before: a spec has no page of the same name yet, so it is made
  await turn(team, false)
  await openShown(page, team, at(team, 'new'), field(page))
  await field(page).fill('Saved baskets')
  await go(page, 'write').click()
  await expect(page).toHaveURL(/\/s\/saved-baskets/, { timeout: 30_000 })
})

test('the screens say one thing: the page of a feature says what it does, a change says what will be different; with the switch off the words of before', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'organisation' })
  const both = en('specs.onePage.twoSentences')
  expect(both).toBe('The page of a feature says what it does. A change says what will be different.')
  const tip = page.locator('[data-word-tip="requirement-page"]')
  const window = page.locator('[data-settings-dialog="new-feature"], [role="dialog"]').last()
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const isOn of [true, false]) {
    await turn(team, isOn)
    // nothing is written yet: the card opens by itself, and the agent's panel offers a start
    await openShown(page, team, at(team, 'requirements'), page.getByRole('heading', { name: en('specs.help.empty.requirements.heading') }))
    await expect(tip).toContainText(isOn ? both : en('specs.help.word.requirementPage.answer'), { timeout: 30_000 })
    await expect(page.locator('main')).not.toContainText(isOn ? en('specs.help.word.requirementPage.answer') : both)
    if (isOn) await shot(page, 'words-requirements')
    await openShown(page, team, at(team, 'features'), page.locator('[data-features-empty]'))
    await expect(page.locator('[data-features-empty]')).toContainText(en(isOn ? 'specs.onePage.noFeatures' : 'specs.features.page.emptyCreate'))
    await page.locator('[data-features-empty] [data-new-feature]').click()
    await expect(window).toContainText(en(isOn ? 'specs.onePage.newFeature' : 'specs.features.new.intro_noAi').slice(0, 60))
    await expectNoSeriousViolations(page)
    if (isOn) await shot(page, 'words-new-feature')
    await page.keyboard.press('Escape')
  }
  // one feature and no change
  await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'saved-basket', title: 'Saved basket' } })
  for (const isOn of [true, false]) {
    await turn(team, isOn)
    await openShown(page, team, at(team, 'requirements'), page.getByText(en(isOn ? 'specs.onePage.features_one' : 'specs.help.empty.requirements.headingFeatures_one', { count: 1 }), { exact: false }).first())
    await expect(page.getByText(en(isOn ? 'specs.onePage.changesHere' : 'specs.help.empty.requirements.sentenceFeatures'))).toBeVisible()
  }
})

test('what comes next on the page: it waits for an AI connection, or a person writes the first work item; who is offered it, and not with the switch off', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'viewer' }, { email: VIEWER, orgRole: 'viewer' }])
  await turn(team, true)
  const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  const client = clientOf(team)
  const feature = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'saved-basket', title: 'Saved basket' } })
  await seedDocuments(team, [{ document: feature.id, markdown: PAGE }], { links: true })
  const path = at(team, 'features/saved-basket')
  const items = async () => (await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items.map((one) => one.title)
  const comments = async (one: Page) => {
    await openShown(one, team, path, editorContent(one))
    await one.locator('[data-frame-tab="comments"]').click()
  }

  // nobody connected an AI provider: nothing is asked, and the panel says who connects one
  const editor = team.people[EDITOR]!.page
  await comments(editor)
  await expect(offer(editor)).toContainText(next('items.text'), { timeout: 30_000 })
  await offer(editor).locator('[data-next-work-items]').click()
  await expect(editor.locator('[data-agent-setup]')).toBeVisible({ timeout: 30_000 })
  await expect(editor.locator('[data-chat-message]')).toHaveCount(0)
  await shot(editor, 'first-no-key')

  // the agent changes nothing in this organisation: a person writes the first one
  await setFlag('specs.agent_writes', '--deny-org', team.orgSlug)
  await comments(editor)
  await expect(offer(editor)).toContainText(next('items.byHand'), { timeout: 30_000 })
  await expectNoSeriousViolations(editor)
  await shot(editor, 'first-by-hand')
  await offer(editor).locator('[data-next-work-items="by-hand"]').click()
  const dialog = editor.locator('dialog[open], [role="dialog"]').last()
  await expect(dialog).toBeVisible()
  // left with Escape: nothing is made, and it is offered as before
  await editor.keyboard.press('Escape')
  await expect(offer(editor)).toContainText(next('items.byHand'))
  expect(await items()).toEqual([])
  await offer(editor).locator('[data-next-work-items="by-hand"]').click()
  await dialog.getByRole('textbox').first().fill('Keep the basket')
  await dialog.locator('button[type="submit"]').dblclick()
  await expect.poll(items).toEqual(['Keep the basket'])
  await comments(editor)
  await expect(offer(editor)).toContainText('Keep the basket', { timeout: 30_000 })
  await shot(editor, 'first-by-hand-build')
  // closed for this item, also after a reload
  await offer(editor).getByRole('button', { name: en('specs.frame.alert.notNow') }).click()
  await expect(offer(editor)).toHaveCount(0)
  await comments(editor)
  await expect(editorContent(editor)).toContainText('SHALL')
  await expect(offer(editor)).toHaveCount(0)

  // a Commenter and a Viewer make no work items
  for (const email of [COMMENTER, VIEWER]) {
    const other = team.people[email]!.page
    await comments(other)
    await expect(editorContent(other)).toContainText('SHALL')
    await expect(offer(other)).toHaveCount(0)
  }

  // a phone: it fits, and a thumb hits it
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await openShown(page, team, path, editorContent(page))
    expect(await sideways(page), String(width)).toEqual([])
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  await turn(team, false)
  await comments(page)
  await expect(editorContent(page)).toContainText('SHALL')
  await expect(offer(page)).toHaveCount(0)
})
