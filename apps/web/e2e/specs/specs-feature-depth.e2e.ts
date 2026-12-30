/**
 * DPH-1: a requirement in full depth on the page of a feature (its number, its title, the user story, numbered criteria), on
 * the local stack, with `specs.full_depth` on for the team's organisation.
 *
 * - Written by hand on an empty page: **Insert requirement**, then the words. The number of the requirement appears by itself,
 *   each criterion has its own in the margin, a colleague sees the same, and the rows of the feature say what is what.
 * - Moving, taking out, copying: no number changes, the copy gets one of its own; undo and redo.
 * - The outline goes down to the single requirements, and the button of a criterion says which one of which requirement.
 * - A finished spec puts its requirements there, word for word: a suggestion for each beside the text, from the spec, that a
 *   person accepts one by one; no AI connection is needed.
 * - An older page with twelve rules of one line: **Bring this page to the new form** suggests the requirement of each. Six are
 *   accepted and six rejected: every rule keeps its number, and what was rejected stays letter for letter (with runner containers).
 *   Its card says that the agent works, and who asked stops it there; a Viewer, and a page without such a rule, has no such entry.
 * - **Rules** lists each requirement with its criteria below it, and counts the criteria; the number of a criterion typed into the search opens
 *   it; the Markdown that leaves the page and comes in again gives the same rules.
 * - With the switch off the page is what it was: nothing is numbered, and Insert requirement and the new form are not there. The
 *   numbers that are written are shown all the same.
 * - A Viewer sees the numbers and their connections, and cannot write.
 * - 60 requirements with 600 criteria open within a second (p95).
 */
import type { Page } from '@playwright/test'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { gate } from '../support/scripted.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { connectModel } from './support/connect-model.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, p95, pasteHtml, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'
import { expectNoDocumentAction, inDocumentMenu, isInDocumentMenu, runDocumentAction } from './support/document-actions.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const STORY = 'As a store clerk, I want to be told that a paid order cannot be cancelled, so that nobody loses money.'

interface FeaturePage {
  team: SpecsTeam
  projectId: string
  key: string
  id: string
  path: string
}

async function feature(team: SpecsTeam, { isOn = true, key = 'ORD', title = 'Cancel an order', name = 'cancel-an-order' } = {}): Promise<FeaturePage> {
  if (isOn) await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: `Orders ${key}`, key })
  for (const email of Object.keys(team.people)) await addProjectMember(team, project.id, email, email === VIEWER ? 'viewer' : 'editor')
  const document = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', title, name } })
  return { team, projectId: project.id, key, id: document.id, path: `${specsPaths.project(team.orgSlug, key)}/features/${name}` }
}
const open = (page: Page, at: FeaturePage) => openShown(page, at.team, at.path, page.locator('[data-editor-ready="true"]'))
const rulesOf = async (at: FeaturePage) => (await clientOf(at.team).call('specs.featureRules.list', { params: { orgId: at.team.orgId, documentId: at.id } })).items
/** The numbers in the margin, in the order of the page. */
const margin = (page: Page) => editorContent(page).locator('[data-place-number]').evaluateAll((all) => all.map((one) => one.getAttribute('data-number')))

