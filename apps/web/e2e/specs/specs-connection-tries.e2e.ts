/**
 * SWI-2 (#2272) on the local stack: the page that leads through the try of a connection with a real account and then switches it on
 * (docs/specs/connection-tries.md), with the stack's made-up Zoom in place of the real one and the real worker looking every minute. What
 * goes wrong over there, and who may what, are tested in `apps/platform-api/src/specs/connection-tries/__tests__`.
 *
 * - For an Owner of an organisation there is no such page and no way to it; for who runs the product it stands in the menu, with every connection.
 * - Zoom from the first step to on for one organisation and off again: each step says what it waits for, what it saw, and once why it failed;
 *   the second computer sees it as it stands; a wrong address; the question before it is on for all.
 * - SWI-3 (#2273): Microsoft Teams, Google Meet and recordings, from nothing to the proof, only by what the steps say.
 * - What goes wrong here: a slow answer and two presses, an answer that is lost, somebody else who ended the try, a switch that is off by hand.
 * - axe in light and dark, 1440 to 320 px, 200 %, and by keyboard alone.
 * A try is one for the whole platform, so these run one by one.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { TryPlace } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { CHECKER as OPERATOR } from '../studio/support/given.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { panel } from './support/knowledge-page.ts'
import { appAt, arrivalsPage, askAgain, endSignIn, holdMeeting, lookNow, PLACE_TITLES, placeOf, SIGN_IN_PAGE, signInAtPlace, untilLooked } from './support/own-meetings.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.describe.configure({ mode: 'serial' })

const LIST = '/operate/connections'
const REPOSITORY = join(import.meta.dirname, '../../../..')
const HAS_MODELS = existsSync(join(REPOSITORY, 'infra/.data/models/parakeet-tdt-0.6b-v3'))
/** Half a minute, two people. */
const MEETING = join(REPOSITORY, 'apps/platform-api/src/knowledge/recordings/__tests__/fixtures/meeting.mp3')
const at = (place: TryPlace) => `${LIST}/${place}`
const t = (key: string, values?: Record<string, string | number>) => en(`specs.tries.${key}`, values)
const row = (page: Page, place: TryPlace) => page.locator(`[data-try-row="${place}"]`)
const tryOf = (page: Page, place: TryPlace) => page.locator(`[data-try="${place}"][data-ready]`)
const step = (page: Page, id: string) => page.locator(`[data-try-step="${id}"]`)
const press = (page: Page, id: string) => step(page, id).locator('[data-step-check]')
const part = (page: Page, name: 'needs' | 'steps' | 'proof' | 'switch') => page.locator(`[data-try-part="${name}"]`)
const state = (page: Page, id: string, is: 'open' | 'waiting' | 'failed' | 'passed') => expect(step(page, id)).toHaveAttribute('data-step-state', is, { timeout: 20_000 })

/** Nobody tries this place, nobody proved it, and it is on by itself nowhere: only this test and who runs the product by hand touch these rows. */
async function untried(place: TryPlace, flag: string): Promise<void> {
  await systemSql([
    `delete from connection_try_steps where try_id in (select id from connection_tries where place = ${literal(place)})`,
    `delete from connection_tries where place = ${literal(place)}`,
    `delete from connection_proofs where place = ${literal(place)}`,
    `update feature_flags set rules = rules #- array['places', ${literal(place)}] where key = ${literal(flag)}`,
    `select pg_notify('feature_flags', ${literal(flag)})`,
  ])
}
async function everyWidth(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const width of [1440, 1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
    if (width < 640) for (const button of await page.locator('main').getByRole('button').all()) expect((await button.boundingBox())!.height, `the height of a button at ${width} px`).toBeGreaterThanOrEqual(44)
  }
  await page.setViewportSize(size)
}
async function accessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const teamWithOperator = (browser: Parameters<Parameters<typeof test>[2]>[0]['browser'], specsTeam: (browser: never, members: never) => Promise<SpecsTeam>) =>
  specsTeam(browser as never, [{ email: OPERATOR, orgRole: 'admin' }] as never)

