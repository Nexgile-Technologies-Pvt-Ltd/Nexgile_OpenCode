/**
 * Packages that a person makes with the canvas alone (STU-5), on the local stack: every part, every step and every field with the forms, the
 * "+" and the lists of the page. What the files say in the end is what the example says.
 *
 * - The refund example from an empty project. Then two people approve the entries of the business map, and the check has nothing to say.
 * - Things of the example "everything", which has every field of the format, each beside the rest of its package. `NEXGILE_E2E_ALL_FIELDS=1`
 *   makes all of them (about 40, ten minutes with three workers), and otherwise those with the most kinds of fields: run it after a change of the forms.
 * - What asks an agent of another platform (OPN-3), from the example "parcels": "everything" stays as it was before there was such a thing.
 * - With the keyboard alone, the focus stays in the form when an entry is added, renamed, moved and taken away.
 */
import { filePath, partOfPath, type PartName } from '@nexgile/agent-spec/schema'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { checkPackage, WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import { edit, rightOf } from '@nexgile/agent-spec/edit'
import { newPartsIn } from '@nexgile/agent-spec/new-parts'
import type { Page } from '@playwright/test'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { ByHand } from './support/by-hand.ts'
import { mapPath } from './support/map.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const packageOf = (files: readonly TextFile[]): PackageFiles => new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))
async function newest(page: Page, org: StudioOrg, project: { id: string }): Promise<PackageFiles> {
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await platformClient(page.request).call('studio.projects.get', { params })
  const { files } = await platformClient(page.request).call('studio.versions.package', { params: { ...params, version } })
  return packageOf(files)
}

/** What a file says, without the decision about it: that is made in the business map. */
function says(files: PackageFiles, path: string): Record<string, unknown> {
  const { state: _state, approved: _approved, ...value } = (lookAt(files, path)?.value ?? {}) as Record<string, unknown>
  return value
}

const ENTRIES = [['object', 'invoice'], ['read', 'get-invoice'], ['read', 'get-refund'], ['rule', 'refund-allowed'], ['action', 'book-refund']] as const
const titleOf = (files: PackageFiles, [kind, id]: (typeof ENTRIES)[number]) => (lookAt(files, filePath(`${kind}s`, id))!.value as { title: string }).title

/** Approves an entry on its page in the map, as the person who answers for it. */
async function approve(page: Page, org: StudioOrg, project: { id: string }, [kind, id]: (typeof ENTRIES)[number], title: string, says: 'approve' | 'needsMore'): Promise<void> {
  await page.goto(mapPath(org, project, { entry: { kind, id } }))
  await expect(page.locator(`[data-map-entry="${kind}/${id}"]`)).toBeVisible()
  await page.locator('[data-decide="approve"]').click()
  await expect(page.getByText(en(`studio.map.done.${says}`, { title }))).toBeVisible()
}

test('a person makes the refund example from an empty project with the canvas alone @slow', async ({ page, org, addMember, browser }) => {
  // Some 320 changes, each saved as it is made
  // Firefox needs about twice as long as Chromium
  test.setTimeout(600_000)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const wanted = packageOf(example('refund'))
  page.setDefaultTimeout(10_000)
  const project = await makeProject(page.request, org, 'Refund a customer', [])
  await page.goto(projectPath(org, project))
  const hand = new ByHand(page, wanted)

  // What the workflow rests on: the systems, the map, the agent
  await hand.make('connections', 'ledgerly')
  await hand.fillThing('manifest', '')
  await hand.make('models', 'reserve')
  await hand.make('models', 'main')
  await hand.make('objects', 'invoice')
  await hand.make('reads', 'get-invoice')
  await hand.make('reads', 'get-refund')
  await hand.make('rules', 'refund-allowed')
  await hand.make('actions', 'book-refund')
  await hand.make('skills', 'refund-letters')
  await hand.make('agents', 'letter-reader')
  await page.locator('[data-allow-it="get-invoice"]').click()

  // The workflow, step by step in the picture. Its result names a step, so it comes last
  await hand.make('workflows', 'refund', { without: ['output'] })
  await hand.steps('refund')
  await hand.open('workflows', 'refund')
  await hand.fillThing('workflows', 'refund', { only: ['output'] })
  await hand.make('tests', 'small-refund')
  await hand.make('tests', 'large-refund-refused')
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  await page.screenshot({ path: test.info().outputPath('made.png') })

  const made = await newest(page, org, project)
  for (const path of wanted.keys()) if (partOfPath(path)?.part !== 'policies') expect.soft(says(made, path), path).toEqual(says(wanted, path))
  for (const [part, id, tool] of [['workflows', 'refund', 'get-invoice'], ['workflows', 'refund', 'book-refund'], ['agents', 'letter-reader', 'get-invoice'], ['agents', 'letter-reader', 'book-refund']] as const) {
    expect.soft([id, tool, rightOf(made, { part, id }, tool)]).toEqual([id, tool, rightOf(wanted, { part, id }, tool)])
  }
  const names = (files: PackageFiles) => [...files.keys()].filter((path) => partOfPath(path)?.part !== 'policies').sort()
  expect(names(made)).toEqual(names(wanted))

  // What is left is a decision, not a gap: the entries of the map wait for a person
  const left = checkPackage(made).findings
  expect([left.length, left.filter(({ code }) => !WAITS_FOR_A_PERSON.has(code))]).toEqual([ENTRIES.length, []])
  await addMember(org, 'admin@acme.test', 'admin')
  for (const entry of ENTRIES) await approve(page, org, project, entry, titleOf(wanted, entry), entry[1] === 'book-refund' ? 'needsMore' : 'approve')
  const context = await browser.newContext()
  try {
    const admin = await context.newPage()
    await signInAs(admin, 'admin@acme.test', projectPath(org, project))
    await approve(admin, org, project, ENTRIES[4], titleOf(wanted, ENTRIES[4]), 'approve')
  } finally {
    await context.close()
  }
  expect(checkPackage(await newest(page, org, project)).findings).toEqual([])
  await page.goto(projectPath(org, project))
  await expect(page.getByText('Book the refund').first()).toBeVisible()
  await expect(page.getByText(/to repair in this package/)).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('approved.png') })
})

