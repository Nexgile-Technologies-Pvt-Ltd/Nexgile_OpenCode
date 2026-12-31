/**
 * KNW-6 (#1945) on the local stack: meetings that arrive by themselves, at its made-up Microsoft Teams, Zoom and Google Meet
 * (`support/own-meetings.ts`), with the real worker looking every minute. What is read where, every right and every refusal are tested in
 * `apps/platform-api/src/knowledge/meetings/__tests__`.
 *
 * - The whole way at Teams: an Owner connects it in Settings, signs in, chooses a series; the next one stands in its folder with who said
 *   what, an agent reads it, its cards wait at home; and the meeting that nobody chose is nowhere.
 * - Zoom, asked after each: who from outside was in it, yes and no, only for oneself; the notification; an Editor, a Viewer, somebody else.
 * - Google Meet, by words: a sign-in that ended there, a stop, and an end with everything that came.
 * - A place that says no (SWI-3): a company that keeps programs away from transcripts and allows it later, a transcript that is closed to the
 *   reader, a private meeting, an account without a calendar: the page says each time what to do, and goes on by itself.
 * - What goes wrong here: slow answers, two presses, a lost answer, a series that is gone, the switch turned off.
 * - axe on each step, light and dark, 1280, 390 and 320 px, 200 %, and by keyboard alone.
 * The people of the made-up places are the same for every test, so they run one by one.
 */
import type { Page } from '@playwright/test'
import { ARRIVING_MEETING_LIMITS } from '@nexgile/platform-client'
import { WEEKLY_MEETING } from '../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { connectModel } from './support/connect-model.ts'
import { DESK, dialogOf, fileOf, noWiderThanScreen, rowOf } from './support/knowledge-shop.ts'
import { cardLines, cards, meetingShop, putFound } from './support/meeting.ts'
import {
  appAt, arrivalsOf, arrivalsPage, askAgain, changeMeeting, changePlace, connectPlace, endSignIn, holdMeeting, letMeetingsArrive, lookNow, placeOf, recentOf, SIGN_IN_PAGE, signInAtPlace, untilLooked, waitingOf,
} from './support/own-meetings.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.describe.configure({ mode: 'serial' })

const EDITOR = 'editor@acme.test'
const MEMBER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const a = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.arrivals.${key}`, values)
const pathOf = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge?meetings=arriving`
const said = (page: Page) => page.locator('[data-arrivals-said]')
const chooseDialog = (page: Page) => dialogOf(page, 'choose-meetings')
const pick = (page: Page, which: string) => chooseDialog(page).locator(`[data-choice="${which}"]`)
const tag = () => crypto.randomUUID().slice(0, 6)
const LINES: Array<[string, string, number?]> = [['Olivia Owner', 'We take the blue one.', 4], ['Eddie Editor', 'Then I will order it.', 12]]

/** Opens the form of a place and picks what comes; the reader says that everybody knows. */
async function choose(page: Page, kind: Parameters<typeof placeOf>[1], how: { series: string } | { words: string } | 'ask', { onlyMe = false } = {}): Promise<void> {
  await placeOf(page, kind).locator('[data-arrivals-choose-at]').click()
  const dialog = chooseDialog(page)
  await pick(page, how === 'ask' ? 'which:ask' : 'series' in how ? 'which:series' : 'which:words').check()
  if (how !== 'ask') {
    if ('series' in how) await dialog.locator('[data-arrivals-series="ready"]').getByRole('radio', { name: how.series }).check()
    else await dialog.locator('[data-arrivals-words]').fill(how.words)
    await dialog.locator('[data-arrivals-knows]').check()
  }
  if (onlyMe) await pick(page, 'for:me').check()
  await dialog.locator('[data-arrivals-choose-yes]').click()
  await expect(dialog).toHaveCount(0)
  await expect(said(page)).toHaveText(a('choose.done'))
}

/** Teams writes the whole names of who spoke, as they were invited. */
const FULL_NAMES: Record<string, string> = { Olivia: 'Olivia Owner', Eddie: 'Eddie Editor', Mia: 'Mia Member', Adam: 'Adam Admin' }
const weekly = { ...WEEKLY_MEETING, lines: WEEKLY_MEETING.lines.map(([at, who, words]) => [at, who && (FULL_NAMES[who] ?? who), words] as const) }

