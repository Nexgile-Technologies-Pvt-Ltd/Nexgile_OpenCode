/**
 * CWK-5 (#1919): the film of how a run's change was tried out, on the page of the run and in the item. The platform's answers are given by
 * the test (`support/cloud-run-answers.ts`) with a video that shows its own second, so that a jump is checked by what is seen. A film that a
 * workspace made is in `specs-run-try-out.e2e.ts`; who may see it, and that it ends after its days, in
 * `apps/platform-api/test/handoff-films.integration.ts`.
 *
 * - Play, stop, jump to a line, the place in the address: a reload, a second tab and a link with a second open it there. The keyboard alone.
 * - The video is on its way, its days are over, there was no room, it cannot be made; answers of three seconds, two presses, a link that ran out
 *   while somebody watched, a video that cannot be loaded.
 * - The link of a pull request: signed out it asks for a sign-in and comes back to its second; without the right it says so, and nothing else.
 * - For how long videos are kept, on the project's settings: saved, refused, read by an Editor, and by two people at once.
 * - Twelve lines, light and dark, 1440 to 320 pixels, the zoom of 200 %, a finger, less motion, forced colours.
 */
import type { Page } from '@playwright/test'
import type { CloudRun, CloudRunFilmNote, CloudRunTry } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { answerCloudRuns, answerFilms, FILM_ID, filmNote, readyRun, secondOnScreen, triedLine, triedOut, withTry, type RunPlace } from './support/cloud-run-answers.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const KEY = 'SHOP'
const film = (page: Page) => page.locator('[data-run-film]')
const video = (page: Page) => page.locator('[data-run-film-video]')
const playButton = (page: Page) => page.locator('[data-run-film-play]')
const line = (page: Page) => page.locator('[data-run-film-line]')
const chapter = (page: Page, n: number) => page.locator(`[data-run-chapter="line-${n}"]`)
const isPaused = (page: Page) => video(page).evaluate((el: HTMLVideoElement) => el.paused)
/** Nothing of it is loading any more: until then a second press is the end of a double one, and does nothing. */
const isThere = (page: Page) => expect(playButton(page), 'it is loaded').not.toHaveAttribute('aria-disabled', 'true')
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function anItem(browser: Parameters<SpecsTeamBuilder>[0], specsTeam: SpecsTeamBuilder, page: Page): Promise<{ team: SpecsTeam; at: RunPlace; item: string; pageOf(run: CloudRun): string; filmed(note: CloudRunFilmNote | null, tried?: Partial<CloudRunTry>): CloudRun }> {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const made = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Merge the older basket at sign-in', description: { purpose: 'People find one basket on every device.' } } })
  await page.setViewportSize({ width: 1280, height: 900 })
  const item = specsPaths.item(team.orgSlug, KEY, made.key)
  const at = { orgSlug: team.orgSlug, projectId: project.id, itemKey: made.key, userId: team.owner.userId }
  return { team, at, item, pageOf: (run) => `${item}/runs/${run.id}`, filmed: (note, tried = {}) => readyRun(at, { steps: withTry(), tries: [triedOut({ film: note, ...tried })] }) }
}

