/**
 * AUT-8 (#2355, docs/cloud/workstreams-in-chat.md): the card "Workstreams that live in a channel" of Settings, Chat programs, with made-up answers of the platform
 * (support/chat-programs.ts). What the platform answers and says in a channel is tested against its database with the made-up Slack and Teams
 * (`apps/platform-api/src/cowork/chat/__tests__/workstreams-*.integration.ts`), and the whole way with a real workspace in `workstream-in-chat-journey.e2e.ts`.
 *
 * - Connect one: only workspaces in which the person may work, only channels in which one can live, each refusal in words, pressed twice.
 * - When it reports, changed by two at once. What holds one: taken over, let go on. Taken out.
 * - 200 of them, 1,000 workstreams and channels, names of 200 characters, from right to left and with signs of HTML.
 * - The keyboard alone, 390 px, zoom 200 %, axe in both themes. The switch off, and somebody who may not change it. In German, wide and on a phone.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { answerChat, homeOf, PEOPLE, roomOf, setChatPrograms, teamWorld, type ChatWorld } from './support/chat-programs.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { GOAL_FLAG } from './support/goals.ts'
import { said, setLanguages } from './support/languages.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setChatPrograms(page.request, org, true)
  await setFlag(GOAL_FLAG, '--enabled', 'true', '--allow-org', org.slug)
})
test.afterEach(async ({ org }) => { if (!STAGING_DIR()) await setFlag(GOAL_FLAG, '--remove-allow-org', org.slug).catch(() => '') })

const words = (key: string, values?: Record<string, string | number>) => en(`web.chatPrograms.homes.${key}`, values)
const card = (page: Page) => page.locator('section[aria-labelledby="chat-workstreams"]')
const home = (page: Page, name: string) => page.locator(`[data-chat-home="${name}"]`)
const line = (page: Page, name: string) => home(page, name).locator('[data-chat-home-line]')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const pick = (page: Page, name: string) => dialog(page, 'chat-home').locator(`[data-chat-home-pick="${name}"]`)
const told = (page: Page) => page.locator('[data-chat-told]')
const save = (page: Page, name: string) => dialog(page, name).locator('[data-chat-home-save]')
const LONG = 'Fewer '.repeat(33) + 'xy'

async function open(page: Page, org: TestOrg): Promise<void> {
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.chatPrograms.title') })).toBeVisible()
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** For the closing comment: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (!folder) return
  await card(page).evaluate((one) => one.scrollIntoView({ block: 'center' }))
  await page.screenshot({ path: `${folder}/${name}.png` })
}
/** Channels as a team has them, one that ended and one that another company reads too, and two workspaces with their workstreams. */
function buildWorld(): Partial<ChatWorld> {
  const world = teamWorld()
  const slack = world.list.items[0]!
  return {
    ...world,
    rooms: [...world.rooms, roomOf(slack, 'build'), roomOf(slack, 'with-supplier', { isShared: true })],
    workspaces: [
      { id: randomUUID(), name: 'Checkout', workstreams: [{ projectId: 'faster-builds', name: 'Faster builds', goal: 'The build takes under 12 minutes' }, { projectId: 'checkout', name: 'Checkout', goal: null }] },
      { id: randomUUID(), name: 'Website', workstreams: [] },
    ],
  }
}

