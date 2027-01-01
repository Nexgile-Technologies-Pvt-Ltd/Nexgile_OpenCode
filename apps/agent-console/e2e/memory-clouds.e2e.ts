/** The memory of an area at a cloud (REM-1): what each one does stands there before anybody connects it, and the entries go there, to another one and back without a loss. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

type Cloud = 'agentcore' | 'azurefoundry' | 'vertex' | 'supermemory'
const TITLES = { mem0: 'Mem0', agentcore: 'Bedrock AgentCore', azurefoundry: 'Azure AI Foundry', vertex: 'Vertex AI Memory Bank', supermemory: 'Supermemory' }
const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
const now = (page: Page) => main(page).getByRole('region', { name: 'How it is now' })
const places = (page: Page) => main(page).getByRole('navigation', { name: 'Where memories can lie' })
const service = (page: Page, kind: keyof typeof TITLES) => main(page).getByRole('region', { name: TITLES[kind] })
const dialog = (page: Page) => page.getByRole('dialog')
/** The page takes no press within 0.7 s after it has changed, because that one was meant for what stood there before. */
const settled = (page: Page) => page.waitForTimeout(750)
const REASON = 'We keep the memory of all agents there.'

async function open(bench: Bench, context: BrowserContext, area: string, { path = 'memory/where', roles = ['administrator', 'operator'], name = 'Adam' } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
const remembered = (bench: Bench, area: string, texts: string[], value = unique('C')) => bench.tell('remembered', { area, field: 'customer_id', value, texts }) as Promise<{ id: string }>
const atCloud = async (bench: Bench, kind: Cloud, about: string): Promise<string[]> => ((await bench.tell('memoryCloud', { kind, about })).texts as string[]).toSorted()
const atMem0 = async (bench: Bench, about: string): Promise<string[]> => ((await bench.tell('memoryService', { about })).texts as string[]).toSorted()
/** An administrator fills in what the made-up cloud is. */
async function fill(bench: Bench, page: Page, kind: 'agentcore' | 'vertex'): Promise<void> {
  const { address, place, signIn, key } = await bench.tell('memoryCloud', { kind, fault: 'none' })
  const form = dialog(page)
  if (signIn === 'key') await form.getByLabel('Sign-in').selectOption('With a key')
  await form.getByLabel('Region').fill(place.region)
  if (kind === 'agentcore') await form.getByLabel('Memory', { exact: true }).fill(place.memory)
  else {
    await form.getByLabel('Project').fill(place.project)
    await form.getByLabel('Agent Engine').fill(place.engine)
  }
  if (signIn === 'key') await form.getByLabel('Key', { exact: true }).fill(key)
  await form.getByLabel('Another address (optional)').fill(address)
  await form.getByRole('checkbox', { name: /^I agree that what agents remember/ }).check()
  await form.getByLabel('Reason, for the record').fill(REASON)
}
/** Past the page, as a program would: what the route answers to an administrator. */
async function connectByRoute(bench: Bench, context: BrowserContext, area: string, kind: Cloud) {
  const { key, texts: _texts, ...setting } = await bench.tell('memoryCloud', { kind, fault: 'none' })
  const at = `${bench.address}/api/v1/areas/${area}/memory-service`
  const { offers } = (await (await context.request.get(at)).json()) as { offers: Array<{ id: string; change: number }> }
  return context.request.put(`${at}/${kind}`, { headers: { origin: new URL(bench.address).origin }, data: { ...setting, ...(setting.signIn === 'key' && { key: { value: key } }), replaces: offers.find(({ id }) => id === kind)!.change, reason: REASON } })
}
/** Nobody finds a new entry there, or everybody again: so a move stays in the middle as long as a test looks at it. */
const holdMove = (bench: Bench, kind: Cloud, isHeld: boolean) => bench.tell('memoryCloud', { kind, does: { showsLateMs: isHeld ? 120_000 : 0 } })
async function choose(page: Page, kind: keyof typeof TITLES): Promise<void> {
  await places(page).getByRole('link', { name: TITLES[kind] }).click()
  await expect(places(page).getByRole('link', { name: TITLES[kind] })).toHaveAttribute('aria-current', 'true')
}
async function startOf(page: Page, kind: keyof typeof TITLES): Promise<void> {
  await settled(page)
  await service(page, kind).getByRole('button', { name: `Connect: ${TITLES[kind]}` }).click()
}
async function press(page: Page, button: string, sure = button): Promise<void> {
  await settled(page)
  await now(page).getByRole('button', { name: button, exact: true }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('We try another one.')
  await dialog(page).getByRole('button', { name: sure, exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
}
async function connectMem0(bench: Bench, page: Page): Promise<void> {
  await choose(page, 'mem0')
  await startOf(page, 'mem0')
  await dialog(page).getByLabel('Address').fill((await bench.tell('memoryService', { fault: 'none' })).address)
  await dialog(page).getByLabel('Key', { exact: true }).fill('m0-first')
  await dialog(page).getByRole('checkbox', { name: /^I agree/ }).check()
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(now(page).getByRole('listitem').filter({ hasText: 'Mem0' })).toContainText('Used now', { timeout: 30_000 })
}

test('what a cloud does and what the Runtime does in its place stands there before anybody connects it, and what goes there shows how far it is', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['oriel', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`, `Pays late, ${mark}.`, `Prefers trains, ${mark}.`])
  await listen(context)
  const page = await open(bench, context, area)

  await expect(page.getByRole('heading', { level: 1, name: 'Where memories lie' })).toBeVisible()
  await expect(places(page).getByRole('listitem')).toHaveCount(8)
  await expect(places(page).getByRole('listitem').first()).toContainText('Used now')
  await expect(main(page).getByRole('region', { name: 'Database of this Runtime' })).toContainText('Nothing leaves your network.')
  await choose(page, 'agentcore')
  await expect(page).toHaveURL(/\/memory\/where\?service=agentcore$/)
  const cloud = service(page, 'agentcore')
  await expect(cloud).toContainText('Not connected')
  // the words of the promises are the same for each service
  const promises = [
    /^Whose memory it is\s*(There: )?yes$/,
    /^Waits for a yes\s*(There: )?no\s*(Here: )?we do it$/,
    /^Correct or delete an entry\s*(There: )?yes\s*(Here: )?we check it$/,
    /^Delete a person\s*(There: )?yes\s*(Here: )?we check it$/,
    /^Hold for a legal case\s*(There: )?no\s*(Here: )?we do it$/,
    /^Forgets when its time is over\s*(There: )?no\s*(Here: )?we do it$/,
    /^Finds in the whole area\s*(There: )?yes$/,
    /^Found at once\s*(There: )?after about a minute$/,
  ]
  for (const [index, words] of promises.entries()) await expect(cloud.getByRole('row').nth(index + 1)).toHaveText(words)
  await expect(cloud).toContainText('Its own drawing of facts (memory strategies) stays off')
  await expectAccessible(page)

  await startOf(page, 'agentcore')
  await expect(dialog(page)).toContainText('First the Runtime tries the service with a made-up entry.')
  await expect(dialog(page)).toContainText('Nexgile has tried this with a made-up service, and not with a real account yet.')
  // as the machine nobody types in a key
  await expect(dialog(page).getByLabel('Key', { exact: true })).toHaveCount(0)
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(dialog(page).getByLabel('Region')).toBeFocused()
  await expect(dialog(page)).toContainText('Without this yes, nothing leaves your network.')
  await expectAccessible(page)
  await fill(bench, page, 'agentcore')
  // a place that does not look like one: the words stay, and the sentence stands at its field
  await dialog(page).getByLabel('Memory', { exact: true }).fill('no memory')
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(dialog(page)).toContainText('use the id of the memory')
  await fill(bench, page, 'agentcore')
  await bench.tell('memoryCloud', { kind: 'agentcore', does: { showsLateMs: 2_000 } })
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  await holdMove(bench, 'agentcore', true)
  await expect(now(page).getByRole('progressbar')).toBeVisible()
  await expect(now(page)).toContainText(/[012] of 3 entries are there\. Until all are, agents read from the database of this Runtime\./)
  await expect(places(page).getByRole('listitem').first()).toContainText('Used now')
  await expect(places(page).getByRole('listitem').filter({ hasText: 'Bedrock AgentCore' })).toContainText('On the way there')
  await expectAccessible(page)
  await holdMove(bench, 'agentcore', false)
  await expect(now(page).getByRole('listitem').nth(1)).toHaveText(/^Bedrock AgentCore\s*Used now$/, { timeout: 40_000 })
  await expect(now(page)).toContainText('3 entries stand there. This database keeps a copy of everything.')
  await expect(now(page)).toContainText(new RegExp(`Adam said yes on .*: “${REASON}”`))
  await expect(cloud).toContainText('Tested, works')
  await expect(cloud).toContainText('eu-central-1')
  await expect(cloud).toContainText('With a key')
  expect(await atCloud(bench, 'agentcore', mark)).toEqual([`Pays late, ${mark}.`, `Prefers trains, ${mark}.`, `Wants mail, ${mark}.`])
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  // the key stands nowhere
  const { key } = await bench.tell('memoryCloud', { kind: 'agentcore' })
  await page.goto(`${bench.address}/areas/${area}/changes`)
  await expect(main(page)).toContainText('Memory service “agentcore”')
  expect(await page.content()).not.toContain(key)

  // the whole width of a phone and of a page at 200 %, and the longer words of German
  await page.goto(`${bench.address}/areas/${area}/memory/where`)
  await expect(service(page, 'agentcore')).toBeVisible()
  for (const width of [1440, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await press(page, 'Bring it back')
  await expect(now(page)).toContainText(/Bedrock AgentCore was left on .*, and has deleted everything of this area\./, { timeout: 40_000 })
  expect(await atCloud(bench, 'agentcore', mark)).toEqual([])
})

test('from one service to another: agents go on with the first until every entry is there, somebody can stop it, and then the first one deletes everything', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['moorgate', unique('mark')]
  const texts = [`Pays late, ${mark}.`, `Wants mail, ${mark}.`]
  await remembered(bench, area, texts)
  await listen(context)
  const page = await open(bench, context, area)
  await connectMem0(bench, page)

  await choose(page, 'vertex')
  await startOf(page, 'vertex')
  await expect(dialog(page)).toContainText('Agents go on with Mem0 until every entry is there. Then Mem0 deletes everything of this area.')
  await fill(bench, page, 'vertex')
  await bench.tell('memoryCloud', { kind: 'vertex', does: { showsLateMs: 2_000 } })
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  await holdMove(bench, 'vertex', true)
  await expect(now(page)).toContainText('Until all are, agents go on with Mem0. Nothing gets lost: this database keeps a copy of everything.')
  await expect(now(page).getByRole('listitem').filter({ hasText: 'Mem0' })).toContainText('Used now')
  await expect(now(page).getByRole('progressbar')).toBeVisible()
  // one move at a time
  await choose(page, 'agentcore')
  await expect(service(page, 'agentcore')).toContainText('The memory of this area moves to Vertex AI Memory Bank at this moment.')
  await expect(service(page, 'agentcore').getByRole('button')).toHaveCount(0)
  await expectAccessible(page)

  await press(page, 'Stop')
  await hears(page, 'Agents go on with Mem0.')
  await expect(now(page).getByRole('listitem').filter({ hasText: 'Mem0' })).toContainText('Used now')
  expect(await atMem0(bench, mark)).toEqual(texts)
  await holdMove(bench, 'vertex', false)
  await bench.tell('lookAtMemoryService', { area })
  await expect.poll(() => atCloud(bench, 'vertex', mark), { timeout: 40_000 }).toEqual([])
  await expect(now(page).getByRole('listitem')).toHaveCount(2, { timeout: 60_000 })

  // and this time to its end
  await choose(page, 'vertex')
  await startOf(page, 'vertex')
  await fill(bench, page, 'vertex')
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(now(page).getByRole('listitem').filter({ hasText: 'Vertex AI Memory Bank' })).toContainText('Used now', { timeout: 40_000 })
  await expect(service(page, 'vertex')).toContainText('Role, no key')
  await expect(service(page, 'vertex')).toContainText('europe-west4')
  expect(await atCloud(bench, 'vertex', mark)).toEqual(texts)
  await expect.poll(() => atMem0(bench, mark), { timeout: 40_000 }).toEqual([])
  await expect(now(page).getByRole('listitem')).toHaveCount(2, { timeout: 40_000 })
  // the memory of a person is asked for as before
  await page.goto(`${bench.address}/areas/${area}/memory`)
  await expect(main(page).getByRole('region', { name: 'Where memory is kept' })).toContainText('What agents remember in this area leaves your network and goes to Vertex AI Memory Bank.')
  await page.goBack()
  await press(page, 'Bring it back')
  await expect.poll(() => atCloud(bench, 'vertex', mark), { timeout: 40_000 }).toEqual([])
})

test('everything comes back in the middle of a move, and the page says it in German on a phone', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['lychgate', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  const page = await open(bench, context, area)
  await connectMem0(bench, page)
  await bench.tell('memoryCloud', { kind: 'azurefoundry', does: { showsLateMs: 2_000 } })
  const connected = await connectByRoute(bench, context, area, 'azurefoundry')
  expect(await connected.json()).toMatchObject({ state: 'connected' })
  await holdMove(bench, 'azurefoundry', true)
  await page.reload()
  await expect(now(page).getByRole('progressbar')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 720 })
  await fits(page)
  await expectAccessible(page)
  await page.getByLabel('Language').selectOption({ label: 'Deutsch' })
  await expect(main(page).getByRole('region', { name: 'Wie es jetzt ist' }).getByRole('progressbar')).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await fits(page)
  }
  await page.getByLabel('Sprache').selectOption({ label: 'English' })
  await page.setViewportSize({ width: 1280, height: 720 })
  await press(page, 'Bring everything back')
  await expect(now(page).getByRole('listitem').first()).toHaveText(/^Database of this Runtime\s*Used now$/)
  await expect.poll(() => atMem0(bench, mark), { timeout: 40_000 }).toEqual([])
  await holdMove(bench, 'azurefoundry', false)
  await bench.tell('lookAtMemoryService', { area })
  await expect.poll(() => atCloud(bench, 'azurefoundry', mark), { timeout: 40_000 }).toEqual([])
})

test('Stop, pressed a moment too late, takes nothing away: the question says that everything has moved', async ({ context, bench }) => {
  test.setTimeout(120_000)
  const [area, mark] = ['weirside', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  const page = await open(bench, context, area)
  await connectMem0(bench, page)
  await bench.tell('memoryCloud', { kind: 'vertex', does: { showsLateMs: 2_000 } })
  expect(await (await connectByRoute(bench, context, area, 'vertex')).json()).toMatchObject({ state: 'connected' })
  await holdMove(bench, 'vertex', true)
  await page.reload()
  await settled(page)
  await now(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('It stays where it was.')
  // this page hears nothing of it
  await page.route('**/memory-service', (route) => route.abort())
  await holdMove(bench, 'vertex', false)
  const state = async (): Promise<string> => (await (await context.request.get(`${bench.address}/api/v1/areas/${area}/memory-service`)).json()).service?.id
  await expect.poll(state, { timeout: 40_000 }).toBe('vertex')
  await dialog(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(dialog(page)).toContainText('Everything has moved to Vertex AI Memory Bank in the meantime, and agents read there. There is nothing to stop any more.')
  await expectAccessible(page)
  expect([await state(), await atCloud(bench, 'vertex', mark)]).toEqual(['vertex', [`Wants mail, ${mark}.`]])
  await page.unroute('**/memory-service')
  await page.reload()
  await press(page, 'Bring it back')
  await expect.poll(() => atCloud(bench, 'vertex', mark), { timeout: 40_000 }).toEqual([])
})

test('Supermemory needs a key and nothing else, says what it does, takes the entries, and gives them back', async ({ context, bench }) => {
  test.setTimeout(120_000)
  const [area, mark] = ['purlin', unique('mark')]
  // the second is what this service would take for the address of a page
  await remembered(bench, area, [`Wants mail, ${mark}.`, `https://acme.example/${mark}`])
  const page = await open(bench, context, area)
  await expect(places(page).getByRole('listitem').filter({ hasText: 'Supermemory' })).toContainText('Its cloud')
  await choose(page, 'supermemory')
  const cloud = service(page, 'supermemory')
  await expect(cloud.getByRole('row', { name: /^Forgets when its time is over/ })).toHaveText(/no\s*(Here: )?we do it$/)
  await expect(cloud.getByRole('row', { name: /^Found at once/ })).toContainText('after about a minute')
  await expect(cloud).toContainText('Its own drawing of facts (taskType: memory) stays off')
  await startOf(page, 'supermemory')
  const form = dialog(page)
  await expect(form.getByRole('link', { name: 'Where to find it' })).toHaveAttribute('href', 'https://console.supermemory.ai')
  await expect(form.getByLabel('Sign-in')).toHaveCount(0)
  await expect(form.getByLabel('Region')).toHaveCount(0)
  await expectAccessible(page)
  const { address, key } = await bench.tell('memoryCloud', { kind: 'supermemory', fault: 'none' })
  await form.getByLabel('Address').fill(address)
  await form.getByLabel('Key', { exact: true }).fill('sm_of-somebody-else')
  await form.getByRole('checkbox', { name: /^I agree that what agents remember in this area leaves our network and goes to Supermemory/ }).check()
  await form.getByLabel('Reason, for the record').fill(REASON)
  await settled(page)
  await form.getByRole('button', { name: 'Try it and connect' }).click()
  await expect(form).toContainText('The service does not take this key', { timeout: 20_000 })
  expect(await atCloud(bench, 'supermemory', mark)).toEqual([])
  await form.getByLabel('Key', { exact: true }).fill(key)
  await settled(page)
  await form.getByRole('button', { name: 'Try it and connect' }).click()
  await expect(form).toHaveCount(0, { timeout: 40_000 })
  await expect(now(page).getByRole('listitem').filter({ hasText: 'Supermemory' })).toContainText('Used now', { timeout: 40_000 })
  await expect(now(page)).toContainText('2 entries stand there.')
  expect(await atCloud(bench, 'supermemory', mark)).toEqual([`Wants mail, ${mark}.`, `https://acme.example/${mark}`])
  await expectAccessible(page)
  await press(page, 'Bring it back')
  await expect.poll(() => atCloud(bench, 'supermemory', mark), { timeout: 40_000 }).toEqual([])
  await expect(now(page)).toContainText('Database of this Runtime')
})

test('what somebody changes or deletes in the pages of the cloud is said, and an administrator decides', async ({ context, bench }) => {
  test.setTimeout(120_000)
  const [area, mark] = ['brickyard', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`, `Pays late, ${mark}.`, `Prefers trains, ${mark}.`])
  const page = await open(bench, context, area)
  expect(await (await connectByRoute(bench, context, area, 'azurefoundry')).json()).toMatchObject({ state: 'connected' })
  await page.reload()
  await expect(now(page)).toContainText('3 entries stand there.', { timeout: 40_000 })
  await bench.tell('memoryCloud', { kind: 'azurefoundry', change: { [`Pays late, ${mark}.`]: 'Pays never.' }, take: [`Wants mail, ${mark}.`] })
  await bench.tell('lookAtMemoryService', { area })
  await expect(now(page)).toContainText('Somebody has changed or deleted 2 entries there.', { timeout: 40_000 })
  await expectAccessible(page)
  await now(page).getByRole('link', { name: 'Look at them' }).click()
  await expect(main(page)).toContainText('Changed there')
  await expect(main(page)).toContainText('Deleted there')
  await main(page).getByRole('checkbox', { name: 'All on this page' }).check()
  await settled(page)
  await main(page).getByRole('button', { name: 'Write them there again' }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('Nobody should have changed them.')
  await dialog(page).getByRole('button', { name: 'Write them there again' }).click()
  await expect(main(page)).toContainText('Everything stands there as it stands here.')
  await expect.poll(() => atCloud(bench, 'azurefoundry', mark), { timeout: 40_000 }).toEqual([`Pays late, ${mark}.`, `Prefers trains, ${mark}.`, `Wants mail, ${mark}.`])
})

test('an administrator who may not read what agents remember connects a service all the same, and sees no entry', async ({ context, bench, browser }) => {
  test.setTimeout(120_000)
  const [area, mark] = ['yeoford', unique('mark')]
  const { id } = await remembered(bench, area, [`Wants mail, ${mark}.`, `Pays late, ${mark}.`])
  const page = await open(bench, context, area, { roles: ['administrator'], path: 'memory' })
  // the page is the one about themselves, and says above it where memory is kept
  await expect(page.getByRole('heading', { level: 1, name: 'What is kept about me' })).toBeVisible()
  const card = main(page).getByRole('region', { name: 'Where memory is kept' })
  await expect(card).toContainText('Database of this Runtime')
  await expectAccessible(page)
  await card.getByRole('link', { name: 'Where memories lie' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Where memories lie' })).toBeVisible()
  await choose(page, 'agentcore')
  await startOf(page, 'agentcore')
  await fill(bench, page, 'agentcore')
  await dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(now(page).getByRole('listitem').nth(1)).toHaveText(/^Bedrock AgentCore\s*Used now$/, { timeout: 40_000 })
  await expect(now(page)).toContainText('2 entries stand there.')

  // somebody changes one there: how many are other stands here, and whoever may read them looks at them
  await bench.tell('memoryCloud', { kind: 'agentcore', change: { [`Pays late, ${mark}.`]: 'Pays never.' } })
  await bench.tell('lookAtMemoryService', { area })
  await expect(now(page)).toContainText('Somebody has changed or deleted', { timeout: 60_000 })
  await expect(now(page).getByRole('link', { name: 'Look at them' })).toHaveCount(0)
  await expect(now(page).getByRole('button', { name: 'Bring it back' })).toBeVisible()
  for (const path of [`memory/${id}`, 'memory/service', 'memory']) {
    await page.goto(`${bench.address}/areas/${area}/${path}`)
    await expect(page.getByRole('heading', { level: 1, name: 'What is kept about me' })).toBeVisible()
    await expect(main(page)).not.toContainText(mark)
  }
  for (const path of ['memory', `memory/${id}`, 'memory-service-differences']) expect((await context.request.get(`${bench.address}/api/v1/areas/${area}/${path}`)).status()).toBe(403)

  // whoever has no role for it sees neither the card nor the page
  const others = await browser.newContext()
  const ben = await open(bench, others, area, { roles: ['builder'], name: 'Ben', path: 'memory/where' })
  await expect(ben.getByRole('heading', { level: 1, name: 'What is kept about me' })).toBeVisible()
  await expect(main(ben).getByRole('region', { name: 'Where memory is kept' })).toHaveCount(0)
  await others.close()
})

test('where the settings file names the services, the page says that this one is not among them, and its route refuses too', async ({ context, bench }) => {
  const area = 'millrace'
  const page = await open(bench, context, area)
  await choose(page, 'vertex')
  await expect(service(page, 'vertex')).toContainText('Whoever runs the Runtime has said in the settings file that this area does not use this service.')
  await expect(service(page, 'vertex').getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  const refused = await connectByRoute(bench, context, area, 'vertex')
  expect({ status: refused.status(), says: await refused.text() }).toEqual({ status: 400, says: expect.stringContaining('memory.services') })
  await choose(page, 'mem0')
  await expect(service(page, 'mem0').getByRole('button', { name: 'Connect: Mem0' })).toBeVisible()
})