test('Microsoft Teams from the connection to the cards: the series that was chosen comes, and no other meeting is seen anywhere', async ({ page, browser, specsTeam, requestGuard, consoleGuard }) => {
  test.setTimeout(420_000)
  requestGuard.allow(SIGN_IN_PAGE)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  const { projectId } = shop.params
  const [series, salaries] = [`Weekly ${tag()}`, `Salaries ${tag()}`]
  const home = `${specsPaths.project(team.orgSlug, shop.project.key)}/knowledge`
  await page.setViewportSize(DESK)

  await test.step('nothing is offered before the switch is on', async () => {
    await openShown(page, team, home, page.locator('[data-knowledge-home]'))
    await expect(page.locator('[data-arrivals-entry]')).toHaveCount(0)
    await letMeetingsArrive(team)
    await connectModel(team)
  })

  await test.step('an Owner connects Teams with the app that IT made', async () => {
    await openShown(page, team, home, page.locator('[data-arrivals-entry]'))
    await expect(page.locator('[data-arrivals-entry]')).toContainText(a('entry.none'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-arrivals-entry]').getByRole('link').click()
    await expect(arrivalsPage(page)).toContainText(a('none.title'))
    await expectNoSeriousViolations(page)
    await page.getByRole('link', { name: a('none.connect') }).click()
    const form = dialogOf(page, 'connect')
    await expect(form.locator('[data-choice="kind:teams_meetings"]')).toBeChecked()
    await expect(form.locator('[data-meetings-redirect]')).toContainText(`${new URL(page.url()).origin}/api/v1/oauth/system-callback`)
    const app = await appAt('teams_meetings')
    for (const [field, value] of [['name', 'Our Teams'], ['tenant', app.tenant!], ['clientId', app.clientId], ['secret', app.secret]] as const) await form.locator(`[data-connection-field="${field}"]`).fill(value)
    await expectNoSeriousViolations(page)
    await form.getByRole('button', { name: en('web.settings.connections.connect'), exact: true }).click()
    await expect(form).toHaveCount(0)
    await expect(page.locator('[data-connection]')).toContainText('Our Teams')
    await expectNoSeriousViolations(page)
  })

  await test.step('they sign in there with their own account, and nothing comes before they chose', async () => {
    await openShown(page, team, pathOf(team, shop.project.key), placeOf(page, 'teams_meetings'))
    const place = placeOf(page, 'teams_meetings')
    await expect(place).toContainText(a('place.signInNeeded'))
    await expect(place.locator('[data-arrivals-choose-at]')).toHaveCount(0)
    await signInAtPlace(page, 'teams_meetings', null)
    await expect(place.getByRole('alert')).toHaveText(a('place.denied', { place: 'Microsoft Teams' }))
    await signInAtPlace(page, 'teams_meetings', 'Olivia Owner')
    await expect(place).toContainText(a('place.nothingChosen'))
    await expectNoSeriousViolations(page)
  })

  await test.step('the form asks for each thing that is missing, and then for one series', async () => {
    // one that took place before, so that it is a series which they have
    await holdMeeting('teams_meetings', { name: series, series, with: [EDITOR], lines: LINES, endedMinutesAgo: 60 })
    await placeOf(page, 'teams_meetings').locator('[data-arrivals-choose-at]').click()
    const dialog = chooseDialog(page)
    const yes = dialog.locator('[data-arrivals-choose-yes]')
    await yes.click()
    await expect(dialog.locator('[data-arrivals-field="kind"]').getByRole('alert')).toHaveText(a('choose.kindMissing'))
    await pick(page, 'which:words').check()
    await yes.click()
    await expect(dialog.locator('[data-arrivals-words]')).toBeFocused()
    await expect(dialog).toContainText(a('choose.wordsMissing', { min: ARRIVING_MEETING_LIMITS.wordsMinChars, max: ARRIVING_MEETING_LIMITS.wordsChars }))
    await pick(page, 'which:series').check()
    await expect(dialog.locator('[data-arrivals-series="ready"]')).toBeVisible()
    await yes.click()
    await expect(dialog.locator('[data-arrivals-field="series"]').getByRole('alert')).toHaveText(a('choose.seriesMissing'))
    await dialog.getByRole('radio', { name: series }).check()
    await yes.click()
    await expect(dialog.locator('[data-arrivals-knows]')).toBeFocused()
    await expect(dialog).toContainText(a('knowsFirst'))
    expect((await arrivalsOf(team, projectId)).choices).toEqual([])
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-arrivals-knows]').check()
    await yes.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-arrivals-choice="series"]')).toContainText(series)
    await expectNoSeriousViolations(page)
  })

  await test.step('the next one of the series stands in its folder; the one before the choice and the others do not', async () => {
    const spoken = weekly.lines.map(([at, who, words]): [string, string, number] => [who ?? '', words, at.split(':').reduce((sum, n) => sum * 60 + Number(n), 0)])
    const { endedAt } = await holdMeeting('teams_meetings', { name: series, series, with: [EDITOR, 'member@acme.test', 'admin@acme.test'], lines: spoken })
    await holdMeeting('teams_meetings', { name: salaries, with: ['admin@acme.test'], lines: [['Olivia Owner', 'What Eddie earns stays between us.']] })
    await untilLooked(team, async () => (await arrivalsOf(team, projectId)).recent.some((m) => m.fileId !== null), 'the meeting came')
    const all = await arrivalsOf(team, projectId)
    expect([...all.waiting, ...all.recent].map((m) => [m.name, m.state, m.endedAt])).toEqual([[series, 'taken', new Date(endedAt).toISOString()]])
    await expect(recentOf(page, series)).toContainText(a('state.here'), { timeout: 40_000 })
    await expect(page.locator('body')).not.toContainText(salaries)
    await expect(rowOf(page, 'Meetings')).toBeVisible({ timeout: 40_000 })
    await expectNoSeriousViolations(page)
  })

  const fileId = (await arrivalsOf(team, projectId)).recent[0]!.fileId!
  await test.step('its file says who said what, from which meeting it is and whose word it was; and an agent reads it by itself', async () => {
    await expect.poll(async () => (await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId } })).file.status, { timeout: 120_000 }).toBe('ready')
    const { file } = await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId } })
    expect(file).toMatchObject({ name: expect.stringMatching(new RegExp(`^${series}, \\d{4}-\\d\\d-\\d\\d\\.vtt$`)), meeting: { kind: 'teams_meetings', agreedBy: team.owner.userId, outsideKnew: false } })
    // an Editor who chose nothing reads it as any other file of the project
    const { page: hers } = team.people[EDITOR]!
    await hers.setViewportSize(DESK)
    await openShown(hers, team, shop.filePath(fileId), fileOf(hers))
    await expect(hers.locator('[data-spoken-line="92"]')).toContainText('No, people would pay for two. Take the higher number.')
    const about = hers.locator('[data-knowledge-meeting-of="teams_meetings"]')
    if (!(await about.isVisible())) await hers.locator('.frame-panel').getByRole('tab', { name: en('specs.frame.connections') }).click()
    await expect(about).toContainText('Olivia Owner said that everybody in it knows')
    await expectNoSeriousViolations(hers)
    expect(await arrivalsOf(team, projectId, team.people[EDITOR]!)).toMatchObject({ places: [{ signIn: 'needed', choices: 0, files: 0 }], choices: [], waiting: [], recent: [] })
  })

  await test.step('what it decided waits at home for the person who brought it', async () => {
    const meeting = () => clientOf(team).call('specs.meetings.get', { params: { ...shop.params, fileId } })
    await untilLooked(team, async () => (await meeting()).reading !== null, 'an agent reads it without a press')
    await putFound(shop, fileId, weekly)
    await openShown(page, team, `${shop.filePath(fileId)}?panel=meeting`, cards(page).first())
    expect(await cardLines(page)).toHaveLength(4)
    const waits = page.locator('[data-wait-kind="meeting"]')
    await openShown(page, team, specsPaths.project(team.orgSlug, shop.project.key), waits)
    await expect(waits).toHaveCount(1)
    await expect(waits).toContainText(series)
    await expect(page.locator('body')).not.toContainText(salaries)
  })
})