test('a requirement written by hand gets its number, its criteria have theirs, and a colleague sees the same', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const at = await feature(team)
  await seedDocument(team, at.id, '# Cancel an order\n\n## Requirements\n')
  const page = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  await open(page, at)
  await open(viewer, at)

  await caretAtEndOf(page, 'Requirements')
  await runDocumentAction(page, 'insert-requirement')
  // the title is selected: what is typed takes its place
  await page.keyboard.type('A paid order cannot be cancelled')
  await editorContent(page).getByText('As a <role>', { exact: false }).click({ clickCount: 3 })
  await page.keyboard.type(`User Story: ${STORY}`)
  await editorContent(page).getByText('WHEN <trigger>', { exact: false }).click({ clickCount: 3 })
  await page.keyboard.type('WHEN the clerk cancels a paid order THEN THE shop SHALL refuse it')
  await page.keyboard.press('Enter')
  await page.keyboard.type('THE shop SHALL say who can pay the money back')
  await page.keyboard.press('Enter')
  await page.keyboard.type('THE order SHALL stay as it is')

  const written = await untilStored(team, at.id, (markdown) => /^### REQ-[A-Z]+-001: A paid order cannot be cancelled$/m.test(markdown), 'the requirement has its number')
  const ref = /REQ-[A-Z]+-001/.exec(written)![0]
  expect(written).toContain('\n1. WHEN the clerk cancels a paid order THEN THE shop SHALL refuse it\n2. THE shop SHALL say who can pay the money back\n3. THE order SHALL stay as it is')
  // the caret never left the place where the person writes
  await page.keyboard.type(' for good')
  await untilStored(team, at.id, (markdown) => markdown.includes('3. THE order SHALL stay as it is for good'), 'typing goes on behind the number')
  for (const each of [page, viewer]) await expect.poll(() => margin(each)).toEqual(['001.1', '001.2', '001.3'])

  // the rows: one requirement, three criteria, no rule made of the story
  await expect.poll(async () => (await rulesOf(at)).map((r) => `${r.kind} ${r.ref} ${r.text}`)).toEqual([
    `requirement ${ref} A paid order cannot be cancelled`,
    `criterion ${ref.replace('REQ', 'AC')}.1 WHEN the clerk cancels a paid order THEN THE shop SHALL refuse it`,
    `criterion ${ref.replace('REQ', 'AC')}.2 THE shop SHALL say who can pay the money back`,
    `criterion ${ref.replace('REQ', 'AC')}.3 THE order SHALL stay as it is for good`,
  ])

  // the outline ends at the requirements, and the button of a criterion says which one it is
  await (await inDocumentMenu(page, '[data-bar-entry="outline"]')).click()
  await expect(page.locator('[data-outline-entry]')).toHaveText(['Cancel an order', 'Requirements', `${ref}: A paid order cannot be cancelled`])
  await expect(page.getByRole('button', { name: `Connections of criterion 2 of ${ref.slice(4)}` })).toBeVisible()
  await expectNoSeriousViolations(page)

  // a Viewer sees the same numbers, and cannot write
  await expect(viewer.getByRole('button', { name: `Connections of criterion 2 of ${ref.slice(4)}` })).toBeVisible()
  await expectNoDocumentAction(viewer, 'insert-requirement')
  expect(await editorContent(viewer).getAttribute('contenteditable')).toBe('false')

  // after a reload the same page
  await reloadShown(page, team, page.locator('[data-editor-ready="true"]'))
  await expect.poll(() => margin(page)).toEqual(['001.1', '001.2', '001.3'])
})

const deep = (ref: string, title: string, ...criteria: string[]) => `### ${ref}${ref ? ': ' : ''}${title}\n\n**User Story:** As a clerk, I want it, so that it is clear.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`

test('moving, taking out and copying change no number; the copy gets its own, and undo gives back the text', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await feature(team)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('', 'First', 'One is one.', 'Two is two.', 'Three is three.')}\n${deep('', 'Second', 'Four is four.')}`)
  const page = team.people[EDITOR]!.page
  await open(page, at)
  // the page holds two that nobody numbered; they get theirs with the next word that is written
  await caretAtEndOf(page, 'Four is four.')
  await page.keyboard.type(' Yes.')
  const first = await untilStored(team, at.id, (markdown) => /-001: First[\s\S]*-002: Second/.test(markdown), 'both have a number')
  const prefix = /REQ-([A-Z]+)-001/.exec(first)![1]!

  // the middle one goes: the others keep their numbers, in the text and in the margin
  await caretAtEndOf(page, 'Two is two.')
  for (let i = 0; i < 'Two is two.'.length + 2; i++) await page.keyboard.press('Backspace')
  await untilStored(team, at.id, (markdown) => markdown.includes('1. One is one.\n3. Three is three.'), 'number 2 is gone')
  expect(await margin(page)).toEqual(['001.1', '001.3', '002.1'])

  // a copy of the first one, put at the end: it gets a number that nobody had, and the first one keeps its own
  await caretAtEndOf(page, 'Four is four. Yes.')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await pasteHtml(page, `<h3>REQ-${prefix}-001: First</h3><p><strong>User Story:</strong> As a clerk, I want it, so that it is clear.</p><h4>Acceptance Criteria</h4><ol><li><p>One is one.</p></li><li><p>Three is three.</p></li></ol>`)
  await untilStored(team, at.id, (markdown) => [...markdown.matchAll(/^### REQ-[A-Z]+-(\d+): (\w+)$/gm)].map((m) => `${m[1]} ${m[2]}`).join() === '001 First,002 Second,003 First', 'the copy is number 3')
  await expect.poll(() => margin(page)).toEqual(['001.1', '001.3', '002.1', '003.1', '003.2'])

  // Ctrl+Z takes back what the person did; what is numbered twice for a moment is not there afterwards
  for (let i = 0; i < 6 && (await storedMarkdownHas(page, 'First', 2)); i++) await page.keyboard.press('ControlOrMeta+z')
  await untilStored(team, at.id, (markdown) => (markdown.match(/^### .*First$/gm) ?? []).length === 1, 'the copy is gone')
  const after = await storedMarkdown(team, at.id)
  expect(after).toContain(`### REQ-${prefix}-001: First`)
  expect(after).toContain(`### REQ-${prefix}-002: Second`)
})
/** Whether the page shows `count` headings with these words. */
const storedMarkdownHas = async (page: Page, words: string, count: number) => (await editorContent(page).locator('h3').filter({ hasText: words }).count()) === count

