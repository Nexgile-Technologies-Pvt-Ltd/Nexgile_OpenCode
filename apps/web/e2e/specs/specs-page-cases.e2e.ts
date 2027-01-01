/**
 * DPH-6: how complete a page of requirements is, with `specs.full_depth` on for the team's organisation. The page is that of the drawing `docs/depth/DPH-6.webp`:
 * three requirements, six cases without an answer.
 *
 * - The line in the bar and the panel Depth say the same as the page, after typing, undoing, taking a requirement out and saying something of a case; the tree beside
 *   it, the list of features and the home have the same number.
 * - The requirement in the panel is the one where the cursor is; a press on a number goes there; "Show all open" lists them over the page; the keyboard alone does all of it.
 * - Not needed with a sentence, a question to a person as a comment with their name, and the agent with one press. What was said is taken back.
 * - Two people: a change of one is on the other's screen within two seconds; what one says after the other is told to them.
 * - A Viewer and a guest see the panel without the buttons; a guest the page they were given alone. Another organisation gets nothing.
 * - Without the switch, and on a design, a product page and a work item, there is no such line. When the cases cannot be read the page works without it.
 * - The Approve dialog names what is open and leads there.
 * - A suggestion counts once it is accepted; a criterion that is moved keeps its case. A slow or broken answer and a sign-in that ends lose nothing.
 * - A page from before the plan whose rules have no numbers: they get them from the panel, and are requirements then.
 * - No requirement, one, sixty, 260; 390 and 320 px, light and dark, axe.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { manyRequirements, PAYMENT, putCasedPage, RETRY } from './support/cased-page.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { overflow } from './support/measure.ts'
import { openPanel } from './support/side-panel.ts'
import { caretAtEndOf, editorContent, openDocument, p95, seedDocument, selectText, untilStored } from './support/spec-editor.ts'
import { closeGuests, letIn } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type GuardedTeam, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const words = (key: string, values: Record<string, string | number> = {}) => en(`specs.depth.${key}${values.count === undefined ? '' : values.count === 1 ? '_one' : '_other'}`, values)
const mark = (page: Page, which: 'counts' | 'open' | 'unchecked') => page.locator(`[data-bar-mark]${which === 'unchecked' ? '[data-depth-unchecked]' : `[data-depth-mark="${which}"]`}`)
const panel = (page: Page) => page.locator('[data-depth-panel]')
const one = (page: Page, id: string, of = RETRY) => panel(page).locator(`[data-case="${id}"][data-case-of="${of}"]`)
const treeRow = (page: Page, title: string) => page.locator('[data-document-tree] [role="treeitem"]').filter({ hasText: title }).first()
const featurePath = (team: SpecsTeam, key: string, name = PAYMENT.name) => `${specsPaths.project(team.orgSlug, key)}/features/${name}`
const turn = (team: SpecsTeam, isOn: boolean) => setFlag('specs.full_depth', '--enabled', 'true', ...(isOn ? ['--allow-org', team.orgSlug] : ['--deny-org', team.orgSlug]))
const open = (page: Page, team: SpecsTeam & GuardedTeam, key: string, name?: string, query = '') => openShown(page, team, `${featurePath(team, key, name)}${query}`, page.locator('[data-editor-ready="true"]'))

const says = async (page: Page, counts: { open: number; criteria?: number }, timeout = 5_000) => {
  await expect(mark(page, 'open')).toHaveAttribute('title', new RegExp(`^${words('withoutAnswer', { count: counts.open, number: counts.open })}`), { timeout })
  if (counts.criteria !== undefined) await expect(mark(page, 'counts')).toHaveAttribute('title', new RegExp(`${counts.criteria} criteria`), { timeout })
}

/** To the open cases: the mark in the bar, or its entry in the menu where the bar has no room for it. */
async function fromTheBar(page: Page) {
  await expect(page.locator('[data-page-bar]')).toBeVisible()
  if (await mark(page, 'open').isVisible()) return mark(page, 'open').click()
  await (await inDocumentMenu(page, '[data-depth-mark="open"]')).click()
}

/** One requirement in the panel: pressed in the list of them, unless it is there already because somebody reads it. */
const showRequirement = (page: Page, anchor: string) =>
  expect(async () => {
    const inList = panel(page).locator(`[data-depth-requirement="${anchor}"]`)
    if (await inList.isVisible()) await inList.click({ timeout: 2_000 })
    await expect(panel(page)).toHaveAttribute('data-depth-of', anchor, { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })

const pendingItems = (page: Page) => page.locator('[data-suggestions-panel] [data-suggestions-pending] > li')

async function office(team: SpecsTeam, key = 'SHOP') {
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key })
  return { project, documentId: await putCasedPage(team, project, PAYMENT) }
}

