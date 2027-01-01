/** What a person hears who does not see the page, when something happens without a press of theirs or when two things come together. `buttons.e2e.ts` has it for each button. */
import { expect, test } from './support/bench.ts'
import { BUTTONS } from './support/buttons.ts'
import { heardOn, isHeardInOrder, listen } from './support/heard.ts'
import { MOVES } from './support/moves.ts'
import { STORIES } from './support/stories.ts'

for (const [name, { open, hears, not, behind }] of Object.entries(STORIES)) {
  test(name, async ({ bench, context }) => {
    await listen(context)
    const { page, act } = await open(bench, context)
    // what came with the page is noted a moment after it stands there (`listen`)
    await page.waitForTimeout(100)
    const before = (await heardOn(page)).length
    // both of two that follow at once are given to the screen reader
    await act(async () => {})
    const said = async (): Promise<string[]> => (await heardOn(page)).slice(before).filter(({ by, text }) => (by === 'voice' || by === 'alert') && !behind?.test(text)).map(({ text }) => text)
    const wanted = [...new Map(hears.map((one) => [one.source, one])).values()]
    await expect.poll(async () => (await said()).filter((text) => wanted.some((one) => one.test(text))).length).toBe(hears.length)
    expect((await said()).map((text) => wanted.find((one) => one.test(text))?.source ?? text)).toEqual(hears.map(({ source }) => source))
    if (not) expect((await said()).filter((text) => not.test(text))).toEqual([])
  })
}

for (const [name, open] of Object.entries(MOVES)) {
  test(name, async ({ bench, context }) => {
    await listen(context)
    const { page, steps } = await open(bench, context)
    for (const { press, hears } of steps) {
      const before = (await heardOn(page)).length
      await press()
      const said = async (): Promise<string[]> => (await heardOn(page)).slice(before).filter(({ by }) => by !== 'focus').map(({ text }) => text)
      await expect.poll(async () => isHeardInOrder(await said(), hears), { message: String(hears) }).toBe(true)
    }
  })
}

test('what became of a press is read out after the heading of the page that it leads to, also when the code of that page comes late', async ({ bench, context }) => {
  await listen(context)
  const { page, button, shows } = await BUTTONS['a run that is repeated']!.open(bench, context)
  // Each file is read before it is run. A browser has it in its store then, but not for a page whose questions a test takes
  const come = new Set<string>()
  await page.route(/\/assets\/[^/]+\.js$/, async (route) => {
    const file = route.request().url()
    if (!come.has(file)) await page.waitForTimeout(900)
    come.add(file)
    await route.continue()
  })
  await button().click()
  await shows()
  const heard = async () => (await heardOn(page)).filter(({ by }) => by === 'focus' || by === 'voice').map(({ by, text }) => `${by}: ${text}`)
  await expect.poll(async () => (await heard()).at(-1)).toBe('voice: The new run has begun.')
  expect((await heard()).filter((one) => one.includes('The new run has begun.'))).toHaveLength(1)
  expect((await heard()).at(-2)).toMatch(/^focus: Run/)
})