test('a finished spec: its requirements wait beside the text, word for word, and go into it one by one', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const at = await feature(team)
  const page = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const client = clientOf(team, page)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-ORD-001', 'First', 'One is one.')}\n## Behaviour and rules\n\n- A rule of before.\n`)
  const spec = await client.call('specs.specs.create', { params: { orgId: team.orgId, projectId: at.projectId }, body: { name: 'Keep the reason', type: 'feature', flow: 'quick', features: [at.id] } })
  await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, `# Requirements: Keep the reason\n\n## Introduction\n\nClerks say why.\n\n## Requirements\n\n${deep('Requirement 1', 'The reason is kept', 'THE order SHALL keep the reason.', 'THE clerk SHALL read it later.')}\n${deep('Requirement 2', 'The customer is told', 'THE shop SHALL write to the customer.')}`)
  await open(page, at)
  await open(viewer, at)
  await openPanel(page, 'feature-changes')
  const line = page.locator('[data-feature-change="keep-the-reason"]')
  await expect(line).toHaveAttribute('data-change-state', 'open')
  await expect(page.getByText('its requirements are suggested here word for word')).toBeVisible()

  const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: at.projectId }, body: { title: 'Keep it', specId: spec.id, status: 'ready' } })
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { version: item.version, status: 'done' } })
  await expect(line.locator('[data-requirements-waiting]')).toHaveText('2 of its requirements wait as suggestions beside the text.', { timeout: 60_000 })
  // nothing changed yet: a person decides
  expect(await storedMarkdown(team, at.id)).not.toContain('The reason is kept')

  await openPanel(page, 'suggestions')
  const waiting = page.locator('[data-suggestions-pending] [data-suggestion-source="automation"]')
  await expect(waiting).toHaveCount(2)
  await expect(waiting.first()).toContainText('Keep the reason')
  await expect(waiting.first()).toContainText('REQ-ORD-002: The reason is kept')
  await expect(waiting.nth(1)).toContainText('REQ-ORD-003: The customer is told')
  await expectNoSeriousViolations(page)
  // a Viewer reads what waits, and cannot decide
  await openPanel(viewer, 'suggestions')
  await expect(viewer.locator('[data-suggestions-pending] [data-suggestion-source="automation"]')).toHaveCount(2)
  await expect(viewer.locator('[data-suggestions-pending]').getByRole('button', { name: /^Accept/ })).toHaveCount(0)

  await waiting.first().getByRole('button', { name: /^Accept/ }).click()
  await untilStored(team, at.id, (markdown) => markdown.includes(`\n${deep('REQ-ORD-002', 'The reason is kept', 'THE order SHALL keep the reason.', 'THE clerk SHALL read it later.')}`), 'the first one is in the text, as the spec has it')
  await expect(waiting).toHaveCount(1)
  await waiting.first().getByRole('button', { name: /^Reject the/ }).click()
  await expect(waiting).toHaveCount(0)
  await expect.poll(() => margin(page)).toEqual(['001.1', '002.1', '002.2'])
  const text = await storedMarkdown(team, at.id)
  expect(text).not.toContain('The customer is told')
  expect(text).toContain('- A rule of before.')

  // each criterion knows the one of the spec that it came from, and since when it is live
  await expect.poll(async () => (await rulesOf(at)).filter((r) => r.kind === 'criterion').map((r) => `${r.ref} ${r.liveSpec?.slug ?? 'nothing'}`)).toEqual(['AC-ORD-001.1 nothing', 'AC-ORD-002.1 keep-the-reason', 'AC-ORD-002.2 keep-the-reason'])
})