test('the line and the panel say what the page says: by the cursor, after typing, undoing, a requirement that goes; the tree, the features and the home alike', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await office(team)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, team, 'SHOP')

  await says(page, { open: 6, criteria: 10 })
  await expect(mark(page, 'open').locator('[data-words]').filter({ visible: true }).first()).toHaveText(words('withoutAnswer', { count: 6, number: 6 }))
  await expect(treeRow(page, PAYMENT.title)).toHaveAccessibleName(`${PAYMENT.title}, ${words('withoutAnswer', { count: 6, number: 6 })}`)

  // a press on the first mark opens the panel; the cursor is in the introduction, so it has the requirements of the page
  await caretAtEndOf(page, 'A customer whose card is refused')
  await mark(page, 'counts').click()
  await expect(panel(page)).toHaveAttribute('data-depth-panel', 'page')
  await expect(panel(page).locator('[data-depth-requirement]')).toHaveCount(3)
  await expect(panel(page).locator('h2')).toBeFocused()

  // where the cursor is
  await caretAtEndOf(page, 'WHEN the bank refuses a card')
  await expect(panel(page)).toHaveAttribute('data-depth-of', RETRY)
  await expect(panel(page).locator('h2')).toHaveText(words('heading', { requirement: 'PAY-003', count: 13, number: 13 }))
  await expect(panel(page).locator('[data-depth-count]')).toHaveText('10 answered, 2 open, 1 not needed')
  await expect(panel(page).locator('[data-case]')).toHaveCount(13)
  await expect(one(page, 'normal_way').locator('[data-case-criterion]')).toHaveText(['003.1', '003.2'])
  await expect(one(page, 'limits').locator('[data-case-note]')).toHaveText('no source says what counts as the third try')
  await expect(one(page, 'dates_languages').locator('[data-case-note]')).toContainText('not needed: no date is shown. By')
  await editorContent(page).getByText('IF the link is older').scrollIntoViewIfNeeded()
  await caretAtEndOf(page, 'IF the link is older')
  await expect(panel(page)).toHaveAttribute('data-depth-of', 'REQ-PAY-004')
  await editorContent(page).getByText('The bank answers within a second').scrollIntoViewIfNeeded()
  await caretAtEndOf(page, 'The bank answers within a second')
  await expect(panel(page)).toHaveAttribute('data-depth-panel', 'page')
  await editorContent(page).getByText('A customer whose card is refused').scrollIntoViewIfNeeded()
  await caretAtEndOf(page, 'A customer whose card is refused')
  await expect(panel(page)).toHaveAttribute('data-depth-panel', 'page')
  await expect(panel(page)).toContainText(words('outside'))

  // a press on a number goes there
  await panel(page).locator(`[data-depth-requirement="${RETRY}"]`).click()
  await expect(panel(page)).toHaveAttribute('data-depth-of', RETRY)
  await one(page, 'two_at_once').locator('[data-case-criterion]').click()
  await expect(editorContent(page).getByText('WHEN two tabs pay the same order')).toBeInViewport()

  // everything open, over the page, and back
  await panel(page).locator('[data-depth-show-open]').click()
  await expect(panel(page)).toHaveAttribute('data-depth-panel', 'open')
  await expect(panel(page).locator('[data-case]')).toHaveCount(6)
  await expect(panel(page).locator('.depth-group')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await panel(page).locator('[data-depth-back]').click()
  await expect(panel(page)).not.toHaveAttribute('data-depth-panel', 'open')

  // one more criterion, and undone
  await caretAtEndOf(page, 'WHEN two tabs pay the same order')
  await page.keyboard.press('Enter')
  await page.keyboard.type('WHEN the order is paid, THE shop SHALL send a letter.')
  await says(page, { open: 6, criteria: 11 }, 2_000)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(async () => {
    if (/11 criteria/.test((await mark(page, 'counts').getAttribute('title')) ?? '')) await page.keyboard.press('ControlOrMeta+z')
    expect(await mark(page, 'counts').getAttribute('title')).toContain('10 criteria')
  }).toPass({ timeout: 10_000 })

  // the criterion that answered two cases alone is taken out: they are open again, here and in the tree
  await caretAtEndOf(page, 'IF the payment service does not answer')
  await page.keyboard.press('Shift+Home')
  await page.evaluate(() => {
    const line = [...document.querySelectorAll('[data-spec-editor-content] li')].find((li) => li.textContent?.includes('IF the payment service'))!
    getSelection()!.selectAllChildren(line)
  })
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await says(page, { open: 8 }, 3_000)
  await expect(one(page, 'outside_fails')).toHaveAttribute('data-case-state', 'missing')
  await expect(treeRow(page, PAYMENT.title)).toHaveAccessibleName(new RegExp(words('withoutAnswer', { count: 8, number: 8 })), { timeout: 15_000 })

  // the same number everywhere
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/features`, page.locator('[data-feature-row]').first())
  await expect(page.locator(`[data-feature-row="${PAYMENT.name}"] [data-depth]`)).toContainText('8 open')
  await openShown(page, team, specsPaths.project(team.orgSlug, 'SHOP'), page.locator('[data-depth-link]:not([data-depth-link="loading"])'))
  const line = page.locator('[data-depth-link]')
  await expect(line).toContainText('3 requirements, 9 criteria, 8 cases without an answer')
  await line.click()
  await expect(page).toHaveURL(/\/features\?only=open$/)
  await expect(page.locator('[data-feature-row]')).toHaveCount(1)
})

test('the three answers with the keyboard alone: not needed and why, a question to a person, the agent; and taken back', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, documentId } = await office(team)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await shareConnection(team, await scriptedModel(() => ({ content: 'I looked at it.' }), { reply: 'I looked at it.' }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, team, 'SHOP', undefined, '?depth=open')
  await expect(panel(page)).toHaveAttribute('data-depth-panel', 'open')
  const focusedCase = () => page.evaluate(() => document.activeElement?.closest('[data-case]')?.getAttribute('data-case') ?? document.activeElement?.tagName)

  // the arrows go through the cases, each says its state
  await one(page, 'limits').locator('[data-case-name]').focus()
  await expect(one(page, 'limits').locator('[data-case-name]')).toHaveAccessibleName(`Below and above each limit: ${words('state.question')}`)
  await page.keyboard.press('ArrowDown')
  expect(await focusedCase()).toBe('taken_back')
  await expect(one(page, 'taken_back').locator('[data-case-name]')).toHaveAccessibleName(`Taken back: ${words('state.missing')}`)
  await page.keyboard.press('End')
  expect(await focusedCase()).toBe('dates_languages')
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(one(page, 'taken_back').locator('[data-case-question]')).toBeVisible()

  // not needed: a sentence is wanted; Escape closes the form and gives the focus back; what was typed is still there
  await one(page, 'taken_back').locator('[data-case-not-needed]').press('Enter')
  const reason = one(page, 'taken_back').locator('[data-case-form="not-needed"] input')
  await expect(reason).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(one(page, 'taken_back').locator('[data-case-problem]')).toHaveText(words('notNeeded.missing'))
  await page.keyboard.type('Nobody takes a payment back <b>here</b> – שלום 🛒')
  await page.keyboard.press('Escape')
  await expect(reason).toHaveCount(0)
  await expect.poll(focusedCase).toBe('taken_back')
  await one(page, 'taken_back').locator('[data-case-name]').press('Enter')
  if (!(await one(page, 'taken_back').locator('[data-case-not-needed]').isVisible())) await page.keyboard.press('Enter')
  await one(page, 'taken_back').locator('[data-case-not-needed]').press('Enter')
  await expect(reason).toHaveValue('Nobody takes a payment back <b>here</b> – שלום 🛒')
  // twice at once: it is said once
  await reason.evaluate((input: HTMLInputElement) => { input.form!.requestSubmit(); input.form!.requestSubmit() })
  await says(page, { open: 5 })
  await expect(one(page, 'taken_back')).toHaveCount(0)
  const states = await clientOf(team).call('specs.caseStates.get', { params: { orgId: team.orgId, documentId } })
  expect(states.requirements[0]!.cases.find((c) => c.caseId === 'taken_back')).toMatchObject({ state: 'not_needed', reason: 'Nobody takes a payment back <b>here</b> – שלום 🛒', source: 'person' })

  // a question to a person: it is a comment at the requirement, and the case waits for the answer
  await one(page, 'limits').locator('[data-case-name]').focus()
  await one(page, 'limits').locator('[data-case-ask]').press('Enter')
  const form = one(page, 'limits').locator('[data-case-form="ask"]')
  await expect(form.locator('textarea')).toBeFocused()
  const picker = page.locator('[data-mention-picker]')
  await expect(picker.locator(`[data-mention-option="${team.people[EDITOR]!.userId}"]`)).toBeVisible()
  await picker.locator(`[data-mention-option="${team.people[EDITOR]!.userId}"]`).click()
  await form.getByRole('button', { name: words('ask.send'), exact: true }).press('Enter')
  await expect(form).toHaveCount(0)
  await says(page, { open: 5 })
  const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'open', limit: 10 } })
  expect(items).toHaveLength(1)
  expect(items[0]!.comments[0]!.mentions).toEqual([team.people[EDITOR]!.userId])
  expect(items[0]!.anchor).toMatchObject({ type: 'range' })
  await expect(one(page, 'limits').locator('[data-case-thread]')).toBeVisible()
  const notices = async () => (await clientOf(team, team.people[EDITOR]!).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n) => n.type === 'specs.comment.mentioned').length
  await expect.poll(notices, { timeout: 15_000 }).toBe(1)

  // the agent: one press, and the question names the requirement and the case
  await one(page, 'taken_back', 'REQ-PAY-004').locator('[data-case-name]').press('Enter')
  await one(page, 'taken_back', 'REQ-PAY-004').locator('[data-case-fill]').press('Enter')
  await expect(async () => {
    const chats = await clientOf(team).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 10 } })
    expect(chats.items).toHaveLength(1)
  }).toPass({ timeout: 15_000 })

  // and back: what a person said is taken back, and the case is open again
  await reloadShown(page, team, page.locator('[data-editor-ready="true"]'))
  await says(page, { open: 5 })
  await mark(page, 'counts').click()
  await showRequirement(page, RETRY)
  await expect(one(page, 'taken_back')).toHaveAttribute('data-case-state', 'not_needed')
  await one(page, 'taken_back').locator('[data-case-name]').click()
  await one(page, 'taken_back').locator('[data-case-take-back]').click()
  await says(page, { open: 6 })
  await expect(one(page, 'taken_back')).toHaveAttribute('data-case-state', 'missing')
  await expect(panel(page).locator('[role="status"]').first()).toHaveText(words('now.takenBack', { name: 'Taken back' }))
})

test('two people: what one types and says is on the screen of the other within two seconds, and who comes second is told', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project } = await office(team)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const [first, second] = [team.owner.page, team.people[EDITOR]!.page]
  team.people[EDITOR]!.consoleGuard.allow(/status of 409/)
  for (const page of [first, second]) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, team, 'SHOP', undefined, '?depth=open')
    await expect(panel(page).locator('[data-case]')).toHaveCount(6)
  }
  const took: number[] = []
  const within = async (act: () => Promise<unknown>, seen: () => Promise<unknown>) => {
    await act()
    const at = performance.now()
    await seen()
    took.push(performance.now() - at)
  }
  const notNeeded = async (page: Page, id: string, of: string, why: string) => {
    const row = one(page, id, of)
    if (!(await row.locator('[data-case-not-needed]').isVisible())) await row.locator('[data-case-name]').click()
    await row.locator('[data-case-not-needed]').click()
    await row.locator('[data-case-form] input').fill(why)
  }
  const send = (page: Page, id: string, of: string) => one(page, id, of).locator('[data-case-send]').click()

  await caretAtEndOf(first, 'WHEN two tabs pay the same order')
  await first.keyboard.press('Enter')
  await within(() => first.keyboard.type('WHEN it is paid, THE shop SHALL say so.'), () => says(second, { open: 6, criteria: 11 }, 2_000))
  // both have the form open for the same case; the second one says something else
  for (const [i, page] of [first, second].entries()) await notNeeded(page, 'taken_back', RETRY, `Reason ${i + 1}`)
  await within(() => send(first, 'taken_back', RETRY), () => says(second, { open: 5 }, 2_000))
  await expect(one(second, 'taken_back').locator('[data-case-form] input')).toHaveValue('Reason 2')
  await send(second, 'taken_back', RETRY)
  await expect(one(second, 'taken_back').locator('[data-case-problem]')).toHaveText(words('problem.changed'))
  await expect(one(second, 'taken_back').locator('[data-case-form] input')).toHaveValue('Reason 2')
  // the requirement goes while the other one looks at it
  await second.keyboard.press('Escape')
  await panel(second).locator('[data-depth-back]').click()
  await editorContent(second).getByText('IF the link is older').click()
  await expect(panel(second)).toHaveAttribute('data-depth-of', 'REQ-PAY-004')
  await first.evaluate(() => {
    const element = document.querySelector('[data-spec-editor-content]') as HTMLElement & { editor: { state: { doc: { descendants(f: (node: { type: { name: string }; textContent: string }, pos: number) => void): void } }; commands: { deleteRange(range: { from: number; to: number }): boolean } } }
    const at: Array<{ text: string; pos: number }> = []
    element.editor.state.doc.descendants((node, pos) => { if (node.type.name === 'heading') at.push({ text: node.textContent, pos }) })
    const from = at.find((h) => h.text.includes('Pay with the link'))!
    const to = at.find((h) => h.text.includes('Tell the partner'))!
    element.editor.commands.deleteRange({ from: from.pos, to: to.pos })
  })
  await within(() => Promise.resolve(), () => says(second, { open: 1 }, 2_000))
  await expect(panel(second)).not.toHaveAttribute('data-depth-of', 'REQ-PAY-004')
  console.log(`[DPH-6] from a change of one person to the number on the other's screen: ${took.map((ms) => `${Math.round(ms)} ms`).join(', ')}`)
  expect(Math.max(...took)).toBeLessThan(2_000)
})

