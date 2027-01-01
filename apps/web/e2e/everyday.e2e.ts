/**
 * The epic "Everyday: phone, voice, languages" (#2304) as one way, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip
 * without them): what its six tasks made, all switched on together and used by one person. Each part alone is in its own file (`push.e2e.ts`, `cowork-phone.e2e.ts`,
 * `dictation.e2e.ts`, `talk*.e2e.ts`, `cowork-languages*.e2e.ts`, `prompt-hints.e2e.ts`). The switches are turned on for the test's organisation only.
 *
 * - A morning on a phone, in German, without a laptop: the language is chosen, messages are allowed; with the app closed a question arrives and is answered on
 *   the locked phone, a second one in the app; a change is read, something else is asked for, and it is merged; a task is started by voice, and a message says
 *   that it is done. On each screen nothing is in English, nothing is wider than the phone and nothing is too small for a thumb.
 * - The first hour of somebody who reads no English: the invitation by email, the sign-in with a code, the first chat with a hint and with dictation, and every
 *   page of the account and of the settings.
 */
import { devices, type Page } from '@playwright/test'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { onlyOf } from './support/all-work.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { bash, ownersDoor, plays, report, turnDoors } from './support/door.ts'
import { expect, test } from './support/fixtures.ts'
import { englishLeft, said, setLanguages } from './support/languages.ts'
import { hasLoaded } from './support/layout.ts'
import { madeUpMicrophone } from './support/microphone.ts'
import { freshOwner, waitForMail } from './support/notifications.ts'
import { onPhone } from './support/phone.ts'
import { signInAs } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { closeTheApp, pushBrowser, WHOLE_CHROMIUM } from './support/push.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools, landingPush, SHOW_BRANCH } from './support/scripted.ts'
import { ENGLISH_PAGES } from '../src/settings/registry.ts'
import { answersBy, shareTalk, speaks, talkIs } from './support/talk.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const LONG = 120_000
const MORE_SWITCHES = ['cloud.push', 'cloud.prompt_hints']
const de = (key: string, values: Record<string, string | number> = {}) => said('de', key, values)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

const PAY = 'Die Zahlung im Warenkorb', OLD = 'Der Export in der Zone des Ladens', ROUND = 'Die Rundung der Summe'
const PAY_ASKS = 'Welcher Anbieter soll es sein?', OLD_ASKS = 'Sollen die alten Exporte neu erstellt werden?'
const TESTS = 'Schreib die Tests zum Export'
/** What agents, people and the repository wrote, and the names that stay as they are. */
const WRITTEN = '[data-testid="all-work-row"], [data-testid="all-work-asked"], [data-testid="all-work-said"], [data-testid="all-work-result"], [data-testid="chat-message"], [data-message-role], [data-talk-answer], [data-talk-said]'

/** One screen of the morning: in German as a whole, for a phone, and readable for everybody. Every finding of a run is in one list. */
async function looksRight(page: Page, what: string, { except = '', language = 'de' } = {}): Promise<void> {
  await hasLoaded(page)
  // "Done." is what the made-up agent of `plays` says
  if (language === 'de') expect.soft((await englishLeft(page, 'de', except ? `${WRITTEN}, ${except}` : WRITTEN)).filter(text => text !== 'Done.'), `${what}: in English`).toEqual([])
  if (page.viewportSize()!.width < 500) expect.soft(await onPhone(page), `${what}: for a phone`).toEqual({ wide: [], small: [] })
  await shot(page, what)
  await expectNoSeriousViolations(page).catch((error: Error) => expect.soft(error.message, `${what}: for everybody`).toBe(''))
}

test.use({ orgOwner: freshOwner('everyday'), channel: WHOLE_CHROMIUM })