test('connects a workstream to a channel, changes when it reports, and takes it out', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const world = await answerChat(page, org, buildWorld())
  await open(page, org)
  await expect(page.getByText(words('empty'))).toBeVisible()
  // between the channels and the people
  const order = await page.locator('main h2').allInnerTexts()
  const at = (key: string) => order.indexOf(en(`web.chatPrograms.${key}`))
  expect([at('rooms.title') < at('homes.title'), at('homes.title') < at('people.title')]).toEqual([true, true])
  await inBothThemes(page)
  await page.locator('[data-chat-home-connect]').click()
  const form = dialog(page, 'chat-home')
  // only where they may work, and no channel in which no workstream can live
  await expect(pick(page, 'workspace').getByRole('option')).toHaveText([words('chooseWorkspace'), 'Checkout', 'Website'])
  const rooms = pick(page, 'room').getByRole('option')
  await expect(rooms.filter({ hasText: 'build' })).toHaveCount(1)
  for (const name of ['with-supplier', 'old-project']) await expect(rooms.filter({ hasText: name })).toHaveCount(0)
  await expect(save(page, 'chat-home')).toBeDisabled()
  await pick(page, 'workspace').getByRole('combobox').selectOption({ label: 'Website' })
  await expect(form.getByText(words('noWorkstream'))).toBeVisible()
  await pick(page, 'workspace').getByRole('combobox').selectOption({ label: 'Checkout' })
  await pick(page, 'workstream').getByRole('combobox').selectOption({ label: 'Faster builds · The build takes under 12 minutes' })
  await pick(page, 'room').getByRole('combobox').selectOption({ label: '# build (Slack)' })
  // Mondays at nine, in the time of whoever connects it
  await expect(form.locator('[data-chat-home-day]')).toHaveValue('1')
  await expect(form.locator('[data-chat-home-at]')).toHaveValue('09:00')
  await inBothThemes(page)
  await shot(page, 'connect')
  for (const [reason, key] of [['limits', 'limits'], ['workspace_away', 'away'], ['switched_off', 'off'], ['not_there', 'notThere'], ['shared', 'shared'], ['no_threads', 'noThreads'], ['lives_there', 'livesThere'], ['too_many', 'tooMany']]) {
    world.refuse('chat-workstreams', 409, 'conflict', { reason })
    await save(page, 'chat-home').click()
    await expect(form.getByText(words(`refused.${key}`))).toBeVisible()
  }
  // nothing was lost, and pressed twice it is made once
  world.sent.length = 0
  const go = world.hold()
  await save(page, 'chat-home').click()
  await expect(save(page, 'chat-home')).toBeDisabled()
  await page.keyboard.press('Enter')
  go()
  await expect(form).toBeHidden()
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  expect(world.sent).toEqual([{ method: 'POST', path: 'chat-workstreams', body: { roomId: world.rooms.find((one) => one.name === 'build')!.id, workspaceId: world.workspaces[0]!.id, projectId: 'faster-builds', every: 'week', day: 1, at: '09:00', timeZone: zone } }])
  await expect(told(page)).toHaveText(words('told.connected', { name: 'Faster builds', room: 'build' }))
  await expect(line(page, 'Faster builds')).toHaveText(/^Faster builds →.* # build \(Slack\) · report on Mondays at 9:00.AM, questions at once$/)
  await inBothThemes(page)
  await shot(page, 'connected')

  // each day at half past seven; somebody else was faster, and what was chosen is still there
  await home(page, 'Faster builds').locator('[data-chat-home-change]').click()
  const when = dialog(page, 'chat-home-when')
  await expect(save(page, 'chat-home-when')).toBeDisabled()
  await when.locator('[data-choice="every:day"]').check()
  await expect(when.locator('[data-chat-home-day]')).toHaveCount(0)
  await when.locator('[data-chat-home-at]').fill('07:30')
  world.homes = world.homes.map((one) => ({ ...one, version: one.version + 1 }))
  await save(page, 'chat-home-when').click()
  await expect(when.getByText(en('web.chatPrograms.refused.changed'))).toBeVisible()
  await inBothThemes(page)
  await expect(when.locator('[data-chat-home-at]')).toHaveValue('07:30')
  await expect(async () => {
    await save(page, 'chat-home-when').click({ timeout: 2_000 })
    await expect(when).toBeHidden({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(line(page, 'Faster builds')).toContainText('report each day at 7:30')
  await expect(told(page)).toHaveText(words('told.when', { name: 'Faster builds', room: 'build' }))
  expect(world.homes).toMatchObject([{ every: 'day', at: '07:30' }])

  await home(page, 'Faster builds').locator('[data-chat-home-remove]').click()
  await dialog(page, 'chat-home-remove').getByRole('button', { name: words('remove.confirm') }).click()
  await expect(page.getByText(words('empty'))).toBeVisible()
  await expect(told(page)).toHaveText(words('told.removed', { name: 'Faster builds', room: 'build' }))
})

test('says why one says nothing in its channel, and somebody lets it go on', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 40[39]/)
  const world = buildWorld()
  const [orders, backend, management, , old] = world.rooms!
  const answers = await answerChat(page, org, { ...world, homes: [
    homeOf(world.rooms!.find((one) => one.name === 'build')!, 'Faster builds', { lastAt: new Date(Date.now() - 2 * 86_400_000).toISOString() }),
    homeOf(orders!, 'Left behind', { held: 'nobody', owner: null }), homeOf(backend!, 'Read by all', { held: 'public' }), homeOf(management!, 'With another company', { held: 'shared' }),
    homeOf(old!, 'Without its bot', { held: 'left' }), homeOf(orders!, 'Bot paused', { held: 'paused' }), homeOf(orders!, 'Put away', { held: 'archived' }), homeOf(orders!, 'Deleted', { held: 'gone' }),
    homeOf(orders!, 'Rests', { workstream: { projectId: 'rests', name: 'Rests', isPaused: true } }), homeOf(roomOf(answersProgram(world), null, { isPrivate: true }), 'In secret'),
  ] })
  await open(page, org)
  await expect(home(page, 'Faster builds')).toContainText(PEOPLE[0]!.displayName)
  await expect(home(page, 'Faster builds')).toContainText('2 days ago')
  for (const [name, held] of [['Left behind', 'nobody'], ['Read by all', 'public'], ['With another company', 'shared'], ['Without its bot', 'left'], ['Bot paused', 'paused'], ['Put away', 'archived'], ['Deleted', 'gone']]) {
    await expect(home(page, name!).locator('[data-chat-home-held]')).toHaveText(words(`held.${held}`))
    await expect(home(page, name!).locator('[data-chat-home-take-over]')).toHaveCount(held === 'nobody' || held === 'public' ? 1 : 0)
  }
  await expect(home(page, 'Rests')).toContainText(words('paused'))
  await expect(line(page, 'In secret')).toContainText(en('web.chatPrograms.room.noName'))
  await inBothThemes(page)
  await shot(page, 'held')

  // somebody who may not work in that workspace is told so, and nothing changed
  const { id } = answers.homes.find((one) => one.workstream.name === 'Left behind')!
  answers.refuse(id, 403, 'forbidden')
  await home(page, 'Left behind').locator('[data-chat-home-take-over]').click()
  await expect(home(page, 'Left behind')).toContainText(words('refused.notYours'))
  await home(page, 'Left behind').locator('[data-chat-home-take-over]').click()
  await expect(told(page)).toHaveText(words('told.takenOver', { name: 'Left behind', room: 'dev-orders' }))
  await expect(home(page, 'Left behind').locator('[data-chat-home-held]')).toHaveCount(0)
  expect(answers.sent.at(-1)).toMatchObject({ method: 'PATCH', body: { takeOver: true, version: 1 } })
  await expect(home(page, 'Read by all').locator('[data-chat-home-take-over]')).toHaveText(words('goOn'))

  // ten of them can be searched
  await page.getByRole('searchbox', { name: words('search') }).fill('dev-orders rests')
  await expect(page.locator('[data-chat-home]')).toHaveCount(1)
  await page.getByRole('searchbox', { name: words('search') }).fill('nowhere')
  await expect(card(page).getByText(en('web.settings.table.noMatch'))).toBeVisible()
})

test('a lost answer and a slow one keep what was chosen, and what somebody else did in another tab is told', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (404|5\d\d)/)
  const world = await answerChat(page, org, buildWorld())
  const [build, orders] = ['build', 'dev-orders'].map((name) => world.rooms.find((one) => one.name === name)!)
  world.homes = [homeOf(build!, 'Faster builds'), homeOf(orders!, 'Fewer mistakes')]
  world.refuse('chat-workstreams', 500, 'internal')
  await open(page, org)
  await card(page).getByRole('button', { name: en('web.shell.retry') }).click()
  await expect(page.locator('[data-chat-home]')).toHaveCount(2)

  await page.locator('[data-chat-home-connect]').click()
  await pick(page, 'workspace').getByRole('combobox').selectOption({ label: 'Checkout' })
  await pick(page, 'workstream').getByRole('combobox').selectOption({ label: 'Checkout' })
  await pick(page, 'room').getByRole('combobox').selectOption({ label: '# build (Slack)' })
  const letGo = world.hold()
  world.refuse('chat-workstreams', 503, 'unavailable')
  await save(page, 'chat-home').click()
  await expect(save(page, 'chat-home')).toBeDisabled()
  letGo()
  await expect(dialog(page, 'chat-home').getByRole('alert')).toBeVisible()
  await expect(pick(page, 'workstream').getByRole('combobox')).toHaveValue('checkout')
  await save(page, 'chat-home').click()
  await expect(dialog(page, 'chat-home')).toBeHidden()
  await expect(page.locator('[data-chat-home]')).toHaveCount(3)

  // taken out in another tab: a change says so and shows how it stands, and to take it out once more is no mistake
  await home(page, 'Faster builds').locator('[data-chat-home-change]').click()
  await dialog(page, 'chat-home-when').locator('[data-choice="every:day"]').check()
  world.homes = world.homes.filter((one) => one.workstream.name !== 'Faster builds')
  await save(page, 'chat-home-when').click()
  await expect(dialog(page, 'chat-home-when').getByText(words('refused.gone'))).toBeVisible()
  await expect(home(page, 'Faster builds')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'chat-home-when')).toBeHidden()
  await home(page, 'Fewer mistakes').locator('[data-chat-home-remove]').click()
  world.homes = world.homes.filter((one) => one.workstream.name !== 'Fewer mistakes')
  await dialog(page, 'chat-home-remove').getByRole('button', { name: words('remove.confirm') }).click()
  await expect(dialog(page, 'chat-home-remove')).toBeHidden()
  await expect(page.locator('[data-chat-home]')).toHaveCount(1)

  // there and back, and once more from the beginning: the same stands there
  await page.goto(`/o/${org.slug}/settings/automations`)
  await page.goBack()
  await expect(page.locator('[data-chat-home]')).toHaveCount(1)
  await page.goForward()
  await page.goBack()
  await page.reload()
  await expect(page.locator('[data-chat-home]')).toHaveCount(1)
})