test('who may not write sees the panel without its buttons; a guest the page they were given and no other; another organisation nothing', async ({ browser, specsTeam, signInAs }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { project, documentId } = await office(team)
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const other = await putCasedPage(team, project, { ...manyRequirements(12), title: 'The secret page', name: 'secret' })
  const looks = async (page: Page) => {
    await expect(panel(page).locator('[data-case]')).toHaveCount(6)
    await panel(page).locator('[data-case-name]').nth(1).click()
    await expect(panel(page).locator('[data-case-question]').first()).toBeVisible()
    await expect(panel(page).locator('[data-case-fill], [data-case-ask], [data-case-not-needed], [data-case-take-back], [data-depth-fill], [data-depth-check]')).toHaveCount(0)
    await expect(panel(page)).not.toContainText('secret')
  }
  const viewer = team.people[VIEWER]!
  await viewer.page.setViewportSize({ width: 1440, height: 900 })
  await open(viewer.page, team, 'SHOP')
  await says(viewer.page, { open: 6 })
  await mark(viewer.page, 'open').click()
  await looks(viewer.page)
  // nor by calling the route
  const put = async (page: Page, id: string) => (await page.request.put(`/api/v1/orgs/${team.orgId}/spec-documents/${id}/cases/taken_back`, { data: { requirement: { anchor: RETRY, title: 'Try the payment again' }, from: null, state: 'not_needed', reason: 'x' }, headers: { origin: new URL(page.url()).origin } })).status()
  expect(await put(viewer.page, documentId)).toBe(403)
  try {
    const guest = await letIn(browser, team.owner.page, { id: team.orgId, slug: team.orgSlug }, project.id, documentId, { role: 'viewer', width: 1440 })
    // the page of a guest has no bar: the panel stands beside the comments
    await guest.page.getByRole('tab', { name: en('specs.frame.depth'), exact: true }).click()
    await panel(guest.page).locator('[data-depth-show-open]').click()
    await looks(guest.page)
    // how a case stands, and not what members said about it to each other
    await panel(guest.page).locator('[data-depth-back]').click()
    await showRequirement(guest.page, RETRY)
    await expect(one(guest.page, 'dates_languages')).toHaveAttribute('data-case-state', 'not_needed')
    await expect(one(guest.page, 'dates_languages').locator('[data-case-note]')).toHaveText(en('specs.depth.state.notNeeded'))
    await expect(one(guest.page, 'limits').locator('[data-case-note]')).toHaveText(words('note.missing'))
    await expect(panel(guest.page)).not.toContainText('Olivia')
    expect(await put(guest.page, documentId)).toBeGreaterThanOrEqual(403)
    for (const id of [other]) expect((await guest.page.request.get(`/api/v1/orgs/${team.orgId}/spec-documents/${id}/cases`)).status()).toBe(404)
  } finally {
    await closeGuests()
  }
  const stranger = await browser.newPage()
  await signInAs(stranger, OUTSIDER)
  for (const id of [documentId, crypto.randomUUID()]) expect((await stranger.request.get(`/api/v1/orgs/${team.orgId}/spec-documents/${id}/cases`)).status()).toBe(404)
  await stranger.close()
})

