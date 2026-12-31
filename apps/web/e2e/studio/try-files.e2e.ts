/**
 * Files in "Try it" and in a test (FIL-1), behind `studio.gaps.fil`, with a made-up Runtime that fetches them as the real one does. The real
 * Runtime with files is in apps/agent-runtime/src/__tests__/tries-with-files.integration.ts.
 *
 * - From the form to a test: one from the computer, one of the project and one that somebody writes; a wrong kind; the names in the try; again
 *   with the same files; "make a test" with one that is made up, and without one that is not.
 * - A question and an event that take a file. A file that is gone, and one that somebody deletes.
 * - An area that takes no files, and the switch that is off: as it was. A viewer.
 * - The form of a test. The keyboard, a phone (320 px), axe in both themes.
 */
import type { Browser, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath, workflow, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { INVOICE, REAL_AREA, stepOf, triesPath, tryArea, TryRuntime, value } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'fil', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'fil', false)
  await leaveStudio(page, org)
})

const FILE = 'type: string, format: file'
/** The refund example, whose agent reads a file and looks at photos, and a test that has a made-up letter. */
function withFiles(): TextFile[] {
  const letter = `letter: { ${FILE}, title: The letter, types: [application/pdf, text/plain], max_bytes: 1048576 }`
  return [
    ...example('refund').filter(({ path }) => !path.startsWith('tests/')).map((file) => ({ ...file, content: file.content.replace('letter: { type: string, maxLength: 20000 }', file.path.startsWith('agents/') ? `${letter}\n    photos: { type: array, title: Photos, maxItems: 2, items: { ${FILE}, types: [image/*] } }` : letter) })),
    { path: 'tests/a-letter.yaml', content: 'id: a-letter\ntitle: A letter by post\nagent: letter-reader\ninput: { invoiceId: INV-7, letter: { name: post.pdf, text: "The lamp arrived broken. مرحبا" } }\nexpect: { state: done }\n' },
    workflow('proof', 'Ask for a proof', {
      time_zone: 'Europe/Berlin', case: { key: '${input.invoiceId}', keep: '30d' }, triggers: [],
      input: { type: 'object', properties: { invoiceId: { type: 'string', maxLength: 40 } }, required: ['invoiceId'] },
      steps: [
        { id: 'news', title: 'Wait for the letter', kind: 'wait', event: 'letter-came', key: '${input.invoiceId}', output: { type: 'object', properties: { letter: { type: 'string', format: 'file', title: 'The letter', types: ['application/pdf'] } }, required: ['letter'] }, deadline: '2d' },
        { id: 'ask', title: 'Ask for the proof', kind: 'ask', to: 'role:finance-lead', question: 'Is it paid?', form: [{ id: 'proof', label: 'The proof', kind: 'file', required: true, types: ['application/pdf'] }], deadline: '48h', stand_in: 'role:finance-head' },
      ],
      deadline: '10d',
    }),
  ]
}
const FILES_AREA = [REAL_AREA, tryArea({ files: true })]
const LETTER = { name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from('The lamp arrived broken. I want my money back. مرحبا 👋') }
const filesField = (page: Page | Locator, id: string) => page.locator(`[data-files-field="${id}"]`)
const given = (field: Locator) => field.locator('[data-given]').evaluateAll((all) => all.map((one) => `${one.getAttribute('data-given-kind')} ${one.querySelector('span')!.textContent}`))
const startButton = (page: Page) => page.locator('[data-start-try]')
const result = (output: object) => ({ result: { state: 'done', output: value(output), problem: null, costUsd: '0.0052', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:09.000Z' } })
const READ = { key: 'letter-reader', kind: 'agent', state: 'done', endedAt: '2026-12-25T10:00:02.500Z' } as const
const chooseAgent = async (page: Page) => {
  await page.locator('[data-try-what]').selectOption({ label: 'Reads the letter of the customer' })
  await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
}
async function shot(page: Page, name: string): Promise<void> {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: before.width, height: 2_000 })
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  await page.setViewportSize(before)
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function asPerson(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email, path)
    await use(theirs)
  } finally {
    await context.close()
  }
}
const filesOf = async (page: Page, org: StudioOrg, project: { id: string }) => (await platformClient(page.request).call('studio.tryFiles.list', { params: { orgId: org.id, projectId: project.id } })).files