test('Zoom, asked after each: who from outside was there, yes, no and only for me; and nobody sees the meetings of another', async ({ browser, specsTeam, page }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await letMeetingsArrive(team)
  await connectPlace(team, 'zoom_meetings')
  const editor = team.people[EDITOR]!
  const [sales, plain, talk] = [`Sales talk ${tag()}`, `Planning ${tag()}`, `One to one ${tag()}`]
  const files = async (as?: Page) => (await clientOf(team, as).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })).items.map((f) => f.name)

  await editor.page.setViewportSize(DESK)
  await openShown(editor.page, team, pathOf(team, 'SHP'), placeOf(editor.page, 'zoom_meetings'))
  await signInAtPlace(editor.page, 'zoom_meetings', 'Eddie Editor')
  await choose(editor.page, 'zoom_meetings', 'ask')
  await expect(editor.page.locator('[data-arrivals-choice="ask"]')).toContainText(a('choice.asksEach'))

  await test.step('three meetings end; each waits, and says who from outside was in it', async () => {
    await holdMeeting('zoom_meetings', { name: sales, by: EDITOR, with: [{ name: 'Carla Customer', address: 'carla@customer.test' }], lines: [['Carla Customer', 'We want to pay by invoice.'], ['Eddie Editor', 'After three orders.']] })
    await holdMeeting('zoom_meetings', { name: plain, by: EDITOR, with: ['owner@acme.test'], lines: LINES })
    await holdMeeting('zoom_meetings', { name: talk, by: EDITOR, with: ['owner@acme.test'], lines: LINES })
    await untilLooked(team, async () => (await arrivalsOf(team, project.id, editor)).waiting.length === 3, 'three wait')
    await reloadShown(editor.page, team, waitingOf(editor.page, sales))
    await expect(waitingOf(editor.page, sales).locator('[data-arrivals-who]')).toHaveText(a('outside.names', { names: 'Carla Customer' }))
    await expect(waitingOf(editor.page, plain).locator('[data-arrivals-who]')).toHaveCount(0)
    expect(await files()).toEqual([])
    await expectNoSeriousViolations(editor.page)
  })

  await test.step('a notification says that they wait, and names none of them', async () => {
    const { items } = await clientOf(team, editor).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })
    const told = items.filter((n) => n.type === 'specs.meeting.waits')
    expect(told).toHaveLength(3)
    expect(JSON.stringify(told)).not.toMatch(new RegExp(`${sales}|${plain}|${talk}|Carla`))
  })

  await test.step('a yes needs the tick first; then it comes for the project, or for the reader alone', async () => {
    const waits = waitingOf(editor.page, sales)
    await waits.locator('[data-arrivals-take]').click()
    await expect(waits).toContainText(a('knowsFirst'))
    await expect(waits.locator('[data-arrivals-knows]')).toBeFocused()
    await expect(waits).toContainText(a('waiting.knowsOutside'))
    await expectNoSeriousViolations(editor.page)
    await waits.locator('[data-arrivals-knows]').check()
    await waits.locator('[data-arrivals-take]').click()
    await expect(said(editor.page)).toHaveText(a('waiting.taken', { name: sales }))
    await expect(waits).toHaveCount(0)
    const alone = waitingOf(editor.page, talk)
    await alone.locator('[data-arrivals-knows]').check()
    await alone.locator('[data-arrivals-private]').check()
    await alone.locator('[data-arrivals-take]').click()
    await expect(alone).toHaveCount(0)
    await waitingOf(editor.page, plain).locator('[data-arrivals-leave]').click()
    await expect(said(editor.page)).toHaveText(a('waiting.left', { name: plain }))
    await expect(editor.page.locator('[data-arrivals-waiting]')).toHaveCount(0)
    await expect(recentOf(editor.page, plain)).toContainText(a('state.left'))
  })

  await test.step('one is in the project, one only in the reader\'s own area, one nowhere', async () => {
    await untilLooked(team, async () => (await arrivalsOf(team, project.id, editor)).recent.filter((m) => m.fileId !== null).length === 2, 'both came')
    expect(await files()).toEqual([`${sales}.vtt`])
    // not even an Owner is told of the other
    expect(JSON.stringify(await arrivalsOf(team, project.id))).not.toContain(talk)
    await reloadShown(editor.page, team, recentOf(editor.page, talk))
    await expect(recentOf(editor.page, talk)).toContainText(a('choice.onlyYou'))
    await recentOf(editor.page, talk).getByRole('link').click()
    await expect(fileOf(editor.page)).toBeVisible()
    await expect(editor.page.locator('[data-spoken-line]').first()).toContainText('We take the blue one.')
    const hidden = new URL(editor.page.url()).pathname
    await page.setViewportSize(DESK)
    team.owner.consoleGuard.allow(/status of 404/)
    await page.goto(hidden)
    await expect(page.locator('[data-knowledge-file-gone]')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(talk)
  })

  await test.step('a Viewer of the organisation reads what came, and brings nothing', async () => {
    const viewer = team.people[VIEWER]!
    await viewer.page.setViewportSize(DESK)
    await openShown(viewer.page, team, pathOf(team, 'SHP'), arrivalsPage(viewer.page))
    await expect(viewer.page.locator('main')).toContainText(a('readOnly'))
    // the file of the project is theirs to read, as any other
    await expect(rowOf(viewer.page, 'Meetings')).toBeVisible()
  })
})

