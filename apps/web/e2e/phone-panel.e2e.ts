/**
 * MCH-8: phones for the apps that a workspace builds, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them),
 * whose phones are made up (`infra/dev/fake-android`), and with the switch `cloud.phone_emulator` on for the test's organisation.
 * What happens when something breaks is in `phone-recovery.e2e.ts`; the workspace, its app and its phone are in `support/phone.ts`.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { autoModeVerdict, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type AddMember, type TestOrg } from './support/fixtures.ts'
import { ConsoleGuard } from './support/guards.ts'
import { orgsGoneElsewhere } from './support/people.ts'
import { rescueCutLoads } from './support/load.ts'
import {
  APP, button, isLive, message, openPhones, panel, part, phoneWorkspace, picture, readFile, recordPhone, screenOf, sent, setLicence, shot, start, touch, turnOff, turnOn, UPRIGHT, WATCH, type PhoneLog,
} from './support/workspace-phone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { inTerminal, NARROW, newChat, togglePanel, toolResults, WIDE, type Target } from './support/screen.ts'
import { askedBy, gate, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, deleteWorkspaces, runnerCall } from './support/workspace.ts'

interface Member { context: BrowserContext; page: Page; log: PhoneLog; guard: ConsoleGuard }

/** Another person of the organisation in a browser of their own, signed in at the chat. */
async function joinAs(browser: Browser, org: TestOrg, target: Target, route: string, email: string, role: 'editor' | 'viewer', fixtures: { addMember: AddMember; signInAs: (page: Page, email: string, returnTo?: string) => Promise<{ id: string }> }): Promise<Member> {
  const userId = await fixtures.addMember(org, email, 'editor')
  await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: target.workspaceId, userId }, body: { role } }))
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const guard = new ConsoleGuard(orgsGoneElsewhere).attach(page)
  guard.allow(/WebSocket is already in CLOSING or CLOSED state/)
  rescueCutLoads(page, { guard })
  const log = await recordPhone(page)
  await fixtures.signInAs(page, email, `/o/${org.slug}/agents/w/${target.workspaceId}?route=${encodeURIComponent(route)}`)
  await expect(togglePanel(page)).toBeVisible({ timeout: 120_000 })
  return { context, page, log, guard }
}

/** The app is built and installed from the chat's terminal, as a developer does it, and the phone's screen is written to a file from then on. */
async function installByHand(page: Page, folder: string): Promise<void> {
  await inTerminal(page, `sh build.sh && adb install build/notes.apk > installed.txt 2>&1; adb shell am start -n ${APP}/.MainActivity; ${WATCH}`)
  await expect.poll(() => readFile(page, `${folder}/installed.txt`), { timeout: 30_000 }).toContain('Success')
  await part(page, folder, 'sign_in')
}

// Each test has an organisation and a workspace of its own
test.describe.configure({ mode: 'parallel' })
test.use({ actionTimeout: 20_000 })

