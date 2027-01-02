/** After the database came back from a backup: what everybody sees, and the operator who opens the area again (SHP-2, docs/agents/restore.md). */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { saidByFrame } from './support/said.ts'

const BANNER = 'After a restore, no action leaves this area'

test('an operator reads what waits, says what was compared, and opens the area', async ({ context, bench }) => {
  await bench.tell('restored', { area: 'finance', notThere: 2, unclear: 1 })
  await bench.signInAs(context, 'Olga', { finance: ['operator'], sales: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/overview`)
  const banner = page.getByRole('region', { name: BANNER })
  await expect(banner).toContainText('The database came back from a backup. It is as it was on 24 December 2026 at')
  await expect(banner).toContainText('2 actions wait that their business systems do not show.')
  await expect(banner).toContainText('Of 1 action nobody can tell whether it happened.')
  await expectAccessible(page)

  // it stands over every page of the area, and not over those of another one
  await banner.getByRole('link', { name: 'See them in the inbox' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()
  await expect(page.getByText('"book-refund" waits after the restore')).toHaveCount(2)
  await expect(page.getByText('Was "book-refund" done before the restore?')).toHaveCount(1)
  await expect(banner).toBeVisible()
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Sales')
  await expect(page).toHaveURL(/areas\/sales/)
  await expect(banner).toBeHidden()
  await page.goBack()

  await banner.getByRole('button', { name: 'Open the area…' }).click()
  const field = banner.getByRole('textbox', { name: 'What did you compare, and with what result?' })
  await expect(field).toBeFocused()
  await banner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(banner).toContainText('Write a sentence')
  await expect(field).toHaveAccessibleDescription(/Write a sentence/)
  await expectAccessible(page)
  await field.fill('Compared the list of refunds of 24 December: two are missing.')
  await banner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(saidByFrame(page).getByText('The area is open again.')).toBeVisible()
  await expect(banner).toBeHidden()
  // what waited for the area alone goes on, and what nobody can tell still waits. The list itself asks again after half a minute
  await page.reload()
  await expect(page.getByText('"book-refund" waits after the restore')).toHaveCount(0)
  await expect(page.getByText('Was "book-refund" done before the restore?')).toHaveCount(1)
  await expectAccessible(page)
})

test('others only read it, on a phone and in German too', async ({ browser, bench }) => {
  await bench.tell('restored', { area: 'legal', unclear: 2 })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(context, 'Ada', { legal: ['auditor', 'approver', 'administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/legal/overview`)
  const banner = page.getByRole('region', { name: 'Nach einer Wiederherstellung verlässt keine Aktion diesen Bereich' })
  await expect(banner).toContainText('Bei 2 Aktionen kann niemand sagen, ob sie geschehen sind.')
  await expect(banner.getByRole('button')).toHaveCount(0)
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

test('while the other Runtime works nobody can open it, and when somebody was faster the page says so', async ({ context, bench }) => {
  await bench.signInAs(context, 'Otto', { support: ['operator'] })
  await bench.tell('restored', { area: 'support', notThere: 1 })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/support/overview`)
  const banner = page.getByRole('region', { name: BANNER })
  await banner.getByRole('button', { name: 'Open the area…' }).click()
  await banner.getByRole('textbox').fill('Compared it.')
  const other = await context.newPage()
  await other.goto(`${bench.address}/areas/support/overview`)
  const itsBanner = other.getByRole('region', { name: BANNER })
  await itsBanner.getByRole('button', { name: 'Open the area…' }).click()
  await itsBanner.getByRole('textbox').fill('Compared it first.')
  await itsBanner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(saidByFrame(other).getByText('The area is open again.')).toBeVisible()
  await banner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(banner).toBeHidden()

  await bench.tell('restored', { area: 'support', otherRuns: true })
  await page.reload()
  await expect(banner).toContainText('The Runtime from which this database was copied still works. Stop it first')
  await expect(banner.getByRole('button')).toHaveCount(0)
})

test('an answer that is late, is refused or never comes leaves what was typed, and the area is opened once', async ({ context, bench }) => {
  await bench.tell('restored', { area: 'finance', notThere: 1 })
  await bench.signInAs(context, 'Olga', { finance: ['operator'] })
  const page = await context.newPage()
  let way: 'refused' | 'lost' | 'late' = 'refused'
  let asked = 0
  await page.route('**/recovery/open', async (route) => {
    asked++
    if (way === 'refused') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong here.' } } })
    if (way === 'lost') return route.abort()
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    return route.continue()
  })
  await page.goto(`${bench.address}/areas/finance/overview`)
  const banner = page.getByRole('region', { name: BANNER })
  await banner.getByRole('button', { name: 'Open the area…' }).click()
  const [field, send] = [banner.getByRole('textbox'), banner.getByRole('button', { name: 'Open the area now' })]
  const said = 'Compared the refunds of 24 December: none is missing.'
  await field.fill(said)
  await send.click()
  await expect(banner.getByRole('alert')).not.toBeEmpty()
  await expect(field).toHaveValue(said)
  await expectAccessible(page)

  way = 'lost'
  await send.click()
  // the page asks what holds as soon as the line is there again, and then it knows
  await expect(banner.getByRole('alert')).toContainText('No answer came, and it was not done. You can send it again.')
  await expect(field).toHaveValue(said)

  way = 'late'
  await send.dblclick()
  await expect(send).toBeDisabled()
  await expect(field).toHaveValue(said)
  await expect(saidByFrame(page).getByText('The area is open again.')).toBeVisible({ timeout: 15_000 })
  await expect(banner).toBeHidden()
  expect(asked).toBe(3)
})

/** What was done outside after the moment, as a hosted Runtime tells it: one row for each minute before the end. */
const actions = (count: number) =>
  Array.from({ length: count }, (_, n) => ({
    at: new Date(Date.parse('2026-12-24T09:00:00Z') - n * 1_000).toISOString(),
    action: 'book-refund',
    about: [`INV-${n}`, '2026'],
    // what the finance system got, of which 40 signs are the digest
    key: n === 2 ? null : `nxg-${String(n).padStart(40, '3a71f0c036')}`,
    runId: crypto.randomUUID(),
    isSure: n !== 1,
  }))

test('the banner lists what was done outside after the moment, for whoever compares', async ({ browser, context, bench }) => {
  await bench.tell('restored', { area: 'finance', since: { count: 1_204, actions: actions(120) } })
  await bench.signInAs(context, 'Olga', { finance: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/overview`)
  const banner = page.getByRole('region', { name: BANNER })
  const list = banner.getByText('1,204 actions were done outside after that moment', { exact: true }).first()
  await expect(banner.getByRole('table')).toBeHidden()
  await list.click()
  const rows = banner.getByRole('table', { name: '1,204 actions were done outside after that moment' }).getByRole('row')
  await expect(rows).toHaveCount(51)
  await expect(rows.nth(1)).toContainText('INV-0, 2026')
  await expect(rows.nth(1)).toContainText('nxg-3a71f0c0363a71f0c0363a71f0c0363a71f0c030')
  await expect(rows.nth(3)).toContainText('None')
  await expect(rows.nth(1)).toContainText('Done')
  await expect(rows.nth(2)).toContainText('Sent, but no answer came')
  await expectAccessible(page)
  await banner.getByRole('button', { name: 'Show more' }).click()
  await expect(rows).toHaveCount(101)
  await banner.getByRole('button', { name: 'Show more' }).click()
  await expect(rows).toHaveCount(121)
  await expect(banner.getByRole('button', { name: 'Show more' })).toHaveCount(0)
  await expect(banner).toContainText('The oldest 120 stand here.')

  // on a phone, in German
  const phone = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(phone, 'Olga', { finance: ['operator'] })
  const small = await phone.newPage()
  await small.goto(`${bench.address}/areas/finance/overview`)
  await small.getByText('1.204 Aktionen sind nach diesem Zeitpunkt außerhalb geschehen', { exact: true }).first().click()
  await expect(small.getByRole('table').first()).toContainText('Für: INV-0, 2026')
  await fits(small)
  await expectAccessible(small)
  await phone.close()

  // whoever may not see all runs of the area gets no list, and nothing done is said too
  const other = await browser.newContext()
  await bench.signInAs(other, 'Vera', { finance: ['viewer'] })
  const theirs = await other.newPage()
  await theirs.goto(`${bench.address}/areas/finance/overview`)
  await expect(theirs.getByRole('region', { name: BANNER })).toBeVisible()
  await expect(theirs.getByText('done outside after that moment')).toHaveCount(0)
  await other.close()
  await bench.tell('restored', { area: 'finance', since: { count: 0, actions: [] } })
  await page.reload()
  await expect(banner).toContainText('Nothing was done outside after that moment.')
})

test('the banner names what people changed after the moment: what an operator has to look at, and what the Runtime took away again', async ({ browser, context, bench }) => {
  const [ada, olga] = [await bench.signInAs(await browser.newContext(), 'Ada', { finance: ['administrator'] }), await bench.signInAs(context, 'Olga', { finance: ['operator'] })]
  const strange = '<b>🚲</b> שלום'
  await bench.tell('restored', {
    area: 'finance',
    changes: [
      { type: 'stop.lifted', details: { id: 'refund-writer', covers: 'agent' }, by: olga.id, state: 'look' },
      { type: 'connection.secret_stored', details: { connection: strange, part: 'token' }, by: ada.id, state: 'look' },
      { type: 'role.taken', details: { person: ada.id, role: 'administrator' }, by: olga.id, state: 'look', why: 'last_administrator' },
      { type: 'role.taken', details: { person: olga.id, role: 'approver' }, by: ada.id, state: 'done' },
      { type: 'case.forgotten', details: { case: 'case-7' }, by: ada.id, state: 'to_do', why: 'run_open' },
      { type: 'stop.set', details: { id: null, covers: 'area' }, by: 'somebody-who-left', state: 'done' },
      ...Array.from({ length: 60 }, (_, n) => ({ type: 'webhook.removed', details: { address: `https://erp.test/${n}` }, by: ada.id, state: 'done' })),
    ],
  })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/overview`)
  const banner = page.getByRole('region', { name: BANNER })
  await expect(banner.getByRole('table')).toBeHidden()
  const [look, again] = ['Look at 3 changes yourself: they are as in the backup again', '63 things that people had taken away are taken away again']
  await banner.getByText(look, { exact: true }).first().click()
  const toLookAt = banner.getByRole('table', { name: look }).getByRole('row')
  await expect(toLookAt).toHaveCount(4)
  await expect(toLookAt.nth(1)).toContainText('Stop lifted: refund-writer')
  await expect(toLookAt.nth(1)).toContainText('Olga')
  await expect(toLookAt.nth(1)).toContainText('As in the backup')
  await expect(toLookAt.nth(2)).toContainText('Secret entered:')
  await expect(toLookAt.nth(2)).toContainText(strange)
  await expect(toLookAt.nth(3)).toContainText('Role taken away: Administrator from Ada')
  await expect(toLookAt.nth(3)).toContainText('nobody else is an administrator of the area')
  await banner.getByText(again, { exact: true }).first().click()
  const done = banner.getByRole('table', { name: again }).getByRole('row')
  await expect(done).toHaveCount(51)
  await expect(done.nth(1)).toContainText('Role taken away: Approver from Olga')
  await expect(done.nth(1)).toContainText('Done again')
  await expect(done.nth(2)).toContainText('Personal data of a case deleted: case-7')
  await expect(done.nth(2)).toContainText('Not yet: a run is still open there')
  await expect(done.nth(3)).toContainText('Stop set for everything')
  await expectAccessible(page)
  await looksRight(page)
  await banner.getByRole('button', { name: 'Show more' }).click()
  await expect(done).toHaveCount(64)

  // on a phone, in German
  const phone = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(phone, 'Olga', { finance: ['operator'] })
  const small = await phone.newPage()
  await small.goto(`${bench.address}/areas/finance/overview`)
  await small.getByText('Sehen Sie sich 3 Änderungen selbst an: Sie sind wieder wie in der Sicherung', { exact: true }).first().click()
  await expect(small.getByRole('table').first()).toContainText('Stopp aufgehoben: refund-writer')
  await fits(small)
  await expectAccessible(small)
  await phone.close()

  // whoever sees only their own runs hears nothing of what others have changed
  const other = await browser.newContext()
  await bench.signInAs(other, 'Mia', { finance: ['employee'] })
  const theirs = await other.newPage()
  await theirs.goto(`${bench.address}/areas/finance/overview`)
  await expect(theirs.getByRole('region', { name: BANNER })).toBeVisible()
  await expect(theirs.getByText('refund-writer')).toHaveCount(0)
  await expect(theirs.getByText(look)).toHaveCount(0)
  await other.close()
})

test('a thousand of them come at once, can be searched, and show every name as it was written', { tag: '@speed' }, async ({ browser, context, bench }) => {
  const many = actions(1_000)
  const long = `Müller & Söhne <b>🚲</b> שלום ${'x'.repeat(170)}`
  Object.assign(many[0]!, { about: [long], at: '2026-10-25T00:30:00Z' })
  // the clocks went back: half past two was twice on this night in Berlin
  Object.assign(many[1]!, { about: ['INV-second'], at: '2026-10-25T01:30:00Z' })
  await bench.tell('restored', { area: 'finance', since: { count: 1_204, actions: many } })
  await bench.signInAs(context, 'Olga', { finance: ['operator'] })
  const page = await context.newPage()
  const [banner, summary] = [page.getByRole('region', { name: BANNER }), page.getByText('1,204 actions were done outside after that moment', { exact: true }).first()]
  const rows = banner.getByRole('table').getByRole('row')
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    const from = Date.now()
    await page.goto(`${bench.address}/areas/finance/overview`)
    await summary.click()
    await expect(rows).toHaveCount(51)
    took.push(Date.now() - from)
  }
  const p95 = took.sort((a, b) => a - b)[18]!
  console.log(`1,000 actions after a restore: p50 ${took[10]} ms, p95 ${p95} ms`)
  expect(p95).toBeLessThan(1000)

  await expect(rows.nth(1)).toContainText(long)
  await expect(page.locator('b')).toHaveCount(0)
  await expect(rows.nth(1).getByRole('cell').nth(2)).toHaveText(/25 October 2026.*02:30/)
  await expect(rows.nth(2).getByRole('cell').nth(2)).toHaveText(/25 October 2026.*02:30/)
  await looksRight(page)

  // only with the keyboard: the field, a number of an invoice, and nothing that fits
  const field = banner.getByRole('searchbox', { name: 'Find by action, field or key' })
  await summary.focus()
  await page.keyboard.press('Tab')
  await expect(field).toBeFocused()
  await page.keyboard.type('inv-99')
  await expect(rows).toHaveCount(12)
  await expect(banner.getByText('11 actions found.')).toBeVisible()
  await expect(saidByFrame(page).getByText('11 actions found.')).toHaveCount(1)
  await expect(banner).toContainText('The oldest 1,000 stand here.')
  await field.fill('nothing like this')
  await expect(banner.getByText('0 actions found.')).toBeVisible()
  await expect(banner.getByRole('table')).toHaveCount(0)
  await expectAccessible(page)
  await field.fill('')
  await expect(rows).toHaveCount(51)

  const phone = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  await bench.signInAs(phone, 'Olga', { finance: ['operator'] })
  const small = await phone.newPage()
  await small.goto(`${bench.address}/areas/finance/overview`)
  await small.getByText('1.204 Aktionen sind nach diesem Zeitpunkt außerhalb geschehen', { exact: true }).first().click()
  await small.getByRole('searchbox', { name: 'Nach Aktion, Feld oder Schlüssel suchen' }).fill('müller')
  await expect(small.getByText('1 Aktion gefunden.')).toBeVisible()
  await fits(small)
  await expectAccessible(small)
  await phone.close()
})

test('a copy to look at says so over every page, and says why nothing can be changed', async ({ context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['operator', 'administrator'], sales: ['operator'] })
  const page = await context.newPage()
  // the machine beside the Runtime answers so (`hosted/gate.ts`), which its own tests hold
  await page.route('**/recovery', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), since: null, isLook: true } })
  })
  await page.route((url) => url.pathname.includes('/api/v1/'), (route) =>
    route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 403, json: { error: { code: 'forbidden', reason: 'only_look', message: 'This is a copy to look at, and nothing in it can be changed.', requestId: 'r-43' } } }),
  )
  await page.goto(`${bench.address}/areas/finance/overview`)
  const banner = page.getByRole('region', { name: 'This is a copy to look at' })
  await expect(banner).toContainText('Nothing works in this copy: it sends nothing and starts nothing, and nothing in it can be changed.')
  await expect(page.getByRole('region', { name: BANNER })).toHaveCount(0)
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Runs', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  await expect(banner).toBeVisible()

  await bench.tell('person', { name: 'Nele Look', roles: { finance: ['approver'] } })
  await page.goto(`${bench.address}/areas/finance/access`)
  await page.getByRole('button', { name: 'Give a role to Nele Look' }).click()
  const dialog = page.getByRole('dialog', { name: 'Give a role to Nele Look' })
  await dialog.getByLabel('Role').selectOption('Auditor')
  await dialog.getByLabel('Why? It stands in the record').fill('Checks the books.')
  await dialog.getByRole('button', { name: 'Give the role' }).click()
  await expect(dialog.getByRole('alert').filter({ hasText: 'This is a copy to look at, so nothing in it can be changed.' }).first()).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
})

test('a copy to try something says over every page of both Consoles which of the two Runtimes it is', async ({ browser, bench }) => {
  const from = `https://agents.${'very-long-name-of-a-company.'.repeat(4)}example.com/agents`
  // a Runtime that was set apart answers so, which `copies.integration.ts` holds
  const open = async (locale: string, name: string, roles: Record<string, string[]>) => {
    const context = await browser.newContext({ locale, viewport: { width: 1280, height: 800 } })
    await bench.signInAs(context, name, roles)
    const page = await context.newPage()
    await page.route('**/recovery', async (route) => {
      const answer = await route.fetch()
      await route.fulfill({ response: answer, json: { ...(await answer.json()), copy: { from, since: '2026-12-30T10:00:00.000Z' } } })
    })
    return page
  }
  const page = await open('en-GB', 'Tess', { finance: ['operator', 'approver'] })
  await page.goto(`${bench.address}/areas/finance/overview`)
  const banner = page.getByRole('region', { name: 'This is a copy, to try something' })
  await expect(banner).toContainText(`It was made from the Runtime at ${from}, and set apart on 30 December 2026. What you do here happens only here.`)
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Runs', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  await expect(banner).toBeVisible()

  const phone = await open('de-DE', 'Timo', { 'desk-three': ['employee'] })
  await phone.setViewportSize({ width: 320, height: 640 })
  await phone.goto(`${bench.address}/work/desk-three/cases`)
  await expect(phone.getByRole('region', { name: 'Das ist eine Kopie zum Ausprobieren' })).toContainText(`Diese Seiten sind eine Kopie von denen unter ${from} und seit dem 30. Dezember 2026 von ihnen getrennt.`)
  await fits(phone)
  await expectAccessible(phone)
})