test('no such line without the switch, on a design, a product page and a work item; and when the cases cannot be read the page works without it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project } = await office(team)
  await page.setViewportSize({ width: 1440, height: 900 })
  const none = async () => {
    await expect(page.locator('button[data-depth-mark], [data-frame-tab="depth"], [data-depth-panel]')).toHaveCount(0)
  }
  const spec = await createSpec(team, project.id, { name: 'Voucher', type: 'feature', flow: 'requirements-first' })
  await openDocument(page, team, { project, spec }, 'design')
  await none()
  await openDocument(page, team, { project, spec }, 'requirements')
  await expect(mark(page, 'counts')).toBeVisible()
  const product = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'product', name: 'vision', title: 'Vision' } }, { idempotencyKey: crypto.randomUUID() })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/product/${product.name}`, page.locator('[data-editor-ready="true"]'))
  await none()

  // the server does not answer for them: nothing red, no line, and the text can be written
  await page.route('**/spec-documents/*/cases', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
  team.owner.consoleGuard.allow(/status of 500/)
  await open(page, team, 'SHOP')
  await none()
  await expect(page.locator('[role="alert"]')).toHaveCount(0)
  await caretAtEndOf(page, 'WHEN two tabs pay the same order')
  await page.keyboard.type(' Really.')
  await expect(editorContent(page)).toContainText('Really.')
  await page.unroute('**/spec-documents/*/cases')

  // the change of a case fails: a sentence, and what was typed is still there; then it works
  await open(page, team, 'SHOP', undefined, '?depth=open')
  await page.route('**/spec-documents/*/cases/*', (route) => route.abort())
  team.owner.consoleGuard.allow(/ERR_FAILED/)
  const row = one(page, 'limits')
  await row.locator('[data-case-not-needed]').click()
  await row.locator('[data-case-form] input').fill('There is no limit.')
  await row.locator('[data-case-send]').click()
  await expect(row.locator('[data-case-problem]')).toHaveText(words('problem.failed'))
  await expect(row.locator('[data-case-form] input')).toHaveValue('There is no limit.')
  await page.unroute('**/spec-documents/*/cases/*')
  await row.locator('[data-case-send]').click()
  await says(page, { open: 5 })

  await turn(team, false)
  await expect(async () => {
    await open(page, team, 'SHOP')
    await none()
  }).toPass({ timeout: 45_000 })
  await expect(page.locator('[data-document-tree] [data-depth-mark]')).toHaveCount(0)
  await openShown(page, team, specsPaths.project(team.orgSlug, 'SHOP'), page.locator('[data-stages="ready"]'))
  await expect(page.locator('[data-depth-link]')).toHaveCount(0)
})

test('numbers that could not be read when the page was opened come by themselves, in the bar, the panel and the card of the agent', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await office(team)
  await page.setViewportSize({ width: 1440, height: 900 })
  team.owner.consoleGuard.allow(/status of 500/)
  const lost = /\/spec-documents\/[^/]+\/(cases|depth-check)$/
  const asked: string[] = []
  await page.route(lost, (route) => {
    asked.push(new URL(route.request().url()).pathname.split('/').at(-1)!)
    return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } })
  })
  await open(page, team, 'SHOP')
  await openPanel(page, 'agent-chat')
  await expect.poll(() => asked).toContain('cases')
  await expect(page.locator('button[data-depth-mark], [data-complete-card]')).toHaveCount(0)
  await page.unroute(lost)
  // nobody types, and nothing happens in the project
  await says(page, { open: 6 }, 20_000)
  await expect(page.locator('[data-complete-card] [data-complete-fill]')).toBeVisible({ timeout: 20_000 })
})

test('the Approve dialog names the cases without an answer, leads to them, and keeps nobody from approving', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const { project } = await office(team)
  await page.setViewportSize({ width: 1440, height: 900 })
  const spec = await createSpec(team, project.id, { name: 'Voucher', type: 'feature', flow: 'requirements-first' })
  const { documents } = await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId: spec.id } })
  const documentId = documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, documentId, '# Voucher\n\n## Requirements\n\n### Requirement 1: Use a voucher\n\n**User Story:** As a customer, I want to use a voucher, so that I pay less.\n\n#### Acceptance Criteria\n\n1. WHEN a customer enters a voucher, THE SYSTEM SHALL take its amount off the price.\n')
  const say = async (caseId: string) => clientOf(team).call('specs.caseStates.put', { params: { orgId: team.orgId, documentId, caseId }, body: { requirement: { anchor: '1', title: 'Use a voucher' }, from: null, state: 'question', reason: 'Who knows?' } })
  for (const caseId of ['limits', 'taken_back', 'no_right']) await say(caseId)
  await openDocument(page, team, { project, spec }, 'requirements')
  await says(page, { open: 3, criteria: undefined })
  await pressStep(page, 'requirements', 'approve')
  const dialog = page.locator('[data-settings-dialog="approve-phase"]')
  const notice = dialog.locator('[data-approve-open-cases]')
  await expect(notice).toContainText('3 cases have no answer yet. You can approve anyway.')
  for (const name of ['Below and above each limit', 'Taken back', 'No right']) await expect(notice).toContainText(name)
  await expectNoSeriousViolations(page)
  await notice.locator('[data-approve-cases-link]').click()
  await expect(dialog).toHaveCount(0)
  await expect(panel(page)).toHaveAttribute('data-depth-panel', 'open')
  await expect(panel(page).locator('[data-case]')).toHaveCount(3)
  await pressStep(page, 'requirements', 'approve')
  await expect(notice).toBeVisible()
  await dialog.locator('[data-approve-confirm]').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-page-bar]')).toContainText(en('specs.frame.state.approved'), { timeout: 15_000 })
})

test('@speed no requirement yet, one, and sixty; on a phone the panel is a sheet, light and dark', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { project } = await office(team)
  await putCasedPage(team, project, manyRequirements(60))
  await putCasedPage(team, project, { title: 'Just begun', name: 'just-begun', markdown: '# Just begun\n\nOne sentence.\n' })
  await putCasedPage(team, project, { title: 'One <b>only</b>', name: 'only-one', markdown: '# One only\n\n## Requirements\n\n### REQ-ONE-001: Ein sehr langer Name mit Umlauten äöü und <b>Zeichen</b>, der über mehrere Zeilen geht, weil niemand ihn kürzen wollte, und noch ein wenig mehr dazu 🛒\n\n#### Acceptance Criteria\n\n1. WHEN it is one THE SYSTEM SHALL say one.\n' })
  await page.setViewportSize({ width: 1440, height: 900 })

  await open(page, team, 'SHOP', 'just-begun')
  await expect(mark(page, 'counts')).toHaveAttribute('data-tone', 'neutral')
  await expect(mark(page, 'open')).toHaveCount(0)
  await mark(page, 'counts').click()
  await expect(panel(page)).toContainText(words('none'))

  await open(page, team, 'SHOP', 'only-one')
  await expect(mark(page, 'counts')).toHaveAttribute('title', /^1 requirement, 1 criterion/)
  await expect(mark(page, 'unchecked')).toHaveAttribute('data-tone', 'neutral')
  await mark(page, 'counts').click()
  // the page has one, and it is where the person reads
  await expect(panel(page)).toHaveAttribute('data-depth-of', 'REQ-ONE-001')
  await expect(panel(page)).toContainText('<b>Zeichen</b>')
  await expect(panel(page).locator('[data-depth-count]')).toHaveText('13 not checked yet')

  // sixty: the page with its line in a second, and the list of what is open
  const took: number[] = []
  for (let i = 0; i < 8; i++) {
    await open(page, team, 'SHOP', 'only-one')
    await treeRow(page, 'A long page').locator('a').first().click()
    const at = performance.now()
    await expect(editorContent(page)).toContainText('REQ-LNG-001')
    await expect(mark(page, 'counts')).toHaveAttribute('title', /^60 requirements, 360 criteria/)
    took.push(performance.now() - at)
  }
  console.log(`[DPH-6] a page of 60 requirements with its line, from the tree: p95 ${Math.round(p95(took))} ms (${took.map(Math.round).join(', ')})`)
  if (await budgetCounts(page)) expect(p95(took)).toBeLessThan(1_500)
  await mark(page, 'open').click()
  await expect(panel(page).locator('[data-case]')).toHaveCount(20)

  for (const [width, scheme] of [[390, 'light'], [320, 'dark']] as const) {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await open(page, team, 'SHOP')
    await fromTheBar(page)
    await expect(panel(page).locator('[data-case]')).toHaveCount(6)
    expect(await overflow(page)).toEqual([])
    for (const button of await panel(page).locator('button:visible').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(24)
    await one(page, 'limits').locator('[data-case-not-needed]').click()
    await expect(one(page, 'limits').locator('[data-case-form] input')).toBeFocused()
    expect(await overflow(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(one(page, 'limits').locator('[data-case-form]')).toHaveCount(0)
    await expect(panel(page)).toBeVisible()
  }
})

test('a page of 260 requirements has its numbers from the first moment, and they follow what is typed', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project } = await office(team)
  // a text of this length does not fit into the command that puts a page there
  await seedDocument(team, await putCasedPage(team, project, manyRequirements(1)), manyRequirements(260).markdown)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, team, 'SHOP', 'a-long-page')
  await expect(mark(page, 'counts')).toHaveAttribute('title', /^260 requirements, 1,560 criteria/, { timeout: 15_000 })
  await caretAtEndOf(page, 'WHEN a customer does step 6 of part 1, THE SYSTEM')
  await page.keyboard.press('Enter')
  await page.keyboard.type('WHEN a customer does nothing THE SYSTEM SHALL wait')
  await expect(mark(page, 'counts')).toHaveAttribute('title', /^260 requirements, 1,561 criteria/, { timeout: 15_000 })
})

test('on a phone, a press on a requirement in the list shows its cases in the panel that lies over the text; closed, the text stands there', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { project } = await office(team)
  const before = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} says what the page is for, before its first requirement comes.`).join('\n\n')
  await putCasedPage(team, project, { title: 'Long before', name: 'long-before', markdown: `# Long before\n\n${before}\n\n## Requirements\n\n${['Send it', 'Take it back'].map((title, i) => `### REQ-LB-00${i + 1}: ${title}\n\n#### Acceptance Criteria\n\n1. THE system SHALL ${title.toLowerCase()}.\n`).join('\n')}` })
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, team, 'SHOP', 'long-before')
  await page.getByRole('button', { name: en('specs.frame.openPanel') }).click()
  await page.locator('[data-frame-tab="depth"]').click()
  await panel(page).locator('[data-depth-requirement="REQ-LB-002"]').click()
  await expect(panel(page)).toHaveAttribute('data-depth-of', 'REQ-LB-002')
  await expect(panel(page).locator('h2')).toBeFocused()
  await expect(panel(page).locator('[data-case]').first()).toBeVisible()
  await page.getByRole('button', { name: en('specs.frame.closePanel') }).click()
  await expect(panel(page)).toBeHidden()
  await expect(editorContent(page).getByText('Take it back').first()).toBeInViewport()
})

