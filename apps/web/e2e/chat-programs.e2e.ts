/**
 * Settings, Chat programs (DOR-4, docs/cloud/chat-programs.md) in the browser, with made-up answers of the platform (support/chat-programs.ts):
 *
 * - Over the page of Slack (DOR-5): the file of the app, its rights, told no, let in. What the app lacks by its name, an app that somebody took out, a shared channel.
 * - Microsoft Teams (DOR-6): the address for the bot, what is wrong with a field, each word of Microsoft, a certificate, the app file, which team did not agree.
 * - Nothing there, connect, a refused login, pause, a new login, what went wrong, remove. A channel: repository, people by name, what it shows.
 * - Answers about data in a channel (USE-4): off in one save, in both themes and on a phone; not there without the company map.
 * - Two who change the same thing. What happens in the chat program meanwhile. An answer that takes long, one that is lost. 1,000 channels. A name of 200 characters.
 * - A member who may not change it. The page behind the link of the bot. The keyboard alone. 390 and 360 px, axe in both themes.
 * - The switch off.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from './support/downloads.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { accountOf, answerChat, comesBackTo, PEOPLE, RIGHTS, roomOf, setChatPrograms, setChatProgramsWhole, TEAM_RIGHT, TEAMS_FILE, TEAMS_PLACE, teamWorld } from './support/chat-programs.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setChatPrograms(page.request, org, true)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.chatPrograms.${key}`, values)
const pathOf = (org: TestOrg) => `/o/${org.slug}/settings/chat-programs`
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const program = (page: Page, kind: string) => page.locator(`[data-chat-program="${kind}"]`)
const table = (page: Page, name: string) => page.getByRole('table', { name })
const room = (page: Page, name: string) => table(page, words('rooms.title')).getByRole('row').filter({ hasText: name })
const person = (page: Page, name: string) => table(page, words('people.title')).getByRole('row').filter({ hasText: name })
const told = (page: Page) => page.locator('[data-chat-told]')
async function open(page: Page, org: TestOrg): Promise<void> {
  await page.goto(pathOf(org))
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
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true })
}

test('from nothing to a program that works, pauses, gets a new login and is removed', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const world = await answerChat(page, org, { list: { ...teamWorld().list, items: [], mine: [] } })
  await open(page, org)
  await expect(page.getByText(words('empty'))).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'empty')
  await page.locator('[data-chat-connect]').click()
  const form = dialog(page, 'chat-connect')
  await form.locator('[data-choice="way:line"]').check()
  await expect(form.locator('[data-chat-connect-now]')).toBeEnabled()
  await form.locator('[data-chat-connect-now]').click()
  // nothing entered: the first field says so and has the focus, and nothing was sent
  await expect(form.locator('[data-chat-field="botToken"]')).toBeFocused()
  await expect(form.getByText(words('connect.missing'))).toHaveCount(2)
  expect(world.sent.filter(({ path }) => path !== 'chat-programs/prepare')).toEqual([])
  await expect(form.locator('[data-chat-field="botToken"]')).toHaveAttribute('type', 'password')
  await form.locator('[data-chat-field="botToken"]').fill(' made-up-token ')
  await form.locator('[data-chat-field="appToken"]').fill('made-up-secret')
  world.refuse('chat-programs', 409, 'conflict', { reason: 'login', word: 'invalid_auth' })
  await page.keyboard.press('Enter')
  await expect(form.locator('[data-chat-refused]')).toContainText(words('refused.login', { title: 'Slack', word: 'invalid_auth' }))
  await inBothThemes(page)
  await shot(page, 'connect')
  // what was typed is still there
  await expect(form.locator('[data-chat-field="appToken"]')).toHaveValue('made-up-secret')
  await form.locator('[data-chat-connect-now]').click()
  await expect(form).toBeHidden()
  expect(world.sent.at(-1)!.body).toEqual({ kind: 'slack', way: 'line', programId: expect.stringMatching(/^[0-9a-f-]{36}$/), fields: { botToken: 'made-up-token', appToken: 'made-up-secret' } })
  await expect(told(page)).toHaveText(words('told.connected', { name: 'Slack · acme' }))
  const slack = program(page, 'slack')
  await expect(slack).toHaveAttribute('data-state', 'works')
  await expect(page.getByText(words('rooms.empty'))).toBeVisible()
  await slack.locator('[data-chat-pause]').click()
  await expect(slack).toHaveAttribute('data-state', 'paused')
  await expect(slack.locator('[data-chat-note]')).toHaveText(words('note.paused'))
  await slack.locator('[data-chat-pause]').click()
  await expect(slack).toHaveAttribute('data-state', 'works')
  // the platform opens the line itself, so there is no address to look up
  await expect(slack.locator('[data-chat-address]')).toHaveCount(0)
  await slack.locator('[data-chat-problems]').click()
  await expect(slack.locator('[data-chat-problem-list="0"]')).toHaveText(words('problem.none'))
  await slack.locator('[data-chat-login]').click()
  await expect(form.getByRole('heading', { name: words('connect.againTitle', { name: 'Slack · acme' }) })).toBeVisible()
  // the way that it has is chosen, and what is left empty stays
  await expect(form.locator('[data-choice="way:line"]')).toBeChecked()
  await expect(form.getByText(words('connect.keeps'))).toBeVisible()
  await form.locator('[data-choice="way:address"]').check()
  await expect(form.getByText(words('connect.keeps'))).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(slack.locator('[data-chat-login]')).toBeFocused()
  await slack.locator('[data-chat-remove]').click()
  await dialog(page, 'chat-remove').getByRole('button', { name: words('remove.confirm') }).click()
  await expect(page.getByText(words('empty'))).toBeVisible()
  await expect(told(page)).toHaveText(words('told.removed', { name: 'Slack · acme' }))
})

test('over the page of Slack: the file of the app, what it may do, told no there, then let in', async ({ page, org, consoleGuard, requestGuard }) => {
  requestGuard.allow('https://slack.test')
  consoleGuard.allow(/status of 409/)
  const { kinds } = teamWorld().list
  const world = await answerChat(page, org, { list: { items: [], mine: [], mayChange: true, kinds: kinds.slice(0, 1) } })
  await open(page, org)
  const form = dialog(page, 'chat-connect')
  const begin = async () => {
    await page.locator('[data-chat-connect]').click()
    await form.locator('[data-chat-field="clientId"]').fill('1000.2000')
    await form.locator('[data-chat-field="clientSecret"]').fill('made-up-secret')
  }
  await begin()
  await expect(form.locator('[data-choice="way:address"]')).toBeChecked()
  expect(world.sent.at(-1)).toEqual({ method: 'POST', path: 'chat-programs/prepare', body: { kind: 'slack', way: 'address' } })
  const file = page.waitForEvent('download')
  await form.locator('[data-chat-file]').click()
  expect((await file).suggestedFilename()).toBe('nexgile-slack-app.json')
  await expect(form.locator('[data-chat-make]')).toHaveAttribute('href', /^https:\/\/slack\.test\/apps\?manifest_json=%7B/)
  await form.locator('[data-chat-all-rights] summary').click()
  await expect(form.locator('[data-chat-rights="all"] li')).toHaveCount(3)
  await expect(form.locator('[data-chat-rights="all"]')).toContainText('files:readReads pictures and files that belong to a task.')
  await inBothThemes(page)
  await shot(page, 'connect-slack')
  // each thing that is refused has a sentence that says what to do
  for (const [details, sentence] of [[{ reason: 'other_workspace' }, 'word.otherWorkspace'], [{ reason: 'login', word: 'bad_client_secret' }, 'word.badSecret'], [{ reason: 'changed_meanwhile' }, 'word.changedMeanwhile']] as const) {
    world.refuse('chat-programs', 409, 'conflict', details)
    await form.locator('[data-chat-connect-now]').click()
    await expect(form.locator('[data-chat-refused]')).toHaveText(words(sentence))
  }
  await expect(form.locator('[data-chat-field="clientSecret"]')).toHaveValue('made-up-secret')
  await expect(form.locator('[data-chat-connect-now]')).toHaveText(words('connect.goThere', { title: 'Slack' }))
  await form.locator('[data-chat-connect-now]').click()
  await page.getByRole('link', { name: 'Cancel' }).click()
  await expect(page.locator('[data-chat-installed="no"]')).toHaveText(words('installed.denied'))
  // said once: the address has nothing of it any more
  await expect(page).toHaveURL(new RegExp(`${pathOf(org)}$`))
  await begin()
  await expect(page.locator('[data-chat-installed]')).toHaveCount(0)
  await form.locator('[data-chat-connect-now]').click()
  world.comesIn!()
  await page.getByRole('link', { name: 'Allow' }).click()
  await expect(page.locator('[data-chat-installed="ok"]')).toHaveText(words('installed.ok'))
  await expect(program(page, 'slack')).toHaveAttribute('data-state', 'works')
  await page.reload()
  await expect(program(page, 'slack')).toBeVisible()
  await expect(page.locator('[data-chat-installed]')).toHaveCount(0)
})

test('Microsoft Teams: the address for the bot, what is wrong with a field, and once it is connected the app file', async ({ page, org, context, browserName, consoleGuard }) => {
  consoleGuard.allow(/status of 40[09]/)
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const world = await answerChat(page, org, { list: { ...teamWorld().list, items: [], mine: [] } })
  await open(page, org)
  await page.locator('[data-chat-connect]').click()
  const form = dialog(page, 'chat-connect')
  await form.locator('[data-choice="kind:teams"]').check()
  await expect(form.getByRole('link', { name: words('connect.guide', { title: 'Microsoft Teams' }) })).toHaveAttribute('href', '/guides/cowork-teams')
  // first the bot there, which needs the address from here
  const address = form.locator('[data-chat-step="1"] [data-told="chat-endpoint"]')
  await expect(address).toContainText(/https:\/\/app\.nexgile\.test\/api\/v1\/webhooks\/chat\/[0-9a-f-]{36}/)
  await address.getByRole('button').click()
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^https:\/\/app\.nexgile\.test\/api\/v1\/webhooks\/chat\/[0-9a-f-]{36}$/)
  await expect(form.locator('[data-chat-file]')).toHaveCount(0)
  await expect(form.locator('[data-choice="way:secret"]')).toBeChecked()
  const [appId, tenant, secret, send] = [form.locator('[data-chat-field="appId"]'), form.locator('[data-chat-field="tenant"]'), form.locator('[data-chat-field="secret"]'), form.locator('[data-chat-connect-now]')]
  await expect(send).toBeEnabled()
  await send.click()
  await expect(appId).toBeFocused()
  await expect(form.getByText(words('connect.missing'))).toHaveCount(3)
  await appId.fill('0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9')
  await tenant.fill('fabrikam.test')
  await secret.fill('made-up-secret')
  // what the platform says of one field stands under it, and the focus is there; the page says nothing beside it
  world.refuse('chat-programs', 400, 'validation_failed', [{ path: 'body.fields.secret', message: 'This is the number of the secret.' }])
  await send.click()
  await expect(form.getByText('This is the number of the secret.')).toBeVisible()
  await expect(secret).toBeFocused()
  await expect(secret).toHaveAttribute('aria-invalid', 'true')
  await expect(secret).toHaveAccessibleDescription(/This is the number of the secret\./)
  await expect(form.locator('[data-chat-refused]')).toHaveCount(0)
  await inBothThemes(page)
  await shot(page, 'teams-field')
  await secret.fill('made-up-secret-2')
  await expect(form.getByText('This is the number of the secret.')).toHaveCount(0)
  // each word of Microsoft that is known has a sentence that says what to do
  for (const [word, sentence] of [['unauthorized_client', 'badApp'], ['invalid_client', 'badProof'], ['no_such_tenant', 'badTenant'], ['secret_ended', 'secretEnded']] as const) {
    world.refuse('chat-programs', 409, 'conflict', { reason: 'login', word })
    await send.click()
    await expect(form.locator('[data-chat-refused]')).toHaveText(words(`word.${sentence}`))
  }
  await inBothThemes(page)
  await shot(page, 'teams-connect')
  await form.locator('[data-choice="way:certificate"]').check()
  await expect(secret).toHaveCount(0)
  await expect(appId).toHaveValue('')
  const certificate = form.locator('[data-chat-field="certificate"]')
  // a line break stays in it, and Enter does not send it
  await certificate.fill('-----BEGIN CERTIFICATE-----')
  await certificate.press('Enter')
  await certificate.pressSequentially('made up')
  await expect(certificate).toHaveValue('-----BEGIN CERTIFICATE-----\nmade up')
  await appId.fill('0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9')
  await tenant.fill('fabrikam.test')
  await inBothThemes(page)
  await shot(page, 'teams-certificate')
  await send.click()
  await expect(form).toBeHidden()
  expect(world.sent.at(-2)).toMatchObject({ path: 'chat-programs', body: { kind: 'teams', way: 'certificate', fields: { appId: '0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9', tenant: 'fabrikam.test', certificate: '-----BEGIN CERTIFICATE-----\nmade up' } } })

  // the next step stands open on the card, because nobody finds the bot without its file
  const card = program(page, 'teams')
  await expect(card).toHaveAttribute('data-state', 'works')
  const part = card.locator('[data-chat-app-file]')
  await expect(part.locator('[data-chat-app-place]')).toHaveAttribute('href', TEAMS_PLACE)
  const coming = page.waitForEvent('download')
  await part.locator('[data-chat-file]').click()
  const file = await coming
  expect(file.suggestedFilename()).toBe('nexgile-teams-app.zip')
  // its bytes, and not the text that they came in
  expect(new Uint8Array(await readFile(await savedAt(file)))).toEqual(TEAMS_FILE)
  await inBothThemes(page)
  await shot(page, 'teams-file')
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `the app file at ${width} px`)
    await expectNoSeriousViolations(page)
    await shot(page, `teams-file-${width}`)
  }
  const button = card.locator('[data-chat-file-open]')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await button.click()
  await expect(part).toHaveCount(0)
  await button.click()
  // the file of this press first: otherwise its request can be the one that is refused, and the next one works
  await expect(part.locator('[data-chat-file]')).toBeVisible()
  world.refuse('chat-programs/prepare', 503, 'unavailable')
  consoleGuard.allow(/status of 503/)
  await button.click()
  await button.click()
  await expect(part.getByRole('button', { name: en('cloud.common.retry') })).toBeVisible()
  await part.getByRole('button', { name: en('cloud.common.retry') }).click()
  await expect(part.locator('[data-chat-file]')).toBeVisible()
  // a new login: the bot is there already, and the same address with it
  await card.locator('[data-chat-login]').click()
  await expect(form.getByRole('heading', { name: words('bot.againTitle') })).toBeVisible()
  await expect(form.locator('[data-choice="way:certificate"]')).toBeChecked()
  await expect(form.getByText(words('connect.keeps'))).toBeVisible()
  await expectNoSidewaysScroll(page, 'a new login of Teams at 360 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'teams-login-360')
})

test('Microsoft Teams: which team did not agree, an administrator who blocked the app, a secret that ended, and people by their number', async ({ page, org }) => {
  await page.clock.install()
  const world = await answerChat(page, org)
  const teams = world.list.items[1]!
  world.people.push({ person: null, accounts: [{ ...world.people[3]!.accounts[0]!, id: randomUUID(), name: 'R. Berg', outsideId: '3f0c/8d1e-77/29:1x_z', state: 'asked' }] })
  await open(page, org)
  const card = program(page, 'teams')
  const missing = card.locator('[data-chat-rights="missing"]')
  await expect(missing).toContainText(TEAM_RIGHT.why)
  await expect(missing.locator('[data-chat-right-where]')).toHaveText(words('missingIn', { where: 'Support and Finance' }))
  await expect(card.locator('[data-chat-app-page]')).toHaveCount(0)
  await expect(person(page, 'R. Berg')).toContainText('8d1e-77')
  await expect(person(page, 'R. Berg')).not.toContainText('3f0c')
  await inBothThemes(page)
  await shot(page, 'teams-missing')
  for (const [word, sentence, appPage, place] of [
    ['BotDisabledByAdmin', 'word.blockedByAdmin', TEAMS_PLACE, 'Teams admin center'], ['secret_ended', 'word.secretEnded', 'https://entra.microsoft.com/#view/a/b', 'Microsoft Entra'], ['invalid_client', 'note.login', 'https://entra.microsoft.com/#view/a/b', 'Microsoft Entra'],
  ] as const) {
    world.list.items = world.list.items.map((one) => (one.id === teams.id ? { ...one, state: 'login', word, missing: [], appPage } : one))
    await page.clock.runFor(31_000)
    await expect(card.locator('[data-chat-note]')).toContainText(words(sentence, { title: 'Microsoft Teams' }))
    await expect(card.getByRole('link', { name: words('do.appPage', { title: place }) })).toHaveAttribute('href', appPage)
  }
  await inBothThemes(page)
  await shot(page, 'teams-login')
})

test('the sign-in ends while the form is filled in: afterwards the text is there again, and a secret is nowhere', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  await setChatProgramsWhole(page.request, org)
  await page.goto(pathOf(org))
  await page.locator('[data-chat-connect]').click()
  const form = dialog(page, 'chat-connect')
  await form.locator('[data-chat-field="clientId"]').fill('1000200030004.1000200030005')
  await form.locator('[data-chat-field="clientSecret"]').fill('nobody-keeps-this')
  await form.locator('[data-chat-field="signingSecret"]').fill('nobody-keeps-that')
  await signInEnds(page, form.locator('[data-chat-connect-now]'))
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain('nobody-keeps')
  await signInAs(page, org.owner.email, pathOf(org))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: '1000200030004.1000200030005' })).toBeVisible()
  await expect(page.locator('[data-kept-typing]')).not.toContainText('nobody-keeps')
})

test('what the app lacks stands there by its name; an app that somebody took out is told without a reload, and is connected again', async ({ page, org }) => {
  await page.clock.install()
  const world = await answerChat(page, org)
  const [slack] = world.list.items
  Object.assign(slack!, { state: 'missing', missing: RIGHTS.slice(2).map((right) => ({ ...right, where: [] })) })
  world.rooms.unshift(roomOf(slack!, 'with-a-partner', { isShared: true, shows: { reports: true, code: true, cost: true } }))
  await open(page, org)
  const card = program(page, 'slack')
  await expect(card.locator('[data-chat-note]')).toHaveText(words('note.rights_one', { title: 'Slack' }))
  await expect(card.locator('[data-chat-rights="missing"]')).toHaveText('files:readReads pictures and files that belong to a task.')
  await expect(card.locator('[data-chat-app-page]')).toHaveAttribute('href', /^https:\/\/slack\.test\/apps\/A0MADEUP\/oauth$/)
  // another company reads the channel too: whatever is chosen there, it sees the state and the link
  const shared = room(page, 'with-a-partner')
  await expect(shared.locator('[data-chat-shared]')).toHaveText(words('room.shared'))
  await expect(shared.locator('[data-chat-shows]')).toHaveText(words('shows.onlyState'))
  await inBothThemes(page)
  await shot(page, 'missing')
  await shared.locator('[data-chat-change]').click()
  await expect(dialog(page, 'chat-room').getByText(words('shows.sharedHint'))).toBeVisible()
  await page.keyboard.press('Escape')

  world.list.items = world.list.items.map((one) => (one.id === slack!.id ? { ...one, state: 'login', word: 'app_uninstalled', missing: [] } : one))
  await page.clock.runFor(31_000)
  await expect(card).toHaveAttribute('data-state', 'login')
  await expect(card.locator('[data-chat-note]')).toContainText(words('note.gone', { title: 'Slack' }))
  await expect(card.locator('[data-chat-login]')).toHaveText(words('do.again'))
  await inBothThemes(page)
  await shot(page, 'removed')
  await card.locator('[data-chat-login]').click()
  await expect(dialog(page, 'chat-connect').getByRole('heading', { name: words('connect.againTitle', { name: 'Slack · acme' }) })).toBeVisible()
  expect(world.sent.at(-1)).toMatchObject({ path: 'chat-programs/prepare', body: { programId: slack!.id } })
})

test('a team with two programs: channels, who may start, whose account is whose', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const world = await answerChat(page, org)
  await page.setViewportSize({ width: 1440, height: 1_500 })
  await open(page, org)
  await expect(program(page, 'teams')).toContainText(words('state.missing'))
  await expect(program(page, 'teams').locator('[data-chat-note]')).toHaveText(words('note.consents'))
  await expect(program(page, 'teams').locator('[data-chat-rights="missing"]')).toContainText('ChannelMessage.Read.Group')
  await expect(room(page, 'dev-orders')).toContainText('acme/shop')
  await expect(room(page, 'dev-orders').locator('[data-chat-shows]')).toHaveText('Reports, no code, no cost')
  await expect(room(page, 'team-backend').locator('[data-chat-who]')).toHaveText(words('who.people_other', { count: 2 }))
  await expect(room(page, 'management').getByRole('img', { name: words('room.private') })).toBeVisible()
  await expect(room(page, 'old-project')).toContainText(words('room.archived'))
  await expect(person(page, 'Dana Bright').locator('[data-chat-account="linked"]')).toHaveCount(2)
  await expect(person(page, 'mstone')).toContainText('U04KMSTONE')
  await expect(person(page, 'mstone')).toContainText(words('account.refused_other', { count: 2 }))
  await inBothThemes(page)
  await shot(page, 'team')
  // the repository, two people by name, code: all in one save
  await room(page, 'dev-orders').locator('[data-chat-change]').click()
  const form = dialog(page, 'chat-room')
  await expect(form.locator('[data-chat-save]')).toBeDisabled()
  await form.locator('[data-chat-repository]').selectOption({ label: 'acme/website' })
  await form.getByRole('radio', { name: words('who.some') }).check()
  await expect(form.locator('[data-chat-nobody]')).toBeVisible()
  await expect(form.locator('[data-chat-save]')).toBeDisabled()
  for (const one of PEOPLE.slice(0, 2)) await form.locator('[data-chat-add-person]').selectOption({ label: one.displayName })
  await expect(form.locator('[data-chat-named="2"]')).toBeVisible()
  await form.locator('[data-chat-shows-switch="code"]').check()
  await inBothThemes(page)
  await shot(page, 'channel')
  // somebody else was faster: said, and what they did is shown before anything is written over it
  const changed = world.rooms.find((r) => r.name === 'dev-orders')!
  world.rooms = world.rooms.map((r) => (r === changed ? { ...r, repository: world.repositories[1]!, version: r.version + 1 } : r))
  await form.locator('[data-chat-save]').click()
  await expect(form.getByText(words('refused.changed'))).toBeVisible()
  await expect(form.locator('[data-chat-repository] option:checked')).toHaveText('acme/backend')
  await expect(form.locator('[data-chat-save]')).toBeDisabled()
  await form.locator('[data-chat-repository]').selectOption('')
  await form.locator('[data-chat-save]').click()
  await expect(form).toBeHidden()
  expect(world.sent.at(-1)!.body).toEqual({ repositoryId: null, version: changed.version + 1 })
  await expect(room(page, 'dev-orders')).toContainText(words('room.asks'))
  await expect(told(page)).toHaveText(words('told.room', { name: 'dev-orders' }))
  // one's own account, and somebody else's
  const mine = page.locator('[data-chat-mine="linked"]')
  await mine.locator('[data-chat-unlink]').click()
  await dialog(page, 'chat-unlink').getByRole('button', { name: words('unlink.confirm') }).click()
  await expect(mine).toHaveCount(0)
  await person(page, 'Sam Okafor').locator('[data-chat-unlink]').click()
  await expect(dialog(page, 'chat-unlink')).toContainText(words('unlink.titleOf', { name: 'Sam Okafor', program: 'Slack · acme' }))
  await dialog(page, 'chat-unlink').getByRole('button', { name: words('unlink.confirm') }).click()
  await expect(person(page, 'Sam Okafor').locator('[data-chat-account="linked"]')).toHaveCount(0)
})

test('answers about data in a channel: what it means stands beside it, it goes off in one save, and without the company map it is not there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  const world = await answerChat(page, org)
  const shows = (name: string, data: boolean | undefined) => { world.rooms = world.rooms.map((r) => (r.name === name ? { ...r, shows: { reports: r.shows.reports, code: r.shows.code, cost: r.shows.cost, ...(data !== undefined && { data }) } } : r)) }
  for (const name of ['dev-orders', 'Support']) shows(name, true)
  await page.setViewportSize({ width: 1440, height: 1_200 })
  await open(page, org)
  await expect(room(page, 'dev-orders').locator('[data-chat-shows]')).toHaveText(`Reports, no code, no cost, ${words('shows.withData')}`)
  const form = dialog(page, 'chat-room')
  const data = form.locator('[data-chat-shows-switch="data"]')
  // without the company map the platform does not name it
  await room(page, 'team-backend').locator('[data-chat-change]').click()
  await expect(form.locator('[data-chat-shows-switch="cost"]')).toBeVisible()
  await expect(data).toHaveCount(0)
  await page.keyboard.press('Escape')

  for (const size of [{ width: 1440, height: 1_200 }, { width: 390, height: 844 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(size)
    await room(page, 'dev-orders').locator('[data-chat-change]').click()
    await expect(form.getByRole('checkbox', { name: words('shows.data') })).toBeChecked()
    await expect(data).toHaveAccessibleDescription(words('shows.dataHint'))
    await data.scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `a channel with answers about data at ${size.width} px`)
    await inBothThemes(page)
    await shot(page, `channel-data-${size.width}`)
    if (size.width > 360) await page.keyboard.press('Escape')
  }
  // with the keyboard; the first time it is lost on the way, and what was chosen stays
  await data.focus()
  await page.keyboard.press('Space')
  await expect(data).not.toBeChecked()
  const { id } = world.rooms.find((r) => r.name === 'dev-orders')!
  world.refuse(`chat-rooms/${id}`, 503, 'unavailable')
  await form.locator('[data-chat-save]').click()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(data).not.toBeChecked()
  await form.locator('[data-chat-save]').click()
  await expect(form).toBeHidden()
  expect(world.sent.at(-1)!.body).toEqual({ shows: { data: false }, version: 1 })
  await expect(room(page, 'dev-orders').locator('[data-chat-shows]')).toHaveText(`Reports, no code, no cost, ${words('shows.noData')}`)
  await expect(room(page, 'Support').locator('[data-chat-shows]')).toContainText(words('shows.withData'))
})

test('an answer that takes long shows that it waits; a lost one has a sentence and Try again, and what was chosen stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 5\d\d/)
  const world = await answerChat(page, org)
  world.refuse('chat-programs', 500, 'internal')
  await open(page, org)
  await page.getByRole('button', { name: en('web.shell.retry') }).click()
  await expect(program(page, 'slack')).toBeVisible()
  await room(page, 'dev-orders').locator('[data-chat-change]').click()
  const form = dialog(page, 'chat-room')
  await form.locator('[data-chat-shows-switch="cost"]').check()
  const letGo = world.hold()
  world.refuse(world.rooms[0]!.id, 503, 'unavailable')
  await form.locator('[data-chat-save]').click()
  await expect(form.locator('[data-chat-save]')).toHaveText(words('saving'))
  await expect(form.locator('[data-chat-save]')).toBeDisabled()
  letGo()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(form.locator('[data-chat-shows-switch="cost"]')).toBeChecked()
  await form.locator('[data-chat-save]').click()
  await expect(form).toBeHidden()
  expect(world.sent.filter((one) => one.method === 'PATCH')).toHaveLength(2)
})

test('what happens in the chat program meanwhile is there without a reload: a new channel, a person; a read that is lost takes nothing away', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const world = await answerChat(page, org)
  const [slack] = world.list.items
  await open(page, org)
  await expect(room(page, 'dev-orders')).toBeVisible()
  await expect(room(page, 'shop-bugs')).toHaveCount(0)
  world.rooms.push(roomOf(slack!, 'shop-bugs'))
  world.people.push({ person: null, accounts: [accountOf(slack!, 'new.colleague', { state: 'refused', refused: 1 })] })
  await comesBackTo(page, room(page, 'shop-bugs'))
  await expect(person(page, 'new.colleague')).toBeVisible()
  // nobody asked for this read, so nobody is told that it failed
  world.refuse('chat-rooms', 500, 'internal')
  const lost = page.waitForResponse((answer) => answer.url().includes('/chat-rooms') && answer.status() === 500)
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
  await lost
  await expect(room(page, 'shop-bugs')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('1,000 channels: 50 at a time, found by name, and there soon after the press; a name of 200 characters stays whole', async ({ page, org }) => {
  const team = teamWorld()
  const slack = team.list.items[0]!
  const long = `ü🎉<b>שלום</b>${'x'.repeat(180)}`
  const world = await answerChat(page, org, { ...team, rooms: [roomOf(slack, long), ...Array.from({ length: 999 }, (_, i) => roomOf(slack, `channel-${i}`))] })
  await open(page, org)
  await expect(room(page, long)).toBeVisible()
  await expectNoSidewaysScroll(page, 'a name of 200 characters')
  const times: number[] = []
  for (let i = 0; i < 5; i += 1) {
    await page.goto(`/o/${org.slug}/settings/automations`)
    const link = page.getByRole('link', { name: en('web.settings.chatPrograms.title') })
    await expect(link).toBeVisible()
    const at = Date.now()
    await link.click()
    await expect(room(page, 'channel-3').first()).toBeVisible()
    times.push(Date.now() - at)
  }
  test.info().annotations.push({ type: 'content after ms, 1,000 channels', description: times.join(', ') })
  console.info(`[chat-programs] content of the page with 1,000 channels after ${times.join(', ')} ms`)
  expect(await table(page, words('rooms.title')).getByRole('row').count()).toBe(51)
  await page.getByRole('searchbox', { name: words('rooms.search') }).fill('channel-998')
  await expect(room(page, 'channel-998')).toHaveCount(1)
  await expect(table(page, words('rooms.title')).getByRole('row')).toHaveCount(2)
  await page.getByRole('searchbox', { name: words('rooms.search') }).fill('no such one')
  await expect(page.getByText(en('web.settings.table.noMatch'))).toBeVisible()
  expect(world.sent).toEqual([])
})

test('who may not change it sees the programs, the channels and their own account, and no button that would be refused', async ({ page, org }) => {
  const team = teamWorld()
  await answerChat(page, org, { ...team, list: { ...team.list, mayChange: false } })
  await open(page, org)
  await expect(program(page, 'slack')).toBeVisible()
  await expect(page.getByText(words('adminsOnly'))).toBeVisible()
  await expect(page.locator('[data-chat-mine="linked"]')).toBeVisible()
  for (const button of ['connect', 'pause', 'login', 'remove', 'change', 'check', 'problems']) await expect(page.locator(`[data-chat-${button}]`)).toHaveCount(0)
  await expect(page.getByText(words('people.title'))).toHaveCount(0)
})

test('the link of the bot: whose account it becomes, the number, and that it is linked', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  const world = await answerChat(page, org, { list: { ...teamWorld().list, mine: [] } })
  const [slack] = world.list.items
  const accountId = '00000000-0000-4000-8000-0000000000aa'
  const secret = 'made-up_secret-'.repeat(3)
  const sent: unknown[] = []
  const endsAt = new Date(Date.now() + 600_000).toISOString()
  let isOver = false
  await page.route('**/chat-links/*', async (route) => {
    sent.push(route.request().postDataJSON())
    if (isOver) return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'x', requestId: accountId } } })
    return route.fulfill({ json: route.request().url().endsWith('/look') ? { accountId, title: 'Slack', program: 'acme', account: 'dana', endsAt, replaces: 'dana.old' } : { code: '012345', endsAt } })
  })
  await page.goto(`/o/${org.slug}/connect-chat#${secret}`)
  await expect(page.locator('[data-chat-link]')).toContainText('dana of acme (Slack)')
  // the secret is gone from the address and the history
  expect(new URL(page.url()).hash).toBe('')
  await expect(page.getByText(words('link.replaces', { account: 'dana.old' }))).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'link')
  await page.locator('[data-chat-claim]').click()
  await expect(page.locator('[data-chat-code]')).toHaveText('012 345')
  await expect(page.locator('[data-chat-code]')).toBeFocused()
  await inBothThemes(page)
  await shot(page, 'number')
  world.list.mine = [{ accountId, programId: slack!.id, name: 'dana', linkedAt: new Date().toISOString() }]
  await expect(page.locator('[data-chat-linked]')).toBeVisible()
  await expect(page.getByRole('link', { name: words('link.settings') })).toHaveAttribute('href', pathOf(org))
  expect(sent).toEqual([{ token: secret }, { token: secret }])
  // used up, and an address without a secret
  isOver = true
  await page.goto('about:blank')
  await page.goto(`/o/${org.slug}/connect-chat#${secret}`)
  await expect(page.locator('[data-chat-link-problem]')).toHaveText(words('link.over'))
  await page.reload()
  await expect(page.getByText(words('link.missing'))).toBeVisible()
})

test('with the keyboard alone: a channel is opened, changed and saved, and the focus comes back to its button', async ({ page, org }) => {
  await answerChat(page, org)
  await open(page, org)
  const change = room(page, 'Support').locator('[data-chat-change]')
  await change.focus()
  await page.keyboard.press('Enter')
  const form = dialog(page, 'chat-room')
  await expect(form.locator('[data-chat-repository]')).toBeVisible()
  await form.locator('[data-chat-shows-switch="reports"]').focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  await expect(form).toBeHidden()
  await expect(room(page, 'Support').locator('[data-chat-shows]')).toHaveText('No reports, no code, no cost')
  await expect(change).toBeFocused()
})

for (const width of [390, 360]) {
  test(`at ${width} px each row is a card of its own and nothing scrolls sideways`, async ({ page, org }) => {
    await page.setViewportSize({ width, height: 844 })
    await answerChat(page, org)
    await open(page, org)
    await expect(room(page, 'dev-orders')).toBeVisible()
    await expectNoSidewaysScroll(page, `the page at ${width} px`)
    await inBothThemes(page)
    await shot(page, `phone-${width}`)
    const buttons = await page.locator('main button:visible').evaluateAll((all) => all.map((b) => ({ name: b.textContent, height: b.getBoundingClientRect().height })).filter(({ height }) => height < 40))
    expect(buttons).toEqual([])
    await room(page, 'dev-orders').locator('[data-chat-change]').click()
    await expect(dialog(page, 'chat-room').locator('[data-chat-repository]')).toBeVisible()
    await expectNoSidewaysScroll(page, `a channel at ${width} px`)
    await inBothThemes(page)
    await shot(page, `phone-${width}-channel`)
    await page.keyboard.press('Escape')
    await page.locator('[data-chat-connect]').click()
    const connect = dialog(page, 'chat-connect')
    await expect(connect.locator('[data-chat-file]')).toBeVisible()
    await connect.locator('[data-chat-all-rights] summary').click()
    await expectNoSidewaysScroll(page, `the form at ${width} px`)
    await inBothThemes(page)
    await shot(page, `phone-${width}-connect`)
  })
}

test('a personal space: nobody else is there to choose, and no word is about an organisation', async ({ org, browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  await setChatProgramsWhole(page.request, space)
  try {
    const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('main, [role="dialog"]').allInnerTexts().then((all) => all.join('\n').replaceAll(/Adam Admin|olivia\.owner|An owner of the team/g, '')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague/i)
    await open(page, space)
    await expect(page.getByText(words('empty'))).toBeVisible()
    await speaksOfNoOrganisation('nothing there yet')
    const all = teamWorld()
    await answerChat(page, space, all)
    await page.reload()
    await expect(program(page, 'slack')).toBeVisible()
    await expect(room(page, all.rooms[0]!.name!)).toBeVisible()
    await expect(page.getByRole('columnheader', { name: words('column.who') })).toHaveCount(0)
    await expect(table(page, words('people.title'))).toHaveCount(0)
    await speaksOfNoOrganisation('a program with its channels')
    for (const [opens, name] of [['[data-chat-change]', 'chat-room'], ['[data-chat-login]', 'chat-connect'], ['[data-chat-remove]', 'chat-remove']] as const) {
      await page.locator(opens).first().click()
      await expect(dialog(page, name)).toBeVisible()
      await expect(dialog(page, name).locator('[data-choice^="who:"]')).toHaveCount(0)
      await speaksOfNoOrganisation(name)
      await page.keyboard.press('Escape')
      await expect(dialog(page, name)).toBeHidden()
    }
  } finally {
    await setChatPrograms(page.request, space, false)
    await context.close()
  }
})

test('with the switch off nothing of it is there: not in the menu, and its addresses say that it is off', async ({ page, org }) => {
  await setChatPrograms(page.request, org, false)
  await page.goto(`/o/${org.slug}/settings/automations`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: en('web.settings.chatPrograms.title') })).toHaveCount(0)
  for (const address of [pathOf(org), `/o/${org.slug}/connect-chat#${'x'.repeat(40)}`]) {
    await page.goto(address)
    await expect(page.getByText(en('web.flags.disabled'))).toBeVisible()
  }
})
