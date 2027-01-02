/** The page "Changes" (BAS-2, #1981): an administrator changes a setting of the area, sees who changed what and why, and goes back. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const ADMIN = ['administrator']
const REASON = 'Reason, for the record'
const VALUE = 'The new value'
/** What the list says while nobody has changed anything: with the overview above it, it is always about a time. */
const NOTHING = ALL_ON ? 'Nobody changed a setting in this time.' : 'Nobody has changed a setting here yet'
const DAYS = 'Days to confirm an entry of the business map'
const MEASURED = 'Days that measurements of runs are kept'
const CONTENT = 'Rules for personal data, keys and hidden orders in texts'
const MODEL = 'Model “main”'

const main = (page: Page) => page.getByRole('main')
/** A setting in the list of what can be changed. */
const setting = (page: Page, name: string) => main(page).getByRole('region', { name: 'Settings of this area' }).getByRole('listitem', { name })
const all = (page: Page) => main(page).getByRole('region', { name: 'All changes' })
/** An entry of the list of changes. */
const entry = (page: Page, number: number) => all(page).getByRole('listitem').filter({ hasText: new RegExp(`Change ${number}(?!\\d)`) }).first()
const waiting = (page: Page) => main(page).getByRole('region', { name: 'Waits for another administrator' })
const dialog = (page: Page) => page.getByRole('dialog')
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string) => expect(page.getByRole('status').first()).toContainText(words)

async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ADMIN, path = 'changes' }: { name?: string; roles?: string[]; path?: string } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return { page, id }
}