test('two hundred of them, a thousand workstreams and channels, and names of all kinds', async ({ page, org }) => {
  const world = buildWorld()
  const slack = answersProgram(world)
  const odd = [LONG, '🚀 schneller 🐢', 'بناء أسرع', '<b>bold</b> & "quoted"']
  const many = Array.from({ length: 1_000 }, (_, n) => ({ projectId: `w-${n}`, name: odd[n] ?? `Workstream ${n}`, goal: n === 0 ? LONG : null }))
  const rooms = [...odd, ...Array.from({ length: 996 }, (_, n) => `channel-${n}`)].map((name) => roomOf(slack, name))
  await answerChat(page, org, { ...world, rooms, workspaces: [{ id: randomUUID(), name: LONG.slice(0, 80), workstreams: many }], homes: Array.from({ length: 200 }, (_, n) => homeOf(rooms[n]!, odd[n] ?? `Workstream ${n}`)) })
  await open(page, org)
  await expect(page.locator('[data-chat-home]')).toHaveCount(200)
  const times: number[] = []
  for (let i = 0; i < 5; i += 1) {
    await page.goto(`/o/${org.slug}/settings/automations`)
    const link = page.getByRole('link', { name: en('web.settings.chatPrograms.title') })
    await expect(link).toBeVisible()
    const at = Date.now()
    await link.click()
    await expect(page.locator('[data-chat-home]')).toHaveCount(200)
    times.push(Date.now() - at)
  }
  console.info(`[chat-programs] 200 workstreams that live in a channel are there after ${times.join(', ')} ms`)
  for (const name of odd) await expect(line(page, name.replaceAll('"', '\\"'))).toContainText(name.slice(0, 20))
  await expect(page.locator('[data-chat-home] b')).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'two hundred of them')
  await page.getByRole('searchbox', { name: words('search') }).fill('stream channel-150')
  await expect(page.locator('[data-chat-home]')).toHaveCount(1)

  await page.locator('[data-chat-home-connect]').click()
  // the only workspace is chosen already
  const streams = pick(page, 'workstream')
  await expect(streams.getByRole('option')).toHaveCount(101)
  await expect(streams).toContainText(words('more', { number: 100 }))
  await streams.getByRole('searchbox').fill('stream 987')
  await expect(streams.getByRole('option')).toHaveCount(2)
  await streams.getByRole('combobox').selectOption({ label: 'Workstream 987' })
  // what was chosen stays when something else is searched
  await streams.getByRole('searchbox').fill('schneller')
  await expect(streams.getByRole('combobox')).toHaveValue('w-987')
  await pick(page, 'room').getByRole('searchbox').fill('channel-900')
  await expect(pick(page, 'room').getByRole('option')).toHaveCount(2)
  await pick(page, 'room').getByRole('combobox').selectOption({ label: '# channel-900 (Slack)' })
  await pick(page, 'room').getByRole('searchbox').fill('channel-9')
  await expect(pick(page, 'room').getByRole('combobox')).toHaveValue(rooms.find((one) => one.name === 'channel-900')!.id)
  await expect(save(page, 'chat-home')).toBeEnabled()
  await expectNoSidewaysScroll(page, 'a form with a thousand to choose from')
})

