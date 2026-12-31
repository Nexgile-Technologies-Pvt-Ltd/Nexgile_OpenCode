/**
 * PGE-3 (#1877): the four tabs beside a document's text: Agent, Comments, Connections, History.
 *
 * - Every kind of document has the same four, and every panel that is registered for it is a section of one of them.
 * - A comment, a suggestion, an answer of the agent and a new version change the tabs without a reload, and so does what goes away.
 * - What was typed and not sent stays: its tab has a pencil, a comment a card over every tab that leads back to it.
 * - One press on a mark in the text shows the comment and its answers: beside its line where there is room, in the tab where there is
 *   none. A press on a comment in the tab shows its place. Escape gives the focus back.
 * - The normal way: read a comment, answer it, open the suggestion, accept it, see it in History.
 * - Who may only read has all four; a guest has what they were given, and no agent.
 * - No comment, 200 of them, one on words that are gone; nothing that happened yet; the next document, a reload and a second tab.
 * - One section that cannot be read leaves the others there. With answers of three seconds it says that it reads, and two presses
 *   send one comment.
 * - Arrow keys, the name of the tab that something else opened, 390 and 320 pixels, 200 %, light and dark.
 */
import type { Locator, Page } from '@playwright/test'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { isOfferedTab, SIDE_TABS as ALL_TABS, type SideTab } from '../../src/specs/editor/side-panel-places.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { finishWith, shareConnection } from './support/chat-turns.ts'
import { inDocumentMenu, runSelectionAction } from './support/document-actions.ts'
import { expectPanelOpen, openPanel, showTab } from './support/side-panel.ts'
import { closeGuests, letIn, sharedPath } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, seedDocument, selectText, untilStored } from './support/spec-editor.ts'

/** The four that every document has. "A value changed" comes and goes (`specs-value-changes.e2e.ts`). */
const SIDE_TABS = ALL_TABS.filter((one) => !isOfferedTab(one))
/** The tabs that every document has, without the one of the cases of requirements, which comes when they are read. */
const THE_FOUR = '[data-frame-tab]:not([data-frame-tab="depth"])'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

/** With both parts open there is no room beside the line at 1440 pixels, and at 1920 there is. */
const NARROW = { width: 1440, height: 900 }
const WIDE = { width: 1920, height: 1000 }

const PRICE = 'the price of the day of the order'
const QUICKLY = 'empty it quickly'
const EMAIL = 'send the customer an email'
const text = (extra = '') => `# Requirements Document

## Introduction

Customers find their basket again on every device they sign in on.

## Requirements

### Requirement 1: Prices are checked again

**User Story:** As a customer, I want to see the price I will pay, so that nothing surprises me at the end.

#### Acceptance Criteria

1. WHEN a price has changed since the item was added THE SYSTEM SHALL say so beside the item
2. THE SYSTEM SHALL use ${PRICE}

### Requirement 2: Old baskets are cleared

**User Story:** As a customer, I want to be told before my basket is emptied, so that I do not lose it.

#### Acceptance Criteria

1. WHEN a basket was not used for 83 days THE SYSTEM SHALL ${EMAIL}
2. WHEN a basket was not used for 90 days THE SYSTEM SHALL ${QUICKLY}
${extra}`

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const tab = (page: Page, name: SideTab) => page.locator(`[data-frame-tab="${name}"]`)
/** The tabs whose word does not fit in the room that it has. Where a tab is a picture, its word is for who hears the page. */
const wordsCut = (page: Page) =>
  page.locator('[data-frame-tab]').evaluateAll((all) =>
    all.filter((each) => {
      const words = each.querySelector<HTMLElement>('.frame-tab-words')!
      const isCut = getComputedStyle(words).position !== 'absolute' && words.scrollWidth > words.clientWidth
      return isCut || each.scrollWidth > each.clientWidth + 1
    }).map((each) => each.textContent),
  )
const count = (page: Page, name: SideTab) => tab(page, name).locator('.frame-mark-count')
const isUnsent = (page: Page, name: SideTab) => tab(page, name).locator('[data-tab-unsent]')
const section = (page: Page, id: string) => page.locator(`[data-side-section="${id}"]`)
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const question = (page: Page) => drawer(page).locator('[data-chat-question]')
const mark = (page: Page, id: string) => page.locator(`[data-comment-marker="${id}"], [data-finding-chip="${id}"]`).first()
const thread = (page: Page) => page.locator('[data-comment-thread-view]')
const answerBox = (page: Page) => thread(page).locator('[data-comment-input]')
const beside = (page: Page) => page.locator('[data-beside-the-line]')
const unsentCard = (page: Page) => page.locator('[data-document-alert="unsent-comment"]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

interface Shop {
  team: SpecsTeam
  orgId: string
  projectId: string
  spec: { id: string; slug: string }
  /** The id of each document of the spec. */
  documents: Record<string, string>
  next: { slug: string; title: string }
  url(document?: string, query?: string): string
}

async function shop(team: SpecsTeam, markdown = text()): Promise<Shop> {
  const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  const next = await createSpec(team, project.id, { name: 'Pay by invoice', type: 'feature' })
  const documents = Object.fromEntries(spec.documents.map((d) => [d.kind, d.id]))
  await seedDocument(team, documents.requirements!, markdown)
  return { team, orgId: team.orgId, projectId: project.id, spec: { id: spec.id, slug: spec.slug }, documents, next: { slug: next.slug, title: 'Pay by invoice' }, url: (document = 'requirements', query = '') => `${specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, document)}${query}` }
}

const comment = ({ team, documents }: Shop, by: string | null, words: string, body: string): Promise<SpecCommentThread> =>
  clientOf(team, by ? team.people[by] : undefined).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: documents.requirements! }, body: { anchor: { type: 'quote', quote: { exact: words } }, body } })