test('a try that begins with files, again with the same ones, and a test case that has what is made up', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', withFiles())
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: FILES_AREA })
  await page.goto(triesPath(org, project))
  await chooseAgent(page)
  const [letter, photos] = [filesField(page, 'letter'), filesField(page, 'photos')]
  await expect(letter).toContainText('A PDF or a text file, up to 1.0 MB.')
  await expect(photos).toContainText('At most 2 files.')

  // Nothing given: the field has the focus, and says so
  await startButton(page).click()
  await expect(letter.locator('[data-from-project]')).toBeFocused()
  await expect(page.locator('fieldset[data-input-field="letter"]')).toContainText(en('studio.try.input.missing'))
  await expectAccessible(page)

  // One from the computer that does not fit, and one that does
  await letter.locator('[data-pick-file]').setInputFiles({ name: 'letter.zip', mimeType: 'application/zip', buffer: Buffer.from('PK') })
  await expect(letter.locator('[data-file-note]')).toHaveText('letter.zip does not fit. This field takes a PDF or a text file.')
  await letter.locator('[data-pick-file]').setInputFiles({ ...LETTER, name: 'large.txt', buffer: Buffer.alloc(1024 * 1024 + 1, 'a') })
  await expect(letter.locator('[data-file-note]')).toContainText('large.txt has 1.0 MB. This field takes at most 1.0 MB.')
  expect(await filesOf(page, org, project)).toEqual([])
  await letter.locator('[data-pick-file]').setInputFiles(LETTER)
  await expect.poll(() => given(letter)).toEqual(['kept letter.txt'])
  await expect(letter.locator('[data-file-note]')).toBeEmpty()
  // it is one field for one file
  await expect(letter.locator('[data-give]')).toHaveCount(0)

  // Two photos: one is written by hand with the keyboard, one is the first with another name
  await photos.locator('[data-write-file]').press('Enter')
  await expect(photos.getByLabel(en('studio.files.text'))).toBeFocused()
  await photos.getByLabel(en('studio.files.name')).fill('damage.jpg')
  await photos.getByLabel(en('studio.files.name')).press('Enter')
  await photos.locator('[data-change-file]').click()
  await expect(photos.locator('[data-no-text]')).toHaveText(en('studio.files.noText'))
  await photos.locator('[data-write-file]').click()
  await expect.poll(() => given(photos)).toEqual(['made-up damage.jpg', 'made-up photos.jpg'])
  // a change of the second one leaves the first as it is
  await photos.getByLabel(en('studio.files.name')).fill('crack.jpg')
  await photos.getByLabel(en('studio.files.name')).press('Enter')
  await expect.poll(() => given(photos)).toEqual(['made-up damage.jpg', 'made-up crack.jpg'])
  await photos.getByRole('button', { name: 'Take out crack.jpg' }).click()
  await expect(photos.locator('[data-write-file]')).toBeFocused()

  await expectAccessible(page)
  await shot(page, 'form-with-files')
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'the files of a form at 320 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'form-with-files-320')
  await page.setViewportSize({ width: 1280, height: 800 })

  // What was chosen stays over a reload
  await page.reload()
  await expect.poll(() => given(letter)).toEqual(['kept letter.txt'])
  await startButton(page).click()
  const [order] = await runtime.take()
  const [kept] = await filesOf(page, org, project)
  expect(order).toMatchObject({ start: { agent: 'letter-reader' }, input: { invoiceId: 'INV-7', photos: [] }, files: [{ path: ['letter'], name: 'letter.txt', kept: { id: kept!.id, bytes: LETTER.buffer.length } }, { path: ['photos', 0], name: 'damage.jpg' }] })
  const fetched = await runtime.file(order!.id, kept!.id)
  expect([fetched.status, Buffer.from(fetched.bytes).equals(LETTER.buffer)]).toEqual([200, true])

  // The try shows them by their names
  await runtime.tell(order!.id, { steps: [{ ...READ, files: { fil_1: 'letter.txt', fil_2: 'damage.jpg' }, input: value({ invoiceId: 'INV-7', letter: 'fil_1', photos: ['fil_2'] }), output: value({ amount: '1200.00', reason: 'broken' }) }] })
  await expect(page.locator('main')).toContainText('letter.txt')
  await stepOf(page, 'letter-reader').getByRole('button').first().click()
  await expect(stepOf(page, 'letter-reader')).toContainText('damage.jpg')
  await expect(page.locator('body')).not.toContainText('fil_1')
  await runtime.end(order!.id, result({ amount: '1200.00', reason: 'broken' }))
  await shot(page, 'try-with-files')

  // Again: the same files are there
  await page.locator('[data-try-again]').click()
  await expect.poll(() => given(letter)).toEqual(['kept letter.txt'])
  await expect.poll(() => given(photos)).toEqual(['made-up damage.jpg'])
  await page.goBack()

  // A test case: what was handed in goes in only when somebody says that it is made up
  await page.locator('[data-make-test]').click()
  const dialog = page.locator('[data-settings-dialog="studio-try-test"]')
  await expect(dialog.locator('pre')).toContainText('name: damage.jpg')
  await expect(dialog.locator('pre')).not.toContainText('letter.txt')
  await expect(dialog.locator('[data-take-file]')).toContainText('The test gets no letter.txt.')
  await dialog.getByRole('checkbox', { name: 'Take letter.txt into the test: it is made up' }).check()
  await expect(dialog.locator('pre')).toContainText('I want my money back. مرحبا 👋')
  await expectAccessible(page)
  await shot(page, 'make-a-test')
  await dialog.getByLabel(en('studio.try.test.name')).fill('A letter from the computer')
  await dialog.locator('[data-save-test]').click()
  await expect(page).toHaveURL(/\/code\?file=tests%2Fa-letter-from-the-computer\.yaml$/)
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-code-findings', '0 0')
})