test('Google Meet, by words: a sign-in that ended there, a stop, and an end that takes along what came', async ({ page, browser, specsTeam, requestGuard }) => {
  test.setTimeout(420_000)
  requestGuard.allow(SIGN_IN_PAGE)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await letMeetingsArrive(team)
  await connectPlace(team, 'google_meet')
  const word = `shop${tag()}`
  const [first, second, third, other] = [`Rules of the ${word.toUpperCase()}`, `${word}, prices`, `${word}, returns`, `Lunch ${tag()}`]
  const now = () => arrivalsOf(team, project.id)
  const names = async () => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })).items.map((f) => f.name).sort()
  await page.setViewportSize(DESK)
  await openShown(page, team, pathOf(team, 'SHP'), placeOf(page, 'google_meet'))
  await signInAtPlace(page, 'google_meet', 'Olivia Owner')
  await choose(page, 'google_meet', { words: word })
  await expect(page.locator('[data-arrivals-choice="words"]')).toContainText(a('choice.words', { words: word }))

  await test.step('what has the word in its name comes, in upper or lower case', async () => {
    await holdMeeting('google_meet', { name: first, with: [EDITOR], lines: LINES })
    await holdMeeting('google_meet', { name: other, with: [EDITOR], lines: LINES })
    await untilLooked(team, async () => (await now()).recent.some((m) => m.fileId !== null), 'the first came')
    expect(await names()).toEqual([`${first}.vtt`])
    await expect(recentOf(page, first)).toContainText(a('state.here'), { timeout: 40_000 })
    await expect(page.locator('body')).not.toContainText(other)
  })

  await test.step('the sign-in ends there: the page says so, and after a new one the meeting in between comes', async () => {
    await endSignIn('google_meet', 'owner@acme.test')
    await holdMeeting('google_meet', { name: second, with: [EDITOR], lines: LINES })
    await untilLooked(team, async () => (await now()).places[0]!.signIn === 'ended', 'the sign-in ended')
    await reloadShown(page, team, placeOf(page, 'google_meet'))
    await expect(placeOf(page, 'google_meet')).toContainText(a('place.signInEnded'))
    await expect(page.locator('[data-arrivals-choice]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await signInAtPlace(page, 'google_meet', 'Olivia Owner')
    await expect(placeOf(page, 'google_meet')).not.toContainText(a('place.signInEnded'))
    await untilLooked(team, async () => (await now()).recent.filter((m) => m.fileId !== null).length === 2, 'the second came')
    expect(await names()).toEqual([`${first}.vtt`, `${second}.vtt`].sort())
  })

  await test.step('a stop ends what comes, and leaves what is here', async () => {
    await page.locator('[data-arrivals-stop]').click()
    const dialog = dialogOf(page, 'stop-meetings')
    await expect(dialog).toContainText(a('stop.help'))
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-arrivals-choice]')).toHaveCount(1)
    await page.locator('[data-arrivals-stop]').click()
    await dialog.locator('[data-arrivals-yes]').click()
    await expect(said(page)).toHaveText(a('stop.done'))
    await expect(page.locator('[data-arrivals-choice]')).toHaveCount(0)
    await holdMeeting('google_meet', { name: third, with: [EDITOR], lines: LINES })
    await lookNow(team)
    expect((await names()).length).toBe(2)
  })

  await test.step('to disconnect asks what becomes of the files, and takes along what it says', async () => {
    await placeOf(page, 'google_meet').locator('[data-arrivals-disconnect]').click()
    const dialog = dialogOf(page, 'disconnect-meetings')
    await expect(dialog.locator('[data-arrivals-yes]')).toBeDisabled()
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-choice="files:delete"]').check()
    await expect(dialog.locator('[data-arrivals-yes]')).toHaveText(a('disconnect.yesDelete'))
    await dialog.locator('[data-arrivals-yes]').click()
    await expect(said(page)).toContainText(a('disconnect.done', { place: 'Google Meet' }))
    await expect(said(page)).toContainText(en('specs.knowledge.arrivals.disconnect.deleted_other', { count: 2 }))
    await expect(placeOf(page, 'google_meet')).toContainText(a('place.signInNeeded'))
    expect(await names()).toEqual([])
    expect((await now()).recent.every((m) => m.fileId === null)).toBe(true)
  })
})