const RULES = [
  'A paid order cannot be cancelled.',
  'An order that is not paid can be cancelled for 14 days.',
  'The clerk says why the order is cancelled.',
  'The customer gets an e-mail about it.',
  'Only a clerk of the store can cancel its orders.',
  'A cancelled order is never deleted.',
  'The goods go back to the stock at once.',
  'A voucher of the order can be used again.',
  'The list shows cancelled orders in grey.',
  'A gift order cannot be cancelled by the person who gets it.',
  'The reason has at most 500 characters.',
  'An order with 3 parcels is cancelled as a whole.',
]
const numberOf = (n: number) => `REQ-ORD-${String(n + 1).padStart(3, '0')}`
const olderPage = `# Cancel an order\n\nA clerk takes an order back.\n\n## Behaviour and rules\n\n${RULES.map((rule, n) => `- ${numberOf(n)}: ${rule}`).join('\n')}\n`
const newForm = (page: Page) => page.locator('[data-document-alert="new-form"]')

test('Bring this page to the new form: twelve rules, six accepted, six rejected, and every number stays', async ({ browser, scriptedModel, specsTeam }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(420_000)
  const held = gate()
  const model = await scriptedModel((body) => {
    const prompt = lastUserText(body)
    if (!prompt.includes('bring the rules of a page to the new form')) return undefined
    const asked = [...prompt.matchAll(/^(R\d+)[^:]*: (.+)$/gm)]
    const requirements = asked.map(([, rule, text]) => ({ rule, title: text!.split(' ').slice(0, 4).join(' ').replace(/\.$/, ''), story: STORY, criteria: [text!] }))
    return { content: `\`\`\`json\n${JSON.stringify({ requirements })}\n\`\`\``, holdUntil: held.promise }
  }, { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await connectModel(team, model)
  const at = await feature(team)
  await seedDocument(team, at.id, olderPage)
  const page = team.people[EDITOR]!.page
  await open(page, at)
  await (await inDocumentMenu(page, '[data-new-form]')).click()
  await expect(newForm(page)).toContainText('The agent writes the new form', { timeout: 30_000 })
  await expectNoSeriousViolations(page)
  held.open()
  await expect(newForm(page)).toContainText('12 rules have their new form as suggestions', { timeout: 240_000 })
  // the page is as it was: a person decides
  expect(await storedMarkdown(team, at.id)).toBe(olderPage)
  await newForm(page).getByRole('button', { name: 'Show the suggestions' }).click()
  await expect(newForm(page)).toHaveCount(0)
  const waiting = page.locator('[data-suggestions-pending] [data-suggestion-source="agent"]')
  await expect(waiting).toHaveCount(12)
  await expectNoSeriousViolations(page)

  // every second one is accepted, the others are rejected
  for (let n = 0; n < RULES.length; n++) {
    const one = waiting.filter({ hasText: numberOf(n) })
    await one.getByRole('button', { name: n % 2 === 0 ? /^Accept the/ : /^Reject the/ }).click()
    await expect(waiting).toHaveCount(RULES.length - 1 - n)
  }
  const text = await untilStored(team, at.id, (markdown) => RULES.every((rule, n) => n % 2 === 1 || markdown.includes(`### ${numberOf(n)}: `)), 'the accepted ones are requirements')
  for (const [n, rule] of RULES.entries()) {
    if (n % 2 === 0) expect(text).not.toContain(`- ${numberOf(n)}: `)
    else expect(text).toContain(`- ${numberOf(n)}: ${rule}\n`)
  }
  const rows = async () => (await rulesOf(at)).map((r) => `${r.kind ?? 'rule'} ${r.ref} ${r.text}`)
  await expect.poll(async () => (await rows()).filter((row) => row.startsWith('criterion'))).toEqual(RULES.flatMap((rule, n) => (n % 2 === 0 ? [`criterion ${numberOf(n).replace('REQ', 'AC')}.1 ${rule}`] : [])))
  expect((await rows()).filter((row) => row.startsWith('rule'))).toEqual(RULES.flatMap((rule, n) => (n % 2 === 1 ? [`rule ${numberOf(n)} ${rule}`] : [])))
  // asked again, only what was rejected would come: the entry is still there
  expect(await isInDocumentMenu(page, '[data-new-form]')).toBe(true)
})

test('who may bring a page to the new form, and how it is stopped', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const at = await feature(team)
  await seedDocument(team, at.id, olderPage)
  const page = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  await open(viewer, at)
  expect(await isInDocumentMenu(viewer, '[data-new-form]')).toBe(false)

  // without an AI connection it leads to where one is set up, and nothing is asked
  await open(page, at)
  await (await inDocumentMenu(page, '[data-new-form]')).click()
  await expect(page.locator('[data-agent-setup]').first()).toBeVisible()
  await expect(newForm(page)).toHaveCount(0)

  await connectModel(team)
  await reloadShown(page, team, page.locator('[data-editor-ready="true"]'))
  await (await inDocumentMenu(page, '[data-new-form]')).click()
  await expect(newForm(page)).toContainText('The agent writes the new form')
  // while it works there is nothing to ask for again
  expect(await isInDocumentMenu(page, '[data-new-form]')).toBe(false)
  await newForm(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(newForm(page)).toHaveCount(0)
  expect(await storedMarkdown(team, at.id)).toBe(olderPage)

  // a page that has the new form only
  const newer = await feature(team, { key: 'NEW' })
  await seedDocument(team, newer.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-NEW-001', 'First', 'One is one.')}`)
  await open(page, newer)
  await expect.poll(() => margin(page)).toEqual(['001.1'])
  expect(await isInDocumentMenu(page, '[data-new-form]')).toBe(false)
  // an old rule that somebody writes brings the entry
  await caretAtEndOf(page, 'One is one.')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('## Behaviour and rules\n- Two is two.')
  await expect.poll(() => isInDocumentMenu(page, '[data-new-form]'), { timeout: 15_000 }).toBe(true)
})

test('the Rules section shows both levels, the search finds a criterion by its number, and the exported page comes in again the same', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const at = await feature(team)
  const markdown = `# Cancel an order\n\n## Requirements\n\n- REQ-CO-001 An order has a number.\n\n${deep('REQ-CO-002', 'A paid order cannot be cancelled', 'WHEN the clerk cancels a paid order THEN THE shop SHALL refuse it.', 'WHEN it refuses THEN THE shop SHALL say why.')}\n${deep('REQ-CO-003', 'A cancelled order is kept', 'THE shop SHALL keep it for 90 days.')}`
  await seedDocument(team, at.id, markdown)
  const page = team.people[VIEWER]!.page
  await open(page, at)
  await openPanel(page, 'feature-rules')
  const rules = page.locator('[data-rules]')
  await expect(rules).toHaveAttribute('data-rules', '4')
  const names = () => rules.locator('[data-rule]').evaluateAll((all) => all.map((one) => `${one.closest('[data-rule-criteria]') ? '> ' : ''}${one.getAttribute('data-rule-ref')}`))
  expect(await names()).toEqual(['REQ-CO-001', 'REQ-CO-002', '> AC-CO-002.1', '> AC-CO-002.2', 'REQ-CO-003', '> AC-CO-003.1'])
  await expect(rules.locator('[data-rules-filter-field] option')).toHaveText(['All rules (4)', 'What is live today (4)', 'Changing (0)', 'Retired (0)'])
  await expect(rules.getByRole('list', { name: 'REQ-CO-002 A paid order cannot be cancelled' }).getByRole('listitem')).toHaveCount(2)
  await expectNoSeriousViolations(page)

  // no text says this number: it is counted. The search has the text once somebody wrote in it
  const writer = team.people[EDITOR]!.page
  await open(writer, at)
  await caretAtEndOf(writer, 'keep it for 90 days.')
  await writer.keyboard.type(' Then it goes.')
  expect(await untilStored(team, at.id, (stored) => stored.includes('Then it goes.'), 'the text is stored')).not.toContain('AC-CO-002.2')
  const search = async () => (await clientOf(team).call('specs.search.query', { params: { orgId: team.orgId }, query: { q: 'ac-co-002.2' } })).items.map((r) => r.url)
  await expect.poll(async () => (await search())[0] ?? '', { timeout: 30_000 }).toContain('?place=AC-CO-002.2')
  await openShown(page, team, (await search())[0]!, page.locator('[data-editor-ready="true"]'))
  await expect(editorContent(page).getByText('say why', { exact: false })).toBeInViewport()

  // what an export holds is the page itself: a page that starts with it has the same rules under the same numbers
  const before = (await rulesOf(at)).map((r) => [r.ref, r.kind ?? 'rule', r.text])
  const copy = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: at.projectId }, body: { kind: 'feature', title: 'Cancel an order again', name: 'again' } })
  await seedDocument(team, copy.id, await storedMarkdown(team, at.id))
  expect((await rulesOf({ ...at, id: copy.id })).map((r) => [r.ref, r.kind ?? 'rule', r.text])).toEqual(before)
})