test('a page from before, whose rules have no numbers: the panel says so and offers them; once they are accepted each rule is a requirement', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { project } = await office(team)
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await putCasedPage(team, project, { title: 'The archive', name: 'the-archive', markdown: '# The archive\n\n## Requirements\n\n- The system shall find an invoice by its number.\n- The system shall show at most 50 invoices at once.\n' })
  const depth = async (page: Page) => {
    await open(page, team, 'SHOP', 'the-archive')
    await mark(page, 'counts').click()
    await expect(panel(page)).toContainText(words('unnumbered'))
  }
  // who may not suggest is offered nothing
  const viewer = team.people[VIEWER]!
  await viewer.page.setViewportSize({ width: 1440, height: 900 })
  await depth(viewer.page)
  await expect(panel(viewer.page).locator('[data-rules-number]')).toHaveCount(0)

  await page.setViewportSize({ width: 1440, height: 900 })
  await depth(page)
  await panel(page).locator('[data-rules-number]').click()
  await expect(panel(page).locator('[data-rules-numbered="2"]')).toBeVisible()
  await page.locator('[data-accept-all]').or(page.getByRole('button', { name: 'Accept all' })).first().click()
  await expect(mark(page, 'counts')).toHaveAttribute('title', /^2 requirements/)
  await expect(panel(page)).not.toContainText(words('unnumbered'))
  await expect(panel(page)).toHaveAttribute('data-depth-panel', 'requirement')
  await expect(mark(page, 'unchecked')).toBeVisible()
})