test.describe('phones for the apps that a workspace builds (MCH-8)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ consoleGuard, org }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    await turnOn(org)
  })
  test.afterEach(async ({ org }) => {
    await turnOff(org)
    await deleteWorkspaces(org)
  })

  test('the licence comes first; then a person starts a phone, installs their app, takes it over, signs in, turns it, goes offline and gives it back', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(420_000)
    const { log, target, folder } = await phoneWorkspace(page, org, { fakeGithub, model: fakeModel })

    // Nobody accepted the licence: the panel says what to do, and a call by hand starts nothing
    await openPhones(page)
    await expect(message(page)).toContainText(en('cloud.phone.licence'))
    await expect(panel(page).getByRole('button', { name: /^Start/ })).toHaveCount(0)
    expect((await runnerCall(page, target, 'phone:start', ['android-15'])).kind).toBe('error')
    await expectNoSeriousViolations(page, { include: '[data-phone-panel]' })
    await shot(page, 'phone-licence')

    // The owner reads it and accepts it once, in the settings of the organisation
    const chat = page.url()
    await page.goto(`/o/${org.slug}/settings/workspaces`)
    const card = page.locator('section', { has: page.locator('#settings-workspaces-phones') }).last()
    await expect(card).toContainText(en('web.settings.workspaces.phones.whereIphone'))
    await expect(card.getByRole('link').and(page.locator('a:not([data-settings-guide])'))).toHaveAttribute('href', 'https://developer.android.com/studio/terms')
    const accept = card.getByRole('button', { name: en('web.settings.workspaces.phones.accept') })
    await expect(accept).toBeDisabled()
    await card.getByRole('checkbox').check()
    await expectNoSeriousViolations(page)
    await card.scrollIntoViewIfNeeded()
    await shot(page, 'phone-settings')
    await accept.click()
    await expect(card.locator('[data-org-phones-accepted]')).toBeVisible()
    await shot(page, 'phone-settings-accepted')

    // The tools come from hosts that workspaces may not reach yet: one press allows them, and the list of the organisation has them
    await expect(card.locator('[data-org-phones-closed]')).toContainText('dl.google.com')
    await card.getByRole('button', { name: en('web.settings.workspaces.phones.allow') }).click()
    await expect(card.getByText(en('web.settings.workspaces.phones.savedHosts'))).toBeVisible()
    await expect(card.locator('[data-org-phones-closed]')).toHaveCount(0)
    await page.goto(`/o/${org.slug}/settings/network`)
    await expect(page.getByLabel(en('web.settings.network.hostsLabel'))).toHaveValue(/dl\.google\.com\nmaven\.google\.com/)

    await page.goto(chat)
    await expect(togglePanel(page)).toBeVisible({ timeout: 60_000 })
    await openPhones(page)
    await expect(start(page, 'Android 15')).toBeVisible({ timeout: 60_000 })
    await expect(message(page)).toContainText(en('cloud.phone.empty'))
    await shot(page, 'phone-empty')
    const begun = Date.now()
    await start(page, 'Android 15').click()
    await isLive(page)
    console.log(`[mch-8] the made-up phone shows after ${Date.now() - begun} ms, its tools fetched`)
    await expect(panel(page).getByRole('heading', { name: en('cloud.phone.title', { system: 'Android 15' }) })).toBeVisible()
    await expect(panel(page).locator('[data-phone-line]')).toContainText(en('cloud.phone.nothingInstalled'))

    await installByHand(page, folder)
    await expect(panel(page).locator('[data-phone-line]')).toContainText(APP)
    await shot(page, 'phone-watching')

    // Watch-only until Take over
    await touch(page, (await part(page, folder, 'email')).middle)
    await page.keyboard.type('zz')
    await holds(() => sent(log, 'phone:input'), 0, 1_000, 'input while watching')

    await button(page, 'cloud.screen.takeOver').click()
    await expect(picture(page)).toHaveAttribute('data-interactive', '')
    await touch(page, (await part(page, folder, 'email')).middle)
    await page.keyboard.type('mia@notes.test')
    await touch(page, (await part(page, folder, 'password')).middle)
    await page.keyboard.type('notes-2026')
    await expect.poll(async () => (await part(page, folder, 'password')).text).toBe('•'.repeat(10))
    const before = log.frames.length
    const pressed = Date.now()
    await touch(page, (await part(page, folder, 'sign_in')).middle)
    await expect.poll(() => log.frames.length, { intervals: [5] }).toBeGreaterThan(before)
    console.log(`[mch-8] a picture ${log.frames[before]! - pressed} ms after the touch`)
    await part(page, folder, 'notes')
    await shot(page, 'phone-driving')

    // Back, Home, dark, German, and the place on the map
    await touch(page, (await part(page, folder, 'add')).middle)
    await part(page, folder, 'save')
    await button(page, 'cloud.phone.back').click()
    await part(page, folder, 'notes')
    await button(page, 'cloud.phone.dark').click()
    await expect(button(page, 'cloud.phone.dark')).toHaveAttribute('aria-pressed', 'true')
    await panel(page).getByRole('button', { name: en('cloud.phone.language', { language: 'English' }) }).click()
    await page.getByRole('menuitemradio', { name: 'German', exact: true }).click()
    await expect(panel(page).getByRole('button', { name: en('cloud.phone.language', { language: 'German' }) })).toBeVisible()
    await expect.poll(async () => (await part(page, folder, 'add')).text).toBe('Neue Notiz')
    await button(page, 'cloud.phone.more').click()
    await page.getByRole('menuitem', { name: en('cloud.phone.placeItem') }).click()
    const place = page.getByRole('dialog')
    await place.getByLabel(en('cloud.phone.latitude')).fill('north')
    await place.getByRole('button', { name: en('cloud.phone.setPlace') }).click()
    await expect(place.getByRole('alert')).toContainText(en('cloud.phone.placeWrong'))
    await expectNoSeriousViolations(page)
    await place.getByLabel(en('cloud.phone.latitude')).fill('52,52')
    await place.getByLabel(en('cloud.phone.longitude')).fill('13.405')
    await page.keyboard.press('Enter')
    await expect(place).toHaveCount(0)
    expect(log.requests.findLast(({ channel }) => channel === 'phone:do')?.args[1]).toEqual({ do: 'place', latitude: 52.52, longitude: 13.405 })

    // On its side the picture has its other shape, and a touch still lands where it should
    await button(page, 'cloud.phone.turn').click()
    await expect(panel(page).locator('[data-phone-frame]')).toHaveAttribute('data-phone-frame', 'turned')
    await shot(page, 'phone-turned')
    const turned = { width: UPRIGHT.height, height: UPRIGHT.width }
    await expect.poll(async () => (await part(page, folder, 'add')).middle.x).toBeGreaterThan(UPRIGHT.width)
    await isLive(page)
    await touch(page, (await part(page, folder, 'add')).middle, turned)
    await part(page, folder, 'save')

    // Without a network the app says what it does
    await button(page, 'cloud.phone.noNetwork').click()
    await expect(button(page, 'cloud.phone.noNetwork')).toHaveAttribute('aria-pressed', 'true')
    await touch(page, (await part(page, folder, 'title')).middle, turned)
    await page.keyboard.type('Milk & <b>Käse</b>')
    await touch(page, (await part(page, folder, 'save')).middle, turned)
    await expect.poll(async () => (await part(page, folder, 'message')).text).toContain('Kein Netz')
    expect((await screenOf(page, folder)).filter(({ id }) => id === 'note').map(({ text }) => text)).toContain('Milk & <b>Käse</b>')
    await button(page, 'cloud.phone.turn').click()
    await expect(panel(page).locator('[data-phone-frame]')).toHaveAttribute('data-phone-frame', 'upright')

    // Given back: nothing more is sent
    await button(page, 'cloud.screen.giveBack').click()
    await expect(picture(page)).not.toHaveAttribute('data-interactive', '')
    const inputs = sent(log, 'phone:input')
    await touch(page, { x: 100, y: 100 })
    await page.keyboard.type('zz')
    await holds(() => sent(log, 'phone:input'), inputs, 1_000, 'input after Give back')

    // Light and dark, wide and on a phone
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `phone-${colorScheme}`)
    }
    for (const width of [NARROW.width, 360]) {
      await page.setViewportSize({ width, height: NARROW.height })
      await expect(picture(page)).toBeVisible()
      await expectNoSeriousViolations(page, { include: '[data-phone-panel]' })
      expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('[data-phone-panel], [data-phone-buttons], [data-phone-line]')].filter(one => one.scrollWidth > one.clientWidth).length), 'nothing sticks out to the side').toBe(0)
      await shot(page, `phone-${width}`)
    }
    await page.setViewportSize(WIDE)

    // Ended by the person, and started again: the app and its note are still there
    await button(page, 'cloud.phone.more').click()
    await page.getByRole('menuitem', { name: en('cloud.phone.end') }).click()
    await page.getByRole('dialog').getByRole('button', { name: en('cloud.phone.end') }).click()
    await expect(message(page)).toContainText(en('cloud.phone.ended.stopped'))
    await shot(page, 'phone-ended')
    await start(page, 'Android 15').click()
    await isLive(page)
    await inTerminal(page, `adb shell am start -n ${APP}/.MainActivity`)
    await expect.poll(async () => (await screenOf(page, folder)).some(({ text }) => text.includes('Käse')), { timeout: 20_000 }).toBe(true)
  })

  test('two members and a viewer: one drives, the others see who; a viewer’s calls are refused; only the owner takes it from a member', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(300_000)
    await setLicence(org, true)
    const { target, folder, route } = await phoneWorkspace(page, org, { fakeGithub, model: fakeModel })
    await openPhones(page)
    await start(page, 'Android 15').click()
    await isLive(page)
    await installByHand(page, folder)
    const mia = await joinAs(browser, org, target, route, 'member@acme.test', 'editor', { addMember, signInAs })
    const victor = await joinAs(browser, org, target, route, 'viewer@acme.test', 'viewer', { addMember, signInAs })
    const context = await browser.newContext()
    try {
      for (const member of [mia, victor]) {
        await openPhones(member.page)
        await isLive(member.page)
      }
      await button(mia.page, 'cloud.screen.takeOver').click()
      await expect(picture(mia.page)).toHaveAttribute('data-interactive', '')
      await touch(mia.page, (await part(page, folder, 'email')).middle)
      await mia.page.keyboard.type('mia')
      await expect.poll(async () => (await part(page, folder, 'email')).text).toBe('mia')

      // The viewer sees who drives and has no button for it; a call by hand is refused
      await expect(panel(victor.page).locator('[data-phone-driver="member"]')).toBeVisible()
      for (const key of ['cloud.screen.takeOver', 'cloud.screen.giveBack', 'cloud.phone.turn', 'cloud.phone.noNetwork', 'cloud.phone.more']) await expect(button(victor.page, key)).toHaveCount(0)
      for (const [channel, args] of [['phone:takeover', ['phone-1', 'take-over']], ['phone:input', ['phone-1', [{ kind: 'text', text: 'zz' }]]], ['phone:do', ['phone-1', { do: 'home' }]], ['phone:stop', ['phone-1']], ['phone:start', ['android-15']]] as const) {
        expect((await runnerCall(victor.page, target, channel, [...args])).kind, channel).toBe('error')
      }
      await expectNoSeriousViolations(victor.page, { include: '[data-phone-panel]' })
      await shot(victor.page, 'phone-viewer')

      // While Mia drives, the owner's buttons rest too, until the owner takes it
      expect((await runnerCall(page, target, 'phone:do', ['phone-1', { do: 'home' }])).kind).toBe('error')
      const name = (await panel(page).locator('[data-phone-driver="member"]').textContent())!.replace(en('cloud.screen.memberDrives', { name: '' }), '').trim()
      await panel(page).getByRole('button', { name: en('cloud.browser.ownerTakeOver', { name }) }).click()
      await expect(panel(page).locator('[data-phone-driver="you"]')).toBeVisible()
      await expect(panel(mia.page).locator('[data-phone-driver="member"]')).toBeVisible()
      await expect(picture(mia.page)).not.toHaveAttribute('data-interactive', '')
      expect(await runnerCall(mia.page, target, 'phone:input', ['phone-1', [{ kind: 'text', text: 'zz' }]])).toMatchObject({ kind: 'result', result: { accepted: false, reason: 'not-holder' } })
      expect((await part(page, folder, 'email')).text).toBe('mia')

      // Somebody of another organisation gets nothing of it
      const grace = await context.newPage()
      await signInAs(grace, 'owner@globex.test')
      expect((await runnerCall(grace, target, 'phone:state')).kind).not.toBe('result')
    } finally {
      for (const member of [mia, victor]) member.guard.rest()
      for (const other of [mia.context, victor.context, context]) await other.close()
      for (const member of [mia, victor]) member.guard.check()
    }
  })

  test('an agent builds the app, installs it, signs in, turns the phone, goes offline, repairs the wrong word and shows the film; it waits while a person drives', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(420_000)
    await setLicence(org, true)
    const cue = 'The button for signing in has a wrong word. Try the app on a phone, repair it and show me.'
    const taken = gate()
    const said: string[] = []
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who !== 'chat' || !hasTools(body) || !JSON.stringify(body).includes(cue)) return undefined
      const phone = offeredToolName(body, /(^|_)phone_tool$/)!
      const bash = offeredToolName(body, /^bash$/i)!
      const on = (command: string) => ({ toolCalls: [{ name: phone, arguments: { command } }] })
      const run = (command: string) => ({ toolCalls: [{ name: bash, arguments: { command } }] })
      const did = toolResults(body, phone)
      said.splice(0, said.length, ...did)
      const ran = toolResults(body, bash).length
      const last = did.at(-1) ?? ''
      const ref = (text: string) => new RegExp(`(@e\\d+)[^\\n]*${text}`).exec(last)?.[1] ?? `@missing-${text}`
      if (ran === 0) return run('sh build.sh')
      switch (did.length) {
        case 0: return on('start')
        case 1: return on(`install build/notes.apk; open ${APP}; start-film; snapshot`)
        case 2: return on(`fill ${ref('Email')} mia@notes.test; fill ${ref('#password')} notes-2026; snapshot`)
        case 3: return { ...on(`click ${ref('Sign inn')}; wait text "Your notes"; snapshot`), holdUntil: taken.promise }
        case 4: return on(`turn; click ${ref('New note')}; snapshot`)
        case 5: return on(`network-state offline; fill ${ref('Title')} Milk; snapshot`)
        case 6: return on(`click ${ref('Save')}; wait text "No network"; network-state online; turn; screenshot`)
      }
      if (ran === 1) return run('sed -i "s/Sign inn/Sign in/; s/\\"version\\": 1/\\"version\\": 2/" app/notes.json && sh build.sh')
      switch (did.length) {
        case 7: return on(`install build/notes.apk; open ${APP}; find Sign`)
        case 8: return on('stop-film')
        default: return { content: 'The button said “Sign inn”. It says “Sign in” now; the film shows the walk.' }
      }
    }, { reply: 'OK.' })
    const { log } = await phoneWorkspace(page, org, { fakeGithub, model: { ...model, seesImages: true } })
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(cue)
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()

    const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
    const until = (count: number) => expect(async () => {
      if (await allow.count() > 0) await allow.click()
      expect(said.length).toBeGreaterThanOrEqual(count)
    }).toPass({ timeout: 180_000, intervals: [300] })
    // The panel opens by itself on the phone that the agent uses
    await until(3)
    await expect(panel(page).locator('[data-phone-driver="agent"]')).toBeVisible()
    await isLive(page)
    await expect(panel(page).locator('[data-phone-line]')).toContainText(APP)
    await shot(page, 'phone-agent-drives')

    // The person takes it in the middle: the agent's next step waits, looks for its button again and says that somebody had the phone
    await button(page, 'cloud.screen.takeOver').click()
    await expect(panel(page).getByText(en('cloud.phone.agentWaits'))).toBeVisible()
    taken.open()
    await holds(() => said.length, 3, 2_000, 'steps while the person drives')
    await button(page, 'cloud.screen.giveBack').click()
    await until(9)
    expect(said.filter(one => one.startsWith('A person had the phone since your last step'))).toHaveLength(1)
    expect(said.at(-2)).toContain('Sign in')
    expect(said.join('\n')).not.toContain('missing')
    expect(said.join('\n')).not.toContain('notes-2026')

    const card = page.getByTestId('screen-film')
    await expect(card).toBeVisible({ timeout: 60_000 })
    await card.scrollIntoViewIfNeeded()
    await expect(panel(page).locator('[data-phone-line]')).toContainText(/\d+ of \d+ steps? on it did/)
    await shot(page, 'phone-film-card')
    await expectNoSeriousViolations(page)
    await page.getByTestId('screen-film-play').click()
    const video = page.getByTestId('screen-film-video')
    await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.3)
    await shot(page, 'phone-film-playing')
    expect(log.frames.length).toBeGreaterThan(3)
  })

  test('two phones run at once and there is no third; a panel shows the one that was chosen, and in another chat the first', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(420_000)
    await setLicence(org, true)
    const { target, home } = await phoneWorkspace(page, org, { fakeGithub, model: fakeModel })
    await openPhones(page)
    await start(page, 'Android 15').click()
    await isLive(page)
    await button(page, 'cloud.phone.more').click()
    await page.getByRole('menuitem', { name: en('cloud.phone.startSecond', { system: 'Android 11' }) }).click()
    const choice = panel(page).locator('[data-phone-choice]')
    await expect(choice.getByRole('button')).toHaveCount(2)
    await expect(choice.getByRole('button', { name: en('cloud.phone.numbered', { number: 2, system: 'Android 11' }) })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel(page).getByRole('heading', { name: en('cloud.phone.title', { system: 'Android 11' }) })).toBeVisible({ timeout: 60_000 })
    await isLive(page)
    await shot(page, 'phone-two')
    await expectNoSeriousViolations(page, { include: '[data-phone-panel]' })
    expect((await runnerCall(page, target, 'phone:start', ['android-15'])).kind).toBe('error')
    await page.goto(`/o/${org.slug}/agents/w/${target.workspaceId}?route=${encodeURIComponent(home)}`)
    await newChat(page)
    await openPhones(page)
    await expect(panel(page).getByRole('heading', { name: en('cloud.phone.title', { system: 'Android 15' }) })).toBeVisible()
    await isLive(page)
  })

  test('a workspace of size medium says before anything starts that it is too small', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(240_000)
    await setLicence(org, true)
    await phoneWorkspace(page, org, { fakeGithub, model: fakeModel }, { resourceClass: 'medium' })
    await openPhones(page)
    await expect(message(page)).toContainText(en('cloud.phone.tooSmall'))
    await expect(panel(page).getByRole('button', { name: /^Start/ })).toHaveCount(0)
    await expectNoSeriousViolations(page, { include: '[data-phone-panel]' })
  })
})