test('with the switch off nothing is numbered or offered, and the numbers that are written are shown', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await feature(team, { isOn: false })
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-CO-004', 'Has one', 'One is one.', 'Two is two.')}\n${deep('', 'Has none', 'Three is three.')}`)
  const page = team.people[EDITOR]!.page
  await open(page, at)
  await expect.poll(() => margin(page)).toEqual(['004.1', '004.2'])
  await expectNoDocumentAction(page, 'insert-requirement')
  expect(await isInDocumentMenu(page, '[data-new-form]')).toBe(false)
  await caretAtEndOf(page, 'Three is three.')
  await page.keyboard.type(' Really.')
  const written = await untilStored(team, at.id, (markdown) => markdown.includes('1. Three is three. Really.'), 'the text is stored')
  expect(written).toContain('### Has none\n')
  await holds(() => storedMarkdown(team, at.id), written, 6_000, 'the stored Markdown')
})

test('a page with 60 requirements and 600 criteria opens within a second, and then has every number', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await feature(team)
  const small = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: at.projectId }, body: { kind: 'feature', title: 'Small one', name: 'small-one' } })
  const all = Array.from({ length: 60 }, (_, i) => deep(`REQ-CO-${String(i + 1).padStart(3, '0')}`, `Requirement number ${i + 1}`, ...Array.from({ length: 10 }, (_, k) => `WHEN step ${k + 1} of ${i + 1} is done THEN THE shop SHALL write down who did it and when`)))
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${all.join('\n')}`)
  await seedDocument(team, small.id, `# Small one\n\n## Requirements\n\n${deep('REQ-SO-001', 'One', 'It is small.')}`)
  const page = team.people[EDITOR]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  const isBuilt = !(await (await page.request.get(`${stack.web}/`)).text()).includes('/@vite/client')
  const smallPath = at.path.replace('cancel-an-order', 'small-one')
  await openShown(page, team, smallPath, page.locator('.document-tree').getByRole('link', { name: 'Cancel an order' }))

  /** Presses the page in the tree beside the text; the time until its text is drawn and can be written in. */
  const press = (title: string, words: string) => page.evaluate(async ({ title, words }) => {
    const link = [...document.querySelectorAll<HTMLElement>('.document-tree a')].find((one) => one.textContent!.trim().startsWith(title))!
    const from = performance.now()
    link.click()
    const isDrawn = () => document.querySelector('[data-editor-ready="true"]') !== null && (document.querySelector('[data-spec-editor-content]')?.textContent ?? '').includes(words)
    while (!isDrawn() && performance.now() - from < 20_000) await new Promise((next) => requestAnimationFrame(next))
    await new Promise((next) => requestAnimationFrame(() => setTimeout(next)))
    return performance.now() - from
  }, { title, words })
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    await expect(page).toHaveURL(new RegExp(`${smallPath}$`))
    times.push(await press('Cancel an order', 'WHEN step 10 of 60 is done'))
    await expect(editorContent(page).locator('[data-place-number]')).toHaveCount(600, { timeout: 30_000 })
    await press('Small one', 'It is small.')
  }
  console.log(`[dph-1] ${browserName}: 60 requirements with 600 criteria, opened 20 times from the tree: p95 ${p95(times).toFixed(0)} ms (${times.map((ms) => ms.toFixed(0)).join(' ')})`)
  if (browserName === 'chromium' && isBuilt) expect(p95(times), 'open p95 (ms)').toBeLessThan(1_000)
})