test('a suggestion counts once it is accepted, and not when it is rejected; a criterion that is moved takes its case along', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, documentId } = await office(team)
  await addProjectMember(team, project.id, EDITOR, 'commenter')
  const commenter = team.people[EDITOR]!.page
  for (const one of [page, commenter]) {
    await one.setViewportSize({ width: 1440, height: 900 })
    await open(one, team, 'SHOP')
    await says(one, { open: 6, criteria: 10 })
  }
  const items = pendingItems(page)
  const answersAlone = 'IF the payment service does not answer within 10 seconds, THEN THE shop SHALL wait and ask again after 1, 5 and 15 minutes.'
  await openPanel(page, 'suggestions')
  for (const [answer, counts] of [['reject', { open: 6, criteria: 10 }], ['accept', { open: 8, criteria: 9 }]] as const) {
    await selectText(commenter, answersAlone)
    await commenter.keyboard.press('Delete')
    await expect(items).toHaveCount(1, { timeout: 15_000 })
    // it is only suggested: nothing is counted yet, for nobody
    for (const one of [page, commenter]) await says(one, { open: 6, criteria: 10 })
    await items.first().locator(`[data-suggestion-${answer}]`).click()
    await expect(items).toHaveCount(0, { timeout: 15_000 })
    for (const one of [page, commenter]) await says(one, counts, 2_000)
  }

  // a criterion that is cut and pasted to the end of its list still answers its case, there; the ones that stayed keep their numbers
  await mark(page, 'counts').click()
  await caretAtEndOf(page, 'WHERE the customer has no right')
  await showRequirement(page, RETRY)
  await expect(one(page, 'no_right').locator('[data-case-criterion]')).toHaveText(['003.5'])
  await selectText(page, 'WHERE the customer has no right to see this order, THE shop SHALL answer as if it did not exist.')
  await page.keyboard.press('ControlOrMeta+x')
  await page.keyboard.press('Backspace')
  await caretAtEndOf(page, 'WHEN two tabs pay the same order')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+v')
  await untilStored(team, documentId, (text) => /only one payment\.\n[\d.]+ WHERE the customer has no right/.test(text), 'the criterion stands at the end of its list')
  await expect(one(page, 'no_right')).toHaveAttribute('data-case-state', 'answered', { timeout: 15_000 })
  await expect(one(page, 'two_at_once').locator('[data-case-criterion]')).toHaveText(['003.6'])
  await says(page, { open: 8, criteria: 9 })
  await one(page, 'no_right').locator('[data-case-criterion]').click()
  await expect.poll(() => page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest('li')?.textContent ?? '')).toContain('WHERE the customer has no right')
})