const suggest = ({ team, documents }: Shop, by: string, words: string, instead: string) =>
  clientOf(team, team.people[by]).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: documents.requirements! }, body: { kind: 'replace', anchor: { quote: { exact: words } }, text: instead } })

/** What has the focus. */
const focused = (page: Page) => page.evaluate(() => {
  const at = document.activeElement
  if (!at || at === document.body) return 'nothing'
  const { dataset } = at as HTMLElement
  return dataset.frameTab ? `tab ${dataset.frameTab}` : (dataset.commentMarker ?? dataset.findingChip) !== undefined ? 'mark' : 'commentInput' in dataset ? 'box of a comment' : at.closest('[data-agent-drawer]') ? 'agent' : 'specEditorContent' in dataset ? 'text' : at.tagName
})

test.afterEach(closeGuests)

/** The panels that a document has beside its text, whatever they are called there, but the agent's work, which comes with some. */
const panelsOf = (kind: string): string[] => [
  'comments', 'suggestions', 'checks', 'approvals', 'sources', 'agent-chat', 'history', 'design-docs.links', 'design-docs.backlinks',
  ...(/^(requirements|bugfix)/.test(kind) ? ['agent-analyze', 'spec-rule-changes'] : []),
  ...(kind.startsWith('design') ? ['design-docs.feature'] : []),
]