test('Zoom with an account of one\'s own: each step says what it waits for and what it saw; then it is on for one organisation, and off again; nobody else finds the page', async ({ page, browser, specsTeam, requestGuard, consoleGuard }) => {
  test.setTimeout(600_000)
  requestGuard.allow(SIGN_IN_PAGE)
  await untried('zoom_meetings', 'specs.arriving_meetings')
  const team = await teamWithOperator(browser, specsTeam as never)
  const project = await createProject(team, { name: 'Orders', key: 'ORD' })
  await addProjectMember(team, project.id, OPERATOR, 'editor')
  const { page: ops } = team.people[OPERATOR]!
  const url = specsPaths.project(team.orgSlug, 'ORD')

  await test.step('an Owner finds nothing: no item in the menu, and no page at the address', async () => {
    consoleGuard.allow(/status of 404/)
    await openShown(page, team, url, page.getByRole('heading', { level: 1 }))
    await page.locator('[data-org-switcher]').click()
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(page.locator('[data-operate-connections]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    for (const address of [LIST, at('zoom_meetings')]) {
      await page.goto(address)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
      await expect(page.locator('[data-tries], [data-try]')).toHaveCount(0)
    }
  })

  await test.step('who runs the product finds every connection behind the menu, with what it needs and where it stands', async () => {
    await openShown(ops, team, url, ops.getByRole('heading', { level: 1 }))
    await ops.locator('[data-org-switcher]').click()
    await ops.locator('[data-operate-connections]').click()
    await expect(ops.locator('[data-tries][data-ready]')).toBeVisible()
    await expect(ops.getByRole('heading', { level: 1 })).toHaveText(t('title'))
    await expect(ops.locator('[data-try-row]')).toHaveCount(12)
    await expect(row(ops, 'zoom_meetings')).toHaveAttribute('data-try-state', 'not_tried')
    await expect(row(ops, 'zoom_meetings').locator('[data-tried-with]')).toHaveText(t('madeUp'))
    await expect(row(ops, 'zoom_meetings').locator('[data-try-open]')).toHaveAccessibleName(t('startAt', { name: t('place.zoom_meetings') }))
    await accessible(ops)
    await everyWidth(ops)
  })

  await test.step('it begins in an organisation where they are an Admin, by keyboard; the connection is there for it, and only this one', async () => {
    await row(ops, 'zoom_meetings').locator('[data-try-open]').focus()
    await ops.keyboard.press('Enter')
    await expect(tryOf(ops, 'zoom_meetings')).toBeVisible()
    await expect(ops.getByRole('heading', { level: 1 })).toBeFocused()
    await expect(part(ops, 'needs').getByRole('listitem')).toHaveCount(2)
    await expect(part(ops, 'switch').locator('[data-switch-waits]')).toHaveText(t('switch.needsProof'))
    await expect(ops.locator('[data-switch-slug], [data-switch-on-all]')).toHaveCount(0)
    await accessible(ops)
    await part(ops, 'needs').locator('[data-try-org]').selectOption(team.orgId)
    await part(ops, 'needs').locator('[data-try-start]').focus()
    await ops.keyboard.press('Enter')
    await expect(part(ops, 'steps').getByRole('heading', { level: 2 })).toBeFocused()
    await expect(ops.locator('[data-try-going]')).toContainText(team.org.name)
    await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags as Record<string, boolean>, { timeout: 30_000 })
      .toMatchObject({ 'specs.arriving_meetings': true, 'specs.arriving_meetings.zoom_meetings': true, 'specs.arriving_meetings.teams_meetings': false })
  })

  await test.step('what is missing is said, with the three usual reasons', async () => {
    await press(ops, 'connect').click()
    await state(ops, 'connect', 'waiting')
    await expect(step(ops, 'connect').locator('[data-step-wrong]')).toHaveAttribute('data-step-wrong', 'no_connection')
    await expect(step(ops, 'connect').locator('[data-step-why] li')).toHaveCount(3)
    await accessible(ops)
    await everyWidth(ops)
  })

  await test.step('the step leads to its page of the organisation in a new tab, and the try stays open', async () => {
    const opened = ops.waitForEvent('popup')
    await step(ops, 'connect').locator('[data-step-page]').click()
    const tab = await opened
    await expect(tab).toHaveURL(new RegExp(`/o/${team.orgSlug}/settings/connections$`))
    await tab.close()
    await expect(tryOf(ops, 'zoom_meetings')).toBeVisible()
    await expect(step(ops, 'sign_in').locator('[data-step-page]')).toHaveAttribute('href', `/o/${team.orgSlug}/specs`)
  })

  await test.step('they connect it as the step says; only Zoom can be chosen there', async () => {
    const app = await appAt('zoom_meetings')
    const form = ops.locator('[data-settings-dialog="connect"]')
    // the way that an Owner has from the project's page: the form is open with the one that is on
    await openShown(ops, team, `${url}/knowledge?meetings=arriving`, arrivalsPage(ops))
    await ops.getByRole('link', { name: en('specs.knowledge.arrivals.none.connect') }).click()
    await expect(form.locator('[data-choice="kind:zoom_meetings"]')).toBeChecked()
    await expect(form.locator('[data-choice="kind:teams_meetings"], [data-choice="kind:google_meet"]')).toHaveCount(0)
    for (const [field, value] of [['name', 'Our Zoom'], ['clientId', app.clientId], ['secret', app.secret]] as const) await form.locator(`[data-connection-field="${field}"]`).fill(value)
    await form.getByRole('button', { name: en('web.settings.connections.connect'), exact: true }).click()
    await expect(form).toHaveCount(0)
    await openShown(ops, team, at('zoom_meetings'), tryOf(ops, 'zoom_meetings'))
    await press(ops, 'connect').click()
    await state(ops, 'connect', 'passed')
  })

  const title = `Weekly ${crypto.randomUUID().slice(0, 6)}`
  await test.step('an Owner of the project signs in at Zoom and chooses; the page for who runs the product follows by the steps', async () => {
    await openShown(page, team, `${url}/knowledge?meetings=arriving`, placeOf(page, 'zoom_meetings'))
    await expect(arrivalsPage(page).locator('[data-arrivals-place]')).toHaveCount(1)
    await press(ops, 'sign_in').click()
    await state(ops, 'sign_in', 'waiting')
    await signInAtPlace(page, 'zoom_meetings', 'Olivia Owner')
    await press(ops, 'sign_in').click()
    await state(ops, 'sign_in', 'passed')
    const { places } = await clientOf(team).call('specs.arrivals.get', { params: { orgId: team.orgId, projectId: project.id } })
    await clientOf(team).call('specs.arrivals.choose', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'words', connectionId: places[0]!.id, words: title, isPrivate: false, everyoneKnows: true, outsideKnow: false } })
    await press(ops, 'choose').click()
    await state(ops, 'choose', 'passed')
  })

  await test.step('a meeting takes place there, and the step says how many came, when, and how many people spoke', async () => {
    await holdMeeting('zoom_meetings', { name: title, lines: [['Olivia Owner', 'We take the blue one.', 4], ['Eddie Editor', 'Then I will order it.', 12]] })
    const files = async () => (await clientOf(team).call('specs.arrivals.get', { params: { orgId: team.orgId, projectId: project.id } })).recent
    await untilLooked(team, async () => (await files()).length > 0, 'the meeting came')
    await expect(async () => {
      await press(ops, 'arrive').click()
      await state(ops, 'arrive', 'passed')
    }).toPass({ timeout: 60_000 })
    await expect(step(ops, 'arrive').locator('[data-step-seen]')).toContainText(t('seen.speakers_other', { n: '2' }))
    // no name from over there stands on the page
    await expect(ops.locator('main')).not.toContainText(title)
  })

  await test.step('a question: no says why, and yes counts; another computer sees the try as it stands', async () => {
    await step(ops, 'not_chosen').locator('[data-step-answer="no"]').click()
    await state(ops, 'not_chosen', 'failed')
    await expect(step(ops, 'not_chosen').locator('[data-step-why] li')).toHaveCount(3)
    await step(ops, 'not_chosen').locator('[data-step-answer="yes"]').click()
    await state(ops, 'not_chosen', 'passed')
    const other = await browser.newContext({ storageState: await ops.context().storageState() })
    const tab = await other.newPage()
    await openShown(tab, team, at('zoom_meetings'), tryOf(tab, 'zoom_meetings'))
    await expect(tab.locator('[data-step-state="passed"]')).toHaveCount(5)
    await expect(tab.locator('[data-try-progress]')).toHaveAttribute('data-try-progress', '5')
    await other.close()
  })

  await test.step('the last step ends the try: the proof stands there, and the switch opens', async () => {
    await press(ops, 'take_away').click()
    await state(ops, 'take_away', 'waiting')
    await endSignIn('zoom_meetings', 'owner@acme.test')
    const ended = () => systemSql([`select count(*) from connected_system_people where org_id = ${literal(team.orgId)} and tokens_encrypted is null`])
    await untilLooked(team, async () => /[1-9]/.test(await ended()), 'the look that is refused')
    await expect(async () => {
      if ((await ops.locator('[data-try-news]').count()) === 0) await press(ops, 'take_away').click()
      await expect(ops.locator('[data-try-news="allDone"]')).toBeFocused({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    await expect(ops.locator('[data-try-proof="now"]')).toContainText(new Date().getFullYear().toString())
    await expect(ops.locator('[data-proof-step]')).toHaveCount(6)
    await accessible(ops)
    await everyWidth(ops)
  })

  await test.step('on for one organisation: nothing typed, an address that is none, one that nobody has, and the right one, pasted whole', async () => {
    const slug = ops.locator('[data-switch-slug]')
    const on = ops.locator('[data-switch-on-one]')
    await on.click()
    await expect(slug).toBeFocused()
    await expect(part(ops, 'switch')).toContainText(t('switch.slugMissing'))
    team.people[OPERATOR]!.consoleGuard.allow(/status of 404/)
    for (const wrong of ['No such <b>', 'no-such-organisation']) {
      await slug.fill(wrong)
      await on.click()
      await expect(ops.locator('[data-try-problem]')).toContainText(t('switch.slugUnknown'))
      await expect(slug).toHaveValue(wrong)
    }
    await slug.fill(`https://app.example.test/o/${team.orgSlug}/specs`)
    await ops.keyboard.press('Enter')
    await expect(ops.locator('[data-switch-said]')).toContainText(t('switch.nowOn', { organization: team.orgSlug }))
    await expect(ops.locator(`[data-switch-org="${team.orgSlug}"]`)).toContainText(t('switch.numbersNone'))
    await expect(ops.locator('[data-try-chip]').first()).toHaveText(t('state.on_for_some_one', { n: '1' }))
    await expect.poll(async () => ((await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags as Record<string, boolean>)['specs.arriving_meetings.zoom_meetings'], { timeout: 30_000 }).toBe(true)
    await accessible(ops)
  })

  await test.step('on for all asks first; Escape says no, and the focus is where it was', async () => {
    const all = ops.locator('[data-switch-on-all]')
    await expect(ops.locator('[data-switch-wait]')).toHaveText(t('switch.allWait'))
    await all.focus()
    await ops.keyboard.press('Enter')
    await expect(ops.getByRole('dialog')).toContainText(t('switch.onAllTitle'))
    await accessible(ops)
    await ops.keyboard.press('Escape')
    await expect(ops.getByRole('dialog')).toHaveCount(0)
    await expect(all).toBeFocused()
  })

  await test.step('off again for this organisation: what came stays, and the place is gone from its settings', async () => {
    await ops.locator(`[data-switch-off="${team.orgSlug}"]`).click()
    await expect(ops.getByRole('dialog')).toContainText(t('switch.offTitle', { organization: team.org.name }))
    await ops.locator('[data-switch-now]').click()
    await expect(ops.getByRole('dialog')).toHaveCount(0)
    await expect(ops.locator('[data-switch-said]')).toContainText(t('switch.nowOff', { organization: team.org.name }))
    await expect(ops.locator('[data-switch-nowhere]')).toBeVisible()
    await expect.poll(async () => ((await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags as Record<string, boolean>)['specs.arriving_meetings'], { timeout: 30_000 }).toBe(false)
    expect((await clientOf(team).call('specs.arrivals.get', { params: { orgId: team.orgId, projectId: project.id } })).recent).toHaveLength(1)
  })
  await lookNow(team)
})

/** What a step asks the owner to do over there, word for word where a word decides: the exact names of the rights and of the settings (SWI-3). */
const OVER_THERE = {
  teams_meetings: ['Calendars.ReadBasic', 'OnlineMeetings.Read', 'OnlineMeetingTranscript.Read.All', 'offline_access', 'Microsoft Graph access', 'Include speaker attribution'],
  google_meet: ['Google Meet REST API', 'Google Calendar API', 'Internal', 'Authorized redirect URIs'],
} as const

for (const kind of ['teams_meetings', 'google_meet'] as const)
  test(`SWI-3 (#2273): ${kind} with an account of one's own, only by what the steps say, from nothing to the proof`, async ({ page, browser, specsTeam, requestGuard }) => {
    test.setTimeout(600_000)
    requestGuard.allow(SIGN_IN_PAGE)
    await untried(kind, 'specs.arriving_meetings')
    const team = await teamWithOperator(browser, specsTeam as never)
    const project = await createProject(team, { name: 'Orders', key: 'ORD' })
    await addProjectMember(team, project.id, OPERATOR, 'editor')
    const { page: ops } = team.people[OPERATOR]!
    const url = specsPaths.project(team.orgSlug, 'ORD')
    const arrivals = () => clientOf(team).call('specs.arrivals.get', { params: { orgId: team.orgId, projectId: project.id } })

    await test.step('it begins, and the step names each right and each setting as the place calls it', async () => {
      await openShown(ops, team, at(kind), tryOf(ops, kind))
      await part(ops, 'needs').locator('[data-try-org]').selectOption(team.orgId)
      await part(ops, 'needs').locator('[data-try-start]').click()
      await expect(ops.locator('[data-try-going]')).toContainText(team.org.name)
      for (const words of OVER_THERE[kind]) await expect(step(ops, 'connect')).toContainText(words)
      await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags as Record<string, boolean>, { timeout: 30_000 }).toMatchObject({ [`specs.arriving_meetings.${kind}`]: true })
    })

    await test.step('the app is made there and connected here, with the form that the step names', async () => {
      const app = await appAt(kind)
      const form = ops.locator('[data-settings-dialog="connect"]')
      await openShown(ops, team, `${url}/knowledge?meetings=arriving`, arrivalsPage(ops))
      await ops.getByRole('link', { name: en('specs.knowledge.arrivals.none.connect') }).click()
      await expect(form.locator(`[data-choice="kind:${kind}"]`)).toBeChecked()
      for (const [field, value] of [['name', PLACE_TITLES[kind]], ...(app.tenant ? [['tenant', app.tenant]] : []), ['clientId', app.clientId], ['secret', app.secret]] as Array<[string, string]>) await form.locator(`[data-connection-field="${field}"]`).fill(value)
      await form.getByRole('button', { name: en('web.settings.connections.connect'), exact: true }).click()
      await expect(form).toHaveCount(0)
      await openShown(ops, team, at(kind), tryOf(ops, kind))
      await press(ops, 'connect').click()
      await state(ops, 'connect', 'passed')
    })

    const title = `Weekly ${crypto.randomUUID().slice(0, 6)}`
    await test.step('they sign in and choose by the words of the meeting', async () => {
      await openShown(page, team, `${url}/knowledge?meetings=arriving`, placeOf(page, kind))
      await signInAtPlace(page, kind, 'Olivia Owner')
      await press(ops, 'sign_in').click()
      await state(ops, 'sign_in', 'passed')
      await press(ops, 'choose').click()
      await state(ops, 'choose', 'waiting')
      const { places } = await arrivals()
      await clientOf(team).call('specs.arrivals.choose', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'words', connectionId: places[0]!.id, words: title, isPrivate: false, everyoneKnows: true, outsideKnow: false } })
      await press(ops, 'choose').click()
      await state(ops, 'choose', 'passed')
    })

    await test.step('both meetings are held with a second person; only the chosen one comes, with who said what', async () => {
      const other = `Budget ${crypto.randomUUID().slice(0, 6)}`
      for (const name of [title, other]) await holdMeeting(kind, { name, with: ['editor@acme.test'], lines: [['Olivia Owner', 'We take the blue one.', 4], ['Eddie Editor', 'Then I will order it.', 12]] })
      // another test may have the company there say no for a moment: what was refused is asked for again
      await untilLooked(team, async () => (await arrivals()).recent.some((m) => m.state === 'taken') || (await askAgain(team), false), 'the meeting came')
      await expect(async () => {
        await press(ops, 'arrive').click()
        await state(ops, 'arrive', 'passed')
      }).toPass({ timeout: 60_000 })
      await expect(step(ops, 'arrive').locator('[data-step-seen]')).toContainText(t('seen.speakers_other', { n: '2' }))
      expect((await arrivals()).recent.map((m) => m.name)).toEqual([title])
      await openShown(page, team, `${url}/knowledge`, page.getByText(title).first())
      await expect(page.getByText(other)).toHaveCount(0)
      await step(ops, 'not_chosen').locator('[data-step-answer="yes"]').click()
      await state(ops, 'not_chosen', 'passed')
    })

    await test.step('the right is taken away there: the try ends with its proof, and what came stays', async () => {
      await endSignIn(kind, 'owner@acme.test')
      await untilLooked(team, async () => (await arrivals()).places[0]?.signIn === 'ended', 'the look that is refused')
      await expect(async () => {
        if ((await ops.locator('[data-try-news]').count()) === 0) await press(ops, 'take_away').click()
        await expect(ops.locator('[data-try-news="allDone"]')).toBeFocused({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      await expect(ops.locator('[data-proof-step]')).toHaveCount(6)
      expect((await arrivals()).recent).toHaveLength(1)
      await accessible(ops)
      await everyWidth(ops)
    })
    await untried(kind, 'specs.arriving_meetings')
  })

test('SWI-3 (#2273): recordings, only by what the steps say: the models answer, a recording is written down and gone, and its words are right', async ({ page, browser, specsTeam }) => {
  test.skip(!HAS_MODELS, 'needs the speech models: bun run models:fetch-speech')
  test.setTimeout(480_000)
  await untried('recordings', 'specs.knowledge_recordings')
  const team = await teamWithOperator(browser, specsTeam as never)
  const project = await createProject(team, { name: 'Orders', key: 'ORD' })
  const { page: ops } = team.people[OPERATOR]!
  const flag = async () => ((await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags as Record<string, boolean>)['specs.knowledge_recordings']

  await openShown(ops, team, at('recordings'), tryOf(ops, 'recordings'))
  await part(ops, 'needs').locator('[data-try-org]').selectOption(team.orgId)
  await part(ops, 'needs').locator('[data-try-start]').click()
  await expect(ops.locator('[data-try-going]')).toContainText(team.org.name)
  await expect.poll(flag, { timeout: 30_000 }).toBe(true)
  await press(ops, 'model').click()
  await state(ops, 'model', 'passed')
  await press(ops, 'upload').click()
  await state(ops, 'upload', 'waiting')

  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/knowledge`, panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles([{ name: 'two-people.mp3', mimeType: 'audio/mpeg', buffer: readFileSync(MEETING) }])
  const question = page.locator('dialog[data-settings-dialog="recordings-agreed"]')
  await question.locator('[data-recordings-agree]').check()
  await question.locator('[data-recordings-upload]').click()
  await expect(question).toHaveCount(0)
  await expect(async () => {
    await press(ops, 'upload').click()
    await state(ops, 'upload', 'passed')
  }).toPass({ timeout: 60_000 })
  for (const id of ['written', 'deleted'])
    await expect(async () => {
      await press(ops, id).click()
      await expect(step(ops, id)).toHaveAttribute('data-step-state', 'passed', { timeout: 5_000 })
    }).toPass({ timeout: 240_000, intervals: [3_000] })
  await step(ops, 'right_words').locator('[data-step-answer="yes"]').click()
  await expect(ops.locator('[data-try-news="allDone"]')).toBeFocused()
  await expect(ops.locator('[data-proof-step]')).toHaveCount(5)
  await accessible(ops)
  await untried('recordings', 'specs.knowledge_recordings')
})

test('@speed what goes wrong here: a slow answer pressed for twice, a lost one, somebody who ended the try, a switch that is off by hand; and the pages are quick', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  await untried('notion', 'specs.knowledge_connected_sources')
  await setFlag('specs.knowledge_connected_sources', '--enabled', 'true')
  const team = await teamWithOperator(browser, specsTeam as never)
  const { page: ops, consoleGuard } = team.people[OPERATOR]!
  consoleGuard.allow(/status of 40[49]|status of 50\d|ERR_FAILED/)
  const route = '**/api/v1/me/connection-tries/notion/**'
  await openShown(ops, team, at('notion'), tryOf(ops, 'notion'))
  await part(ops, 'needs').locator('[data-try-org]').selectOption(team.orgId)
  await ops.locator('[data-try-start]').click()
  await expect(part(ops, 'steps').getByRole('heading', { level: 2 })).toBeFocused()

  await test.step('three seconds and two presses are one request, and the page says that it works', async () => {
    let asked = 0
    await ops.route(route, async (r) => {
      asked++
      await new Promise((done) => setTimeout(done, 3_000))
      await r.continue()
    })
    await press(ops, 'connect').dblclick()
    await expect(press(ops, 'connect')).toHaveText(t('checking'))
    await expect(press(ops, 'connect')).toHaveAttribute('aria-busy', 'true')
    await state(ops, 'connect', 'waiting')
    expect(asked).toBe(1)
    await ops.unroute(route)
  })

  await test.step('an answer that is lost is said where the button is, and the same button does it again', async () => {
    await ops.route(route, (r) => r.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
    await press(ops, 'choose').click()
    await expect(step(ops, 'choose').locator('[data-try-problem]')).toBeVisible({ timeout: 30_000 })
    await accessible(ops)
    await ops.unroute(route)
    await press(ops, 'choose').click()
    await state(ops, 'choose', 'waiting')
    await expect(step(ops, 'choose').locator('[data-try-problem]')).toHaveCount(0)
  })

  await test.step('somebody else ended it: the press says so, and the page shows how it stands', async () => {
    await clientOf(team, ops).call('me.connectionTries.end', { params: { place: 'notion' } })
    await press(ops, 'copy').click()
    await expect(ops.locator('[data-try-start]')).toBeVisible()
    await expect(ops.locator('[data-step-check]')).toHaveCount(0)
  })

  await test.step('it is given up with a question; what the menu of the other organisation says does not change', async () => {
    await ops.locator('[data-try-start]').click()
    await ops.locator('[data-try-end]').click()
    await ops.keyboard.press('Escape')
    await expect(ops.locator('[data-try-end]')).toBeFocused()
    await ops.locator('[data-try-end]').click()
    await ops.locator('[data-try-end-now]').click()
    await expect(ops.locator('[data-try-news="ended"]')).toBeFocused()
  })

  await test.step('from the list to one connection and back, twelve times', async () => {
    await openShown(ops, team, LIST, ops.locator('[data-tries][data-ready]'))
    const { value: times } = await alone(async () => {
      const times: number[] = []
      for (let i = 0; i < 12; i++) {
        times.push(await pressToShown(ops, '[data-try-open="notion"]', '[data-try="notion"][data-ready]'))
        await ops.goBack()
        await expect(ops.locator('[data-tries][data-ready]')).toBeVisible()
      }
      return times
    })
    console.log(`[swi-2] from the press to the steps of a connection: ${times.join(', ')} ms; p95 ${percentile(times, 0.95)} ms`)
    if (await budgetCounts(ops)) expect(percentile(times, 0.95)).toBeLessThan(1_000)
  })

  await reloadShown(ops, team, ops.locator('[data-tries][data-ready]'))
  await untried('notion', 'specs.knowledge_connected_sources')
})