test('files that a step and an agent wrote: how many, their names, and the way to each in the Console, or where to look for them', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Turnover for the books', withFiles())
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: FILES_AREA })
  const { tries } = await platformClient(page.request).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'agent', id: 'letter-reader' }, models: [null], input: { invoiceId: 'INV-7', photos: [] } } })
  const { id } = tries[0]!
  await runtime.take()
  await page.goto(triesPath(org, project, { open: id }))
  const run = '01a2cdf0-9dfa-71e7-8045-d3ceaf8263ac'
  const written = [{ run, file: '01a2cdf0-aaaa-71e7-8045-d3ceaf8263ac', name: 'turnover-2026-12.json' }, { run, file: '01a2cdf0-bbbb-71e7-8045-d3ceaf8263ac', name: 'Umsätze أهلا <i>2026</i>.html' }]
  await runtime.tell(id, { steps: [{ ...READ, written, output: value({ amount: '1200.00', reason: 'broken' }) } as never] })
  const step = stepOf(page, 'letter-reader')
  await expect(step.locator('[data-step-files]')).toHaveText('2 files')
  await step.getByRole('button').first().press('Enter')
  const files = step.locator('[data-step-written]')
  // its Runtime has not told where its Console is
  await expect(files).toContainText('Look at them in the Console of the Runtime, under Files.')
  await expect(files.getByRole('listitem')).toHaveText(written.map(({ name }) => name))
  await expect(files.getByRole('link')).toHaveCount(0)

  expect((await runtime.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [], console: 'https://agents.berlin.example.com' }))).status).toBeLessThan(300)
  await runtime.end(id, result({ amount: '1200.00', reason: 'broken' }))
  await page.reload()
  await step.getByRole('button').first().press('Enter')
  await expect(files.getByRole('link')).toHaveCount(2)
  expect(await files.getByRole('link').evaluateAll((all) => all.map((one) => one.getAttribute('href')))).toEqual(written.map(({ file }) => `https://agents.berlin.example.com/areas/try-out/runs/${run}/files/${file}`))
  await expectAccessible(page)
  await shot(page, 'written-files')
  await page.setViewportSize({ width: 390, height: 800 })
  await expectNoSidewaysScroll(page, 'the files that a step wrote at 390 px')
  await shot(page, 'written-files-390')
})