test('an administrator changes a setting with a reason, sees it work, and goes back with the keyboard alone', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'atelier', { path: 'overview' })
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Changes' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Changes' })).toBeFocused()
  // nothing yet: the page says what to do first
  await expect(all(page)).toContainText(NOTHING)
  await expect(all(page).getByRole('search')).toHaveCount(ALL_ON ? 1 : 0)
  await expect(setting(page, DAYS)).toContainText('Nobody has set it, so the Runtime takes this.')
  await expectAccessible(page)
  // each setting that this Runtime has stands there with a name for people, and not with the word of the settings file
  const { settings } = await (await page.request.get(`${bench.address}/api/v1/areas/atelier/settings`)).json()
  const names = await main(page).getByRole('region', { name: 'Settings of this area' }).getByRole('heading', { level: 3 }).allTextContents()
  expect(names).toHaveLength(settings.length)
  expect(names.filter((name) => settings.some((one: { name: string }) => one.name === name))).toEqual([])

  await setting(page, DAYS).getByRole('button', { name: 'Change', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('It holds within five seconds, for runs that have begun too.')
  await expectAccessible(page)
  // the keyboard is at the value, and what is typed there is not a part of the reason
  await expect(dialog(page).getByLabel(VALUE)).toBeFocused()
  await dialog(page).getByLabel(VALUE).fill('a week')
  await dialog(page).getByLabel(REASON).fill('Quarter end needs <b>45</b> days 🗓️')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Write a whole number.')
  await expect(dialog(page).getByLabel(VALUE)).toBeFocused()
  // the Runtime has a limit that the page does not know
  await dialog(page).getByLabel(VALUE).fill('99999')
  await dialog(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page).getByRole('alert').last()).toContainText('The Runtime cannot use this value.')
  // the Runtime names no field when it speaks about the whole value
  await expect(dialog(page).getByRole('alert').last().getByRole('listitem')).toHaveText(/^\s*The value has to be /)
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('Quarter end needs <b>45</b> days 🗓️')
  await dialog(page).getByLabel(VALUE).fill('45')
  await dialog(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'It is changed, and holds within five seconds.')
  await expect(setting(page, DAYS).getByRole('button', { name: 'Change', exact: true })).toBeFocused()
  await expect(setting(page, DAYS)).toContainText(/45\s*Set here\./)
  await expect(entry(page, 1)).toContainText('Quarter end needs <b>45</b> days 🗓️')
  await expect(entry(page, 1)).toContainText('Holds now')
  await expect(entry(page, 1)).toContainText(/Adam Admin, \d+ \w+ \d{4}/)
  await expect(entry(page, 1).getByRole('button')).toHaveCount(0)

  await setting(page, DAYS).getByRole('button', { name: 'Change', exact: true }).click()
  await expect(dialog(page).getByLabel(VALUE)).toHaveValue('45')
  await dialog(page).getByLabel(VALUE).fill('20')
  await dialog(page).getByLabel(REASON).fill('Too long')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(entry(page, 2)).toContainText('Holds now')
  await expect(entry(page, 1)).not.toContainText('Holds now')
  await expectAccessible(page)

  await entry(page, 1).getByRole('button', { name: 'Go back to this' }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Go back to change 1')
  // the button that does nothing never says what the other one does
  await expect(dialog(page).getByRole('button')).toHaveText(['Take this value again', 'Leave it as it is'])
  await expect(dialog(page).getByRole('listitem').filter({ hasText: 'Then' })).toContainText(/Now\s*20\s*Then\s*45/)
  await expectAccessible(page)
  await expect(dialog(page).getByLabel(REASON)).toBeFocused()
  await page.keyboard.type('It was right')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(entry(page, 3)).toContainText('The value of change 1 again.')
  await expect(setting(page, DAYS)).toContainText(/45\s*Set here\./)
  // nothing is gone
  await expect(all(page).getByRole('listitem')).toHaveCount(3)

  // and away with it: the settings file says nothing about it here
  await setting(page, DAYS).getByRole('button', { name: 'Take away what is set here' }).click()
  await expect(dialog(page)).toContainText('The settings file says nothing about it, so the Runtime takes its own value.')
  await dialog(page).getByLabel(REASON).fill('The usual')
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await expect(entry(page, 4)).toContainText('What the settings file says again.')
  await expect(setting(page, DAYS)).toContainText('Nobody has set it, so the Runtime takes this.')
  await expect(setting(page, DAYS).getByRole('button', { name: 'Take away what is set here' })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  // one change alone, with its address
  await entry(page, 2).getByRole('link', { name: /Change 2/ }).click()
  await expect(page).toHaveURL(/\/areas\/atelier\/changes\/2$/)
  await expect(page.getByRole('heading', { level: 1, name: DAYS })).toBeFocused()
  await expect(main(page)).toContainText('There is a newer one')
  await expect(main(page)).toContainText(/Before\s*45\s*After\s*20/)
  await page.getByLabel('With what holds now').check()
  await expect(main(page)).toContainText(/Now\s*14\s*Then\s*20/)
  await expectAccessible(page)
  await page.goBack()
  await expect(entry(page, 2).getByRole('link', { name: /Change 2/ })).toBeFocused()
})

test('the rules beside a change say what limits it, and what stands in the settings file is named only where something stands there', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'atelier')
  const change = async (name: string) => {
    await setting(page, name).getByRole('button', { name: 'Change', exact: true }).click()
    // here "go back" is a change of its own
    await expect(dialog(page).getByRole('button')).toHaveText(['Save', 'Leave it as it is'])
  }
  await change(MEASURED)
  await expect(dialog(page)).toContainText('If it allows more than now, another administrator has to agree before it holds.')
  await expect(dialog(page)).not.toContainText('stricter')
  await dialog(page).getByRole('button', { name: 'Leave it as it is' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await change(CONTENT)
  await expect(dialog(page)).toContainText('It can only be stricter than what the Runtime does by itself.')
  await expect(dialog(page)).not.toContainText('stricter than the settings file')
})

test('a second administrator agrees, refuses, or nobody does: until then nothing holds', async ({ context, browser, bench }) => {
  const { page } = await open(bench, context, 'bureau')
  await expect(setting(page, MEASURED)).toContainText('From the settings file.')
  await setting(page, MEASURED).getByRole('button', { name: 'Change', exact: true }).click()
  await expect(dialog(page)).toContainText('It can only be stricter than the settings file.')
  await expect(dialog(page)).toContainText('If it allows more than now, another administrator has to agree before it holds.')
  await dialog(page).getByLabel(VALUE).fill('91')
  await dialog(page).getByLabel(REASON).fill('Longer')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('This allows more than the settings file.')
  await dialog(page).getByLabel(VALUE).fill('30')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(setting(page, MEASURED)).toContainText('From here and from the settings file. The stricter one of the two holds.')
  await expect(setting(page, MEASURED)).toContainText(/In the settings file: 90/)

  // longer again needs a second one
  const ask = async (value: string, reason: string) => {
    await setting(page, MEASURED).getByRole('button', { name: 'Change', exact: true }).click()
    await dialog(page).getByLabel(VALUE).fill(value)
    await dialog(page).getByLabel(REASON).fill(reason)
    await dialog(page).getByRole('button', { name: 'Save' }).click()
    await expect(dialog(page)).toHaveCount(0)
  }
  await ask('60', 'For the audit')
  await hears(page, 'It waits for another administrator. Nothing has changed yet.')
  await expect(waiting(page)).toContainText(/You asked for it.*Reason: For the audit.*Now\s*30\s*Then\s*60/s)
  await expect(waiting(page).getByRole('button', { name: 'Agree' })).toHaveCount(0)
  // nobody else could agree yet, and the page does not let somebody wait for a person who is not there
  await expect(waiting(page)).toContainText('So far, nobody else here has the role “Administrator”, so nobody can agree.')
  await waiting(page).getByRole('link', { name: 'Give it to somebody else' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  await page.goBack()
  await expect(waiting(page)).toContainText('nobody else here has the role')
  await expectAccessible(page)
  await setting(page, MEASURED).getByRole('button', { name: 'Change', exact: true }).focus()
  // the button says why it does nothing, and the keyboard is still there
  const change = setting(page, MEASURED).getByRole('button', { name: 'Change', exact: true })
  await expect(change).toBeFocused()
  await expect(change).toHaveAccessibleDescription('A change of it waits for another administrator.')
  await change.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setting(page, MEASURED)).toContainText('30')
  await expectAccessible(page)

  const others = await browser.newContext()
  const { page: theirs } = await open(bench, others, 'bureau', { name: 'Max Müller' })
  await expect(waiting(theirs)).toContainText('Adam Admin asked for it')
  await expect(waiting(theirs)).not.toContainText('nobody else here has the role')
  await page.reload()
  await expect(waiting(page)).toContainText('Another administrator has to agree. Until then, what holds now stays.')
  await expect(waiting(page)).not.toContainText('nobody else here has the role')
  await waiting(theirs).getByRole('button', { name: 'Agree' }).click()
  await expect(dialog(theirs)).toContainText('Your name stands beside that of Adam Admin in the record.')
  await expectAccessible(theirs)
  await dialog(theirs).getByRole('button', { name: 'Agree now' }).click()
  await expect(waiting(theirs)).toHaveCount(0)
  await hears(theirs, 'You agreed. The change holds now.')
  await expect(theirs.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(entry(theirs, 2)).toContainText('Max Müller agreed.')
  await expect(setting(theirs, MEASURED)).toContainText('60')

  await page.reload()
  await expect(setting(page, MEASURED)).toContainText('60')
  await ask('80', 'More')
  await theirs.reload()
  await waiting(theirs).getByRole('button', { name: 'Refuse' }).click()
  await dialog(theirs).getByLabel(REASON).fill('60 is enough')
  await dialog(theirs).getByRole('button', { name: 'Refuse it' }).click()
  await expect(waiting(theirs)).toHaveCount(0)
  await hears(theirs, 'The change is refused.')
  await page.reload()
  await expect(waiting(page)).toHaveCount(0)

  // the settings file asks for two people here, whatever the value is
  await setting(page, MODEL).getByRole('button', { name: 'Change', exact: true }).click()
  await expect(dialog(page)).toContainText('Another administrator has to agree before it holds.')
  await expect(dialog(page)).toContainText('A run that has begun goes on with what it began with.')
  await dialog(page).getByLabel(VALUE).fill('{ "connection": "own",\n "model": "newer" ')
  await dialog(page).getByLabel(REASON).fill('Newer')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toContainText('This is not JSON.')
  await expectAccessible(page)
  await dialog(page).getByLabel(VALUE).fill('{ "connection": "own", "model": "newer", "prices": { "input": "1.00", "output": "2.00" } }')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(waiting(page)).toContainText(/model\s*Now\s*made-up\s*Then\s*newer/)
  await waiting(page).getByRole('button', { name: 'Take it back' }).click()
  await dialog(page).getByLabel(REASON).fill('Not yet')
  await dialog(page).getByRole('button', { name: 'Take it back now' }).click()
  await expect(waiting(page)).toHaveCount(0)
  await hears(page, 'You took your change back.')
  await expect(setting(page, MODEL)).toContainText('made-up, over the connection own')
  await others.close()
})

test('two save at the same moment: the second one reads what the first one made of it, and their words stay', async ({ context, browser, bench }) => {
  const { page } = await open(bench, context, 'gallery')
  const others = await browser.newContext()
  const { page: theirs } = await open(bench, others, 'gallery', { name: 'Max Müller' })
  for (const [one, value, reason] of [[page, '10', 'Quicker'], [theirs, '50', 'Slower']] as const) {
    await setting(one, DAYS).getByRole('button', { name: 'Change', exact: true }).click()
    await dialog(one).getByLabel(VALUE).fill(value)
    await dialog(one).getByLabel(REASON).fill(reason)
  }
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(entry(page, 1)).toContainText('Quicker')
  await dialog(theirs).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(theirs)).toContainText('Somebody else has changed it in the meantime.')
  await expect(dialog(theirs)).toContainText(/Adam Admin was faster, with change 1\..*Reason: Quicker.*This holds now:\s*10/s)
  await expect(dialog(theirs).getByLabel(VALUE)).toHaveValue('50')
  await expect(dialog(theirs).getByLabel(REASON)).toHaveValue('Slower')
  await expect(all(theirs).getByRole('listitem', { includeHidden: true })).toHaveCount(1)
  await expectAccessible(theirs)
  // now they know it, and want theirs all the same
  await dialog(theirs).getByRole('button', { name: 'Save' }).click()
  await expect(entry(theirs, 2)).toContainText('Slower')
  await expect(entry(theirs, 1)).toContainText('Quicker')
  // both pages show the same
  await page.reload()
  await expect(setting(page, DAYS)).toContainText('50')
  await others.close()
})

test('what the file locks has no button, a value of a newer version is shown, and both the file and the page stand there', async ({ context, bench }) => {
  const { page, id } = await open(bench, context, 'chancery')
  const requests = setting(page, 'Requests of an outside agent in a minute')
  await expect(requests).toContainText('Fixed in the settings file. No page can change it.')
  await expect(requests.getByRole('button')).toHaveCount(0)
  const answer = await page.request.put(`${bench.address}/api/v1/areas/chancery/settings/doorRequestsPerMinute`, { data: { value: 10, replaces: null, reason: 'x' }, headers: { origin: new URL(bench.address).origin } })
  expect([answer.status(), (await answer.json()).error.reason]).toEqual([403, 'locked'])

  await bench.tell('settings', { area: 'chancery', by: id, changes: [{ name: 'models.main', value: { connection: 'own', model: 'newer' }, reason: 'Newer' }] })
  await bench.tell('newerSetting', { area: 'chancery', by: id })
  await page.reload()
  await expect(setting(page, MODEL)).toContainText('newer, over the connection own')
  await expect(setting(page, MODEL)).toContainText('Set here. The settings file has it too, and what is set here holds.')
  await expect(setting(page, MODEL)).toContainText('In the settings file: made-up, over the connection own')
  await expect(setting(page, 'colours.main')).toContainText('This version of the Runtime does not know this setting.')
  await expect(setting(page, 'colours.main')).toContainText('Change 2 does not hold.')
  await expect(setting(page, 'colours.main').getByRole('button')).toHaveCount(0)
  await expect(entry(page, 2)).toContainText('From a newer version')
  await expect(entry(page, 2)).not.toContainText('Holds now')
  await expectAccessible(page)
  for (const strange of ['77', '0', 'abc', '%3Cb%3E', '99999999999999999999']) {
    await page.goto(`${bench.address}/areas/chancery/changes/${strange}`)
    await expect(main(page).getByRole('alert')).toBeVisible()
  }
})

/** What a button does that changes something. With every part on, the page also counts the changes, and those buttons only read. */
const DOES = ALL_ON ? { name: /^(Agree|Refuse|Change$|Go back to this|Leave it|Save|Take |Add |Remove|Delete)/ } : {}
test('an auditor reads and changes nothing, everybody else has no such page, and an area without the part neither', async ({ context, browser, bench }) => {
  const { id } = await bench.signInAs(await browser.newContext(), 'Adam', { foyer: ADMIN })
  await bench.tell('settings', { area: 'foyer', by: id, changes: [{ name: 'confirmWithinDays', value: 10, reason: 'One' }, { name: 'confirmWithinDays', value: 11, reason: 'Two' }, { name: 'pageOwners', value: ['finance-lead'], reason: 'Three' }] })
  const { page } = await open(bench, context, 'foyer', { name: 'Audrey Auditor', roles: ['auditor'] })
  await expect(waiting(page)).toContainText('Adam asked for it')
  await expect(entry(page, 1)).toContainText('One')
  await expect(main(page).getByRole('button', DOES)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/foyer/changes/1`)
  await expect(main(page)).toContainText('One')
  await expect(main(page).getByRole('button', DOES)).toHaveCount(0)
  for (const role of ['operator', 'approver', 'builder', 'finance-lead']) {
    const other = await browser.newContext()
    const { page: theirs } = await open(bench, other, 'foyer', { name: 'Somebody', roles: [role] })
    await expect(theirs.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(theirs.getByRole('navigation').getByRole('link', { name: 'Changes' })).toHaveCount(0)
    await expect(main(theirs)).not.toContainText('One')
    for (const path of ['settings', 'settings/changes', 'settings/changes/1', 'settings/proposals']) expect([role, path, (await theirs.request.get(`${bench.address}/api/v1/areas/foyer/${path}`)).status()]).toEqual([role, path, 403])
    await other.close()
  }
  const without = await browser.newContext()
  await bench.asWritten('finance')
  const { page: none } = await open(bench, without, 'finance')
  await expect(none.getByRole('navigation').getByRole('link', { name: 'Agents' })).toBeVisible()
  await expect(none.getByRole('navigation').getByRole('link', { name: 'Changes' })).toHaveCount(0)
  await expect(main(none)).not.toContainText('Settings of this area')
  await without.close()
})

const STRANGE = `<b>Kündigungsfrist</b> 🗓️ مرحبا ${'Donaudampfschifffahrt'.repeat(9)}`

test('1,000 changes: the page is there in a second, and people find one of them', { tag: '@speed' }, async ({ context, bench }) => {
  test.setTimeout(90_000)
  const { page, id } = await open(bench, context, 'registry', { name: `Ödön <i>Admin</i> ${'x'.repeat(170)}` })
  const usual = Array.from({ length: 990 }, (_, i) => ({ name: 'confirmWithinDays', value: (i % 60) + 1, reason: `No. ${i + 1}` }))
  await bench.tell('settings', { area: 'registry', by: id, changes: [{ name: 'models.main', value: { connection: 'own', model: 'x'.repeat(190), prices: { input: '1.00', output: '2.00' } }, reason: STRANGE }, ...usual, ...Array.from({ length: 9 }, (_, i) => ({ name: 'content', value: { own: [{ name: 'projects', words: Array.from({ length: 50 + i }, (_, n) => `Projekt ${n}`) }] }, reason: `Words ${i}` }))] })
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    const begin = performance.now()
    await page.goto(`${bench.address}/areas/registry/changes`)
    await expect(entry(page, 1000)).toBeVisible()
    took.push(performance.now() - begin)
  }
  took.sort((a, b) => a - b)
  console.log(`The page with 1,000 changes: ${Math.round(took[10]!)} ms in the middle, ${Math.round(took[18]!)} ms p95`)
  expect(took[18]).toBeLessThan(1000)

  await expect(all(page).getByRole('listitem')).toHaveCount(50)
  await all(page).getByRole('button', { name: 'The next ones' }).click()
  await expect(entry(page, 950)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'All changes' })).toBeFocused()
  await all(page).getByRole('button', { name: 'The newest ones' }).click()
  await expect(entry(page, 1000)).toBeVisible()
  // a word of the reason, and signs that mean something to a database
  const search = all(page).getByLabel('A setting, a person or a word of the reason')
  await search.fill('kündigungsfrist')
  await search.press('Enter')
  await expect(all(page).getByRole('listitem')).toHaveCount(1)
  await expect(entry(page, 1)).toContainText(STRANGE)
  await expect(search).toBeFocused()
  await search.fill('%_\\')
  await search.press('Enter')
  await expect(all(page)).toContainText('No change fits this search.')
  await search.fill('')
  await all(page).getByRole('combobox', { name: 'Setting' }).selectOption({ label: 'Rules for personal data, keys and hidden orders in texts' })
  await all(page).getByRole('button', { name: 'Find' }).click()
  await expect(all(page).getByRole('listitem')).toHaveCount(9)
  await expectAccessible(page)
  await page.reload()
  await expect(all(page).getByRole('listitem')).toHaveCount(9)
  // what came into a list, and not all of it twice
  await entry(page, 1000).getByRole('link').click()
  await expect(main(page)).toContainText(/words\s*Added\s*Projekt 57/)
  await expect(main(page).getByRole('region', { name: 'What it made different' })).not.toContainText('Projekt 56')
  await page.goBack()
  await expect(all(page).getByRole('listitem')).toHaveCount(9)

  // long names, on a phone and in both languages: nothing is cut, and nothing hangs over
  await page.goto(`${bench.address}/areas/registry/changes?search=${encodeURIComponent('kündigungsfrist')}`)
  await expect(entry(page, 1)).toBeVisible()
  for (const language of ['English', 'Deutsch']) {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('combobox', { name: /Language|Sprache/ }).selectOption({ label: language })
    await expect(page.getByRole('heading', { level: 1, name: language === 'Deutsch' ? 'Änderungen' : 'Changes' })).toBeVisible()
    for (const [scheme, width] of [['light', 1440], ['dark', 1280], ['light', 640], ['dark', 390], ['light', 320]] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      await expectAccessible(page)
    }
  }
})

test('slow, broken and signed out: the page says it, and what somebody has written stays', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'salon')
  await expect(all(page)).toContainText(NOTHING)
  await setting(page, DAYS).getByRole('button', { name: 'Change', exact: true }).click()
  await dialog(page).getByLabel(VALUE).fill('33')
  await dialog(page).getByLabel(REASON).fill('Longer holidays')
  const save = dialog(page).getByRole('button', { name: 'Save' })
  const isPut = (url: URL) => url.pathname.endsWith('/settings/confirmWithinDays')

  await page.route(isPut, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } }))
  await save.click()
  await expect(dialog(page).getByRole('alert').last()).toContainText('r-42')
  await expect(dialog(page).getByLabel(VALUE)).toHaveValue('33')
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('Longer holidays')
  await page.unroute(isPut)

  // five seconds, and an impatient person
  let sent = 0
  await page.route(isPut, async (route) => {
    sent++
    await new Promise((done) => setTimeout(done, 5000))
    await route.fallback()
  })
  await save.dblclick()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Being sent…')
  await expect(entry(page, 1)).toContainText('Longer holidays')
  expect(sent).toBe(1)
  await page.unroute(isPut)
  await expect(all(page).getByRole('listitem')).toHaveCount(1)

  // a slow list says that it is on its way
  await page.route(/\/settings\/changes/, async (route) => {
    await new Promise((done) => setTimeout(done, 1500))
    await route.fallback()
  })
  await page.reload()
  await expect(all(page)).toContainText('Loading…')
  await expect(entry(page, 1)).toBeVisible()

  // Escape closes what was opened last, and nothing happened
  await setting(page, DAYS).getByRole('button', { name: 'Change', exact: true }).click()
  await dialog(page).getByLabel(VALUE).fill('34')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setting(page, DAYS).getByRole('button', { name: 'Change', exact: true })).toBeFocused()
  await setting(page, DAYS).getByRole('button', { name: 'Change', exact: true }).click()
  await expect(dialog(page).getByLabel(VALUE)).toHaveValue('34')
})

test('a moment stands in the time zone of the area, also in the hour that comes twice', async ({ context, bench }) => {
  const { page, id } = await open(bench, context, 'salon')
  await bench.tell('settings', { area: 'salon', by: id, changes: [{ name: 'confirmWithinDays', value: 51, reason: 'A' }] })
  const change = (number: number, at: string) => ({ number, name: 'confirmWithinDays', by: { id, name: 'Adam' }, approvedBy: null, at, reason: 'x', replaces: null, backTo: null })
  await page.route(/\/settings\/changes/, (route) => route.fulfill({ json: { timeZone: 'Europe/Berlin', next: null, changes: [change(2, '2026-10-25T01:30:00.000Z'), change(1, '2026-10-25T00:30:00.000Z')] } }))
  await page.route(/\/settings$/, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ json: { ...(await answer.json()), timeZone: 'Europe/Berlin' } })
  })
  await page.reload()
  await expect(entry(page, 1)).toContainText('25 Oct 2026, 02:30 (GMT+2)')
  await expect(entry(page, 2)).toContainText('25 Oct 2026, 02:30 (GMT+1)')
  await expect(all(page)).toContainText('All times in the time zone Europe/Berlin.')
})