test('works with the keyboard alone, on a phone and at a zoom of 200 %', async ({ page, org }) => {
  const world = buildWorld()
  const answers = await answerChat(page, org, { ...world, homes: [homeOf(world.rooms!.find((one) => one.name === 'build')!, 'Faster builds', { held: 'nobody', owner: null, timeZone: 'Pacific/Auckland' })] })
  await open(page, org)
  // the zone stands there when it is another one than the reader's
  await expect(line(page, 'Faster builds')).toContainText('(Pacific/Auckland)')
  for (const size of [{ width: 390, height: 844 }, { width: 720, height: 450 }]) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, 'the page')
    await page.locator('[data-chat-home-connect]').focus()
    await page.keyboard.press('Enter')
    await expect(pick(page, 'room').getByRole('combobox')).toBeVisible()
    await expectNoSidewaysScroll(page, 'the form')
    await inBothThemes(page)
    await shot(page, `connect-${size.width}`)
    await page.keyboard.press('Escape')
    await expect(dialog(page, 'chat-home')).toBeHidden()
    await expect(page.locator('[data-chat-home-connect]')).toBeFocused()
  }
  await home(page, 'Faster builds').locator('[data-chat-home-take-over]').focus()
  await page.keyboard.press('Enter')
  await expect(told(page)).toHaveText(words('told.takenOver', { name: 'Faster builds', room: 'build' }))
  // the button is gone, and the focus is not
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  expect(answers.sent).toHaveLength(1)
})

