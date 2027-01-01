/**
 * The facts out of the documents of a project (#1774) on the local stack: a draft is approved beside its words, a contradiction and two names
 * wait for a person, a look at a thing leads to its neighbours, a person writes a fact, and an agent may use them.
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const VIEWER = 'viewer@acme.test'
const factsPath = (org: StudioOrg, project: { id: string }, more = '') => `${projectPath(org, project)}/documents?facts=all${more}`
const entry = 'state: approved\nsource: { kind: person, ref: Mia }\nowner: role:lead\nvalid: { from: 2026-01-01, until: null }\n'
const object = (id: string, title: string) => ({ path: `ontology/objects/${id}.yaml`, content: `id: ${id}\ntitle: ${title}\nkey: [id]\nfields: { id: { type: string } }\n${entry}` })
const link = (id: string, title: string, from: string, to: string, many: string) => ({ path: `ontology/links/${id}.yaml`, content: `id: ${id}\ntitle: ${title}\nfrom: { object: ${from}, fields: [id] }\nto: { object: ${to}, fields: [id] }\nmany: ${many}\n${entry}` })
const document = (id: string, title: string, text: string) => ({ path: `documents/${id}.md`, content: `---\nid: ${id}\ntitle: ${title}\n---\n\n# ${title}\n\n${text}\n` })
const facts = (id: string, things: string, ...said: string[]) => ({ path: `facts/${id}.yaml`, content: `id: ${id}\nthings:\n${things.trim().replaceAll(/^\s*/gm, '  ')}\nfacts:\n${said.map((line) => `  - { ${line} }\n`).join('')}` })
const PLANT = [
  ...example('refund'),
  object('supplier', 'Supplier'), object('part', 'Part'), object('site', 'Site'), link('supplies', 'supplies', 'supplier', 'part', 'both'), link('used-in', 'is used in', 'part', 'site', 'from'),
  document('contract', 'Contract with Alder', 'Alder GmbH supplies the valve V-7 until 2027.\n\nIt may later supply the hose.'),
  document('sites', 'List of the sites', 'The valve V-7 is used in Lyon.\n\nAlder supplies the pump.'),
  document('move', 'The move', 'The valve V-7 is used in Turin.'),
  facts('contract', 'alder: { kind: supplier, name: Alder }\nvalve: { kind: part, name: Valve V-7 }\nhose: { kind: part, name: Hose }',
    'id: valve, from: alder, link: supplies, to: valve, words: Alder GmbH supplies the valve V-7, state: draft', 'id: hose, from: alder, link: supplies, to: hose, words: Alder supplies the hose, state: draft'),
  facts('sites', 'alder-2: { kind: supplier, name: Alder }\nvalve: { kind: part, name: Valve V-7 }\npump: { kind: part, name: Pump }\nlyon: { kind: site, name: Lyon }',
    'id: lyon, from: valve, link: used-in, to: lyon, words: The valve V-7 is used in Lyon., state: approved', 'id: pump, from: alder-2, link: supplies, to: pump, words: Alder supplies the pump., state: approved'),
  facts('move', 'valve: { kind: part, name: Valve V-7 }\nturin: { kind: site, name: Turin }', 'id: turin, from: valve, link: used-in, to: turin, words: The valve V-7 is used in Turin., state: approved'),
]

test('a person approves beside the words, ends a contradiction, joins two names and looks around', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Plant', PLANT)
  await page.goto(`${projectPath(org, project)}/documents`)
  await expect(page.locator('[data-facts-card="3"][data-facts-open="3"]')).toBeVisible()
  await page.locator('[data-to-facts]').click()
  await expect(page.locator('[data-facts="3"]')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.screenshot({ path: test.info().outputPath('facts.png'), fullPage: true })

  // what stands beside the words is there too, and words that are not in the document cannot be approved
  const waits = page.locator('[data-waiting="contract"]')
  await expect(waits.locator('[data-fact="contract/valve"]')).toContainText('until 2027')
  await expect(waits.locator('[data-fact="contract/hose"] [data-not-there]')).toBeVisible()
  await expect(waits.locator('[data-fact="contract/hose"] [data-approve]')).toHaveCount(0)
  // one button as the other: each says to which fact it belongs
  await expect(waits.locator('[data-fact="contract/valve"] [data-approve]')).toHaveAccessibleDescription(/Valve/)
  await expect(waits.locator('[data-fact="contract/hose"] [data-take-out]')).toHaveAccessibleDescription(/Hose/)
  await waits.locator('[data-fact="contract/valve"] [data-approve]').click()
  await expect(page.locator('[data-facts="4"]')).toBeVisible()
  await waits.locator('[data-take-out]').click()
  await expect(waits).toHaveCount(0)

  const contradiction = page.locator('[data-contradictions="1"]')
  await expect(contradiction).toContainText('Lyon')
  await expect(contradiction.locator('li', { hasText: 'Lyon' }).last().locator('[data-take-out]')).toHaveAccessibleDescription(/Lyon/)
  await contradiction.locator('li', { hasText: 'Lyon' }).last().locator('[data-take-out]').click()
  await expect(contradiction).toHaveCount(0)

  await page.locator('[data-maybe-same="1"] [data-make-one]').click()
  await expect(page.locator('[data-maybe-same]')).toHaveCount(0)

  // over two documents, and each of them is named
  await page.locator('[data-look-thing]').fill('Alder')
  await page.locator('[data-look-to]').fill('Turin')
  await page.keyboard.press('Enter')
  const look = page.locator('[data-look-up]')
  await expect(look.locator('[data-found-facts="2"]')).toBeVisible()
  await expect(look).toContainText('Contract with Alder')
  await expect(look).toContainText('The move')
  await look.locator('ol [data-fact]').first().getByRole('link', { name: 'Valve V-7' }).click()
  await expect(look.locator('[data-picture="2"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('facts-around.png'), fullPage: true })
  await page.goBack()
  await expect(look.locator('[data-found-facts="2"]')).toBeVisible()

  await expect.poll(async () => (await filesOf(page, org, project)).files.get('facts/contract.yaml')).toContain('state: approved')
  await page.locator('[data-undo]').first().click()
  await expect(page.locator('[data-maybe-same="1"]')).toBeVisible()
})

test('two names stay two, a person writes a fact, an agent may use them, and the assistant gets its words', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Plant', PLANT)
  await page.goto(factsPath(org, project))
  await page.locator('[data-waiting="contract"] [data-fact="contract/valve"] [data-approve]').click()
  await page.locator('[data-make-two]').click()
  await page.locator('[data-tell-apart]').getByRole('button', { name: en('studio.facts.same.save') }).click()
  await expect(page.getByText(en('studio.facts.same.empty'))).toHaveCount(2)
  await page.getByLabel(en('studio.facts.same.first')).fill('The one in Ulm')
  await page.getByLabel(en('studio.facts.same.second')).fill('The one in Kiel')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-maybe-same]')).toHaveCount(0)

  const form = page.locator('[data-by-hand] form')
  await form.locator('[data-add-fact]').click()
  await expect(form.getByText(en('studio.facts.byHand.noName'))).toHaveCount(2)
  await form.locator('[data-choose-document]').selectOption('contract')
  await form.locator('[data-fact-link]').selectOption('supplies')
  await form.locator('[data-fact-side="from"]').fill('Birch')
  await form.locator('[data-fact-side="to"]').fill('Hose')
  await form.locator('[data-fact-words]').fill('It will supply the hose.')
  await form.locator('[data-add-fact]').click()
  await expect(form.getByText(en('studio.facts.byHand.notThere'))).toBeVisible()
  await form.locator('[data-fact-words]').fill('It may later supply the hose.')
  await form.locator('[data-add-fact]').click()
  await expect(page.locator('[data-facts="5"]')).toBeVisible()
  await expect(form.locator('[data-fact-words]')).toHaveValue('')

  await page.locator('[data-searcher]').first().getByRole('switch').click()
  await expect(page.locator('[data-search-draft]')).toBeVisible()
  await expect.poll(async () => (await filesOf(page, org, project)).files.get('ontology/reads/look-up-facts.yaml')).toContain('facts: ${input.thing}')
  await expectNoSeriousViolations(page)

  await page.locator('[data-draft-facts] [data-choose-document]').selectOption('sites')
  await page.locator('[data-ask-assistant]').click()
  await expect(page).toHaveURL(/\/assistant$/)
  // this organisation has no model, so the box is not there yet: its text waits for it
  expect(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))).toContain('documents/sites.md')
})

test('fits on a phone, and a person who may only look sees no way to change it', async ({ page, org, addMember }) => {
  const long = 'Averylongnamethatneverends'.repeat(5)
  const project = await makeProject(page.request, org, 'Plant', PLANT.map((file) => (file.path === 'facts/move.yaml' ? { ...file, content: file.content.replace('Turin }', `${long} }`) } : file)))
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(factsPath(org, project, '&thing=valve'))
  await expect(page.locator('[data-found-facts]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the facts')
  await page.screenshot({ path: test.info().outputPath('facts-phone.png'), fullPage: true })
  await addMember(org, VIEWER, 'viewer')
  await signInAs(page, VIEWER, factsPath(org, project), { fresh: true })
  await expect(page.locator('[data-facts="3"]')).toBeVisible()
  await expect(page.locator('[data-approve], [data-take-out], [data-make-one], [data-by-hand], [data-draft-facts], [role="switch"]')).toHaveCount(0)
})
