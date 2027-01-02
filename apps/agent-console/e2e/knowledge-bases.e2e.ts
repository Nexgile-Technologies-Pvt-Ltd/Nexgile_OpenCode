/**
 * The knowledge bases of an area (KBS-3, #1996): the list of them, one of them in its parts, what each role sees and may do, and one document as it is now and as an
 * old run read it (KBS-2, #1995). How documents come into one is in `knowledge-base-files.e2e.ts`, how one searches in `knowledge-base-settings.e2e.ts`, and what
 * happens when the answer to a button goes wrong in `buttons.e2e.ts`.
 */
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, type GivenBase, handIn, madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { opensTwentyTimes } from './support/opens-in.ts'
import { settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

const AREA = BASE_AREA
const main = (page: Page) => page.getByRole('main')
const NAME = 'rules/late orders & more'
const text = (percent: number) => `# Late delivery\n\nAn order that comes more than ten days late is refunded with ${percent} percent of its price.`

/** A base of its own for the test: version 1 says 20 percent, version 2 says 30. */
async function baseOf(bench: Bench, needsApproval = false): Promise<{ id: string; address(version: number | null): string }> {
  const id = `rules-${Math.random().toString(36).slice(2, 8).replace(/^\d/, 'r')}`.replace(/-(\d)/g, '-r$1')
  const put = (percent: number) => [{ key: NAME, title: 'Rules for <b>refunds</b> 🧾', text: text(percent), changedOn: '2027-01-04T08:00:00Z' }]
  await bench.tell('base', { area: AREA, id, needsApproval, searchers: ['support'], changes: [put(20), put(30)] })
  return { id, address: (version) => `${bench.address}/areas/${AREA}/knowledge-bases/${id}/document?${new URLSearchParams({ name: NAME, ...(version === null ? {} : { version: String(version) }) })}` }
}

test('the record of an old run opens the document as the agent read it, and from there it goes to what it says now', async ({ page, context, bench }) => {
  const base = await baseOf(bench)
  const document = { page: 'x', title: 'Rules for <b>refunds</b> 🧾', address: base.address(1), version: '1', changedAt: '2027-01-04T08:00:00Z', why: null, approval: null }
  const { id } = await bench.tell('run', {
    area: AREA,
    events: [
      { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: {} },
      { type: 'step.started', v: 1, step: 'look', kind: 'read' },
      { type: 'action.asked', v: 1, requestKey: 'look', step: 'look', tool: { kind: 'read', id: 'find-rule' }, agentId: null, forPerson: null, input: { question: 'late' }, undoes: null },
      { type: 'action.done', v: 3, requestKey: 'look', receipt: 'look', output: [], allowedBy: [], saw: null, notes: [], documents: [document, { ...document, title: 'Elsewhere', address: 'https://example.com/areas/x' }] },
      { type: 'step.finished', v: 1, step: 'look', result: 'done', output: null, problem: null, observationIds: [] },
      { type: 'run.finished', v: 1, result: 'done', output: {}, problem: null, costUsd: '0.00' },
    ],
  })
  await bench.signInAs(context, 'Audrey Auditor', { [AREA]: ['auditor', 'support'] })
  await page.goto(`${bench.address}/areas/${AREA}/runs/${id}`)
  await page.getByRole('link', { name: '“Rules for <b>refunds</b> 🧾” as it was then' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Rules for <b>refunds</b> 🧾' })).toBeFocused()
  await expect(main(page)).toContainText('This is what version 1 said. Version 2 answers now.')
  await expect(main(page)).toContainText('refunded with 20 percent')
  await expect(main(page)).toContainText(`Version 1 of the knowledge base “${base.id}” · changed on 4 Jan 2027`)
  // a document of another place has no page of ours, so nothing leads there
  await expect(page.getByRole('link', { name: /Elsewhere/ })).toHaveCount(0)

  await page.getByRole('link', { name: 'See what it says now' }).click()
  await expect(main(page)).toContainText('refunded with 30 percent')
  await expect(main(page)).not.toContainText('Version 2 answers now')
  await page.goBack()
  await expect(main(page)).toContainText('refunded with 20 percent')
})

test('one document looks right in German, in the dark and on a phone, and its file can be saved', async ({ page, context, bench }) => {
  const base = await baseOf(bench)
  await bench.signInAs(context, 'Mia Member', { [AREA]: ['support'] })
  await page.goto(base.address(1))
  await expect(main(page)).toContainText('20 percent')
  const saved = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Save the file' }).click()
  expect((await saved).suggestedFilename()).toMatch(/\.md$/)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(main(page)).toContainText('So stand es in Version 1. Jetzt antwortet Version 2.')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
})

test('what waits for its owner says so, and what is not there says nothing else than what somebody may not read', async ({ page, context, bench, browser }) => {
  const base = await baseOf(bench, true)
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'support'] })
  await page.goto(base.address(2))
  await expect(main(page)).toContainText('This is version 2. No agent finds it before its owner has approved it.')
  await expect(page.getByRole('link', { name: 'See what it says now' })).toHaveCount(0)
  const words = 'This document is not here, or you may not read it.'
  await page.goto(base.address(9))
  await expect(main(page)).toContainText(words)
  await page.goto(base.address(2).replace('rules%2F', 'other%2F'))
  await expect(main(page)).toContainText(words)
  // one who only searches does not see what waits, and one who has nothing to do with the base sees nothing of it
  const other = await browser.newContext()
  const theirs = await other.newPage()
  for (const role of ['support', 'approver']) {
    await bench.signInAs(other, 'Otto Other', { [AREA]: [role] })
    await theirs.goto(base.address(2))
    await expect(main(theirs)).toContainText(words)
  }
  // nothing in this area is for them, so nothing leads there, and whoever has the address hears no more than that there is no such base
  await expect(theirs.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Knowledge bases' })).toHaveCount(0)
  await theirs.goto(`${bench.address}/areas/${AREA}/knowledge-bases/${base.id}`)
  await expect(theirs.getByRole('heading', { level: 1 })).toHaveText('There is no such knowledge base')
  await other.close()
})

test('where the part is off, there is no such page', async ({ page, context, bench }) => {
  await bench.asWritten('meadow')
  await bench.signInAs(context, 'Ada Admin', { meadow: ['administrator'] })
  await page.goto(`${bench.address}/areas/meadow/knowledge-bases/rules/document?name=x`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is no such page')
})

const dialog = (page: Page): Locator => page.getByRole('dialog')
const navigation = (page: Page): Locator => page.getByRole('navigation', { name: 'Pages' })
const ofBase = (bench: Bench, id: string, path = '', area: string = AREA): string => `${bench.address}/areas/${area}/knowledge-bases/${id}${path}`

/** Asks the Runtime as somebody with this role, without a page. */
async function asRole(bench: Bench, browser: Browser, role: string) {
  const context = await browser.newContext()
  await bench.signInAs(context, 'Leo Librarian', { [AREA]: [role] })
  const send = async (method: string, path: string, data?: object): Promise<number> => (await context.request.fetch(`${bench.address}/api/v1/areas/${AREA}/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })).status()
  return { send, [Symbol.asyncDispose]: () => context.close() }
}

/** Owned by librarians, with an approved version and one that waits. */
async function approvedBase(bench: Bench, browser: Browser, more: GivenBase = {}): Promise<string> {
  const id = await madeBase(bench, { owner: 'librarian', editors: ['desk'], needsApproval: true, changes: [[rule('late'), rule('lost')]], ...more })
  await using librarian = await asRole(bench, browser, 'librarian')
  expect(await librarian.send('POST', `knowledge-bases/${id}/approve`, { version: 1 })).toBeLessThan(300)
  return id
}

/** What a page offers, and the request behind it. `isThere`: how one sees that it is offered. */
const button = (name: string | RegExp) => (page: Page): Promise<number> => main(page).getByRole('button', { name, exact: true }).count()
const WAYS: Record<string, { path: string; isThere(page: Page): Promise<number>; request: [method: string, path: string, data?: object] }> = {
  'make one': { path: '', isThere: button(/New knowledge base$/), request: ['POST', 'knowledge-bases', { id: 'x', title: 'X', about: '', owner: 'librarian', editors: [], searchers: [], agents: ['*'], needsApproval: false, forTests: false, keepDays: 30 }] },
  'add documents': { path: '/ID', isThere: button('Add files'), request: ['POST', 'knowledge-bases/ID/changes', { remove: ['late'], seen: 1 }] },
  'choose documents': { path: '/ID', isThere: (page) => main(page).getByRole('checkbox', { name: 'Choose Rule for late' }).count(), request: ['POST', 'knowledge-bases/ID/changes', { remove: ['late'], seen: 1 }] },
  approve: { path: '/ID', isThere: button('Approve'), request: ['POST', 'knowledge-bases/ID/approve', { version: 3 }] },
  refuse: { path: '/ID', isThere: button('Refuse'), request: ['POST', 'knowledge-bases/ID/refuse', { note: 'No.' }] },
  'change how it searches': { path: '/ID/how', isThere: (page) => main(page).getByLabel('Parts for the agent').count(), request: ['PATCH', 'knowledge-bases/ID/settings', { limit: 9, seen: 'something else' }] },
  'change it': { path: '/ID/who', isThere: button('Change'), request: ['PATCH', 'knowledge-bases/ID', { about: 'Something else' }] },
  'go back': { path: '/ID/versions', isThere: button('Go back to it'), request: ['POST', 'knowledge-bases/ID/back', { version: 1 }] },
  'withdraw the approval': { path: '/ID/versions', isThere: button('Withdraw the approval'), request: ['POST', 'knowledge-bases/ID/withdraw', { note: 'No.' }] },
  'read a document': { path: '/ID/document?name=late', isThere: (page) => main(page).getByText('An order that comes late').count(), request: ['GET', 'knowledge-bases/ID/document/file?name=late'] },
  'say what is known about a document': { path: '/ID/document?name=late&version=3', isThere: button('Title and fields'), request: ['POST', 'knowledge-bases/ID/changes', { put: [{ name: 'late', title: 'X' }], seen: 1 }] },
  'say who reads a document': { path: '/ID/document?name=late&version=3', isThere: button('Who may read it'), request: ['PUT', 'knowledge-bases/ID/document/readers?name=late', { readers: null }] },
  'delete a document for ever': { path: '/ID/document?name=late&version=3', isThere: button('Delete for ever'), request: ['DELETE', 'knowledge-bases/ID/document?name=late'] },
  // the last one, because nothing is left after it
  'delete it': { path: '/ID/who', isThere: button('Delete'), request: ['DELETE', 'knowledge-bases/ID'] },
}
/** Who may what, by its name in `WAYS`. Whoever is not here sees that the base is there, and no more. */
const CHANGES = ['add documents', 'choose documents', 'change how it searches', 'go back', 'say what is known about a document', 'say who reads a document']
const RIGHTS: Record<string, { sees: boolean; may: string[] }> = {
  administrator: { sees: true, may: ['make one', ...CHANGES, 'change it', 'withdraw the approval', 'delete a document for ever', 'delete it'] },
  librarian: { sees: true, may: [...CHANGES, 'approve', 'refuse', 'change it', 'withdraw the approval', 'read a document', 'delete a document for ever', 'delete it'] },
  desk: { sees: true, may: [...CHANGES, 'read a document'] },
  support: { sees: true, may: ['read a document'] },
  builder: { sees: true, may: ['make one'] },
  operator: { sees: true, may: [] },
  auditor: { sees: true, may: [] },
  approver: { sees: false, may: [] },
  cook: { sees: false, may: [] },
}
for (const [role, { sees, may }] of Object.entries(RIGHTS)) {
  test(`a person with the role ${role} finds on the pages what the Runtime lets them do, and nothing else`, async ({ page, context, bench, browser }) => {
    const id = await approvedBase(bench, browser)
    await using librarian = await asRole(bench, browser, 'librarian')
    // the second version answers, and the third one waits
    const change = async (path: string, seen: number): Promise<void> => expect(await librarian.send('POST', `knowledge-bases/${id}/changes?wait=15`, { put: [{ name: 'late', title: 'Rule for late', address: `https://intranet.acme.test/${path}` }], seen })).toBeLessThan(300)
    await change('one', 1)
    expect(await librarian.send('POST', `knowledge-bases/${id}/approve`, { version: 2 })).toBeLessThan(300)
    await change('two', 2)
    await bench.signInAs(context, 'Rita Role', { [AREA]: [role] })
    await page.goto(`${bench.address}/areas/${AREA}/overview`)
    await expect(navigation(page).getByRole('link', { name: 'Knowledge bases' })).toHaveCount(sees ? 1 : 0)
    const [offered, allowed]: [string[], string[]] = [[], []]
    let last = ''
    for (const [name, { path, isThere }] of Object.entries(WAYS)) {
      const address = `${bench.address}/areas/${AREA}/knowledge-bases${path.replace('ID', id)}`
      if (address !== last) await page.goto(address)
      last = address
      await expect(main(page)).not.toContainText('Loading…')
      // nothing on the page is still on its way
      await page.waitForLoadState('networkidle')
      if ((await isThere(page)) > 0) offered.push(name)
    }
    for (const [name, { request: [method, path, data] }] of Object.entries(WAYS)) {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/${AREA}/${path.replace('ID', id)}`, { method, headers: { origin: new URL(bench.address).origin }, data })
      // everything else says that the request itself is wrong, which nobody hears who may not send it
      if (![403, 404].includes(answer.status())) allowed.push(name)
    }
    expect(offered).toEqual(allowed)
    expect(allowed.toSorted()).toEqual(may.toSorted())
  })
}

test('somebody of another area does not hear whether there is such a base', async ({ page, context, bench }) => {
  const id = await madeBase(bench, { changes: [[rule('late')]] })
  await bench.signInAs(context, 'Grace Globex', { parchment: ['administrator'] })
  for (const one of [id, 'no-such-base']) {
    await page.goto(ofBase(bench, one))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is no such area, or you have no role in it')
  }
  expect((await page.request.get(`${bench.address}/api/v1/areas/${AREA}/knowledge-bases/${id}`)).status()).toBe(404)
  // in their own area there is none yet
  await page.goto(`${bench.address}/areas/parchment/overview`)
  await navigation(page).getByRole('link', { name: 'Knowledge bases' }).click()
  await expect(main(page)).toContainText('There is no knowledge base yet')
  await expectAccessible(page)
})

test('the list of five hundred finds one by its name, its owner and its state, and the address keeps what was asked', async ({ page, context, bench }) => {
  await bench.tell('bases', { area: 'vellum', count: 500 })
  await bench.signInAs(context, 'Ada Admin', { vellum: ['administrator'] })
  await page.goto(`${bench.address}/areas/vellum/knowledge-bases`)
  const rows = main(page).locator('[data-base]')
  await expect(rows.first()).toBeVisible()
  await expect(rows).toHaveCount(50)
  await main(page).getByRole('button', { name: 'Show all 500 knowledge bases' }).click()
  await expect(rows).toHaveCount(500)
  await main(page).getByRole('searchbox', { name: 'Find a knowledge base' }).fill('base 12')
  await expect(rows).toHaveCount(10)
  await main(page).getByRole('combobox', { name: 'Owner' }).selectOption('librarian')
  await expect(rows).toHaveCount(5)
  await expect(page).toHaveURL(/search=base\+12&owner=librarian$/)
  await rows.getByRole('link', { name: 'Knowledge base 126' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Knowledge base 126' })).toBeVisible()
  await page.goBack()
  await expect(rows).toHaveCount(5)
  await main(page).getByRole('combobox', { name: 'State' }).selectOption('waits')
  await expect(main(page)).toContainText('0 knowledge bases fit.')
  await main(page).getByRole('button', { name: 'Show all' }).click()
  await expect(rows.first()).toBeVisible()
  // the link to this page in the navigation shows the whole list again
  await main(page).getByRole('searchbox', { name: 'Find a knowledge base' }).fill('base 12')
  await expect(rows).toHaveCount(10)
  await expect(page).toHaveURL(/search=base\+12$/)
  await navigation(page).getByRole('link', { name: 'Knowledge bases' }).click()
  await expect(rows).toHaveCount(50)
  await expect(main(page).getByRole('searchbox', { name: 'Find a knowledge base' })).toHaveValue('')
  await expect(page).toHaveURL(/\/knowledge-bases$/)
  // nobody makes one more than the area can have
  await main(page).getByRole('button', { name: 'New knowledge base' }).click()
  await dialog(page).getByLabel('Name', { exact: true }).fill('One too many')
  await dialog(page).getByLabel('Owner', { exact: true }).selectOption('administrator')
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  await expect(dialog(page)).toContainText('This area has 500 knowledge bases, and no more fit.')
})

test('a name with a sign that nobody sees: the window says that it does not fit, and what was written stays (#2215)', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases`)
  const field = dialog(page).getByLabel('Name', { exact: true })
  const tries = async (open: string, make: string, title: string, more: string): Promise<void> => {
    await main(page).getByRole('button', { name: open }).click()
    // as it comes with a copy from another program: it turns the direction of what follows
    await field.fill('Hidden\u202e rules')
    await dialog(page).locator('select').first().selectOption('administrator')
    await dialog(page).getByRole('button', { name: make }).click()
    await expect(dialog(page).getByRole('alert').filter({ hasText: title })).toContainText(more)
    await expect(field).toHaveValue('Hidden\u202e rules')
  }
  await tries('New knowledge base', 'Make it', 'What was entered does not fit, so nothing was changed.', 'hold a sign that nobody sees')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await tries('Neue Wissensbasis', 'Anlegen', 'Was eingegeben wurde, passt so nicht. Deshalb wurde nichts geändert.', 'ein Zeichen, das man nicht sieht')
})

test('the roles come late: letters typed until then choose nothing, and without an answer a role can be written', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  let come = (): void => {}
  await page.route(/\/knowledge-base-choices$/, async (route) => {
    await new Promise<void>((done) => (come = done))
    await route.continue()
  })
  const owner = dialog(page).getByLabel('Owner', { exact: true })
  const open = async (): Promise<void> => {
    await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases`)
    await main(page).getByRole('button', { name: 'New knowledge base' }).click()
    await expect(owner.locator('option')).toHaveText(['Loading…'])
  }
  await open()
  await owner.focus()
  // "a" is the first letter of "Another role …" too
  await page.keyboard.type('adm')
  come()
  await expect(owner.locator('option')).toContainText(['Choose a role', 'administrator', 'Another role …'])
  await expect(owner).toHaveValue('')
  await expect(owner).toBeFocused()
  // for a second the browser takes more letters for the end of the same word
  await page.waitForTimeout(1_200)
  await page.keyboard.type('adm')
  await expect(owner).toHaveValue('administrator')

  await page.unroute(/\/knowledge-base-choices$/)
  await page.route(/\/knowledge-base-choices$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r-1"}}' }))
  await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases`)
  await main(page).getByRole('button', { name: 'New knowledge base' }).click()
  await owner.selectOption('Another role …')
  await dialog(page).getByLabel('Name of the role').fill('clerk')
  await expect(dialog(page).getByLabel('Name of the role')).toHaveValue('clerk')
})

test('days are written with the signs of any country, and what is no number of days is said at its field (#2533)', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases`)
  await main(page).getByRole('button', { name: 'New knowledge base' }).click()
  await dialog(page).getByLabel('Name', { exact: true }).fill('Kept for long')
  await dialog(page).getByLabel('Owner', { exact: true }).selectOption('administrator')
  await dialog(page).getByText('More: technical name, who else, which agents').click()
  const days = dialog(page).getByLabel('Days that an old version is kept')
  await days.fill('1.5')
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  await expect(days).toBeFocused()
  await expect(days).toHaveAccessibleDescription(/Write a number of days from 1 to 3,650\./)
  // as the sentence itself writes a thousand
  await days.fill('1,500')
  const sent = page.waitForRequest((request) => request.method() === 'POST' && /\/knowledge-bases$/.test(request.url()))
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  expect((await sent).postDataJSON()).toMatchObject({ title: 'Kept for long', keepDays: 1500 })
  await expect(page.getByRole('heading', { level: 1, name: 'Kept for long' })).toBeVisible()
})

test('an area with sixty packages: somebody finds the one whose agents search in the base by a part of its name, and Enter sends nothing (#2215)', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.route(/\/knowledge-base-choices$/, async (route) => {
    const response = await route.fetch()
    const packages = Array.from({ length: 60 }, (_, at) => ({ name: `desk-${at + 1}`, title: `Desk ${at + 1}${at === 41 ? ' for Größen' : ''}` }))
    return route.fulfill({ response, json: { ...(await response.json()), packages } })
  })
  await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases`)
  await main(page).getByRole('button', { name: 'New knowledge base' }).click()
  await dialog(page).getByLabel('Name', { exact: true }).fill('House rules')
  await dialog(page).getByText('More: technical name, who else, which agents').click()
  await dialog(page).getByRole('radio', { name: 'Only those of these packages' }).check()
  const boxes = dialog(page).getByRole('list', { name: 'Only those of these packages' }).getByRole('checkbox')
  await expect(boxes).toHaveCount(60)
  await boxes.nth(2).check()
  // the workflows that bring documents have a list and a search of their own below it
  const find = dialog(page).getByRole('group', { name: 'Which agents search in it' }).getByRole('searchbox', { name: 'Find something in this list' })
  await find.fill('Grösster')
  await expect(boxes).toHaveCount(0)
  await expect(dialog(page)).toContainText('0 entries of this list fit.')
  // as somebody writes it in capitals, or on a Swiss keyboard
  await find.fill('GRÖSS')
  await expect(boxes).toHaveCount(1)
  await boxes.check()
  await find.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByText('This field is needed')).toHaveCount(0)
  await expectAccessible(page)
  // what was ticked before is ticked still, and nothing else
  await find.fill('')
  await expect(boxes).toHaveCount(60)
  await expect(dialog(page).getByRole('checkbox', { name: /^Desk/, checked: true })).toHaveCount(2)
})