test('a requirement that was typed this moment takes an answer at once: it waits until the text is stored', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { project } = await office(team)
  const documentId = await putCasedPage(team, project, { title: 'Lend a book', name: 'lend-a-book', markdown: '# Lend a book\n\n## Requirements\n\n### REQ-LB-001: Lend one\n\n#### Acceptance Criteria\n\n1. WHEN a reader lends a book, THE library SHALL note the day.\n' })
  // the server says 409 until it has the text
  team.owner.consoleGuard.allow(/status of 409/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, team, 'SHOP', 'lend-a-book')
  await mark(page, 'counts').click()
  await expect(panel(page)).toHaveAttribute('data-depth-of', 'REQ-LB-001')
  await page.locator('.ProseMirror h3', { hasText: 'Lend one' }).click({ clickCount: 3 })
  await page.keyboard.type('REQ-LB-002: Für Käthe 📚 <b>only</b>')
  await expect(panel(page)).toHaveAttribute('data-depth-of', 'REQ-LB-002')
  const row = one(page, 'dates_languages', 'REQ-LB-002')
  await row.locator('[data-case-name]').click()
  await row.locator('[data-case-not-needed]').click()
  await row.locator('[data-case-form] input').fill('One country and one language')
  await page.keyboard.press('Enter')
  await expect(row).toHaveAttribute('data-case-state', 'not_needed', { timeout: 15_000 })
  await expect(panel(page).locator('[data-case-problem]')).toHaveCount(0)
  const { requirements } = await clientOf(team).call('specs.caseStates.get', { params: { orgId: team.orgId, documentId } })
  expect(requirements.map((r) => [r.anchor, r.cases.find((c) => c.caseId === 'dates_languages')?.reason])).toEqual([['REQ-LB-002', 'One country and one language']])
})