test('Microsoft Teams says no: the company, whoever made the meeting, and a private one; each says what to do, and comes once it may', async ({ page, browser, specsTeam, requestGuard }) => {
  test.setTimeout(600_000)
  requestGuard.allow(SIGN_IN_PAGE)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await letMeetingsArrive(team)
  await connectPlace(team, 'teams_meetings')
  const word = `rules${tag()}`
  const [first, closed, alone] = [`${word}, refunds`, `${word}, of others`, `${word}, private`]
  const now = () => arrivalsOf(team, project.id)
  const stateOf = async (name: string) => (await now()).recent.find((m) => m.name === name)?.state
  await page.setViewportSize(DESK)
  await openShown(page, team, pathOf(team, 'SHP'), placeOf(page, 'teams_meetings'))
  await signInAtPlace(page, 'teams_meetings', 'Olivia Owner')
  await choose(page, 'teams_meetings', { words: word })

  try {
    await test.step('the company there keeps programs away from transcripts: the page names who can change it', async () => {
      await changePlace('teams_meetings', { rule: 'GraphAccessToTranscriptsDisabled' })
      await holdMeeting('teams_meetings', { name: first, with: [EDITOR], lines: LINES })
      await untilLooked(team, async () => (await stateOf(first)) === 'refused', 'the transcript is refused')
      await expect(recentOf(page, first)).toContainText(a('refused.notAllowedThere'), { timeout: 40_000 })
      await expectNoSeriousViolations(page)
    })

    await test.step('its administrator allows it, and the same meeting comes without a press', async () => {
      await changePlace('teams_meetings', { rule: null })
      await askAgain(team)
      await untilLooked(team, async () => (await stateOf(first)) === 'taken', 'it came after all')
      await expect(recentOf(page, first)).toContainText(a('state.here'), { timeout: 40_000 })
    })

    await test.step('a transcript that is closed to the reader says whom to ask; a private meeting is not taken for its words alone', async () => {
      await holdMeeting('teams_meetings', { name: closed, by: EDITOR, with: ['owner@acme.test'], lines: LINES, closedTo: ['owner@acme.test'] })
      await holdMeeting('teams_meetings', { name: alone, with: [EDITOR], lines: LINES, isPrivate: true })
      await untilLooked(team, async () => (await stateOf(closed)) === 'refused' && (await now()).waiting.length === 1, 'one is closed and one waits')
      await expect(recentOf(page, closed)).toContainText(a('refused.closedThere'), { timeout: 40_000 })
      await expect(waitingOf(page, alone)).toBeVisible()
      expect(await stateOf(alone)).toBeUndefined()
      await expectNoSeriousViolations(page)
    })

    await test.step('the account has no calendar there: the page says which one to sign in with, and offers it', async () => {
      await changePlace('teams_meetings', { without: ['owner@acme.test'] })
      await untilLooked(team, async () => (await now()).places[0]!.problem === 'account_lacks', 'the account lacks something')
      await reloadShown(page, team, placeOf(page, 'teams_meetings'))
      await expect(placeOf(page, 'teams_meetings')).toContainText(a('place.accountLacks', { place: 'Microsoft Teams' }))
      await expectNoSeriousViolations(page)
      await changePlace('teams_meetings', { without: [] })
      await signInAtPlace(page, 'teams_meetings', 'Olivia Owner')
      await untilLooked(team, async () => (await now()).places[0]!.problem === undefined, 'it looks again')
      await expect(placeOf(page, 'teams_meetings')).not.toContainText(a('place.accountLacks', { place: 'Microsoft Teams' }), { timeout: 40_000 })
    })
  } finally {
    await changePlace('teams_meetings', { rule: null, without: [] })
  }
})