test.describe('with cloud.phone_emulator off', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the Browser panel is as before, no command finds the Android tools, an agent is not offered the tool, and the setting is not there', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(240_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    let offered: string | undefined | null = null
    const model = await scriptedModel((body) => {
      if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
      offered = offeredToolName(body, /(^|_)phone_tool$/)
      return { content: 'Hello.' }
    }, { reply: 'OK.' })
    const { target, folder } = await phoneWorkspace(page, org, { fakeGithub, model })
    await togglePanel(page).click()
    await expect(page.locator('[data-browser-live-view]')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('[data-dock-views]')).toHaveCount(0)
    await inTerminal(page, 'adb devices > refused.txt 2>&1; echo "home=$ANDROID_HOME" >> refused.txt')
    await expect.poll(() => readFile(page, `${folder}/refused.txt`), { timeout: 30_000 }).toMatch(/not found[\s\S]*home=\n/)
    expect((await runnerCall(page, target, 'phone:start', ['android-15'])).kind).toBe('error')
    expect(await runnerCall(page, target, 'phone:state')).toMatchObject({ kind: 'result', result: { status: 'off', phones: [] } })
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type('Hello')
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
    await expect.poll(() => offered, { timeout: 60_000 }).toBeUndefined()
    await page.goto(`/o/${org.slug}/settings/workspaces`)
    await expect(page.locator('#settings-workspaces')).toBeVisible()
    await expect(page.locator('#settings-workspaces-phones')).toHaveCount(0)
  })
})