test('a slow answer, a broken one and a sign-in that ends: it says so, and what was typed is still there', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, documentId } = await office(team)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const { page, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow(/Failed to load resource|WebSocket connection|status of (401|500)/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, team, 'SHOP', undefined, '?depth=open')
  const row = one(page, 'taken_back')
  const input = row.locator('[data-case-form] input')
  const route = '**/spec-documents/*/cases/*'
  await row.locator('[data-case-name]').click()
  await row.locator('[data-case-not-needed]').click()
  await input.fill('Nobody takes a payment back')

  // it fails: one sentence, and the same press again once the server is back
  await page.route(route, (at) => at.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
  await row.locator('[data-case-send]').click()
  await expect(row.locator('[data-case-problem]')).toHaveText(words('problem.failed'))
  await expect(input).toHaveValue('Nobody takes a payment back')
  await page.unroute(route)
  await page.route(route, (at) => at.abort('connectionreset'))
  await row.locator('[data-case-send]').click()
  await expect(row.locator('[data-case-problem]')).toHaveText(words('problem.failed'))
  await page.unroute(route)

  // the sign-in ends: after the next one the words are in the field again
  await page.context().clearCookies()
  // the page may hear of it before this press, by something that it asks for itself
  await row.locator('[data-case-send]').click({ timeout: 5_000 }).catch(() => undefined)
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toBe('/sign-in')
  await signInAs(page, EDITOR, `${featurePath(team, 'SHOP')}?depth=open`)
  await expect(panel(page).locator('[data-case]')).toHaveCount(6, { timeout: 30_000 })
  await row.locator('[data-case-name]').click()
  await row.locator('[data-case-not-needed]').click()
  await expect(input).toHaveValue('Nobody takes a payment back')

  // it takes five seconds: the form says that it is under way, and a second press sends nothing
  let sent = 0
  await page.route(route, async (at) => {
    sent++
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await at.continue()
  })
  await row.locator('[data-case-send]').click()
  await expect(row.locator('[data-case-form]')).toHaveAttribute('aria-busy', 'true')
  await row.locator('[data-case-send]').click({ force: true })
  await input.press('Enter')
  await expect(input).toHaveValue('Nobody takes a payment back')
  await says(page, { open: 5 }, 12_000)
  expect(sent).toBe(1)
  await page.unroute(route)
  const states = await clientOf(team).call('specs.caseStates.get', { params: { orgId: team.orgId, documentId } })
  expect(states.requirements[0]!.cases.find((c) => c.caseId === 'taken_back')).toMatchObject({ state: 'not_needed', reason: 'Nobody takes a payment back' })
})