test('is not there without its switch, and for somebody who may not change it', async ({ page, org }) => {
  const world = buildWorld()
  const answers = await answerChat(page, org, { ...world, list: { ...world.list!, mayChange: false } })
  await open(page, org)
  await expect(page.locator('#chat-people, [data-chat-mine]').first()).toBeVisible()
  await expect(page.locator('#chat-workstreams')).toHaveCount(0)
  answers.list = { ...world.list! }
  await setFlag(GOAL_FLAG, '--remove-allow-org', org.slug)
  await expect(async () => {
    await page.reload()
    await expect(page.locator('#chat-people')).toBeVisible()
    await expect(page.locator('#chat-workstreams')).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 45_000 })
})

const answersProgram = (world: Partial<ChatWorld>) => world.list!.items[0]!

test.describe('for somebody who reads German', () => {
  test.use({ orgOwner: freshOwner('german') })

  test('the card, its form and each reason are in German, and everything has its place', async ({ page, org }) => {
    await setLanguages(page.request, org, true)
    await platformClient(page.request).call('me.update', { body: { language: 'de' } })
    const de = (key: string, values?: Record<string, string | number>) => said('de', `web.chatPrograms.homes.${key}`, values)
    const world = buildWorld()
    const [orders, backend, management, , old] = world.rooms!
    await answerChat(page, org, { ...world, homes: [
      homeOf(world.rooms!.find((one) => one.name === 'build')!, 'Schnellere Übersetzung', { lastAt: new Date(Date.now() - 2 * 86_400_000).toISOString() }),
      homeOf(orders!, 'Left behind', { held: 'nobody', owner: null }), homeOf(backend!, 'Read by all', { held: 'public' }), homeOf(management!, 'With another company', { held: 'shared' }),
      homeOf(old!, 'Without its bot', { held: 'left' }), homeOf(orders!, 'Bot paused', { held: 'paused' }), homeOf(orders!, 'Put away', { held: 'archived' }), homeOf(orders!, 'Deleted', { held: 'gone' }),
      homeOf(orders!, 'Ruht', { workstream: { projectId: 'ruht', name: 'Ruht', isPaused: true } }),
    ] })
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/o/${org.slug}/settings/chat-programs`)
      await hasLoaded(page)
      await expect(page.locator('html')).toHaveAttribute('lang', 'de')
      await expect(card(page).getByRole('heading', { name: de('title') })).toBeVisible()
      await expect(line(page, 'Schnellere Übersetzung')).toContainText(/montags|Montag/i)
      await expect(line(page, 'Schnellere Übersetzung')).toContainText('9:00')
      for (const [name, held] of [['Left behind', 'nobody'], ['Read by all', 'public'], ['With another company', 'shared'], ['Without its bot', 'left'], ['Bot paused', 'paused'], ['Put away', 'archived'], ['Deleted', 'gone']]) {
        await expect(home(page, name!).locator('[data-chat-home-held]')).toHaveText(de(`held.${held}`))
      }
      await expect(home(page, 'Ruht')).toContainText(de('paused'))
      expect(await layoutProblems(page)).toEqual([])
      await shot(page, `german-${width}`)
      await page.locator('[data-chat-home-connect]').click()
      await expect(dialog(page, 'chat-home').getByText(de('roomHint'))).toBeVisible()
      await expect(pick(page, 'workspace').getByRole('option').first()).toHaveText(de('chooseWorkspace'))
      await expectNoSeriousViolations(page)
      expect(await layoutProblems(page)).toEqual([])
      await shot(page, `german-form-${width}`)
      await page.keyboard.press('Escape')
      // in the page and its form stands no text of the English page any more
      for (const key of ['title', 'connect', 'takeOver', 'goOn', 'held.nobody', 'held.shared']) await expect(card(page).getByText(words(key), { exact: true })).toHaveCount(0)
    }
  })
})