test.describe('the four tabs beside a document', () => {
  test('every kind of document has the four, and in them all its panels', async ({ page, browser, specsTeam }) => {
    test.setTimeout(300_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team, projectId } = one
    const isDeep = await isInDepth(team)
    const bug = await createSpec(team, projectId, { name: 'Basket shows an old price', type: 'bugfix' })
    const pages = [...['requirements', 'design', 'tasks'].map((kind) => [kind, one.url(kind)] as const), ...bug.documents.map(({ kind }) => [`${kind} of a bug`, specsPaths.spec(team.orgSlug, 'SHOP', bug.slug, kind)] as const)]
    await page.setViewportSize(NARROW)
    for (const [kind, url] of pages) {
      await openShown(page, team, url, ready(page))
      await expect(page.locator(THE_FOUR)).toHaveCount(4)
      // DPH-6: requirements have the tab of their cases beside the four, once these are read
      if (isDeep && kind === 'requirements') await expect(tab(page, 'depth')).toBeVisible()
      expect(await page.locator(`${THE_FOUR} .frame-tab-words`).allTextContents(), kind).toEqual(SIDE_TABS.map((name) => en(`specs.frame.${name}`)))
      // the agent's work on a document is there once it has some (below)
      for (const id of panelsOf(kind)) {
        await openPanel(page, id)
        await expectPanelOpen(page, id)
      }
      // Each section says what it is
      const unnamed = await page.locator('[data-side-section]').evaluateAll((all) => all.filter((each) => !each.querySelector('h2, h3')).map((each) => (each as HTMLElement).dataset.sideSection))
      expect(unnamed, `sections of ${kind} without a heading`).toEqual([])
    }

    // a note of Knowledge stands in the same frame
    const { file } = await clientOf(team).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId }, body: { name: 'Decisions', markdown: '# Decisions\n\nA basket is kept for ninety days.' } })
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/knowledge/${file.id}`, ready(page))
    await expect(page.locator(THE_FOUR)).toHaveCount(4)
    for (const id of ['comments', 'suggestions', 'history']) await openPanel(page, id)
    await showTab(page, 'connections')
    await expect(page.locator('[data-knowledge-about]')).toBeVisible()

    // and where Knowledge has no file open, each tab says why it is empty or what this is
    const { folder } = await clientOf(team).call('specs.knowledge.project.folders.create', { params: { orgId: team.orgId, projectId }, body: { name: 'Meetings', parentId: null } })
    for (const at of ['', `?folder=${folder.id}`, '?q=basket', '?source=new', '?show=deleted', '/drawings']) {
      await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/knowledge${at}`, page.locator('.document-frame'))
      await showTab(page, 'connections')
      await expect(page.locator('[data-knowledge-about]'), at).toBeVisible()
      await showTab(page, 'comments')
      await expect(page.locator('[data-frame-page="comments"]'), at).toHaveText(en('specs.frame.noText'))
      await showTab(page, 'history')
      await expect(page.locator('[data-frame-page="history"]'), at).toHaveText(en('specs.knowledge.page.noHistory'))
    }
  })

  test('the tabs say what is new without a reload: comments, suggestions, versions and an answer of the agent', async ({ page, browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team, projectId, documents } = one
    await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    await page.setViewportSize(NARROW)
    await openShown(page, team, one.url(), ready(page))
    await expect(editorContent(page)).toContainText(PRICE)
    await expect(tab(page, 'agent')).toHaveAttribute('aria-selected', 'true')
    for (const name of SIDE_TABS) await expect(tab(page, name).locator('.frame-mark')).toHaveCount(0)

    const first = await comment(one, EDDIE, PRICE, 'Also when the customer waited on the last page?')
    await expect(count(page, 'comments')).toHaveText('1')
    await expect(tab(page, 'comments')).toHaveAttribute('title', new RegExp(en('specs.frame.mark.comments_one', { count: 1 })))
    await suggest(one, EDDIE, EMAIL, 'send the customer one email')
    await expect(count(page, 'comments')).toHaveText('2')
    await clientOf(team).call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: first.id }, body: {} })
    await expect(count(page, 'comments')).toHaveText('1')

    // A version of somebody else is new until the person looks; their own is not
    await clientOf(team, team.people[EDDIE]).call('specs.versions.create', { params: { orgId: team.orgId, documentId: documents.requirements! }, body: { name: 'Before the review' } })
    await expect(tab(page, 'history').locator('[data-tab-new]')).toBeVisible({ timeout: 20_000 })
    // two marks take their room from the space around the words, and not from the words
    expect(await wordsCut(page)).toEqual([])
    // DPH-6: beside the tab of the cases, which comes first, the last two are pictures until they are open
    const hasCases = (await tab(page, 'depth').count()) > 0
    for (const name of SIDE_TABS.filter((each) => !hasCases || (each !== 'connections' && each !== 'history'))) expect((await tab(page, name).locator('.frame-tab-words').boundingBox())!.width, name).toBeGreaterThan(20)
    await showTab(page, 'history')
    await expect(section(page, 'history')).toContainText('Before the review')
    await expect(tab(page, 'history').locator('.frame-mark')).toHaveCount(0)
    await clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId: documents.requirements! }, body: { name: 'My own' } })
    await expect(section(page, 'history')).toContainText('My own', { timeout: 20_000 })
    await showTab(page, 'comments')
    // QAL (#1865): the newest 25 are read. When all of them are new there may be more, and the number says so
    for (let i = 1; i <= 25; i++) await clientOf(team, team.people[EDDIE]).call('specs.versions.create', { params: { orgId: team.orgId, documentId: documents.requirements! }, body: { name: `Step ${i}` } })
    await expect(count(page, 'history')).toHaveText('25+', { timeout: 20_000 })
    await expect(tab(page, 'history')).toHaveAttribute('title', /25 or more new versions since your last visit/)
    await showTab(page, 'history')
    await expect(tab(page, 'history').locator('.frame-mark')).toHaveCount(0)
    await showTab(page, 'comments')
    await reloadShown(page, team, ready(page))
    await expect(count(page, 'comments')).toHaveText('1')
    await expect(tab(page, 'history').locator('.frame-mark')).toHaveCount(0)

    // The agent answers while the comments are open
    await showTab(page, 'agent')
    await question(page).fill('How long do we keep a basket?')
    await question(page).press('Control+Enter')
    const chats = () => clientOf(team).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })
    await expect.poll(async () => (await chats()).items.length, { timeout: 20_000 }).toBe(1)
    await showTab(page, 'comments')
    await expect(isUnsent(page, 'agent')).toHaveCount(0)
    await finishWith((await chats()).items[0]!.id, 'Ninety days.', {})
    await expect(tab(page, 'agent').locator('[data-tab-new]')).toBeVisible({ timeout: 20_000 })
    await expect(tab(page, 'agent')).toHaveAttribute('title', new RegExp(en('specs.frame.mark.answers_one', { count: 1 })))
    await expect(tab(page, 'comments')).toHaveAttribute('aria-selected', 'true')
    await expectNoSeriousViolations(page)
    await showTab(page, 'agent')
    await expect(drawer(page)).toContainText('Ninety days.')
    await showTab(page, 'comments')
    await expect(tab(page, 'agent').locator('.frame-mark')).toHaveCount(0)
  })

  test('the work of the agent on the document stands over its chats, and one line leads back to it', async ({ page, browser, specsTeam, scriptedModel }) => {
    test.setTimeout(180_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team, projectId, spec } = one
    await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    await page.setViewportSize(NARROW)
    await openShown(page, team, one.url(), ready(page))
    const last = page.locator('[data-agent-job-last]')
    await expect(drawer(page)).toBeVisible()
    await expect(section(page, 'agent').or(last)).toHaveCount(0)

    const { job } = await clientOf(team).call('specs.agentJobs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'draft', target: 'requirements', specId: spec.id } })
    await clientOf(team).call('specs.agentJobs.cancel', { params: { orgId: team.orgId, jobId: job.id } })
    await reloadShown(page, team, ready(page))
    // What it did last is a line; a press shows all that was there before, and the chats stay below it
    await expect(last).toHaveText(/\w/, { timeout: 30_000 })
    await expectNoSeriousViolations(page)
    await last.press('Enter')
    await expect(section(page, 'agent').locator('[data-agent-facts]')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('spec-agent-heading')
    await expect(question(page)).toBeAttached()
    await expectNoSeriousViolations(page)
    await page.locator('[data-agent-job-close]').press('Enter')
    await expect(section(page, 'agent')).toHaveCount(0)
    await expect(last).toBeFocused()

    // QAL-1: it left nothing on the page, so it does not stand there while the page goes on without it…
    const ownerApi = clientOf(team)
    const says = async (from: string, to: string) => {
      const { id } = await suggest(one, EDDIE, from, to)
      await ownerApi.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: id } })
      await expect(page.locator('.spec-editor')).toContainText(to)
    }
    await last.press('Enter')
    await expect(section(page, 'agent')).toBeVisible()
    // (whoever is at it now keeps it; the focus comes with the next frame, which takes its time in WebKit)
    await expect(page.locator('#spec-agent-heading')).toBeFocused()
    await says(QUICKLY, 'empty it in one night')
    await expect(section(page, 'agent')).toBeVisible()
    await page.mouse.move(400, 500)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await says('empty it in one night', 'empty it at midnight')
    await expect(section(page, 'agent')).toHaveCount(0)
    await expect(last).toBeVisible()
    // …and is gone once everybody agreed to the page
    const { revision } = (await ownerApi.call('specs.approvals.get', { params: { orgId: team.orgId, specId: spec.id } })).phases.find((p) => p.phase === 'requirements')!
    await ownerApi.call('specs.phases.approve', { params: { orgId: team.orgId, specId: spec.id, phase: 'requirements' }, body: { revision: revision ?? 1 } })
    await expect(last).toHaveCount(0, { timeout: 20_000 })
    await reloadShown(page, team, ready(page))
    await expect(section(page, 'agent').or(last)).toHaveCount(0)
  })

  test('the box to ask in stands at the foot of the tab, whatever the chat holds, on every size of window', async ({ page, browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const one = await shop(await specsTeam(browser, TEAM))
    await shareConnection(one.team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    const [chat, dock] = [page.locator('[data-agent-drawer-body]'), page.locator('[data-chat-dock]')]
    const send = page.locator('[data-chat-send]')
    const boxOf = async (at: Locator) => (await at.boundingBox())!
    for (const size of [NARROW, { width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
      await test.step(`${size.width} × ${size.height}`, async () => {
        await page.setViewportSize(size)
        await openShown(page, one.team, one.url(), ready(page))
        await showTab(page, 'agent')
        await expect(question(page)).toBeInViewport({ ratio: 1, timeout: 20_000 })
        await expect(send).toBeInViewport({ ratio: 1 })
        await expect(page.locator('[data-chat-skill-suggestion]').first()).toBeInViewport({ ratio: 1 })
        // a suggested skill is a part of a question that is still to be written: the box is there for it, and says so
        const suggested = page.locator('[data-chat-skill-suggestion]').first()
        await suggested.click()
        await expect(suggested).toHaveAttribute('aria-pressed', 'true')
        await expect(question(page)).toBeFocused()
        await expect(question(page)).toHaveAttribute('placeholder', en('specs.agent.chat.skills.placeholder', { title: (await suggested.textContent())!.trim() }))
        await expect(send).toBeDisabled()
        await suggested.click()
        await expect(page.locator('[data-chat-skill]')).toHaveCount(0)
        // the starts of a new chat scroll above it, and the last of them can be read whole
        const [all, before] = [await boxOf(chat), await boxOf(dock)]
        expect(Math.abs(all.y + all.height - before.y - before.height)).toBeLessThanOrEqual(1)
        expect(before.y - all.y).toBeGreaterThan(100)
        for (const end of ['end', 'start'] as const) {
          await chat.evaluate((el, to) => el.scrollTo({ top: to === 'end' ? el.scrollHeight : 0 }), end)
          expect(Math.abs((await boxOf(dock)).y - before.y)).toBeLessThanOrEqual(1)
          if (end === 'end') expect(await boxOf(page.locator('[data-spec-starter]').last()).then(({ y, height }) => y + height)).toBeLessThanOrEqual(before.y)
        }
        expect(await sideways(page)).toBe(0)
        const low = await dock.locator('button').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height).sort((a, b) => a - b)[0])
        expect(low).toBeGreaterThanOrEqual(size.width < 768 ? 44 : 24)
        // a long question scrolls in the box, and what sends it stays in sight
        await question(page).fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n'))
        await expect(send).toBeInViewport({ ratio: 1 })
        expect((await boxOf(dock)).y - all.y).toBeGreaterThan(60)
        await question(page).fill('')
      })
    }
    await test.step('390 pixels, and the list of the models comes late: Ask stays under the finger', async () => {
      const late = gate()
      // TIM-2: the names of the models, or the words for them, which leave nothing to choose in a house with one model
      const models = /\/(agent-models|model-words)(\?|$)/
      const hasWords = await isInDepth(one.team)
      await page.route(models, async (route) => {
        await late.promise
        await route.continue()
      })
      await page.setViewportSize({ width: 390, height: 844 })
      await openShown(page, one.team, one.url(), ready(page))
      await showTab(page, 'agent')
      await question(page).fill('How long do we keep a basket?')
      await expect(send).toBeEnabled()
      const before = await boxOf(send)
      const came = page.waitForResponse((answer) => (hasWords ? /\/model-words(\?|$)/ : /\/agent-models(\?|$)/).test(answer.url()))
      late.open()
      await came
      if (hasWords) await expect(page.locator('[data-chat-model-wait]')).toHaveCount(0)
      else await expect(page.locator('select[data-chat-model]')).toBeVisible({ timeout: 20_000 })
      expect(await boxOf(send)).toEqual(before)
      await question(page).fill('')
      await page.unroute(models)
      await page.setViewportSize({ width: 320, height: 640 })
      await openShown(page, one.team, one.url(), ready(page))
      await showTab(page, 'agent')
    })
    await test.step('320 × 640 under a high card: the box follows the chat and can be seen whole, without what can be typed instead', async () => {
      await clientOf(one.team).call('specs.comments.createThread', { params: { orgId: one.orgId, documentId: one.documents.requirements! }, body: { anchor: { type: 'quote', quote: { exact: QUICKLY } }, body: 'How quickly?', kind: 'unclear' } })
      await expect(page.locator('[data-document-alerts]')).toBeVisible({ timeout: 30_000 })
      await send.scrollIntoViewIfNeeded()
      for (const it of [question(page), send]) await expect(it).toBeInViewport({ ratio: 1 })
      await expect(page.locator('[data-chat-skill-suggestion]').first()).toBeHidden()
    })
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
  })

  test('where nothing is open yet the panel is folded, and only what has something to say has a button', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, url } = await shop(await specsTeam(browser, TEAM))
    const open = page.locator('[data-frame-edge] [data-frame-open]')
    const offered = () => open.evaluateAll((all) => all.map((one) => one.getAttribute('data-frame-open')))
    await page.setViewportSize({ width: 1280, height: 800 })
    await openShown(page, team, url(), ready(page))
    await showTab(page, 'comments')
    const [designs, knowledge] = ['design', 'knowledge'].map((place) => `${specsPaths.project(team.orgSlug, 'SHOP')}/${place}`)
    for (const place of [designs!, knowledge!]) {
      await openShown(page, team, place, open.first())
      expect(await offered(), place).toEqual(['agent', 'connections'])
      await expect(tab(page, 'comments')).toBeHidden()
      // open, it has the same four as everywhere, and a tab that the person presses stays
      await open.last().click()
      await expect(tab(page, 'connections')).toHaveAttribute('aria-selected', 'true')
      for (const which of ['history', 'comments'] as const) {
        await tab(page, which).click()
        await expect(tab(page, which)).toHaveAttribute('aria-selected', 'true')
        await expect(page.locator(`[data-frame-page="${which}"]`)).toBeVisible()
      }
    }
    // a document has the tab that was open again, without a press
    await openShown(page, team, url(), ready(page))
    await expect(tab(page, 'comments')).toHaveAttribute('aria-selected', 'true')
    await page.setViewportSize({ width: 390, height: 844 })
    await openShown(page, team, designs!, page.locator('.frame-bar [data-frame-open]'))
    await expect(page.locator('.frame-bar [data-frame-open]')).toHaveAttribute('data-frame-open', 'agent')
    await expectNoSeriousViolations(page)
  })

  test('what was typed and not sent stays, whichever tab is opened, and leads back', async ({ page, browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team } = one
    await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    const eddies = await comment(one, EDDIE, PRICE, 'Also when the customer waited on the last page?')
    await page.setViewportSize(NARROW)
    await openShown(page, team, one.url(), ready(page))

    // A new comment, then the agent
    await selectText(page, QUICKLY)
    await runSelectionAction(page, 'comments.new')
    const fresh = page.locator('[data-new-comment]')
    await expect(fresh).toBeVisible()
    await expect(tab(page, 'comments')).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => focused(page)).toBe('box of a comment')
    await page.keyboard.type('How fast must it be?')
    await expect(unsentCard(page)).toHaveCount(0)
    await page.keyboard.press('Alt+KeyJ')
    await expect(question(page)).toBeFocused()
    await expect(isUnsent(page, 'comments')).toBeVisible()
    await expect(unsentCard(page)).toBeVisible()
    await expectNoSeriousViolations(page)

    // A question to the agent, then the comment again
    await page.keyboard.type('Which rule says')
    await unsentCard(page).getByRole('button', { name: en('specs.frame.alert.unsent.main') }).click()
    await expect(fresh.locator('[data-comment-input]')).toHaveValue('How fast must it be?')
    await expect.poll(() => focused(page)).toBe('box of a comment')
    await expect(unsentCard(page)).toHaveCount(0)
    await expect(isUnsent(page, 'agent')).toBeVisible()
    await showTab(page, 'agent')
    await expect(question(page)).toHaveValue('Which rule says')
    await expect(isUnsent(page, 'agent')).toHaveCount(0)

    // An answer to another comment is kept beside it, on the other tabs and on the next document's way back
    await showTab(page, 'comments')
    await fresh.locator('[data-comment-send]').click()
    await expect(thread(page)).toContainText('How fast must it be?')
    await mark(page, eddies.id).click()
    await answerBox(page).fill('Yes, there too')
    await showTab(page, 'history')
    await expect(isUnsent(page, 'comments')).toBeVisible()
    await expect(count(page, 'comments')).toHaveText('2')
    await reloadShown(page, team, ready(page))
    await expect(unsentCard(page)).toBeVisible()
    await unsentCard(page).getByRole('button', { name: en('specs.frame.alert.unsent.main') }).click()
    await expect(answerBox(page)).toHaveValue('Yes, there too')
    await answerBox(page).press('Control+Enter')
    await expect(thread(page).locator('[data-comment-list] > li')).toHaveCount(2)
    await expect(isUnsent(page, 'comments')).toHaveCount(0)
  })

  test('with room a comment stands beside its line, without it in the tab; one press shows the answers, and each leads to the other', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team } = one
    const [price, quickly] = [await comment(one, EDDIE, PRICE, 'Also when the customer waited on the last page?'), await comment(one, EDDIE, QUICKLY, '"Quickly" cannot be tested.')]
    await clientOf(team).call('specs.comments.reply', { params: { orgId: team.orgId, threadId: price.id }, body: { body: 'Yes, up to the moment of paying.' } })
    await page.setViewportSize(WIDE)
    await openShown(page, team, one.url(), ready(page))
    await expect(tab(page, 'agent')).toHaveAttribute('aria-selected', 'true')
    const wraps = () => editorContent(page).evaluate((element) => [element.clientWidth, element.clientHeight])
    // what stands behind each criterion is read after the text, and may take a line of its own
    await expect(editorContent(page).getByText(en('specs.tests.criterion.none'))).toHaveCount(4)

    // One press: the comment with its answer, at the height of its words. The open tab stays. Without a comment the text has the whole
    // width; with one it goes into its reading column, and back when the comment is closed
    const whole = await steady(wraps, 300)
    await mark(page, price.id).click()
    await expect(beside(page)).toContainText('Yes, up to the moment of paying.')
    await expect(beside(page)).toBeInViewport({ ratio: 1 })
    await expect(tab(page, 'agent')).toHaveAttribute('aria-selected', 'true')
    await expect(drawer(page)).toBeVisible()
    const apart = async (words: string) => {
      const [card, line] = [(await beside(page).boundingBox())!, (await editorContent(page).getByText(words).first().boundingBox())!]
      const column = (await editorContent(page).boundingBox())!
      return { above: Math.abs(card.y - line.y) < 40, isBeside: card.x >= column.x + column.width }
    }
    await expect.poll(() => apart(PRICE)).toEqual({ above: true, isBeside: true })
    const withCard = await steady(wraps, 300)
    expect(withCard[0]).toBeLessThan(whole[0]!)
    await expectNoSeriousViolations(page)

    // It goes with its line
    await page.locator('[data-frame-scroll]').evaluate((element) => element.scrollBy(0, 60))
    expect(await apart(PRICE)).toEqual({ above: true, isBeside: true })
    // Another mark: the card goes there, all of it in sight. With the keyboard the focus goes into it, and back to the mark
    await mark(page, quickly.id).focus()
    await page.keyboard.press('Enter')
    await expect(beside(page)).toContainText('cannot be tested')
    await expect(beside(page)).toHaveCount(1)
    await expect(beside(page)).toBeInViewport({ ratio: 1 })
    await expect.poll(wraps).toEqual(withCard)
    await expect.poll(() => focused(page)).toBe('H3')
    await page.keyboard.press('Escape')
    await expect(beside(page)).toHaveCount(0)
    await expect.poll(() => focused(page)).toBe('mark')
    await expect(page.locator('[data-frame-scroll]')).not.toHaveAttribute('data-has-margin', '')
    await expect.poll(wraps).toEqual(whole)

    // Answered there, and a new one is written there
    await mark(page, price.id).click()
    await answerBox(page).fill('Good, then it is clear.')
    await showTab(page, 'connections')
    await expect(unsentCard(page), 'it is in sight').toHaveCount(0)
    await answerBox(page).press('Control+Enter')
    await expect(thread(page).locator('[data-comment-list] > li')).toHaveCount(3)
    await selectText(page, EMAIL)
    await runSelectionAction(page, 'comments.new')
    await expect(beside(page).locator('[data-new-comment]')).toBeVisible()
    await expect.poll(() => focused(page)).toBe('box of a comment')
    await page.keyboard.type('In which language?')
    // Escape in the box does not throw the words away
    await page.keyboard.press('Escape')
    await expect(beside(page).locator('[data-comment-input]')).toHaveValue('In which language?')
    await beside(page).locator('[data-comment-send]').click()
    await expect(beside(page)).toContainText('In which language?')
    await expect(count(page, 'comments')).toHaveText('3')

    // In the tab the list leads to the place
    await showTab(page, 'comments')
    await page.locator('[data-frame-scroll]').evaluate((element) => element.scrollTo(0, 0))
    await page.locator('[data-comments-list] [data-comment-thread-item]').filter({ hasText: 'cannot be tested' }).getByRole('button').first().click()
    await expect(editorContent(page).getByText(QUICKLY)).toBeInViewport()
    await expect(beside(page)).toContainText('cannot be tested')

    // Less room while it is open: it goes on in the tab, with what is typed
    await answerBox(page).fill('In one hour')
    await showTab(page, 'agent')
    await page.setViewportSize(NARROW)
    await expect(beside(page)).toHaveCount(0)
    await expect(unsentCard(page)).toBeVisible()
    await showTab(page, 'comments')
    await expect(answerBox(page)).toHaveValue('In one hour')
    await answerBox(page).fill('')
    await page.locator('[data-comment-close]').click()

    // Without room: one press too, and the tab says its name to who does not see it
    await showTab(page, 'agent')
    await mark(page, price.id).click()
    await expect(tab(page, 'comments')).toHaveAttribute('aria-selected', 'true')
    await expect(thread(page)).toContainText('Yes, up to the moment of paying.')
    await expect(thread(page)).toBeInViewport()
    await expect(page.locator('[data-frame-said]')).toHaveText(en('specs.frame.tabShown', { tab: en('specs.frame.comments') }))
  })

  test('in a long text the line of a comment stays where it is when the text gives way to the comment, and when it takes the width again', async ({ page, browser, specsTeam }) => {
    test.setTimeout(120_000)
    const long = 'Whoever comes back after a while finds the basket as it was, with every price that has changed marked, and may take a thing out or keep it, whichever they like better at that moment of the day.'
    const steps = Array.from({ length: 12 }, (_, i) => [`### Requirement ${i + 1}: Step ${i + 1}`, '', `**User Story:** As a customer, I want step ${i + 1}. ${long}`, '', '#### Acceptance Criteria', '', `1. WHEN a price has changed THE SYSTEM SHALL say so ${i + 1} times. ${long}`, '']).flat()
    const one = await shop(await specsTeam(browser, TEAM), ['# Requirements Document', '', '## Introduction', '', 'Customers find their basket again.', '', '## Requirements', '', ...steps].join('\n'))
    const said = await comment(one, EDDIE, 'say so 8 times', 'How often?')
    await page.setViewportSize(WIDE)
    await openShown(page, one.team, one.url(), ready(page))
    await expect(editorContent(page).getByText(en('specs.tests.criterion.none'))).toHaveCount(12)
    const words = editorContent(page).getByText('say so 8 times').first()
    /** Where the marked words begin on the screen, and how wide the text is. */
    const now = () => page.evaluate((id) => {
      const text = document.querySelector('[data-spec-editor-content]')!
      return { y: document.querySelector(`[data-comment-marker="${id}"]`)!.getBoundingClientRect().y, width: text.clientWidth }
    }, said.id)
    for (const height of [500, 160]) {
      await words.evaluate((element, y) => element.closest('[data-frame-scroll]')!.scrollBy(0, element.getBoundingClientRect().y - y), height)
      const before = await steady(now, 300)
      await mark(page, said.id).click()
      await expect(beside(page)).toContainText('How often?')
      const open = await steady(now, 300)
      expect(open.width).toBeLessThan(before.width)
      expect(Math.abs(open.y - before.y), `the mark went from ${before.y} to ${open.y}`).toBeLessThan(2)
      await page.locator('[data-comment-close]').click()
      await expect(beside(page)).toHaveCount(0)
      const closed = await steady(now, 300)
      expect(closed.width).toBe(before.width)
      expect(Math.abs(closed.y - open.y), `the mark went from ${open.y} to ${closed.y}`).toBeLessThan(2)
    }
    // Its line is not in sight any more: the first line that is stays
    await mark(page, said.id).click()
    await expect(beside(page)).toContainText('How often?')
    const third = editorContent(page).getByText('Requirement 3: Step 3').first()
    await third.evaluate((element) => { const pane = element.closest('[data-frame-scroll]')!; pane.scrollBy(0, element.getBoundingClientRect().y - pane.getBoundingClientRect().y - 4) })
    await expect(mark(page, said.id)).not.toBeInViewport()
    const read = async () => ({ y: (await third.boundingBox())!.y, width: (await now()).width })
    const before = await steady(read, 300)
    await page.locator('[data-comment-close]').evaluate((button: HTMLElement) => button.click())
    await expect(beside(page)).toHaveCount(0)
    const after = await steady(read, 300)
    expect(after.width).toBeGreaterThan(before.width)
    expect(Math.abs(after.y - before.y), `the heading went from ${before.y} to ${after.y}`).toBeLessThan(2)
  })

  test('the normal way: read a comment, answer it, open the suggestion, accept it, see it in History', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team, documents } = one
    const asked = await comment(one, EDDIE, PRICE, 'Also when the customer waited on the last page?')
    await suggest(one, EDDIE, EMAIL, 'send the customer one email')
    await page.setViewportSize(NARROW)
    await openShown(page, team, one.url(), ready(page))
    await mark(page, asked.id).click()
    await answerBox(page).fill('Yes, there too.')
    await thread(page).locator('[data-comment-send]').click()
    await expect(thread(page).locator('[data-comment-list] > li')).toHaveCount(2)

    const card = section(page, 'suggestions').locator('[data-suggestions-pending] > li')
    await expect(card).toHaveCount(1)
    await card.locator('[data-suggestion-show]').click()
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toContain('one email')
    await card.locator('[data-suggestion-accept]').click()
    await expect(card).toHaveCount(0)
    await expect(count(page, 'comments')).toHaveText('1')
    await untilStored(team, documents.requirements!, (md) => md.includes('send the customer one email'), 'the accepted words')
    await showTab(page, 'history')
    // A version is kept every few minutes, or when somebody names what there is now
    await section(page, 'history').locator('[data-name-current-version]').click()
    await page.getByRole('dialog').getByRole('textbox').fill('After the review')
    await page.locator('[data-name-version-save]').click()
    const version = section(page, 'history').locator('[data-history-row]').filter({ hasText: 'After the review' })
    await expect(version).toContainText(en('specs.versions.source.suggestions'))
  })

  test('who may only read has all four; a guest has what they were given', async ({ browser, specsTeam }) => {
    test.setTimeout(180_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team, projectId, documents } = one
    const asked = await comment(one, EDDIE, PRICE, 'Also when the customer waited on the last page?')
    const victor = team.people[VICTOR]!.page
    await victor.setViewportSize(NARROW)
    await openShown(victor, team, one.url(), ready(victor))
    for (const name of SIDE_TABS) {
      await showTab(victor, name)
      await expect(victor.locator(`[data-frame-page="${name}"]`)).toBeVisible()
      await expectNoSeriousViolations(victor)
    }
    await mark(victor, asked.id).click()
    await expect(thread(victor)).toContainText('Also when the customer waited')
    await expect(answerBox(victor)).toHaveCount(0)

    // A guest of one document reads it on its own page: the comments, and neither the project's history nor its agent
    const guest = await letIn(browser, team.owner.page, { id: team.orgId, slug: team.orgSlug }, projectId, documents.requirements!, { role: 'commenter' })
    await guest.page.setViewportSize(NARROW)
    await guest.page.goto(sharedPath(team.orgSlug, documents.requirements!))
    await expect(ready(guest.page)).toBeVisible({ timeout: 30_000 })
    await expect(drawer(guest.page)).toHaveCount(0)
    await expect(tab(guest.page, 'agent')).toHaveCount(0)
    await expect(guest.page.locator('[data-side-panel-body="history"], [data-side-panel-tab="history"]')).toHaveCount(0)
    expect(guest.refused).toEqual([])
  })

  test('none, 200 comments, words that are gone; the next document, a reload and a second tab', async ({ page, browser, specsTeam }) => {
    test.setTimeout(300_000)
    const gone = 'This sentence goes away.'
    const one = await shop(await specsTeam(browser, TEAM), text(`\n${gone}\n`))
    const { team, documents } = one
    await page.setViewportSize(NARROW)
    await openShown(page, team, one.url('design'), ready(page))
    // Nothing yet: each says so in one sentence
    await showTab(page, 'comments')
    await expect(section(page, 'comments').locator('[data-comments-empty]')).toBeVisible()
    await expect(section(page, 'suggestions')).toContainText(en('specs.suggestions.panel.empty'))
    await showTab(page, 'history')
    await expect(section(page, 'history')).toContainText(/\w/)
    await showTab(page, 'connections')
    await expect(section(page, 'sources')).toContainText(/\w/)

    const orphan = await comment(one, EDDIE, gone, 'Do we need this?')
    for (let made = 0; made < 199; made += 20) await Promise.all(Array.from({ length: Math.min(20, 199 - made) }, (_, n) => comment(one, EDDIE, PRICE, `Question ${made + n + 1}`)))
    await openShown(page, team, one.url(), ready(page))
    await expect(count(page, 'comments')).toHaveText('99+')
    await expect(tab(page, 'comments')).toHaveAttribute('title', new RegExp(en('specs.frame.mark.comments_other', { count: 200 })))
    // The words go: the comment is still in the list, and says it
    await selectText(page, gone)
    await page.keyboard.press('Delete')
    await untilStored(team, documents.requirements!, (md) => !md.includes(gone), 'the text without the sentence')
    await showTab(page, 'comments')
    const row = page.locator('[data-comments-list] [data-comment-thread-item]').filter({ hasText: 'Do we need this?' })
    await row.scrollIntoViewIfNeeded()
    await row.getByRole('button').first().click()
    await expect(thread(page)).toHaveAttribute('data-comment-thread-view', orphan.id)
    await expect(thread(page).locator('[data-comment-orphaned-note]')).toBeVisible()
    await expect(thread(page)).toBeInViewport()
    // The same with room: there is no line to stand beside
    await page.setViewportSize(WIDE)
    await expect(thread(page)).toBeVisible()
    await expect(beside(page)).toHaveCount(0)
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await page.setViewportSize(NARROW)

    // The tab and its width stay
    await showTab(page, 'history')
    await page.locator('[data-frame-separator="panel"]').focus()
    await page.keyboard.press('ArrowLeft')
    const wide = await page.locator('[data-frame-separator="panel"]').getAttribute('aria-valuenow')
    await page.locator('.document-tree').getByRole('link', { name: one.next.title }).click()
    await expect(page.locator('[data-document-name]')).toHaveText(one.next.title)
    const same = async (which: Page) => {
      await expect(tab(which, 'history')).toHaveAttribute('aria-selected', 'true')
      await expect(section(which, 'history')).toBeVisible()
      await expect(which.locator('[data-frame-separator="panel"]')).toHaveAttribute('aria-valuenow', wide!)
    }
    await same(page)
    await reloadShown(page, team, ready(page))
    await same(page)
    const second = await page.context().newPage()
    await second.setViewportSize(NARROW)
    await second.goto(page.url())
    await expect(ready(second)).toBeVisible({ timeout: 30_000 })
    await same(second)
    await second.close()
  })

  test('one section that cannot be read, answers of three seconds, and two presses that send one comment', async ({ page, browser, specsTeam, consoleGuard }) => {
    test.setTimeout(240_000)
    consoleGuard.allow(/500|Failed to load resource/)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team, documents } = one
    await comment(one, EDDIE, PRICE, 'Also when the customer waited on the last page?')
    await suggest(one, EDDIE, EMAIL, 'send the customer one email')
    await page.setViewportSize(NARROW)
    const broken = /\/comment-threads(\?|$)/
    await page.route(broken, (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"made up"}}' }) : route.continue()))
    await openShown(page, team, one.url(), ready(page))
    await showTab(page, 'comments')
    await expect(section(page, 'comments').locator('[data-comments-error]')).toBeVisible({ timeout: 30_000 })
    await expect(section(page, 'suggestions').locator('[data-suggestions-pending] > li')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await page.unroute(broken)
    await section(page, 'comments').locator('[data-comments-retry]').click()
    await expect(section(page, 'comments').locator('[data-comments-list] > *')).toHaveCount(1)
    await expect(count(page, 'comments')).toHaveText('2')

    await page.route(/\/api\/v1\/orgs\//, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue().catch(() => {})
    })
    await showTab(page, 'connections')
    await expect(page.locator('[data-frame-page="connections"]').locator('[aria-busy="true"], [role="status"]').first()).toBeAttached()
    await showTab(page, 'comments')
    await selectText(page, QUICKLY)
    await runSelectionAction(page, 'comments.new')
    await page.locator('[data-new-comment] [data-comment-input]').fill('How fast must it be?')
    const send = page.locator('[data-new-comment] [data-comment-send]')
    await send.dblclick()
    await expect(thread(page)).toContainText('How fast must it be?', { timeout: 30_000 })
    await page.unroute(/\/api\/v1\/orgs\//)
    const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: documents.requirements! }, query: { status: 'all' } })
    expect(items.map(({ comments }) => comments[0]!.body).sort()).toEqual(['Also when the customer waited on the last page?', 'How fast must it be?'])
  })

  test('the keyboard, a phone, a page at 200 %, light and dark', async ({ page, browser, specsTeam }) => {
    test.setTimeout(300_000)
    const one = await shop(await specsTeam(browser, TEAM))
    const { team } = one
    const asked = await comment(one, EDDIE, PRICE, 'Also when the customer waited on the last page?')
    await suggest(one, EDDIE, EMAIL, 'send the customer one email')
    await page.setViewportSize(NARROW)
    await openShown(page, team, one.url(), ready(page))
    const list = page.getByRole('tablist', { name: en('specs.frame.panel') })
    // DPH-6: the cases of its requirements have a tab before the four
    const isDeep = await isInDepth(team)
    const front = isDeep ? 'depth' : 'agent'
    await expect(list.getByRole('tab')).toHaveCount(isDeep ? 5 : 4)
    await tab(page, 'agent').focus()
    for (const [key, name] of [['ArrowRight', 'comments'], ['ArrowRight', 'connections'], ['ArrowRight', 'history'], ['ArrowRight', front], ['End', 'history'], ['Home', front], ['ArrowLeft', 'history'], ['ArrowLeft', 'connections']] as const) {
      await page.keyboard.press(key)
      await expect.poll(() => focused(page)).toBe(`tab ${name}`)
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator(`#${CSS_ID(await tab(page, name).getAttribute('aria-controls'))}`)).toBeVisible()
    }
    // The words of the tabs are whole at the first width, and at the smallest each still has its name
    const cut = () => wordsCut(page)
    expect(await cut()).toEqual([])
    const separator = page.locator('[data-frame-separator="panel"]')
    await separator.focus()
    await page.keyboard.press('Home')
    expect(await cut()).toEqual([])
    for (const name of SIDE_TABS) await expect(list.getByRole('tab', { name: en(`specs.frame.${name}`) })).toBeVisible()
    await separator.dblclick()

    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      // 1440 pixels at 200 % are 720
      for (const size of [{ width: 1280, height: 800 }, { width: 720, height: 450 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
        await page.setViewportSize(size)
        for (const name of ['comments', 'connections', 'history'] as const) {
          await showTab(page, name)
          expect(await sideways(page), `${name} at ${size.width}`).toBeLessThanOrEqual(0)
          const body = page.locator(`[data-frame-page="${name}"]`)
          expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth), `${name} at ${size.width}`).toBeLessThanOrEqual(0)
          await expectNoSeriousViolations(page)
        }
        const close = page.locator('[data-frame-close-panel]')
        if (size.width < 860) await close.click()
      }
    }
    // A thumb on the mark: the comment, over the page; closed, its words are still in view
    await mark(page, asked.id).click()
    await expect(thread(page)).toBeInViewport()
    await expect(answerBox(page)).toBeVisible()
    await page.locator('[data-frame-close-panel]').click()
    await expect(editorContent(page).getByText(PRICE)).toBeInViewport()
    // The menu of a phone has them too
    await expect((await inDocumentMenu(page, '[data-bar-entry]')).first()).toBeVisible()
  })
})

/** An id of React, such as `:r1:-history`, as a selector. */
const CSS_ID = (id: string | null) => (id ?? '').replace(/[^\w-]/g, (sign) => `\\${sign}`)