test('an event and a question that take a file: one of the project, one that somebody writes, and what the Runtime says about it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Ask for a proof', withFiles())
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: FILES_AREA })
  const { tries } = await platformClient(page.request).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'proof' }, models: [null], input: { invoiceId: 'INV-7' } } })
  const { id } = tries[0]!
  await runtime.take()
  await page.goto(triesPath(org, project, { open: id }))
  const waits = { key: 'news', kind: 'wait', state: 'waiting', waits: { for: 'event', event: 'letter-came', brings: { type: 'object', properties: { letter: { type: 'string', format: 'file', title: 'The letter', types: ['application/pdf'] } }, required: ['letter'] } } } as const
  await runtime.tell(id, { steps: [waits as never] })
  const wait = stepOf(page, 'news')
  await filesField(wait, 'letter').locator('[data-from-project]').selectOption({ label: 'post.pdf (A letter by post)' })
  await wait.locator('[data-go-on]').click()
  const DONE = { state: 'done', endedAt: '2026-12-25T10:00:04.000Z' } as const
  const ask = { id: 'ask-7', role: 'finance-lead', title: 'Ask for the proof', until: '2027-01-03T08:00:00.000Z', state: 'open', about: { kind: 'question', text: 'Is it paid?', form: { type: 'object', properties: { proof: { type: 'string', format: 'file', title: 'The proof', types: ['application/pdf'] } }, required: ['proof'] }, details: {} } } as const
  expect(await runtime.hear(id, 1, { steps: [{ ...waits, ...DONE, waits: null, files: { fil_1: 'post.pdf' }, output: value({ letter: 'fil_1' }) } as never, { key: 'ask', kind: 'ask', state: 'waiting', asks: [ask] } as never] }))
    .toEqual({ do: 'go_on', step: 'news', brings: {}, files: [{ path: ['letter'], name: 'post.pdf', text: 'The lamp arrived broken. مرحبا' }] })
  await expect(wait).toContainText('post.pdf')

  const question = page.locator('[data-try-ask="ask-7"]')
  const proof = filesField(question, 'proof')
  await proof.locator('[data-write-file]').click()
  await proof.getByLabel(en('studio.files.text')).fill('Paid on the 3rd.')
  await proof.getByLabel(en('studio.files.text')).blur()
  await expect.poll(() => given(proof)).toEqual(['made-up proof.pdf'])
  await expectAccessible(page)
  await shot(page, 'question-with-a-file')
  // written, and not sent: it is there again
  await page.reload()
  await expect.poll(() => given(proof)).toEqual(['made-up proof.pdf'])
  await question.locator('[data-send-answer]').click()
  expect(await runtime.hear(id, 2, { problem: 'The file "proof.pdf" has a virus.' })).toEqual({ do: 'answer', ask: 'ask-7', answer: {}, files: [{ path: ['proof'], name: 'proof.pdf', text: 'Paid on the 3rd.' }] })
  await expect(question).toContainText('The file "proof.pdf" has a virus.')
  await expect(question.locator('[data-send-answer]')).toBeEnabled()
})

test('a file that somebody deletes is gone from the next try, and the page says so', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withFiles())
  await TryRuntime.connect(page.request, org, 'Berlin', { areas: FILES_AREA })
  await page.goto(triesPath(org, project))
  await chooseAgent(page)
  const letter = filesField(page, 'letter')
  await letter.locator('[data-pick-file]').setInputFiles(LETTER)
  await expect.poll(() => given(letter)).toEqual(['kept letter.txt'])
  const handedIn = page.locator('[data-handed-in]')
  await handedIn.locator('summary').click()
  await expect(handedIn.locator('[data-kept-file]')).toContainText('letter.txt')
  await expectAccessible(page)
  await handedIn.getByRole('button', { name: 'Delete letter.txt' }).click()
  await page.locator('[data-settings-dialog="studio-delete-try-file"], [role="dialog"]').getByRole('button', { name: en('studio.files.kept.delete'), exact: true }).click()
  await expect(handedIn).toHaveCount(0)
  expect(await filesOf(page, org, project)).toEqual([])
  await expect(letter.locator('[data-file-problem="gone"]')).toContainText('letter.txt is not here any more.')
  await startButton(page).click()
  await expect(page.locator('[data-try-state]')).toHaveCount(0)
  await letter.getByRole('button', { name: 'Take out letter.txt' }).click()
  await letter.locator('[data-from-project]').selectOption({ label: 'post.pdf (A letter by post)' })
  await startButton(page).click()
  await expect(page.locator('[data-try-state="waiting"]')).toBeVisible()
})