test('the page of a release leads to the form with everything filled in: for a base that is missing, and for people who may not search yet (#2087)', async ({ page, context, bench }) => {
  const id = `asked-${Math.random().toString(36).slice(2, 8)}`.replace(/-(\d)/, '-r$1')
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'support'] })
  // with a list on the page, which writes its filters into the address
  await bench.tell('filledBase', { area: AREA, id: `beside-${id}`, count: 1 })
  await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases?new=${id}&let=support,visitor`)
  const words = id.replace(/-/g, ' ')
  await expect(dialog(page).getByLabel('Name', { exact: true })).toHaveValue(words[0]!.toUpperCase() + words.slice(1))
  await expect(dialog(page)).toContainText(`A release needs a knowledge base with the technical name “${id}”. These people will ask its agents, so they may search in it: support and visitor.`)
  await settled(page)
  await expectAccessible(page)
  // nobody has pressed the button, and whoever closes the form stands at it
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'New knowledge base' })).toBeFocused()
  await main(page).getByLabel('Find a knowledge base').fill('a')
  await expect(page).toHaveURL(new RegExp(`search=a&new=${id}&let=support%2Cvisitor$`))
  await page.reload()
  await settled(page)
  // another name for people changes nothing of the one that the release needs
  await dialog(page).getByLabel('Name', { exact: true }).fill('How things work here')
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  await expect(page).toHaveURL(new RegExp(`/knowledge-bases/${id}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'How things work here' })).toBeVisible()
  await page.goto(ofBase(bench, id, '/who'))
  await expect(main(page).locator('[data-who="searchers"]')).toContainText('visitor')
  // the same address again: the base is there now, so nothing opens by itself
  await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases?new=${id}&let=support`)
  await expect(main(page).getByRole('link', { name: 'How things work here' })).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/knowledge-bases$/)

  // somebody writes to an agent and may not search in its base
  await page.goto(`${ofBase(bench, id, '/who')}?let=employee,visitor`)
  await expect(dialog(page)).toContainText('so they are marked below: employee.')
  await expect(dialog(page).getByRole('group', { name: 'Who else searches and reads in it' }).getByRole('checkbox', { name: /^employee/ })).toBeChecked()
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page).locator('[data-who="searchers"]')).toContainText('employee')
  await page.reload()
  await expect(main(page).locator('[data-who="searchers"]')).toContainText('employee')
  await expect(dialog(page)).toHaveCount(0)
})

test('a base with twelve hundred documents: page by page, a search, and all that fit are taken out at once', async ({ page, context, bench }) => {
  const id = `full-${crypto.randomUUID().slice(0, 8).replace(/^/, 'r')}`
  await bench.tell('filledBase', { area: AREA, id, count: 1_200 })
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.goto(ofBase(bench, id))
  const rows = main(page).locator('[data-document]')
  await expect(main(page)).toContainText('1,200 documents')
  const onPage = await rows.count()
  const chosen = main(page).getByRole('group', { name: 'What is chosen' })
  // what is chosen stays chosen on the next page
  await rows.first().getByRole('checkbox').check()
  await main(page).getByRole('button', { name: 'More documents' }).click()
  await expect(rows.first()).toContainText(`Rule ${onPage + 1}`)
  await rows.first().getByRole('checkbox').check()
  await expect(chosen).toContainText('2 documents are chosen.')
  await page.goBack()
  await expect(rows.first().getByRole('checkbox')).toBeChecked()
  await main(page).getByRole('checkbox', { name: 'Choose all on this page' }).check()
  await expect(chosen).toContainText(`${onPage + 1} documents are chosen.`)
  await chosen.getByRole('button', { name: 'Choose nothing' }).click()
  await expect(chosen).toHaveCount(0)

  await main(page).getByRole('searchbox', { name: 'Title or name' }).fill('Rule 11')
  await main(page).getByRole('button', { name: 'Search', exact: true }).click()
  // 11, 110 to 119, 1100 to 1199
  await expect(main(page)).toContainText('111 documents fit.')
  await main(page).getByRole('checkbox', { name: 'Choose all on this page' }).check()
  await chosen.getByRole('button', { name: 'Choose all 111 that fit' }).click()
  await expect(chosen).toContainText('All 111 documents that fit are chosen.')
  await chosen.getByRole('button', { name: 'Take out' }).click()
  await dialog(page).getByRole('button', { name: 'Take out now' }).click()
  await expect(main(page)).toContainText('0 documents fit.')
  await main(page).getByRole('link', { name: 'Show all' }).click()
  await expect(main(page)).toContainText('1,089 documents')
})

for (const count of [1_000, 100_000]) {
  test(`a base with ${count.toLocaleString('en-US')} documents stands there within a second, and is searched, filtered and emptied`, { tag: '@speed' }, async ({ page, context, bench }) => {
    test.slow()
    const [id, all] = [`large-${crypto.randomUUID().slice(0, 8).replace(/^/, 'r')}`, count.toLocaleString('en-US')]
    await bench.tell('largeBase', { area: AREA, id, count })
    await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
    const rows = main(page).locator('[data-document]')
    const { p50, p95 } = await opensTwentyTimes(page, ofBase(bench, id), '[data-document]:nth-child(50)')
    await expect(rows).toHaveCount(50)
    await expect(main(page)).toContainText(`${all} documents`)
    console.log(`a base with ${all} documents: p50 ${p50} ms, p95 ${p95} ms`)
    expect(p95).toBeLessThan(1000)

    const lookFor = async (search: string, kind: string, found: number): Promise<void> => {
      await main(page).getByRole('searchbox', { name: 'Title or name' }).fill(search)
      await main(page).getByRole('combobox', { name: 'Kind' }).selectOption({ label: kind })
      await main(page).getByRole('button', { name: 'Search', exact: true }).click()
      await expect(main(page)).toContainText(`${found.toLocaleString('en-US')} documents fit.`)
    }
    await lookFor('', 'PDF', Math.floor((count - 1) / 3))
    await lookFor('folder-7/', 'Every kind', count / 100)

    // one folder, and then everything
    const chosen = main(page).getByRole('group', { name: 'What is chosen' })
    const takeOut = async (): Promise<void> => {
      await main(page).getByRole('checkbox', { name: 'Choose all on this page' }).check()
      const others = chosen.getByRole('button', { name: /^Choose all [\d,]+/ })
      if (await others.isVisible()) await others.click()
      await chosen.getByRole('button', { name: 'Take out' }).click()
      await dialog(page).getByRole('button', { name: 'Take out now' }).click()
    }
    await takeOut()
    await expect(main(page)).toContainText('0 documents fit.', { timeout: 30_000 })
    await main(page).getByRole('link', { name: 'Show all' }).click()
    await expect(main(page)).toContainText(`${(count - count / 100).toLocaleString('en-US')} documents`)
    await takeOut()
    await expect(main(page)).toContainText('There is no document in it', { timeout: 60_000 })
  })
}

test('a version is compared, approved, refused, and one goes back to an older one', async ({ page, context, bench, browser }) => {
  const id = await approvedBase(bench, browser)
  await using librarian = await asRole(bench, browser, 'librarian')
  expect(await librarian.send('POST', `knowledge-bases/${id}/changes?wait=15`, { put: [{ name: 'late', title: 'When a parcel is late' }], remove: ['lost'], seen: 1 })).toBeLessThan(300)
  await bench.signInAs(context, 'Lina Librarian', { [AREA]: ['librarian'] })
  await page.goto(ofBase(bench, id))
  await expect(main(page)).toContainText('Version 2 waits for you')
  await expect(main(page)).toContainText('Until then version 1 answers.')
  await main(page).getByRole('link', { name: 'See what is different' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'From version 1 to version 2' })).toBeVisible()
  await expect(main(page).locator('[data-what="changed"]')).toContainText('Only its title, its address or its fields are different')
  await expect(main(page).locator('[data-what="removed"]')).toContainText('Rule for lost')
  // what is gone opens as it was
  await main(page).locator('[data-what="removed"]').getByRole('link').click()
  await expect(main(page)).toContainText('An order that comes late')
  await page.goBack()
  await settled(page)
  await main(page).getByRole('button', { name: 'Refuse', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Refuse now' }).click()
  await expect(dialog(page)).toContainText('Write a reason first.')
  await dialog(page).getByLabel('Why? Whoever made the change reads it.').fill('The lost ones are still needed.')
  await dialog(page).getByRole('button', { name: 'Refuse now' }).click()
  await expect(main(page)).not.toContainText('waits for you')
  await main(page).getByRole('navigation', { name: 'Parts of the knowledge base' }).getByRole('link', { name: 'Versions' }).click()
  await expect(main(page).locator('[data-version="2"]')).toContainText('“The lost ones are still needed.”')
  await expect(main(page).locator('[data-version="3"]')).toContainText('In use')
  // the approval of the first version still holds, and it can be taken back and given again
  await main(page).getByRole('button', { name: 'Withdraw the approval' }).click()
  await dialog(page).getByLabel('Why?').fill('The law has changed.')
  await dialog(page).getByRole('button', { name: 'Withdraw now' }).click()
  await expect(main(page).locator('[data-version="3"]')).toContainText('Lina Librarian has withdrawn the approval')
  await expect(main(page).locator('[data-version="3"]')).not.toContainText('Approved by')
  await main(page).getByRole('button', { name: 'Approve again' }).click()
  // a last day that is over is no last day
  await dialog(page).getByLabel('Last day').fill('2020-01-01')
  await dialog(page).getByRole('button', { name: 'Approve now' }).click()
  await expect(dialog(page)).toContainText('This day is over')
  await dialog(page).getByLabel('Last day').fill('2031-01-31')
  await dialog(page).getByRole('button', { name: 'Approve now' }).click()
  await expect(main(page).locator('[data-version="3"]')).toContainText('Agents may decide by it until 31 Jan 2031.')
})

/** Half a minute later the page asks again, also behind a dialog. */
async function hearsAgain(page: Page): Promise<void> {
  const hears = page.waitForResponse((one) => one.request().method() === 'GET' && /\/knowledge-bases\/[^/]+$/.test(one.url()))
  await page.clock.fastForward(31_000)
  await hears
  await settled(page)
}

test('a version that comes while its owner reads the question gets no yes and no "no" with it', async ({ page, context, bench, browser }) => {
  const id = await approvedBase(bench, browser)
  await using editor = await asRole(bench, browser, 'desk')
  const brings = async (name: string, seen: number): Promise<void> => expect(await editor.send('POST', `knowledge-bases/${id}/changes?wait=15`, { put: [{ name, title: `About ${name}`, text: `What holds for ${name}.` }], seen })).toBeLessThan(300)
  await brings('two', 1)
  await page.clock.install()
  await bench.signInAs(context, 'Lina Librarian', { [AREA]: ['librarian'] })
  await page.goto(ofBase(bench, id, '/versions'))
  const row = (version: number): Locator => main(page).locator(`[data-version="${version}"]`)
  await main(page).getByRole('button', { name: 'Approve', exact: true }).click()
  await page.clock.fastForward(5_000)
  await brings('three', 2)
  await hearsAgain(page)
  await expect(page.getByRole('dialog', { name: 'Approve version 2' })).toContainText('Your yes is for version 2, and version 3 goes on waiting for you.')
  await dialog(page).getByRole('button', { name: 'Approve now' }).click()
  await expect(main(page)).toContainText('Version 3 waits for you')
  await expect(row(2)).toContainText('In use')
  await expect(row(3)).toContainText('Waits')

  await main(page).getByRole('button', { name: 'Refuse', exact: true }).click()
  await dialog(page).getByLabel('Why? Whoever made the change reads it.').fill('Three is wrong.')
  await page.clock.fastForward(5_000)
  await brings('four', 3)
  await hearsAgain(page)
  await dialog(page).getByRole('button', { name: 'Refuse now' }).click()
  await expect(page.getByRole('dialog', { name: 'Refuse version 4' })).toContainText('Nothing is refused: version 4 has come meanwhile.')
  await expect(row(3)).toContainText('Waits')
  // whoever wants it after that gets it, and has to write nothing again
  await dialog(page).getByRole('button', { name: 'Refuse now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  for (const version of [3, 4]) await expect(row(version)).toContainText('“Three is wrong.”')
  await expect(row(5)).toContainText('In use')
})

test('a document that only one role may read is not there for the others, also not in a search', async ({ page, context, bench, browser }) => {
  const id = await madeBase(bench, { owner: 'librarian', searchers: ['support', 'hr'], changes: [[rule('late'), rule('pay')]] })
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.goto(ofBase(bench, id, '/document?name=pay'))
  // whoever looks after the base says who reads, and does not read
  await expect(main(page)).toContainText('You may not read this document. You can still say who may, and take it out.')
  await main(page).getByRole('button', { name: 'Who may read it' }).click()
  await dialog(page).getByRole('radio', { name: 'Only some of them' }).check()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('Choose at least one role or person, or everybody.')
  await dialog(page).getByRole('checkbox', { name: /^hr/ }).check()
  // another administrator was faster: what they chose stays until this one has seen it (#2215)
  const readers = (data: object) => page.request.put(`${bench.address}/api/v1/areas/${AREA}/knowledge-bases/${id}/document/readers?name=pay`, { headers: { origin: new URL(bench.address).origin }, data })
  expect((await readers({ readers: ['role:librarian'] })).status()).toBe(204)
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('Somebody else was faster. Look at what holds now, and then do it again.')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await main(page).getByRole('button', { name: 'Who may read it' }).click()
  await expect(dialog(page).getByRole('checkbox', { name: /^librarian/ })).toBeChecked()
  await dialog(page).getByRole('checkbox', { name: /^librarian/ }).uncheck()
  await dialog(page).getByRole('checkbox', { name: /^hr/ }).check()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  for (const [role, count] of [['support', 1], ['hr', 2]] as const) {
    const other = await browser.newContext()
    await bench.signInAs(other, 'Sam Support', { [AREA]: [role] })
    const theirs = await other.newPage()
    await theirs.goto(ofBase(bench, id))
    await expect(main(theirs).locator('[data-document]')).toHaveCount(count)
    await expect(main(theirs)).toContainText(count === 1 ? '1 document' : '2 documents')
    const found = await (await theirs.request.post(`${bench.address}/api/v1/areas/${AREA}/knowledge-bases/${id}/search`, { headers: { origin: new URL(bench.address).origin }, data: { question: 'order late refunded' } })).json()
    expect(JSON.stringify(found).includes('Rule for pay')).toBe(count === 2)
    await theirs.goto(ofBase(bench, id, '/document?name=pay'))
    await expect(main(theirs)).toContainText(count === 1 ? 'This document is not here, or you may not read it.' : 'An order that comes late')
    await other.close()
  }
})

test('two people change one base at the same time: nobody loses what the other one has written', async ({ page, context, bench, browser }) => {
  const id = await madeBase(bench, { changes: [[rule('late')]] })
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.goto(ofBase(bench, id, '/who'))
  await main(page).getByRole('button', { name: 'Change', exact: true }).click()
  await dialog(page).getByLabel('What is in it').fill('What Ada wrote')
  await using other = await asRole(bench, browser, 'administrator')
  expect(await other.send('PATCH', `knowledge-bases/${id}`, { title: 'What Leo wrote' })).toBeLessThan(300)
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('Somebody else has changed this knowledge base meanwhile')
  await expect(dialog(page).getByLabel('What is in it')).toHaveValue('What Ada wrote')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'What Leo wrote' })).toBeVisible()
  await expect(main(page)).toContainText('What Ada wrote')
  // and somebody deletes it while another one looks at it
  expect(await other.send('DELETE', `knowledge-bases/${id}`)).toBeLessThan(300)
  await main(page).getByRole('button', { name: 'Change', exact: true }).click()
  await dialog(page).getByLabel('What is in it').fill('Too late')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'There is no such knowledge base' })).toBeVisible()
})

test('a person makes a base, chooses documents and takes them out with the keyboard alone', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Kim Keyboard', { [AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases`)
  await settled(page)
  const onto = (one: Locator) => walkTo(page, one)
  await onto(main(page).getByRole('button', { name: 'New knowledge base' }))
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByLabel('Name', { exact: true })).toBeFocused()
  const title = `Keys ${crypto.randomUUID().slice(0, 6)}`
  await page.keyboard.type(title)
  await page.keyboard.press('Enter')
  // an owner is missing, and the keyboard is there
  const owner = dialog(page).getByLabel('Owner', { exact: true })
  await expect(owner).toBeFocused()
  await expect(owner.locator('option')).toContainText(['Choose', 'administrator', 'Another role'])
  await page.keyboard.type('adm')
  await onto(dialog(page).getByRole('button', { name: 'Make it' }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeFocused()
  // asked for before the keyboard comes there: the browser needs a moment until it hands a chooser over
  const chooser = page.waitForEvent('filechooser')
  await onto(main(page).getByRole('button', { name: 'Add files' }))
  await page.keyboard.press('Enter')
  await (await chooser).setFiles(['a', 'b', 'c'].map((name) => ({ name: `${name}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`# ${name}`) })))
  await expect(main(page).locator('[data-document]')).toHaveCount(3)
  for (const name of ['a', 'b']) {
    await onto(main(page).getByRole('checkbox', { name: `Choose ${name}`, exact: true }))
    await page.keyboard.press('Space')
  }
  await onto(main(page).getByRole('button', { name: 'Take out', exact: true }))
  await page.keyboard.press('Enter')
  await onto(dialog(page).getByRole('button', { name: 'Take out now' }))
  await page.keyboard.press('Enter')
  await expect(main(page).locator('[data-document]')).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeFocused()
})

/** Each page, and what opens on it. */
const LOOKS: Record<string, { path: string; open?(page: Page): Promise<unknown> }> = {
  'the list, and the form for a new one': { path: '', open: (page) => opened(page, /New knowledge base$/) },
  'the documents, and what is chosen': { path: '/ID', open: (page) => main(page).getByRole('checkbox', { name: 'Choose all on this page' }).check() },
  'how it searches, and a condition': { path: '/ID/how', open: (page) => main(page).getByRole('button', { name: 'Add a condition' }).click() },
  'who may, and its form': { path: '/ID/who', open: (page) => opened(page, 'Change') },
  'the versions, and a question': { path: '/ID/versions', open: (page) => opened(page, 'Withdraw the approval') },
  'two versions side by side': { path: '/ID/versions?from=1&to=2' },
  'a document, and what is known about it': { path: '/ID/document?name=late&version=3', open: (page) => opened(page, 'Title and fields') },
  'a document beside its older version, and who may read it': { path: '/ID/document?name=late&version=3&from=1', open: (page) => opened(page, 'Who may read it') },
}
async function opened(page: Page, name: string | RegExp): Promise<void> {
  await settled(page)
  await main(page).getByRole('button', { name, exact: true }).click()
  await expect(dialog(page)).toBeVisible()
}
const LONG = 'Regeln für <b>Reisen</b> 🧳 مرحبا '.repeat(7).slice(0, 190)
for (const [name, { path, open }] of Object.entries(LOOKS)) {
  test(`${name}: good to read in the light and in the dark, on a phone, at two hundred percent and in German`, async ({ page, context, bench, browser }) => {
    const id = await approvedBase(bench, browser, { title: LONG, about: 'Was wir bezahlen, und was nicht. '.repeat(8).slice(0, 250), changes: [[{ ...rule('late'), title: LONG, fields: { country: ['DE', 'AT'] }, address: 'https://intranet.acme.test/late' }, rule('lost')]] })
    await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'librarian'] })
    await handIn(bench, context, id, 'late', '# late\n\nThirty percent of the price.')
    await handIn(bench, context, id, 'broken.pdf', '%PDF-1.7 nothing')
    await handIn(bench, context, id, 'new.md', '# new\n\nSomething new.')
    await page.goto(`${bench.address}/areas/${AREA}/knowledge-bases${path.replace('ID', id)}`)
    await expect(main(page)).toContainText(path === '' ? 'Documents of the area' : 'rules')
    await page.waitForLoadState('networkidle')
    const look = async (): Promise<void> => {
      await page.setViewportSize({ width: 1280, height: 800 })
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectAccessible(page)
      }
      // two hundred percent of 1280 are 640
      for (const width of [1440, 1024, 700, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 700 })
        await fits(page)
      }
    }
    await look()
    // no text of the page is left in English
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    expect(await main(page).innerText()).not.toMatch(/\b(version of|waits for|approved by|documents?|who may|searches|agents)\b/i)
    await fits(page)
    await page.getByRole('combobox', { name: 'Sprache' }).selectOption('en')
    if (!open) return
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page)
    await look()
  })
}