test.describe('everyday, as one way (#2304)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org, page }) => {
    if (!page.isClosed()) await page.goto('about:blank')
    await deleteWorkspaces(org)
    await talkIs(false, org)
    await setLanguages((page.isClosed() ? await page.context().newPage() : page).request, org, false).catch(() => {})
    for (const flag of MORE_SWITCHES) await setFlag(flag, '--remove-allow-org', org.slug)
  })

  test.describe('on a phone', () => {
    const { userAgent, isMobile, hasTouch } = devices['Pixel 7']
    test.use({ viewport: { width: 390, height: 844 }, userAgent, isMobile, hasTouch })

    test('a morning without a laptop, in German: answered on the locked phone and in the app, a change read, changed and merged, and a task started by voice @slow', async ({ page, org, fakeGithub, scriptedModel }) => {
      test.setTimeout(600_000)
      const context = page.context()
      let repository = ''
      const askedAt: Record<string, number> = {}
      const asks = (body: unknown, title: string, text: string, suggestions: string[]): FakeTurn => {
        askedAt[title] = Date.now()
        return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'Ich brauche eine Antwort.', did: 'Alles gelesen.', waits_on: text, question: { text, suggestions } } }] }
      }
      const thread = plays((body, done, text) => {
        if (text.includes(TESTS)) return report(body, 'Der Export hat seine Tests.')
        if (text.includes(PAY)) return text.includes('PayPal') && lastUserText(body).includes('PayPal') ? report(body, 'Der Warenkorb nimmt PayPal.') : asks(body, PAY, PAY_ASKS, ['Stripe', 'PayPal'])
        if (text.includes(OLD)) return lastUserText(body).includes('Nur die aus diesem Jahr') ? report(body, 'Die aus diesem Jahr sind neu.') : asks(body, OLD, OLD_ASKS, ['Nein, nur neue', 'Ja', 'Nur die aus diesem Jahr'])
        // "Merge it" of the person is the instruction to merge: no agent does it by itself
        const merges = /Merge pull request #(\d+)/.exec(lastUserText(body))?.[1]
        if (merges) return lastMessageRole(body) === 'user' ? bash(body, `gh pr merge ${merges} --merge`) : undefined
        // the change, and then what is asked for about it
        const isSecond = lastUserText(body).includes('Runde erst am Ende'), since = (body as { messages: { role?: string }[] }).messages
        const steps = since.slice(since.findLastIndex(({ role }) => role === 'user')).filter(({ role }) => role === 'tool').length
        if (steps === 0) return bash(body, `mkdir -p src && printf '%s\\n' "export const total = (items: number[]) => ${isSecond ? 'Math.round(items.reduce((a, b) => a + b, 0))' : 'items.map(Math.round).reduce((a, b) => a + b, 0)'}" > src/total.ts && git add -A && git commit -qm "${isSecond ? 'Erst am Ende runden' : 'Die Summe runden'}" && ${SHOW_BRANCH}`)
        if (steps === 1) return bash(body, landingPush(body))
        return done > 0 ? report(body, isSecond ? 'Jetzt wird erst am Ende gerundet.' : 'Die Summe ist gerundet.') : undefined
      })
      const talk = answersBy({
        'schreib die Tests.': { says: body => (toolResultTexts(body).length === 0 ? { content: 'Das kann ich starten.', toolCalls: [{ name: 'propose_task', arguments: { repository, task: TESTS } }] } : { content: 'Soll ich?' }) },
      })
      const model = await scriptedModel((body) => {
        if (offeredToolName(body, /^what_waits$/)) return talk(body)
        if (askedBy(body) !== 'chat' || !hasTools(body)) return thread(body) ?? { content: 'Gut.' }
        return { content: lastMessageRole(body) === 'user' ? 'Ja.' : 'Gut.' }
      }, { reply: 'Ein Titel' })

      const phone = await pushBrowser(context)
      await madeUpMicrophone(page)
      await onlyOf(page, org)
      await talkIs(true, org)
      for (const flag of MORE_SWITCHES) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
      const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'Laden', files: { 'package.json': '{"name":"laden"}' } })
      repository = installed.repositories[0]!.fullName
      await shareTalk(org, model)
      await turnDoors(org, true)
      await setLanguages(page.request, org, true)

      await test.step('the language, and messages on this phone', async () => {
        await page.goto('/account')
        const choice = page.locator('[data-language-form] select')
        await choice.selectOption('de')
        await expect(page.locator('html')).toHaveAttribute('lang', 'de', { timeout: 30_000 })
        await looksRight(page, '01-account')
        await page.goto('/account/notifications')
        await page.getByRole('button', { name: de('web.notifications.push.devices.allow.phone') }).tap()
        await expect(page.locator('[data-push-device]')).toHaveCount(1)
        // a message says what is asked, and then it can have the answers
        await page.getByRole('radio', { name: de('web.notifications.push.shows.line') }).tap()
        await expect(page.locator('[data-push-shows]')).toHaveAttribute('data-push-shows', 'line')
        await looksRight(page, '02-messages')
      })
      const door = ownersDoor(org)
      const start = (key: string, title: string) => door.start({ key, repository, workspaceId: workspace.id, title, task: `${title}.` })
      const arrives = async (title: string) => {
        await expect.poll(async () => { await phone.bring(); return (await phone.shown()).map(one => one.title) }, { timeout: LONG, intervals: [200] }).toContain(title)
      }

      await test.step('the app is closed, a question comes, and one press answers it', async () => {
        await phone.ready()
        await closeTheApp(context)
        await start('pay', PAY)
        await arrives(PAY_ASKS)
        console.log(JSON.stringify(await phone.shown()))
        const at = Date.now()
        await phone.press(PAY_ASKS, 1)
        await expect.poll(async () => (await door.list()).threads.find(one => one.title === PAY)?.state, { timeout: LONG }).toBe('finished')
        console.log(`[everyday] question → message: ${at - askedAt[PAY]!} ms, the answer → the thread has finished: ${Date.now() - at} ms`)
      })

      const app = await context.newPage()
      await madeUpMicrophone(app)
      await onlyOf(app, org)
      const row = (title: string) => app.getByTestId('all-work-row').filter({ hasText: title })
      const card = app.getByTestId('all-work-card').filter({ visible: true })
      const pressedLink = async (title: string) => { const [to] = await phone.press(title); await app.goto(to!) }

      await test.step('the next question is opened from its message and answered in the app', async () => {
        await start('old', OLD)
        await arrives(OLD_ASKS)
        // three answers do not fit on a message, so it has no buttons and opens the app
        expect((await phone.shown()).find(({ title }) => title === OLD_ASKS)?.actions).toEqual([])
        await pressedLink(OLD_ASKS)
        await app.bringToFront()
        await expect(app.getByText(OLD_ASKS).filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
        await looksRight(app, '03-question')
        await app.goto(`/o/${org.slug}/agents/work`)
        await expect(row(OLD)).toBeVisible({ timeout: LONG })
        await looksRight(app, '04-all-work')
        await row(OLD).tap()
        await looksRight(app, '05-answer')
        const at = Date.now()
        await card.getByTestId('all-work-choice').filter({ hasText: 'Nur die aus diesem Jahr' }).tap()
        await expect(row(OLD)).toHaveAttribute('data-state', 'finished', { timeout: LONG })
        console.log(`[everyday] the answer in the app → the thread has finished: ${Date.now() - at} ms`)
        await expect(card.getByTestId('all-work-answered')).toHaveText(de('allWork.answered.got'))
        // the message in the page: its cross is as large as a thumb and stands beside the words
        const notice = app.locator('[data-sonner-toast]').filter({ hasText: OLD }).first()
        await expect(notice).toBeVisible({ timeout: 30_000 })
        await shot(app, '05b-notice')
        const [cross, words] = await Promise.all([notice.locator('[data-close-button]').boundingBox(), notice.locator('[data-content]').boundingBox()])
        expect(cross!.width, 'the cross is as large as a thumb').toBeGreaterThanOrEqual(44)
        expect(cross!.x, 'the cross stands beside the words').toBeGreaterThanOrEqual(words!.x + words!.width)
      })

      await test.step('a change is read, something else is asked for, and it is merged', async () => {
        await card.getByTestId('all-work-back').tap()
        await start('round', ROUND)
        await expect(row(ROUND)).toHaveAttribute('data-state', 'finished', { timeout: LONG })
        await row(ROUND).tap()
        await looksRight(app, '06-finished')
        await card.getByTestId('all-work-open').tap()
        const pane = app.getByTestId('thread-pane')
        await expect(pane).toBeVisible({ timeout: LONG })
        await looksRight(app, '07-thread')
        const review = pane.getByTestId('review-decision'), pullRequests = () => fakeGithub.pullRequests(repository)
        await pane.getByTestId('thread-pane-review').tap()
        await expect(pane.locator('[data-line-kind="added"]').filter({ hasText: 'items.map(Math.round)' }).first()).toBeVisible({ timeout: LONG })
        await looksRight(app, '08-review')
        // something else is asked for: back to the thread, and it changes the same change
        await pane.getByTestId('review-ask-for-change').tap()
        const words = pane.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
        await words.tap()
        await words.fill('Runde erst am Ende.')
        await looksRight(app, '09-ask-for-change')
        await pane.locator('[data-tutorial="send-button"]').filter({ visible: true }).tap()
        await expect.poll(async () => JSON.stringify((await door.list()).threads.find(({ title }) => title === ROUND)), { timeout: LONG }).toContain('Jetzt wird erst am Ende gerundet.')
        await pane.getByTestId('thread-pane-review').tap()
        await expect(pane.locator('[data-line-kind="added"]').filter({ hasText: 'Math.round(items.reduce' }).first()).toBeVisible({ timeout: LONG })
        await looksRight(app, '10-review-again')
        await review.locator('[data-pr-action="create_pr"]').tap()
        await expect.poll(async () => (await pullRequests()).map(({ state }) => state), { timeout: LONG }).toEqual(['open'])
        await review.locator('[data-pr-action="merge_it"]').tap()
        await expect.poll(async () => (await pullRequests()).map(({ state }) => state), { timeout: LONG }).toEqual(['closed'])
        await expect(review).toContainText(de('threads.pr.state.merged'), { timeout: LONG })
        await looksRight(app, '11-merged')
      })

      await test.step('a task is started by voice, and a message says that it is done', async () => {
        await app.goto(`/o/${org.slug}/agents/work`)
        await app.locator('[data-talk-link]').tap()
        const listens = () => expect(app.locator('[data-talk-phase]')).toHaveAttribute('data-talk-phase', 'listening', { timeout: 30_000 })
        await listens()
        await looksRight(app, '12-talk')
        await speaks(app, 'Starte eine Aufgabe:', 'schreib die Tests.')
        await expect(app.locator('[data-talk-deed]').last()).toHaveAttribute('data-talk-deed', 'open', { timeout: LONG })
        await listens()
        await looksRight(app, '13-talk-asks')
        await speaks(app, 'Ja, bitte.')
        await expect(app.locator('[data-talk-deed]').last()).toHaveAttribute('data-talk-deed', 'done', { timeout: LONG })
        await looksRight(app, '14-talk-done')
        await closeTheApp(context)
        await expect.poll(async () => { await phone.bring(); return (await phone.shown()).map(({ title, body }) => `${title} ${body}`).filter(one => one.includes(TESTS)) }, { timeout: LONG, intervals: [200] }).toHaveLength(1)
        console.log(JSON.stringify(await phone.shown()))
      })
    })
  })

  test('the first hour of somebody who reads no English: the invitation, the sign-in, the first chat with a hint and with dictation, in German @slow', async ({ page, browser, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(600_000)
    const model = await scriptedModel(body => (askedBy(body) === 'chat' && hasTools(body) ? { content: lastMessageRole(body) === 'user' ? 'Welche Seite meinst du?' : 'Gut.' } : { content: 'Gut.' }), { reply: 'Die Anmeldung' })
    await talkIs(true, org)
    for (const flag of MORE_SWITCHES) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
    await setLanguages(page.request, org, true)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'Laden' })
    await shareTalk(org, model)
    const owner = platformClient(page.request)
    await owner.call('orgs.language.set', { params: { orgId: org.id }, body: { language: 'de' } })

    const email = `everyday-new-${org.slug}@example.test`
    const { acceptUrl } = await owner.call('orgs.invitations.create', { params: { orgId: org.id }, body: { email, role: 'editor' } })
    const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 800 } })
    try {
      const guest = await context.newPage()
      guest.setDefaultTimeout(20_000)
      await madeUpMicrophone(guest)
      await onlyOf(guest, org)
      // somebody who is signed out or in no organisation yet has a language once the switch is on for everybody; here it is on for this organisation alone
      await guest.route('**/api/v1/auth/methods', async (route) => {
        const answer = await route.fetch()
        await route.fulfill({ response: answer, json: { ...(await answer.json()), languages: true } })
      })
      await guest.route('**/api/v1/me', async (route) => {
        const answer = await route.fetch()
        await route.fulfill({ response: answer, ...(route.request().method() === 'GET' && answer.ok() && { json: { languages: { mine: null, browser: null, orgs: {} }, ...(await answer.json()) } }) })
      })
      const reads = async (what: string, except = '') => looksRight(guest, what, { except })

      await test.step('the invitation and the sign-in', async () => {
        const mail = await waitForMail(email, new RegExp(org.name.replace(/[^\w ]/g, '.')))
        expect(`${mail.Subject} ${mail.Text}`).not.toMatch(/\b(invited|invitation|accept|expires|the|you)\b/i)
        await guest.goto(acceptUrl)
        await expect(guest.getByText(de('web.invite.signInToAccept'))).toBeVisible()
        await reads('20-invite')
        await guest.getByRole('button', { name: de('web.invite.signIn') }).click()
        await guest.getByLabel(de('web.signIn.email.labelInvited')).fill(email)
        await reads('21-sign-in')
        await guest.getByRole('button', { name: de('web.signIn.email.continue'), exact: true }).click()
        await expect(guest.locator('[data-sign-in-code]')).toBeVisible()
        await reads('22-code')
        const code = /\b(\d{4}[ -]?\d{4}|\d{6,8})\b/.exec((await waitForMail(email, /\d{4}|code/i)).Text)?.[1]
        await guest.locator('[data-sign-in-code] input').fill(code!)
        await guest.locator('[data-sign-in-code] button[type="submit"]').click()
        await expect(guest.getByRole('checkbox')).toBeVisible()
        await reads('23-legal')
        await guest.getByRole('checkbox').check()
        await guest.getByRole('button', { name: de('web.legal.accept.submit') }).click()
        await guest.getByLabel(de('web.welcome.name.label')).fill('Dora Decker')
        await guest.getByRole('radio', { name: new RegExp(`^${de('web.workArea.product.name')}`) }).check()
        await reads('24-join')
        await guest.getByRole('button', { name: de('web.invite.accept') }).click()
        await expect(guest).toHaveURL(url => url.pathname === `/o/${org.slug}/home`)
        await reads('25-home')
      })

      await test.step('the first chat, with a hint and with dictation', async () => {
        const { user } = await platformClient(guest.request).call('me.get', {})
        await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: user.id }, body: { role: 'editor' } }))
        await guest.goto(`/o/${org.slug}/agents`)
        await reads('26-cowork')
        await guest.goto(`/o/${org.slug}/agents/open`)
        const words = guest.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
        await words.click()
        await guest.keyboard.type('Anmeldung reparieren')
        await expect(guest.locator('[data-prompt-hint]:visible')).toContainText(de('chatInput.hint.repository.question'))
        await reads('27-hint')
        await guest.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=allSessions`)
        await guest.getByRole('button', { name: new RegExp(`^${de('sidebar.new')}`) }).filter({ visible: true }).first().click()
        await expect(words).toBeVisible({ timeout: LONG })
        await reads('28-workspace')
        await guest.locator('[data-dictation-mic]').filter({ visible: true }).click()
        await expect(guest.locator('[data-dictation-bar]')).toHaveAttribute('data-dictation-bar', 'listening', { timeout: 30_000 })
        await reads('29-dictation')
        await speaks(guest, 'schreib die Tests.')
        await expect(words).toContainText('schreib die Tests', { timeout: 30_000, ignoreCase: true })
        await guest.locator('[data-dictation-stop]').click()
        await words.press('Enter')
        await expect(guest.getByText('Welche Seite meinst du?').filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
        await reads('30-answer')
      })
    } finally {
      await context.close()
    }
  })
})

// without a container: what is looked at are the pages
test('every page of the account and of the settings is in German, fits a phone and is readable for everybody, for an owner and for an editor @slow', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 402/) // the page of the single sign-on asks for what the plan has not
  test.setTimeout(600_000)
  try {
    await talkIs(true, org)
    for (const flag of MORE_SWITCHES) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
    await setLanguages(page.request, org, true)
    await platformClient(page.request).call('orgs.language.set', { params: { orgId: org.id }, body: { language: 'de' } })
    const email = `everyday-editor-${org.slug}@example.test`
    await addMember(org, email, 'editor')
    const context = await browser.newContext()
    const editor = await context.newPage()
    await signInAs(editor, email, `/o/${org.slug}/home`)
    await page.goto(`/o/${org.slug}/home`)
    for (const [who, one] of [['owner', page], ['editor', editor]] as const) {
      await expect(one.locator('html')).toHaveAttribute('lang', 'de')
      await hasLoaded(one)
      const looksRightEverywhere = async (name: string, { except = '', language = 'de' } = {}) => {
        await expect(one.locator('html')).toHaveAttribute('lang', language)
        await expect(one.locator('main').getByRole('heading', { level: 1 }).or(one.locator('main').getByRole('heading', { level: 2 })).first()).toBeVisible()
        await looksRight(one, `${who}-${name}`, { except, language })
        await one.setViewportSize({ width: 360, height: 740 })
        // the page needs a moment for the new width
        await expect.poll(async () => (await onPhone(one)).wide, { timeout: 3_000 }).toEqual([]).catch((error: Error) => expect.soft(error.message, `${who}-${name}: on a phone`).toBe(''))
        await one.setViewportSize({ width: 1280, height: 800 })
      }
      await one.goto('/account')
      await expect(one.getByRole('heading', { level: 1, name: de('web.account.title') })).toBeVisible()
      const tabs = one.getByRole('tablist').first().getByRole('tab')
      expect(await tabs.count()).toBeGreaterThan(5)
      for (let n = 0; n < await tabs.count(); n++) {
        await tabs.nth(n).click()
        await looksRightEverywhere(new URL(one.url()).pathname.slice(1).replaceAll('/', '-'))
      }
      await one.goto(`/o/${org.slug}/settings`)
      const links = one.locator(`a[href^="/o/${org.slug}/settings/"]`)
      await expect(links.first()).toBeVisible()
      const pages = await links.evaluateAll(all => [...new Set(all.map(link => link.getAttribute('href')!.replace(/[?#].*$/, '')))])
      console.log(`[everyday] ${who}: ${pages.length} pages of settings: ${pages.map(path => path.split('/').at(-1)).join(' ')}`)
      expect(pages.length).toBeGreaterThan(3)
      for (const path of pages) {
        await one.goto(path)
        const name = path.split('/').at(-1)!
        await looksRightEverywhere(`settings-${name}`, {
          // the kind of target in the log of actions is a word of the log itself, and a plan has the name that the platform's operator gave it
          except: { audit: '[data-audit-events], input', usage: '[data-usage-plan-name]', billing: '[data-billing-plan], [data-billing-plan-card] h3' }[name] ?? '',
          language: ENGLISH_PAGES.has(name) ? 'en' : 'de',
        })
      }
    }
    await context.close()
  } finally {
    await talkIs(false, org)
    await setLanguages(page.request, org, false)
    for (const flag of MORE_SWITCHES) await setFlag(flag, '--remove-allow-org', org.slug)
  }
})