/** Each list in which people look for something: its area and page, the roles, the name of its field, and what stands there when nothing fits. */
const LISTS: Record<string, { at: string; roles: string[]; field: string; nothing: string }> = {
  agents: { at: 'echo/agents?search=xyz', roles: ['operator'], field: 'Name, package or person', nothing: 'No agent fits.' },
  runs: { at: 'finance/runs?search=xyz', roles: ['operator'], field: 'Case, receipt or number of a run', nothing: 'No run fits.' },
  inbox: { at: 'finance/inbox?search=xyz', roles: ['approver'], field: 'Case or number of a run', nothing: 'Nothing that waits for you fits.' },
  people: { at: 'finance/access?person=xyz', roles: ['administrator'], field: 'Name or address', nothing: 'Nobody fits.' },
  keys: { at: 'finance/access?key=xyz', roles: ['administrator'], field: 'Name, or the beginning of the key', nothing: 'No key fits.' },
}
for (const [name, { at, roles, field, nothing }] of Object.entries(LISTS)) {
  test(`the list of ${name} says what a search has brought`, async ({ bench, context }) => {
    const [area] = at.split('/') as [string]
    // the table of runs has another place for its words (`run-table.e2e.ts`)
    if (name === 'runs') await bench.asWritten(area)
    await bench.tell('bookings', { area: 'echo' })
    // what waits for everybody would come into the way of the other tests
    const role = `lead-${crypto.randomUUID().slice(0, 8)}`
    await bench.tell('ask', { role, hours: 20 })
    const { id } = await bench.signInAs(context, `Lea-${name}`, { [area]: [...roles, role] })
    const made = await context.request.post(`${bench.address}/api/v1/areas/${area}/access-keys`, { headers: { origin: new URL(bench.address).origin }, data: { name: `Key of ${id}`, role: 'auditor', endsAt: new Date(Date.now() + 86_400_000).toISOString() } })
    expect(made.ok()).toBe(name === 'keys' || name === 'people')
    await listen(context)
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/${at}`)
    await expect(page.getByRole('main').getByText(nothing)).toBeVisible()
    const said = async (): Promise<string[]> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)
    const search = page.getByRole('searchbox', { name: field })
    await search.fill('')
    await search.press('Enter')
    await expect.poll(said).toEqual([expect.stringMatching(/^The list shows (?:1 entry|\d+ entries)(?:, and there are more)?\.$/)])
    const shows = Number(/\d+/.exec((await said())[0]!)![0])
    await expect(page.getByRole('main').getByRole('listitem').filter({ has: page.getByRole('link').or(page.getByText(/· |Administrator|Approver/)) }).first()).toBeVisible()
    expect(shows).toBeGreaterThan(0)
    await search.fill('xyz')
    await search.press('Enter')
    await expect.poll(said).toEqual([expect.anything(), expect.stringContaining(nothing)])
  })
}

test('the list of releases says what the choice of a package has brought, and "back" too', async ({ bench, context }) => {
  await bench.tell('bookings', { area: 'echo' })
  await bench.signInAs(context, 'Lea', { echo: ['operator'] })
  await listen(context)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/echo/releases?package=xyz`)
  const all = page.getByRole('main').getByRole('region', { name: 'All that are installed' })
  await expect(all.getByText('There is none.')).toBeVisible()
  await all.getByRole('combobox', { name: 'Package' }).selectOption('')
  await all.getByRole('button', { name: 'Show' }).press('Enter')
  await expect(all.getByRole('listitem').first()).toBeVisible()
  const shows = await all.getByRole('listitem').count()
  const said = async (): Promise<string[]> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)
  const sentence = shows === 1 ? 'The list shows 1 entry.' : expect.stringMatching(new RegExp(`^The list shows ${shows} entries(?:, and there are more)?\\.$`))
  await expect.poll(said).toEqual([sentence])
  await page.goBack()
  await expect.poll(said).toEqual([sentence, 'There is none.'])
})

test('a list that changes by itself says what is new, and not again what a search has brought', async ({ bench, context }) => {
  const role = `lead-${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('ask', { role, hours: 20 })
  await bench.signInAs(context, 'Lea', { finance: [role] })
  await listen(context)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/inbox?kind=question`)
  await expect(page.getByRole('main').getByText('Nothing fits this choice.')).toBeVisible()
  await page.getByRole('combobox', { name: 'What' }).selectOption('')
  await page.getByRole('button', { name: 'Show', exact: true }).press('Enter')
  const said = async (): Promise<string[]> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)
  await expect.poll(said).toEqual(['The list shows 1 entry.'])
  await bench.tell('ask', { role, hours: 21 })
  await expect.poll(said).toEqual(['The list shows 1 entry.', 'Show 1 new entry.'])
  await page.getByRole('button', { name: 'Show 1 new entry' }).press('Enter')
  await expect(page.getByRole('main').getByRole('listitem').getByRole('link')).toHaveCount(2)
  expect((await said()).filter((text) => text.startsWith('The list'))).toHaveLength(1)
})

test('the last file that nobody could read goes from its list, and the person hears it also when the base says first that none is left', async ({ bench, context }) => {
  await listen(context)
  const { page, button, shows } = await BUTTONS['the last file that nobody could read, taken off the list']!.open(bench, context)
  await page.route(/\/unreadable(\?|$)/, async (route) => {
    if (route.request().method() === 'GET') await new Promise((done) => setTimeout(done, 1500))
    await route.continue()
  })
  await button().press('Enter')
  await shows()
  await expect.poll(async () => (await heardOn(page)).filter(({ by, text }) => by === 'voice' && text.startsWith('Taken off the list.'))).toHaveLength(1)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})