test('slow and lost answers, two presses, a series that is gone, a second tab, and the switch turned off again', async ({ page, browser, specsTeam, requestGuard, consoleGuard }) => {
  test.setTimeout(300_000)
  requestGuard.allow(SIGN_IN_PAGE)
  const team = await specsTeam(browser, [{ email: MEMBER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, MEMBER, 'viewer')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await letMeetingsArrive(team)
  await connectPlace(team, 'teams_meetings')
  const series = `Standup ${tag()}`
  const { id } = await holdMeeting('teams_meetings', { name: series, series, with: [EDITOR], lines: LINES })
  const now = () => arrivalsOf(team, project.id)
  const choices = '**/arriving-meetings/choices'
  await openShown(page, team, pathOf(team, 'SHP'), placeOf(page, 'teams_meetings'))
  await signInAtPlace(page, 'teams_meetings', 'Olivia Owner')

  await test.step('an answer that takes 3 seconds: the form says that it works, and a second press does nothing', async () => {
    let asked = 0
    await page.route(choices, async (route) => {
      asked += 1
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue()
    })
    await placeOf(page, 'teams_meetings').locator('[data-arrivals-choose-at]').click()
    const dialog = chooseDialog(page)
    await pick(page, 'which:words').check()
    await dialog.locator('[data-arrivals-words]').fill('standup')
    await dialog.locator('[data-arrivals-knows]').check()
    const yes = dialog.locator('[data-arrivals-choose-yes]')
    await yes.dblclick()
    await expect(yes).toHaveText(a('choose.busy'))
    await expect(yes).toBeDisabled()
    await expect(dialog).toHaveCount(0, { timeout: 15_000 })
    expect(asked).toBe(1)
    expect((await now()).choices).toHaveLength(1)
    await page.unroute(choices)
  })

  await test.step('an answer that is lost on its way back: the same press again, and it is chosen once', async () => {
    let lost = 0
    // the web app sends a lost request again by itself; so all of them are lost until the reader presses again
    await page.route(choices, async (route) => {
      if (lost >= 3) return route.continue()
      lost += 1
      await route.fetch()
      await route.abort('failed')
    })
    consoleGuard.allow(/net::ERR_FAILED/)
    await placeOf(page, 'teams_meetings').locator('[data-arrivals-choose-at]').click()
    const dialog = chooseDialog(page)
    await pick(page, 'which:words').check()
    await dialog.locator('[data-arrivals-words]').fill('planning')
    await dialog.locator('[data-arrivals-knows]').check()
    const yes = dialog.locator('[data-arrivals-choose-yes]')
    await yes.click()
    await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 15_000 })
    expect(lost).toBe(3)
    await expectNoSeriousViolations(page)
    await yes.click()
    await expect(dialog).toHaveCount(0, { timeout: 15_000 })
    expect((await now()).choices.map((c) => c.name).sort()).toEqual(['planning', 'standup'])
    await page.unroute(choices)
  })

  await test.step('a series that went while the form was open says so, and the form reads the others again', async () => {
    consoleGuard.allow(/status of 400/)
    await placeOf(page, 'teams_meetings').locator('[data-arrivals-choose-at]').click()
    const dialog = chooseDialog(page)
    await pick(page, 'which:series').check()
    await dialog.getByRole('radio', { name: series }).check()
    await dialog.locator('[data-arrivals-knows]').check()
    await changeMeeting('teams_meetings', id, { isGone: true })
    await dialog.locator('[data-arrivals-choose-yes]').click()
    await expect(dialog).toContainText(a('errors.noSuchSeries'))
    await expect(dialog.getByRole('radio', { name: series })).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })

  await test.step('what is stopped in a second tab is gone here too', async () => {
    const second = await page.context().newPage()
    await openShown(second, team, pathOf(team, 'SHP'), second.locator('[data-arrivals-choice]').first())
    await second.getByRole('button', { name: a('choice.stopOf', { name: a('choice.words', { words: 'planning' }) }) }).click()
    await dialogOf(second, 'stop-meetings').locator('[data-arrivals-yes]').click()
    await expect(second.locator('[data-arrivals-choice]')).toHaveCount(1)
    await second.close()
    await expect(page.locator('[data-arrivals-choice]')).toHaveCount(1, { timeout: 45_000 })
  })

  await test.step('who may only read the project keeps meetings for themselves; who may only read in the organisation brings none', async () => {
    const member = team.people[MEMBER]!.page
    await openShown(member, team, pathOf(team, 'SHP'), placeOf(member, 'teams_meetings'))
    await signInAtPlace(member, 'teams_meetings', 'Mia Member')
    await placeOf(member, 'teams_meetings').locator('[data-arrivals-choose-at]').click()
    await pick(member, 'which:ask').check()
    await expect(chooseDialog(member).locator('[data-arrivals-only-you]')).toHaveText(a('whom.onlyYou'))
    await expect(pick(member, 'for:project')).toHaveCount(0)
    await chooseDialog(member).locator('[data-arrivals-choose-yes]').click()
    await expect(member.locator('[data-arrivals-choice="ask"]')).toContainText(a('choice.onlyYou'))
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, pathOf(team, 'SHP'), viewer.locator('[data-arrivals-off]'))
    await expect(viewer.locator('[data-arrivals-off]')).toHaveText(a('readOnly'))
    await expect(viewer.locator('[data-arrivals-place]')).toHaveCount(0)
    await expectNoSeriousViolations(viewer)
  })

  await test.step('the switch goes off: nothing can be chosen, what was chosen can be stopped, and Knowledge does not lead there', async () => {
    await letMeetingsArrive(team, false)
    await reloadShown(page, team, page.locator('[data-arrivals="off"]'))
    await expect(page.locator('[data-arrivals-off]')).toHaveText(a('off'))
    await expect(page.locator('[data-arrivals-choose-at], [data-arrivals-change], [data-system-sign-in]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.locator('[data-arrivals-stop]').click()
    await dialogOf(page, 'stop-meetings').locator('[data-arrivals-yes]').click()
    await expect(page.locator('[data-arrivals-choice]')).toHaveCount(0)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/knowledge`, page.locator('[data-knowledge-home], [data-knowledge-panel]').first())
    await expect(page.locator('[data-arrivals-entry]')).toHaveCount(0)
  })
})

test('on a phone, in the dark, at 200 % and by keyboard alone', async ({ page, browser, specsTeam, requestGuard }) => {
  test.setTimeout(300_000)
  requestGuard.allow(SIGN_IN_PAGE)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await letMeetingsArrive(team)
  await connectPlace(team, 'zoom_meetings', 'Zoom of the whole company with a rather long name')
  await connectPlace(team, 'google_meet')
  const [talk, series] = [`Prices with a customer who has a rather long name ${tag()}`, `Weekly ${tag()}`]
  await holdMeeting('zoom_meetings', { name: series, series, with: [EDITOR], lines: LINES })
  await openShown(page, team, pathOf(team, 'SHP'), placeOf(page, 'zoom_meetings'))
  await signInAtPlace(page, 'zoom_meetings', 'Olivia Owner')

  await test.step('a series is chosen by keyboard alone', async () => {
    await placeOf(page, 'zoom_meetings').locator('[data-arrivals-choose-at]').focus()
    await page.keyboard.press('Enter')
    const dialog = chooseDialog(page)
    await expect(dialog).toBeVisible()
    const tabTo = async (what: ReturnType<Page['locator']>) => {
      for (let i = 0; i < 40 && !(await what.evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('Tab')
      await expect(what).toBeFocused()
    }
    await tabTo(pick(page, 'which:series'))
    await page.keyboard.press('Space')
    const one = dialog.getByRole('radio', { name: series })
    await expect(one).toBeVisible()
    await tabTo(dialog.locator('[data-arrivals-series] input[type="radio"]').first())
    for (let i = 0; i < 40 && !(await one.isChecked()); i++) await page.keyboard.press(i === 0 ? 'Space' : 'ArrowDown')
    await expect(one).toBeChecked()
    await tabTo(dialog.locator('[data-arrivals-knows]'))
    await page.keyboard.press('Space')
    await tabTo(dialog.locator('[data-arrivals-choose-yes]'))
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-arrivals-choice="series"]')).toContainText(series)
    // the focus is back on the button that opened the form
    await expect(placeOf(page, 'zoom_meetings').locator('[data-arrivals-choose-at]')).toBeFocused()
  })

  await choose(page, 'zoom_meetings', 'ask')
  await holdMeeting('zoom_meetings', { name: talk, with: [{ name: 'Carla Customer', address: 'carla@customer.test' }], lines: LINES })
  await untilLooked(team, async () => (await arrivalsOf(team, project.id)).waiting.length === 1, 'one waits')

  for (const [width, height, colorScheme] of [[1440, 900, 'dark'], [1280, 800, 'light'], [390, 844, 'light'], [320, 700, 'dark'], [720, 450, 'dark']] as const) {
    await test.step(`${width} px, ${colorScheme}`, async () => {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height })
      await openShown(page, team, pathOf(team, 'SHP'), waitingOf(page, talk))
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      await placeOf(page, 'zoom_meetings').locator('[data-arrivals-choose-at]').click()
      await pick(page, 'which:words').check()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      const yes = chooseDialog(page).locator('[data-arrivals-choose-yes]')
      await yes.scrollIntoViewIfNeeded()
      await expect(yes).toBeInViewport()
      await page.keyboard.press('Escape')
      await expect(chooseDialog(page)).toHaveCount(0)
    })
  }

  await test.step('the answer by keyboard: tick, let it come', async () => {
    await page.setViewportSize(DESK)
    const waits = waitingOf(page, talk)
    await waits.locator('[data-arrivals-knows]').focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await expect(waits.locator('[data-arrivals-take]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(said(page)).toHaveText(a('waiting.taken', { name: talk }))
    // its button is gone, so the focus is on what became of it
    await expect(said(page)).toBeFocused()
  })
})