test('an area that takes no files gets the text, and with the switch off nothing has changed', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withFiles())
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await chooseAgent(page)
  const letter = page.locator('textarea[data-input-field="letter"]')
  await expect(letter).toHaveAccessibleDescription(en('studio.files.notInArea'))
  await expect(page.locator('[data-files-field], [data-handed-in]')).toHaveCount(0)
  await letter.fill('The lamp arrived broken.')
  await startButton(page).click()
  const [order] = await runtime.take()
  expect(order).toMatchObject({ input: { invoiceId: 'INV-7', letter: 'The lamp arrived broken.' } })
  expect(order).not.toHaveProperty('files')

  await setGaps(page.request, org, 'fil', false)
  const asked: string[] = []
  page.on('request', (request) => { if (/\/api\/.*\/try-files/.test(request.url())) asked.push(request.url()) })
  await page.goto(triesPath(org, project))
  await chooseAgent(page)
  await expect(letter).toHaveAccessibleDescription(en('studio.try.input.noFile'))
  await page.goto(projectPath(org, project, { thing: 'tests/a-letter' }))
  await expect(page.locator('[data-files-field]')).toHaveCount(0)
  expect(asked).toEqual([])
})

test('a viewer sees the names of the files and changes none', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withFiles())
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: FILES_AREA })
  const { tries } = await platformClient(page.request).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'agent', id: 'letter-reader' }, models: [null], input: { invoiceId: 'INV-7' }, files: [{ path: ['letter'], name: 'post.pdf', text: 'Broken.' }] } })
  const { id } = tries[0]!
  await runtime.take()
  await runtime.tell(id, { steps: [{ ...READ, key: 'letter-reader' }, INVOICE] })
  await addMember(org, 'viewer@acme.test', 'viewer')
  await asPerson(browser, 'viewer@acme.test', triesPath(org, project, { open: id }), async (theirs) => {
    await expect(theirs.locator('body')).toContainText('post.pdf')
    await expect(theirs.locator('[data-files-field], [data-start-try]')).toHaveCount(0)
  })
})

test('the form of a test has a field for its file, and what is written there stands in the file of the test', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withFiles())
  await page.goto(projectPath(org, project, { thing: 'tests/a-letter' }))
  const letter = filesField(page, 'letter')
  await expect.poll(() => given(letter)).toEqual(['made-up post.pdf'])
  // a package holds no file from a computer
  await expect(letter.locator('[data-send-file]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'test-with-a-file')
  await letter.locator('[data-change-file]').click()
  await letter.getByLabel(en('studio.files.text')).fill('A new letter.')
  await letter.getByLabel(en('studio.files.text')).blur()
  const photos = filesField(page, 'photos')
  await photos.locator('[data-write-file]').click()
  await expect.poll(() => given(photos)).toEqual(['made-up photos.jpg'])
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  const content = async () => {
    const [client, params] = [platformClient(page.request), { orgId: org.id, projectId: project.id }]
    const { version } = await client.call('studio.projects.get', { params })
    return (await client.call('studio.versions.package', { params: { ...params, version } })).files.find(({ path }) => path === 'tests/a-letter.yaml')?.content
  }
  await expect.poll(content).toMatch(/letter: \{ name: post\.pdf, text: "A new letter\." \}, photos: \[\{ name: photos\.jpg \}\]/)
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'the file of a test at 320 px')
})