async function fits(page: Page, what: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${what} needs no scrolling to the side` }).toBeLessThanOrEqual(0)
}

test('it plays, a press on a line jumps to its second, and the address opens it there', async ({ page, browser, specsTeam }, testInfo) => {
  test.setTimeout(240_000)
  const { team, item, pageOf, filmed } = await anItem(browser, specsTeam, page)
  const run = filmed(filmNote())
  const answers = await answerCloudRuns(page, [run])
  const films = await answerFilms(page, answers)
  await openShown(page, team, pageOf(run), film(page))

  // As in the picture of the task: the film above the lines, its length, and nothing is loaded before somebody wants it
  await expect(film(page).getByRole('heading', { level: 2 })).toHaveText('Watch the agent use it, 1:12')
  await expect(film(page).getByRole('link', { name: 'also in the pull request' })).toHaveAttribute('href', run.prUrl!)
  await expect(page.locator('.run-side > section').first()).toHaveAttribute('data-run-film-is', 'there')
  await expect(video(page)).toHaveAttribute('poster', /\/pictures\/0$/)
  expect(films.videoLinks).toBe(0)
  await page.screenshot({ path: testInfo.outputPath('page.png') })

  // Play and stop
  await playButton(page).click()
  await expect.poll(() => secondOnScreen(page), { message: 'it plays' }).toBeGreaterThanOrEqual(2)
  await expect(playButton(page)).toHaveAccessibleName('Pause')
  await playButton(page).click()
  await expect(playButton(page)).toHaveAccessibleName('Play')
  expect(await isPaused(page)).toBe(true)
  const stoppedAt = Number(await line(page).inputValue())
  await expect.poll(() => new URL(page.url()).search).toBe(`?round=1&at=${stoppedAt}`)

  // Each line leads to its second, within one second of what is seen there, and is marked while it is seen
  const landed: string[] = []
  for (const [n, second] of [[2, 38], [1, 14], [3, 55], [1, 14], [2, 38]] as const) {
    await chapter(page, n).click()
    await expect.poll(async () => Math.abs((await secondOnScreen(page) ?? -99) - second), { message: `line ${n} at ${second}` }).toBeLessThanOrEqual(1)
    landed.push(`${second}: ${await secondOnScreen(page)}`)
    await expect(chapter(page, n)).toHaveAttribute('aria-current', 'true')
    await expect(page.locator('[data-run-chapter][aria-current]')).toHaveCount(1)
    expect(new URL(page.url()).search).toBe(`?round=1&at=${second}`)
    expect(await isPaused(page)).toBe(false)
  }
  testInfo.annotations.push({ type: 'jumps', description: landed.join(', ') })
  await playButton(page).focus()
  await isThere(page)
  await page.keyboard.press('Space')
  await expect.poll(() => isPaused(page)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('second-line.png') })

  // A reload in the middle and the same address in a second tab: there, and nothing plays by itself
  const at = Number(new URL(page.url()).searchParams.get('at'))
  expect(at).toBeGreaterThanOrEqual(38)
  const address = page.url()
  await reloadShown(page, team, film(page))
  await expect.poll(() => secondOnScreen(page)).toBe(at)
  expect(await isPaused(page)).toBe(true)
  await expect(chapter(page, 2)).toHaveAttribute('aria-current', 'true')
  const second = await page.context().newPage()
  try {
    const theirs = await answerCloudRuns(second, [run])
    await answerFilms(second, theirs)
    await openShown(second, team, new URL(address).pathname + new URL(address).search, film(second))
    await expect.poll(() => secondOnScreen(second)).toBe(at)
  } finally {
    await second.close()
  }
  // Going away leaves nothing in the address of the next page
  await chapter(page, 1).click()
  await page.locator('[data-run-item]').click()
  await expect(page).toHaveURL(new RegExp(`${item}$`))

  // In the item: the same film with its lines, and the address of the item stays as it is
  await expect(page.locator('.run-box [data-run-film-is="there"]')).toBeVisible()
  await expect(page.locator('.run-box [data-run-chapters] [data-run-tried]')).toHaveCount(3)
  await chapter(page, 3).click()
  await expect.poll(async () => Math.abs((await secondOnScreen(page) ?? -99) - 55)).toBeLessThanOrEqual(1)
  expect(new URL(page.url()).search).toBe('')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: testInfo.outputPath('item.png'), fullPage: true })

  // To the end: it stops there, and Play begins again
  await video(page).evaluate((el: HTMLVideoElement) => { el.currentTime = 71.2 })
  await expect.poll(() => isPaused(page), { timeout: 10_000 }).toBe(true)
  await playButton(page).click()
  await expect.poll(() => secondOnScreen(page)).toBeLessThan(10)
})

test('the keyboard alone, and all of it in words', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const { team, pageOf, filmed } = await anItem(browser, specsTeam, page)
  const run = filmed(filmNote())
  await answerFilms(page, await answerCloudRuns(page, [run]))
  await openShown(page, team, pageOf(run), film(page))

  await playButton(page).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => isPaused(page)).toBe(false)
  // the button is still there while it plays, for the next press
  await expect(playButton(page)).toBeFocused()
  await isThere(page)
  // WebKit's player on Linux never jumps again after a pause within the first pictures
  await expect.poll(() => secondOnScreen(page)).toBeGreaterThanOrEqual(1)
  await page.keyboard.press('Enter')
  await expect.poll(() => isPaused(page)).toBe(true)

  // The line is a slider: a second for each arrow, and it says where that is
  await page.keyboard.press('Tab')
  const names: string[] = []
  for (let i = 0; i < 7; i++) {
    names.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? ''))
    await page.keyboard.press('Tab')
  }
  expect(names).toEqual(['Full screen', 'Place in the video', 'also in the pull request', 'What is seen, in words', '0:14, watch it from here: Every item of both baskets is there', '0:38, watch it from here: The higher number wins', '0:55, watch it from here: A failed merge keeps this basket'])
  // The keyboard was at the lines below: back at the slider the whole picture is in sight again
  await expect(video(page)).not.toBeInViewport({ ratio: 0.95 })
  await line(page).focus()
  await expect(video(page)).toBeInViewport({ ratio: 0.95 })
  await page.keyboard.press('Home')
  await expect(line(page)).toHaveAttribute('aria-valuetext', '0:00 of 1:12')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  await expect.poll(() => secondOnScreen(page)).toBe(3)
  await page.keyboard.press('End')
  await expect(line(page)).toHaveAttribute('aria-valuetext', '1:12 of 1:12. A failed merge keeps this basket')
  await chapter(page, 1).focus()
  await page.keyboard.press('Enter')
  await expect.poll(async () => Math.abs((await secondOnScreen(page) ?? -99) - 14)).toBeLessThanOrEqual(1)
  await expect(chapter(page, 1)).toBeFocused()
  await expect(line(page)).toHaveAttribute('aria-valuetext', /^0:1\d of 1:12\. Every item of both baskets is there$/)

  // The full screen, there and back
  await page.locator('[data-run-film-full]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-run-film-full]')).toHaveAccessibleName('Leave the full screen')
  await expect(playButton(page)).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-run-film-full]')).toHaveAccessibleName('Full screen')

  // Who cannot see it reads it: closed until it is wanted
  const words = page.locator('[data-run-film-words]')
  await expect(words.locator('[data-run-film-told]').first()).toBeHidden()
  await words.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(words.locator('[data-run-film-told="before"]')).toContainText('Opens /basket')
  const told = words.locator('[data-run-film-told="line-1"]')
  for (const part of ['0:14', 'Every item of both baskets is there', '(Holds)', 'Presses "Sign in"', 'Fills in "Password"', 'Signed in on a second device']) await expect(told).toContainText(part)
  await expect(words.locator('[data-run-film-told="line-2"]')).toContainText('Presses "Pay" (phone)')
  // its times lead into the film like those of the list, which the words push far down (QAL-1)
  const from = words.locator('[data-run-film-told="line-2"] [data-run-film-from]')
  await expect(from).toHaveText('0:38')
  await expect(from).toHaveAccessibleName('0:38, watch it from here: The higher number wins')
  await from.click()
  await expect.poll(async () => Math.abs((await secondOnScreen(page) ?? -99) - 38)).toBeLessThanOrEqual(1)
  await expect(playButton(page)).toBeInViewport()
  await expect(words.locator('[data-run-film-told="before"] [data-run-film-from]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
})

test('while it comes, after its days and without room; slow, lost and run out', async ({ page, browser, specsTeam, consoleGuard }, testInfo) => {
  test.setTimeout(300_000)
  // films that cannot be loaded are part of it
  consoleGuard.allow(/Failed to load resource/)
  const { team, item, pageOf, filmed } = await anItem(browser, specsTeam, page)
  const answers = await answerCloudRuns(page, [filmed(filmNote({ id: null, video: 'coming', until: null, pictures: 0 }))])
  const films = await answerFilms(page, answers)
  const address = pageOf(answers.runs[0]!)
  await openShown(page, team, address, film(page))
  await expect(film(page)).toContainText('The video is on its way.')
  await expect(page.locator('[data-run-chapter]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: testInfo.outputPath('coming.png') })

  // It came: the page shows it without a reload, in the same room
  const before = await page.locator('[data-run-done-when]').boundingBox()
  answers.runs = [filmed(filmNote())]
  await expect(video(page)).toBeVisible({ timeout: 25_000 })
  await expect(chapter(page, 1)).toBeVisible()
  expect(Math.abs((await page.locator('[data-run-done-when]').boundingBox())!.y - before!.y), 'nothing under it moves far').toBeLessThanOrEqual(40)

  // Every answer takes three seconds: it says that it loads, and a second press does not take the first one back
  films.instead = async (_route, what) => {
    if (what === 'video') await wait(3_000)
    return false
  }
  await playButton(page).dblclick()
  await expect(playButton(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(film(page).getByRole('status')).toHaveText('The video is being loaded.')
  await expect.poll(() => secondOnScreen(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  expect(await isPaused(page)).toBe(false)
  await expect(playButton(page)).not.toHaveAttribute('aria-disabled', 'true')
  expect(films.videoLinks).toBe(1)
  delete films.instead

  // Firefox keeps the page before for "Back", goes on with what its player had of the same address, and asks for nothing: a film of its own each time
  const anotherFilm = (n: number, more: Parameters<typeof filmNote>[0] = {}) => {
    answers.runs = [filmed(filmNote({ ...more, id: FILM_ID.replace(/.$/, String(n)) }))]
  }

  // The link ran out while somebody watched: another one is asked for, and it goes on at the same place
  anotherFilm(2)
  await openShown(page, team, `${address}?round=1&at=38`, film(page))
  await expect.poll(() => secondOnScreen(page)).toBe(38)
  const links = films.videoLinks
  await playButton(page).click()
  await expect.poll(() => isPaused(page)).toBe(false)
  await video(page).evaluate((el: HTMLVideoElement) => { el.dispatchEvent(new Event('error')) })
  await expect.poll(() => films.videoLinks).toBeGreaterThan(links)
  await expect.poll(async () => await secondOnScreen(page) ?? 0).toBeGreaterThanOrEqual(38)
  await expect.poll(() => isPaused(page)).toBe(false)
  await expect(page.locator('[data-run-film-lost]')).toHaveCount(0)

  // It cannot be loaded at all: a sentence and a button that works once it can
  films.instead = async (route, what) => {
    if (what !== 'video') return false
    await route.abort()
    return true
  }
  anotherFilm(3)
  await openShown(page, team, address, film(page))
  await playButton(page).click()
  await expect(page.locator('[data-run-film-lost]')).toContainText('The video could not be loaded.')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: testInfo.outputPath('lost.png') })
  delete films.instead
  await page.locator('[data-run-film-lost]').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => secondOnScreen(page)).toBeGreaterThanOrEqual(1)

  // What was done cannot be read: the video plays all the same
  films.instead = async (route, what) => {
    if (what !== 'film') return false
    await route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.' } } })
    return true
  }
  await openShown(page, team, address, film(page))
  await expect(film(page).locator('[data-specs-problem], [role="alert"]').first()).toBeVisible({ timeout: 20_000 })
  await chapter(page, 1).click()
  await expect.poll(async () => Math.abs((await secondOnScreen(page) ?? -99) - 14)).toBeLessThanOrEqual(1)
  delete films.instead

  // Its days are over: the pictures, one for each line, and a press on a line shows its picture
  answers.runs = [filmed(filmNote({ video: 'gone', until: null }))]
  for (const [where, part] of [[address, '.run-page'], [item, '.run-box']] as const) {
    await openShown(page, team, where, page.locator(part).locator('[data-run-film-pictures="3"]'))
    await expect(video(page)).toHaveCount(0)
    await expect(film(page)).toContainText('The days for which the video is kept are over. Its pictures stay.')
    await expect(film(page).locator('[data-run-film-shown]')).toContainText('1 of 3: Every item of both baskets is there')
    await expect.poll(() => film(page).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(640)
    await expect(chapter(page, 3)).toHaveText('Picture')
    await chapter(page, 3).click()
    await expect(film(page).locator('[data-run-film-shown]')).toContainText('3 of 3: A failed merge keeps this basket')
    await expect(film(page).locator('[data-run-film-after]')).toBeDisabled()
    await film(page).locator('[data-run-film-before]').click()
    await expect(film(page).locator('[data-run-film-shown]')).toContainText('2 of 3: The higher number wins')
    await expect(chapter(page, 2)).toHaveAttribute('aria-current', 'true')
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: testInfo.outputPath(`pictures-${part.slice(1)}.png`), fullPage: true })
  }

  // It ended while the page was open: the page finds out when somebody presses
  anotherFilm(4)
  await openShown(page, team, address, video(page))
  anotherFilm(4, { video: 'gone', until: null })
  await playButton(page).click()
  await expect(page.locator('[data-run-film-pictures="3"]')).toBeVisible({ timeout: 10_000 })

  // Neither a video nor a picture, and a run that nobody tried: one line, no player
  for (const [note, says] of [[filmNote({ video: 'none', noRoom: true, until: null, pictures: 0 }), 'There is no video: the storage of your organisation is full.'], [filmNote({ video: 'none', until: null, pictures: 0 }), 'The video could not be made.']] as const) {
    answers.runs = [filmed(note)]
    await openShown(page, team, address, page.locator('[data-run-film-none]'))
    await expect(page.locator('[data-run-film-none]')).toHaveText(says)
    await expect(film(page)).toHaveCount(0)
  }
  answers.runs = [{ ...filmed(null), tries: [], steps: withTry({ state: 'not_possible', reason: 'not_tried', numbers: {}, summary: null }) }]
  await openShown(page, team, address, page.locator('[data-run-did]'))
  await expect(page.locator('[data-run-did]')).toContainText('It was not tried out in the running application.')
  await expect(film(page)).toHaveCount(0)
})

test('the link of a pull request asks for a sign-in, leads to its second, and tells nobody else that there is anything', async ({ page, browser, specsTeam, consoleGuard }, testInfo) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/Failed to load resource/)
  const { at, pageOf, filmed } = await anItem(browser, specsTeam, page)
  const run = filmed(filmNote())
  const link = `/run/${run.id}?round=1&at=38`
  const find = /\/api\/v1\/me\/cloud-runs\//
  // The platform itself: a run that is not there, one of another organisation and an address that is none are the same to this person
  for (const id of ['01a2bb6e-0000-7000-8000-0000000000ff', 'nothing', '%3Cimg%20src=x%3E']) {
    await page.goto(`/run/${id}?at=14`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('You cannot open this')
    expect((await page.locator('[data-run-link-refused]').innerText()).split('\n').filter(Boolean)).toEqual(['You cannot open this', 'Go to the start page'])
    await expect(page).toHaveTitle(/You cannot open this/)
  }
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: testInfo.outputPath('cannot-open.png') })

  const answers = await answerCloudRuns(page, [run])
  await answerFilms(page, answers)
  let asked = 0
  await page.route(find, async (route) => {
    asked++
    if (asked === 1) return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.' } } })
    await wait(1_000)
    await route.fulfill({ json: { orgSlug: at.orgSlug, projectKey: KEY, itemKey: at.itemKey, runId: run.id } })
  })
  // The platform does not answer for a moment: a sentence, and the link goes on
  await page.goto(link)
  await expect(page).toHaveURL(new RegExp(`${pageOf(run)}\\?round=1&at=38$`), { timeout: 20_000 })
  await expect.poll(() => secondOnScreen(page)).toBe(38)
  await expect(chapter(page, 2)).toHaveAttribute('aria-current', 'true')
  // Back leads to where the person came from, not into the link again
  await page.goBack()
  await expect(page.locator('[data-run-link-refused]')).toBeVisible()

  // Signed out: the sign-in first, with the link kept
  const nobody = await browser.newContext()
  try {
    const stranger = await nobody.newPage()
    await stranger.goto(link)
    await expect(stranger).toHaveURL((url) => url.pathname === '/sign-in' && url.searchParams.get('returnTo') === link)
    expect(await stranger.locator('body').innerText()).not.toMatch(/basket|SHOP/i)
  } finally {
    await nobody.close()
  }
})

test('for how many days videos are kept, and whether a picture stands in the pull request', async ({ page, browser, specsTeam, consoleGuard }, testInfo) => {
  test.setTimeout(180_000)
  const EDDIE = 'eddie@film.test'
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Shop', key: KEY })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const card = (on: Page) => on.locator('[data-run-videos]')
  const days = (on: Page) => card(on).locator('[data-run-video-days]')
  const save = (on: Page) => card(on).locator('[data-run-videos-save]')
  const address = specsPaths.settings(team.orgSlug, KEY, 'pull-requests')
  await openShown(page, team, address, card(page))
  await expect(days(page)).toHaveValue('90')
  await expect(save(page)).toBeDisabled()
  for (const wrong of ['', '0', '366', '-3']) {
    await days(page).fill(wrong)
    await expect(card(page)).toContainText('Enter a whole number from 1 to 365.')
    await expect(save(page)).toBeDisabled()
  }
  await days(page).fill('30')
  // Two people at once: each change stays
  const other = await page.context().newPage()
  await openShown(other, team, address, card(other))
  await card(other).locator('[data-run-video-picture]').uncheck()
  await save(other).click()
  await expect(card(other)).toContainText('Saved.')
  await other.close()
  await page.route(/\/spec-projects\/[^/]+\/settings$/, async (route) => {
    if (route.request().method() === 'PATCH') await wait(3_000)
    await route.continue()
  })
  await save(page).dblclick()
  await expect(save(page)).toHaveText('Saving…')
  await expect(card(page)).toContainText('Saved.', { timeout: 10_000 })
  await expect(days(page)).toHaveValue('30')
  await expect(card(page).locator('[data-run-video-picture]')).not.toBeChecked()
  await reloadShown(page, team, card(page))
  await expect(days(page)).toHaveValue('30')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: testInfo.outputPath('settings.png'), fullPage: true })

  // Refused: what was typed stays
  consoleGuard.allow(/Failed to load resource/)
  await page.unrouteAll()
  await page.route(/\/spec-projects\/[^/]+\/settings$/, (route) => (route.request().method() === 'PATCH' ? route.abort() : route.continue()))
  await days(page).fill('7')
  await save(page).click()
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible({ timeout: 20_000 })
  await expect(days(page)).toHaveValue('7')

  // An Editor has no such page, and their change is refused
  const editor = team.people[EDDIE]!
  await openShown(editor.page, team, address, editor.page.locator('[data-closed-to-role="managers"]'))
  await expect(card(editor.page)).toHaveCount(0)
  await expect(clientOf(team, editor).call('specs.projects.updateSettings', { params: { orgId: team.orgId, projectId: project.id }, body: { runVideos: { days: 1 } } })).rejects.toMatchObject({ status: 403 })
})

test('twelve lines, both themes, every width, the zoom of 200 %, a finger, less motion and forced colours', async ({ page, browser, specsTeam }, testInfo) => {
  test.setTimeout(300_000)
  const { team, item, pageOf, filmed } = await anItem(browser, specsTeam, page)
  const long = 'Reisekostenabrechnungsgenehmigungsverfahren'.repeat(2)
  const lines = Array.from({ length: 12 }, (_value, i) => triedLine((i % 3) + 1, i === 4 ? 'does_not_hold' : 'holds', { line: i + 1, second: i * 6, ...(i === 1 ? { text: long } : {}) }))
  const twelve = filmed(filmNote(), { lines, extras: [{ what: 'Paying twice', result: 'holds', sentence: 'The second press did nothing.', second: 70 }] })
  const answers = await answerCloudRuns(page, [twelve])
  await answerFilms(page, answers)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    // 640 is what 1280 pixels are at the zoom of 200 %
    for (const width of colorScheme === 'light' ? [1440, 1280, 640, 390, 320] : [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      for (const [address, part, name] of [[pageOf(twelve), '.run-page', 'page'], [item, '.run-box', 'item']] as const) {
        await openShown(page, team, address, page.locator(part).locator('[data-run-film]'))
        await expect(page.locator('[data-run-chapter]')).toHaveCount(13)
        await chapter(page, 5).click()
        await expect.poll(async () => Math.abs((await secondOnScreen(page) ?? -99) - 24)).toBeLessThanOrEqual(1)
        await playButton(page).evaluate((el: HTMLElement) => el.click())
        await fits(page, `the ${name} at ${width} px`)
        const cut = await film(page).evaluate((el) => [...el.querySelectorAll('button, input, h2, summary')].filter((part) => { const r = part.getBoundingClientRect(), all = el.getBoundingClientRect(); return r.width > 0 && (r.left < all.left - 1 || r.right > all.right + 1) }).map((part) => part.outerHTML.slice(0, 80)))
        expect(cut, `cut at ${width} px`).toEqual([])
        await expectNoSeriousViolations(page)
        await page.screenshot({ path: testInfo.outputPath(`${name}-${colorScheme}-${width}.png`), fullPage: true })
      }
    }
  }

  // Less motion: nothing moves but the video. Forced colours: every part keeps an edge
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce', forcedColors: 'active' })
  await openShown(page, team, pageOf(twelve), film(page))
  expect(await film(page).evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)
  await page.screenshot({ path: testInfo.outputPath('forced-colours.png') })

  // A finger: every button is big enough for it, and a tap on the picture stops it
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  try {
    const small = await phone.newPage()
    const theirs = await answerCloudRuns(small, [twelve])
    await answerFilms(small, theirs)
    for (const note of [filmNote(), filmNote({ video: 'gone', until: null })]) {
      theirs.runs = [filmed(note, { lines })]
      for (const [address, part] of [[pageOf(twelve), '.run-page'], [item, '.run-box']] as const) {
        await openShown(small, team, address, small.locator(part).locator('[data-run-film]'))
        await expect(small.locator('[data-run-chapter]').first()).toBeVisible()
        if (note.video === 'there') {
          await chapter(small, 6).tap()
          await expect.poll(() => isPaused(small)).toBe(false)
          await expect(film(small)).toBeInViewport()
          await video(small).tap({ position: { x: 20, y: 20 } })
          await expect.poll(() => isPaused(small)).toBe(true)
        }
        await fits(small, `a phone at ${address}`)
        const missed = await small.locator(part).evaluate((el) =>
          [...el.querySelectorAll('button, summary, input')].map((b) => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => r.height > 0 && (r.height < 44 || r.width < 44)).map(({ b, r }) => `${b.outerHTML.slice(0, 90)} ${r.width}x${r.height}`))
        expect(missed, 'buttons that a thumb misses').toEqual([])
      }
    }
  } finally {
    await phone.close()
  }
})