test('with the keyboard, the focus stays at the place of a change', async ({ page, org }) => {
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  await page.goto(projectPath(org, project))
  const hand = new ByHand(page, packageOf(files))
  const field = (path: string) => page.locator(`[data-field="${path}"]`)
  const entry = (path: string) => page.locator(`[data-entry="${path}"]`)
  const lengthOf = (path: string) => expect(field(path).locator('[data-list]').first())

  await hand.open('agents', 'letter-reader')
  const [tools, addTool] = [field('tools'), field('tools').locator('[data-add]')]
  await addTool.press('Enter')
  await expect(field('tools.1').locator('select')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(addTool).toBeFocused()
  await page.keyboard.press('Enter')
  await field('tools.1').locator('select').selectOption('read:get-refund')
  await lengthOf('tools').toHaveAttribute('data-list', '2')
  await expect(page.locator('[data-edit-said]'), 'the change is said about the list, not about the words on its button').toHaveText(/^Changed “[^“”]+” of “[^“”]+”\.$/)
  await expect(addTool, 'the next one can be added at once').toBeFocused()
  await tools.locator('[data-entry-take]').last().press('Enter')
  await lengthOf('tools').toHaveAttribute('data-list', '1')
  await expect(addTool).toBeFocused()

  // Words
  await entry('output.properties.reason').locator('[data-open-entry]').press('Enter')
  const words = 'output.properties.reason.enum'
  for (const [index, word] of ['lost', 'stolen'].entries()) {
    await (index === 0 ? field(words).locator('[data-add]').press('Enter') : page.keyboard.press('Enter'))
    await expect(field(`${words}.${4 + index}`).locator('textarea')).toBeFocused()
    await page.keyboard.type(word)
    await page.keyboard.press('Control+Enter')
    await lengthOf(words).toHaveAttribute('data-list', String(5 + index))
    await expect(field(words).locator('[data-add]')).toBeFocused()
  }
  // A field that need not be there: the button that brings it back
  await field('timeout').locator('[data-take]').press('Enter')
  await expect(page.locator('[data-more-field="timeout"]')).toBeFocused()

  // A new name, and on to its value with Tab. Somebody else can have the old name then
  await hand.open('workflows', 'refund')
  const nameIn = (path: string) => field(path).locator('input').first()
  await nameIn('output.refundId').fill('refund')
  await page.keyboard.press('Tab')
  await expect(field('output.refund').locator(':is(input, textarea)').nth(1)).toBeFocused()
  await nameIn('output.refund').fill('number')
  await page.keyboard.press('Enter')
  await expect(nameIn('output.number')).toBeFocused()
  await field('output').locator('[data-new-name]').fill('refundId')
  await page.keyboard.press('Enter')
  await expect(field('output').locator('[data-named]')).toHaveAttribute('data-named', '2')
  await expect(nameIn('output.refundId')).toHaveValue('refundId')
  await expect(nameIn('output.number')).toHaveValue('number')
  await field('output.refundId').locator('[data-entry-take]').press('Enter')
  await expect(field('output').locator('[data-new-name]')).toBeFocused()

  // The focus goes with an entry that is moved
  await entry('triggers.1').locator('[data-entry-up]').press('Enter')
  await expect(entry('triggers.0')).toContainText('from-mailbox')
  await expect(entry('triggers.0').locator('[data-entry-down]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(entry('triggers.1')).toContainText('from-mailbox')
  await expect(entry('triggers.1').locator('[data-entry-up]')).toBeFocused()

  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  const made = await newest(page, org, project)
  expect(says(made, 'agents/letter-reader.yaml')).toMatchObject({ tools: ['read:get-invoice'], output: { properties: { reason: { enum: ['broken', 'late', 'wrong-item', 'other', 'lost', 'stolen'] } } } })
  expect(says(made, 'agents/letter-reader.yaml')).not.toHaveProperty('timeout')
  expect(Object.keys(says(made, 'workflows/refund.yaml').output as object)).toEqual(['number'])
})

// --- Every field of the format ----------------------------------------------------------------------------------------------------------

/**
 * The example, without the values that nobody can choose: names of things that it does not have, a flow that starts itself, and an empty list and an
 * empty group.
 */
const everything = packageOf(example('everything').map(({ path, content }) => ({
  path, content: content.replace('object: person,', 'object: order,').replace('kind: workflow, workflow: everything,', 'kind: workflow, workflow: about-a-person,')
    // a step offers the connections that the workflow it starts works with
    .replace('  - { id: over, title: Over, kind: end, result: closed, message: Your order is closed. }', (over) => `  - { id: look, title: Look, kind: read, read: one-order, with: { orderId: a } }\n${over}`)
    .replace('field: type, equals: 1 ', 'field: open, equals: true ').replace(', customer.country]', ']').replace(' after: [],', '').replace(', output: { type: object, properties: {} } }', ' }'),
})))
const parcels = packageOf(example('parcels'))
const entriesOf = (part: 'connections' | 'models') => Object.keys((says(everything, filePath(part)) as Record<string, object>)[part]!)
type Thing = [whole: PackageFiles, part: PartName, id: string]
/** They have no form: policies and code are written in the code, facts beside the words of their document, and a template is a Word file. */
const WITHOUT_A_FORM: readonly PartName[] = ['policies', 'facts', 'python', 'javascript', 'templates']
const ALL_THINGS = [...everything.keys()].flatMap((path): Thing[] => {
  const { part, id = '' } = partOfPath(path)!
  return WITHOUT_A_FORM.includes(part) ? [] : part === 'connections' || part === 'models' ? entriesOf(part).map((one) => [everything, part, one]) : [[everything, part, id]]
})
const OTHER_AGENT: Thing[] = [[parcels, 'connections', 'freight'], [parcels, 'reads', 'ask-freight'], [parcels, 'reads', 'get-shipment'], [parcels, 'actions', 'move-delivery']]
const SOME = ['workflows/everything', 'agents/helper', 'reads/by-query', 'rules/may-close', 'tests/one-action', 'skills/tidy-desk']

for (const [whole, part, id] of [...ALL_THINGS.filter(([, ...thing]) => process.env.NEXGILE_E2E_ALL_FIELDS === '1' || SOME.includes(thing.join('/'))), ...OTHER_AGENT]) {
  test(`every field of ${part}${id && `/${id}`} can be filled in @slow`, async ({ page, org }) => {
    // The workflow has each kind of step
    test.setTimeout(part === 'workflows' ? 600_000 : 300_000)
    await page.setViewportSize({ width: 1440, height: 1000 })
    page.setDefaultTimeout(10_000)
    const file = filePath(part, id)
    const isEntry = part === 'connections' || part === 'models'
    // Some fields, and some kinds as a whole, belong to parts that an organisation has only with a switch. The others are made with every switch off
    const switches = new Set(newPartsIn(whole).filter((one) => one.file === file && (!isEntry || one.path[1] === id)).flatMap(({ groups }) => groups))
    test.skip(switches.size > 0 && !!STAGING_DIR(), 'it changes a switch, which the staging run may not')
    for (const group of switches) await setGaps(page.request, org, group, true)
    const without = isEntry ? edit(whole, { do: 'setField', file, path: [part, id] }) : null
    if (without && !without.ok) throw new Error(without.problem.message)
    const files = without?.files ?? new Map([...whole].filter(([path]) => path !== file))
    const project = await makeProject(page.request, org, 'Everything', [...files].map(([path, bytes]) => ({ path, content: new TextDecoder().decode(bytes) })))
    await page.goto(projectPath(org, project))
    const hand = new ByHand(page, whole)
    // The result of a workflow names its steps
    await hand.make(part, id, { without: part === 'workflows' ? ['output'] : [] })
    if (part === 'workflows') {
      await hand.steps(id)
      await hand.open('workflows', id)
      await hand.fillThing('workflows', id, { only: ['output'] })
    }
    await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
    const made = says(await newest(page, org, project), file)
    // The page asks for a title of each new entry, and the example has none for some
    if (isEntry) for (const one of Object.values(made[part] as Record<string, Record<string, unknown>>)) delete one[part === 'models' ? 'description' : 'title']
    const wanted = structuredClone(says(whole, file))
    if (isEntry) for (const one of Object.values(wanted[part] as Record<string, Record<string, unknown>>)) delete one[part === 'models' ? 'description' : 'title']
    expect(made).toEqual(wanted)
  })
}
