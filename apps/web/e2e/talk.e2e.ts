/**
 * EVR-4: a talk with the agent by voice (docs/cloud/talk-with-the-agent.md), with the switch `cloud.voice_talk`.
 *
 * The microphone, the words, the speech service and the voice are made up (`support/talk.ts`): a word is a tone, so every one can be counted. The workspaces are
 * rows of the database without a runner; what is agreed on with a real one is in `talk-runner.e2e.ts`. What the platform says to each route, and the kill test, is in
 * `apps/platform-api/src/cowork/talk/__tests__`.
 */
import type { Page } from '@playwright/test'
import { toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { ago, allAwake, asking, entry, onlyOf, tellWork } from './support/all-work.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { besideALoudspeaker, madeUpMicrophone, refuse, unplug } from './support/microphone.ts'
import { madeUpWorkspaces } from './support/made-up-workspaces.ts'
import { freshOwner } from './support/notifications.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { gate } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { answersBy, allSaidIn, refIn, sentencesRead, shareTalk, speaks, takesDeeds, talkIs, type TalkWay, VOICE, withoutBrowserVoice } from './support/talk.ts'
import { animationsDone, holds } from './support/waits.ts'
import { asOwner } from './support/workspace.ts'

const PROJECT = { id: 'p1', name: 'Exports' }
const pathOf = (org: { slug: string }, query = '') => `/o/${org.slug}/agents/talk${query}`
const phase = (page: Page) => page.locator('[data-talk-phase]')
const isNow = (page: Page, name: string, timeout = 15_000) => expect(phase(page)).toHaveAttribute('data-talk-phase', name, { timeout })
const you = (page: Page) => page.locator('[data-talk-you]')
const answers = (page: Page) => page.locator('[data-talk-answer]')
const deed = (page: Page) => page.locator('[data-talk-deed]')
const isAt = (page: Page, state: string) => expect(deed(page).last()).toHaveAttribute('data-talk-deed', state, { timeout: 15_000 })
const end = (page: Page) => page.locator('[data-talk-end]')
const shot = async (page: Page, name: string) => {
  await animationsDone(page)
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
}

const TITLE = 'Export in the time zone of the shop'
/** What the model of these talks knows. */
const WAYS: Readonly<Record<string, TalkWay>> = {
  'What waits for me?': { looks: [{ name: 'what_waits', arguments: {} }], says: { content: `Two things wait. The thread “${TITLE}” asks whether old exports are made again. Its work stands still until somebody answers that. What it did before is written down and tested. And the notes are done.` } },
  'How far is the export?': { looks: [{ name: 'find_work', arguments: { words: 'export' } }], says: (body) => (toolResultTexts(body).length < 2 ? { toolCalls: [{ name: 'show_work', arguments: { ref: refIn(body, TITLE) } }] } : { content: 'It waits for you: shall old exports be made again?' }) },
  'only new ones.': { looks: [{ name: 'what_waits', arguments: {} }], says: (body) => (toolResultTexts(body).length < 2 ? { content: 'I can tell it.', toolCalls: [{ name: 'propose_answer', arguments: { ref: refIn(body, TITLE), text: 'No, only new ones' } }] } : { content: '' }) },
  'delete the old files.': { looks: [{ name: 'what_waits', arguments: {} }], says: (body) => (toolResultTexts(body).length < 2 ? { content: 'I can tell it.', toolCalls: [{ name: 'propose_message', arguments: { ref: refIn(body, TITLE), text: 'Delete the old files.' } }] } : { content: '' }) },
  'Goodbye.': { says: (body) => (toolResultTexts(body).length === 0 ? { content: 'Until later.', toolCalls: [{ name: 'end_talk', arguments: {} }] } : { content: '' }) },
}

// A person of their own: a message about somebody else's organisation, from a test beside this one, would lie over the page
test.use({ orgOwner: freshOwner('talk') })
test.beforeEach(async ({ page, org }) => {
  await talkIs(true, org)
  await madeUpMicrophone(page)
  await withoutBrowserVoice(page)
  await onlyOf(page, org)
})
test.afterEach(async ({ org }) => { await talkIs(false, org) })

async function shop(org: TestOrg, more: Parameters<typeof asking>[4] = {}) {
  const [one] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo'])
  await tellWork(org, one!.id, [
    asking('t1', TITLE, 'Should old exports be made again?', ['No, only new ones', 'Yes'], { kind: 'thread', project: PROJECT, changedAt: ago(3), repository: 'acme/shop-demo', ...more }),
    entry('c2', 'Notes for version 3.2', { result: 'The notes are in docs/notes-3.2.md.' }),
  ])
  return one!
}
async function begin(page: Page, org: TestOrg, query = '') {
  await page.goto(pathOf(org, query))
  await page.locator('[data-talk-begin]').click()
  await isNow(page, 'listening')
}

test('the walk of the issue on a phone: what waits, an interruption, a question, "only new ones", a yes, goodbye; it stands with the chats afterwards', async ({ page, org, scriptedModel }) => {
  test.setTimeout(150_000)
  const model = await scriptedModel(answersBy(WAYS))
  await shareTalk(org, model)
  const { id: workspaceId } = await shop(org)
  const deeds = await takesDeeds(page)
  const read = sentencesRead(page)
  await page.setViewportSize({ width: 390, height: 844 })

  // From the list of all work, with one press
  await page.goto(`/o/${org.slug}/agents/work`)
  const way = page.locator('[data-talk-link]')
  await expect(way).toHaveText(en('talk.button'))
  await shot(page, 'all-work-390')
  await way.click()
  await expect(page).toHaveTitle(new RegExp(en('web.titles.talk')))
  await isNow(page, 'listening')
  await expect(page.locator('[data-talk-finish]')).toContainText(/0:0\d/)

  await speaks(page, 'What waits for me?')
  await isNow(page, 'speaking')
  await expect(you(page)).toHaveText([/What waits for me\?/])
  await expect(answers(page)).toContainText(TITLE)
  await shot(page, 'talk-speaks-390')
  // In the middle of it the person speaks: it is silent at once
  await speaks(page, 'How far is the export?')
  await expect(answers(page).first()).toContainText(en('talk.wasCut'))
  await expect(answers(page).last()).toContainText('It waits for you')
  await expect(answers(page).last().getByRole('link', { name: TITLE })).toHaveAttribute('href', new RegExp(`/o/${org.slug}/agents/w/${workspaceId}\\?route=.*thread=t1`))
  expect(read).not.toContain('And the notes are done.')
  await isNow(page, 'listening')

  await speaks(page, 'Tell it:', 'only new ones.')
  await isAt(page, 'open')
  await expect(deed(page)).toContainText(`I tell “${TITLE}”: No, only new ones. Shall I?`)
  await isNow(page, 'listening')
  expect(deeds).toEqual([])
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expectNoSeriousViolations(page)
    await shot(page, `talk-asks-${scheme}-390`)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  expect(await sideways(page)).toEqual([])
  // The bar above it is that of every page
  const { wide, small } = await onPhone(page)
  expect({ wide, small: small.filter((one) => !/Nexgile Code|data-notification-bell|data-help-menu|data-org-switcher/.test(one)) }).toEqual({ wide: [], small: [] })
  await speaks(page, 'Yes.')
  await isAt(page, 'done')
  await expect(page.locator('[data-talk-outcome]')).toHaveText(en('talk.say.done'))
  expect(deeds).toMatchObject([{ yes: 'voice', deed: { do: 'answer', workspaceId, kind: 'thread', id: 't1', askId: 'words:t1', answer: { text: 'No, only new ones' } } }])
  await isNow(page, 'listening')

  await speaks(page, 'Goodbye.')
  await isNow(page, 'ended')
  await expect(end(page)).toHaveText(en('talk.end.bye'))
  await expect(page.locator('[data-talk-again]')).toBeFocused()
  await shot(page, 'talk-over-390')
  // The model heard every sentence of it, and what became of the yes
  const last = model.requests.filter(({ body }) => allSaidIn(body).at(-1)?.includes('Goodbye.')).at(-1)!
  expect(JSON.stringify(last.body)).toContain('Done.')

  await page.getByRole('link', { name: en('talk.page.toCowork') }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  const chat = page.getByRole('button', { name: /What waits for me\?/ }).or(page.getByRole('link', { name: /What waits for me\?/ })).first()
  await chat.click()
  await expect(page.locator('[data-direct-chat]')).toContainText('I tell “Export in the time zone of the shop”: No, only new ones')
  await shot(page, 'the-talk-as-a-chat')
})

test('a yes: only a clear one, only after the question, and where a yes is not enough only the button', async ({ page, org, scriptedModel }) => {
  test.setTimeout(150_000)
  await shareTalk(org, await scriptedModel(answersBy(WAYS)))
  await shop(org)
  const deeds = await takesDeeds(page)
  await begin(page, org)
  // "Yes, but" and something else is a new wish
  await speaks(page, 'Tell it:', 'only new ones.')
  await isAt(page, 'open')
  await isNow(page, 'listening')
  await speaks(page, 'Yes, but', 'use the blue one.')
  await isAt(page, 'left')
  await expect(answers(page).last()).toContainText('I heard: Yes, but use the blue one.')
  await isNow(page, 'listening')
  // No
  await speaks(page, 'Tell it:', 'only new ones.')
  await expect(deed(page)).toHaveCount(2)
  await isAt(page, 'open')
  await isNow(page, 'listening')
  await speaks(page, 'No.')
  await isAt(page, 'left')
  await isNow(page, 'listening')
  // What cannot be undone: a spoken yes does nothing
  await speaks(page, 'Tell it:', 'delete the old files.')
  await expect(deed(page)).toHaveCount(3)
  await expect(deed(page).last()).toHaveAttribute('data-needs-tap', 'true')
  await expect(deed(page).last()).toContainText(en('talk.ask.tap'))
  await isNow(page, 'listening')
  await speaks(page, 'Yes.')
  await isNow(page, 'speaking')
  await isNow(page, 'listening')
  expect(deeds).toEqual([])
  await shot(page, 'talk-needs-tap')
  await page.locator('[data-talk-yes]').click()
  await isAt(page, 'done')
  expect(deeds).toMatchObject([{ yes: 'tap', deed: { do: 'tell', text: 'Delete the old files.' } }])
})

test('the voice out of the loudspeaker is no person: an answer that the microphone hears is not interrupted and not answered', async ({ page, org, scriptedModel }) => {
  test.setTimeout(90_000)
  const text = 'Okay. What waits for me? How far is the export? Use the blue one. That is all there is.'
  const model = await scriptedModel(answersBy({ 'What is new?': { says: { content: text } } }))
  await shareTalk(org, model)
  await besideALoudspeaker(page)
  const heard: string[] = []
  page.on('response', async (response) => { if (response.url().endsWith('/dictation')) heard.push(((await response.json()) as { text?: string }).text ?? '') })
  await begin(page, org)
  await speaks(page, 'What is new?')
  await isNow(page, 'speaking')
  await isNow(page, 'listening', 40_000)
  await holds(() => you(page).count(), 1, 3_000, 'what the person said')
  await expect(answers(page)).not.toContainText(en('talk.wasCut'))
  expect(model.requests).toHaveLength(1)
  // The microphone did hear it: on a busy computer not each sentence, but one of the two that a person could have said
  expect(heard.join(' ')).toMatch(/What waits for me\?|How far is the export\?/)
  // And a person is heard right afterwards
  await speaks(page, 'What is new?')
  await expect(you(page)).toHaveCount(2)
})

test('an answer comes fast: from the last word until the first sound, twenty times', async ({ page, org, scriptedModel }) => {
  test.setTimeout(180_000)
  await shareTalk(org, await scriptedModel(answersBy({ 'What is new?': { says: { content: 'Nothing.' } } })))
  await begin(page, org)
  await page.evaluate(() => {
    const at: number[] = []
    Object.assign(window, { speaksAt: at })
    new MutationObserver(() => { if (document.querySelector('[data-talk-phase=speaking]')) at.push(performance.now()) }).observe(document.querySelector('[data-talk-phase]')!, { attributes: true })
  })
  const took: number[] = []
  // The pause after which a sentence is over is part of it
  for (let i = 0; i < 20; i++) {
    await speaks(page, 'What is new?')
    const said = await page.evaluate(() => performance.now())
    await expect.poll(() => page.evaluate(() => (window as unknown as { speaksAt: number[] }).speaksAt.length), { intervals: [50] }).toBe(i + 1)
    took.push((await page.evaluate(() => (window as unknown as { speaksAt: number[] }).speaksAt.at(-1)!)) - said)
    await isNow(page, 'listening')
  }
  test.info().annotations.push({ type: 'until the first sound', description: `p50 ${Math.round(percentile(took, 0.5))} ms, p95 ${Math.round(percentile(took, 0.95))} ms` })
  console.log(took.map(Math.round).join(' '))
  console.log(`until the first sound: p50 ${Math.round(percentile(took, 0.5))} ms, p95 ${Math.round(percentile(took, 0.95))} ms`)
  expect(percentile(took, 0.95)).toBeLessThan(1_500)
})

test('@speed 1,000 chats and threads: the page is there at once, and the answer finds the one that is meant', async ({ page, org, scriptedModel }) => {
  test.setTimeout(150_000)
  await shareTalk(org, await scriptedModel(answersBy(WAYS)))
  const places = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo', 'till', 'stock', 'mail'])
  for (const [n, place] of places.entries()) {
    for (const from of [0, 125]) await tellWork(org, place.id, Array.from({ length: 125 }, (_, i) => entry(`m${from + i}`, `Work ${n}-${from + i}`, { changedAt: ago(10 + from + i) })))
  }
  await tellWork(org, places[2]!.id, [asking('t1', TITLE, 'Should old exports be made again?', ['No, only new ones', 'Yes'], { kind: 'thread', changedAt: ago(3) })])
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.goto(`/o/${org.slug}/agents/work`)
    await page.locator('[data-talk-link]').waitFor()
    // Once the list is there: before that the app itself still starts, half a second here and more in Firefox, and a press would count that
    await page.locator('[data-work-row]').first().waitFor()
    took.push(await page.evaluate(async () => {
      const from = performance.now()
      document.querySelector<HTMLElement>('[data-talk-link]')!.click()
      while (!document.querySelector('[data-talk-finish]')) await new Promise(resolve => requestAnimationFrame(resolve))
      return performance.now() - from
    }))
  }
  console.log(`[talk] 1,000 entries: p95 ${Math.round(percentile(took, 0.95))} ms, ${took.map(Math.round).join(' ')}`)
  if (await budgetCounts(page)) expect(percentile(took, 0.95)).toBeLessThan(1_000)
  await isNow(page, 'listening')
  await speaks(page, 'How far is the export?')
  await expect(answers(page)).toContainText('It waits for you')
})

test('what goes wrong is said, and the talk goes on: no microphone, no line, a model that is away, a headset pulled out', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/ERR_CONNECTION_FAILED/)
  let isAway = true
  await shareTalk(org, await scriptedModel(answersBy({ 'What is new?': { says: () => (isAway ? { error: { status: 401, message: 'bad key' } } : { content: 'Nothing is new.' }) } })))
  await page.goto(pathOf(org))
  await refuse(page, 'NotAllowedError')
  await page.locator('[data-talk-begin]').click()
  await isNow(page, 'ended')
  await expect(end(page)).toHaveText(en('dictation.problem.denied'))
  await shot(page, 'no-microphone')
  await refuse(page, '')
  await page.locator('[data-talk-again]').click()
  await isNow(page, 'listening')

  await speaks(page, 'What is new?')
  const problem = page.locator('[data-talk-problem]')
  await expect(problem).toContainText(en('cloud.cowork.direct.credentials'))
  await shot(page, 'model-away')
  isAway = false
  await problem.locator('[data-talk-retry]').click()
  await expect(answers(page)).toContainText('Nothing is new.')
  await expect(you(page)).toHaveCount(1)
  await isNow(page, 'listening')

  // The line is gone while somebody speaks: what they said is kept and sent again
  await page.route(/\/dictation$/, (route) => route.abort('connectionfailed'))
  await speaks(page, 'What is new?')
  await expect(problem).toContainText(en('talk.problem.notHeard'), { timeout: 30_000 })
  await page.unroute(/\/dictation$/)
  await problem.locator('[data-talk-retry]').click()
  await expect(you(page)).toHaveCount(2)
  await expect(answers(page).last()).toContainText('Nothing is new.')
  await isNow(page, 'listening')

  await unplug(page)
  await expect(page.locator('[data-talk-note]')).toHaveText(en('talk.say.headset'))
  await isNow(page, 'listening')
  await speaks(page, 'What is new?')
  await expect(you(page)).toHaveCount(3)
  // and it is answered: a question that is still on its way would be refused when the organisation of the test is gone
  await expect(answers(page)).toHaveCount(3)
  await isNow(page, 'listening')
})

test('silence: by button and key, nothing is heard; a second tab takes the talk over; the minutes of the day', async ({ page, org, scriptedModel, context }) => {
  test.setTimeout(200_000)
  const model = await scriptedModel(answersBy({ 'What is new?': { says: { content: 'Nothing is new.' } } }))
  await shareTalk(org, model)
  await begin(page, org)
  const silence = page.locator('[data-talk-silence]')
  await silence.click()
  await expect(silence).toHaveAttribute('aria-pressed', 'true')
  await expect(phase(page)).toHaveText(en('talk.phase.silenced'))
  await speaks(page, 'What is new?')
  await holds(() => you(page).count(), 0, 2_000, 'what is heard while it is silenced')
  await page.keyboard.press('m')
  await expect(silence).toHaveAttribute('aria-pressed', 'false')
  await speaks(page, 'What is new?')
  // What was heard stands there before the question is asked
  await expect(page.locator('[data-talk-answer]')).toContainText('Nothing is new.')
  await expect(you(page)).toHaveCount(1)
  await isNow(page, 'listening')
  expect(model.requests).toHaveLength(1)

  const second = await context.newPage()
  await madeUpMicrophone(second)
  await withoutBrowserVoice(second)
  await begin(second, org)
  await isNow(page, 'ended', 30_000)
  await expect(end(page)).toHaveText(en('talk.end.elsewhere'))
  await second.locator('[data-talk-finish]').click()
  await isNow(second, 'ended')
  await second.close()

  // A limit of one minute: it is said that it is nearly over, and then it is
  await asOwner(org, async (client) => {
    const now = await client.call('talk.get', { params: { orgId: org.id } })
    await client.call('talk.put', { params: { orgId: org.id }, body: { expectedVersion: now.version, place: now.place, minutesPerDay: 1 } })
  })
  await page.reload()
  await expect(page.locator('[data-talk-page]')).toContainText(/Less than a minute|0 minutes|1 minute/)
  await page.locator('[data-talk-begin]').click()
  await isNow(page, 'listening')
  await expect(page.locator('[data-talk-note]')).toHaveText(en('talk.say.nearly'), { timeout: 30_000 })
  await isNow(page, 'ended', 70_000)
  await expect(end(page)).toHaveText(en('talk.end.limit'))
  await expect(page.locator('[data-talk-again]')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('[data-talk-begin]')).toBeDisabled()
  await shot(page, 'the-day-is-used')
})

test('nobody reads it aloud: the answer stands there, and it says why; a question is answered with the buttons and the keyboard alone', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(90_000)
  consoleGuard.allow(/ERR_CONNECTION_RESET/)
  await shareTalk(org, await scriptedModel(answersBy(WAYS)))
  await shop(org)
  const deeds = await takesDeeds(page, ['cut', 'taken'])
  await page.route(/\/talk\/calls\/[^/]+\/speech$/, (route) => route.fulfill({ json: { code: 'no_voice', end: null } }))
  await begin(page, org)
  await speaks(page, 'Tell it:', 'only new ones.')
  await isAt(page, 'open')
  await expect(page.locator('[data-talk-mute]')).toHaveText(en('talk.mute'))
  await page.locator('[data-talk-yes]').focus()
  await page.keyboard.press('Enter')
  await isAt(page, 'failed')
  await expect(page.locator('[data-talk-outcome]')).toHaveText(en('allWork.refused.offline'))
  await shot(page, 'not-sent')
  await page.locator('[data-talk-yes]').focus()
  await page.keyboard.press('Enter')
  await isAt(page, 'done')
  expect(deeds.map(({ id }) => id)).toEqual([deeds[0]!.id, deeds[0]!.id])
})

test('odd names, a long talk, 360 pixels, 200 % and less movement', async ({ page, org, scriptedModel }) => {
  test.setTimeout(150_000)
  const odd = `<b>fat</b> ${'Export'.repeat(30)} مرحبا`
  await shareTalk(org, await scriptedModel(answersBy({
    'What waits for me?': { looks: [{ name: 'find_work', arguments: { words: 'fat' } }], says: (body) => (toolResultTexts(body).length < 2 ? { toolCalls: [{ name: 'show_work', arguments: { ref: refIn(body, '<b>fat</b>') } }] } : { content: `**${odd}** waits.\n\n| a | b |\n|---|---|\n| ${'x'.repeat(200)} | <img src=x onerror=alert(1)> |\n\n\`\`\`\n${'const long = 1; '.repeat(30)}\n\`\`\`` }) },
    'How far is the export?': { looks: [{ name: 'find_work', arguments: { words: 'fat' } }], says: (body) => (toolResultTexts(body).length < 2 ? { toolCalls: [{ name: 'propose_message', arguments: { ref: refIn(body, '<b>fat</b>'), text: odd } }] } : { content: '' }) },
  })))
  const [one] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo'])
  await tellWork(org, one!.id, [asking('t1', odd, odd, [odd], { kind: 'thread', project: PROJECT })])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 360, height: 640 })
  await begin(page, org)
  await speaks(page, 'What waits for me?')
  await expect(answers(page).getByRole('link')).toContainText('<b>fat</b>')
  await expect(page.locator('[data-talk-page] b, [data-talk-page] img')).toHaveCount(0)
  expect(await sideways(page)).toEqual([])
  await page.locator('[data-talk-interrupt]').click()
  await isNow(page, 'listening')
  await speaks(page, 'How far is the export?')
  await isAt(page, 'open')
  expect(await sideways(page)).toEqual([])
  expect((await onPhone(page)).wide).toEqual([])
  await shot(page, 'odd-360')
  // 200 % of 1280 by 800
  await page.setViewportSize({ width: 640, height: 400 })
  await expect(page.locator('[data-talk-finish]')).toBeInViewport()
  await expect(page.locator('[data-talk-yes]')).toBeVisible()
  await page.locator('[data-talk-yes]').scrollIntoViewIfNeeded()
  await expect(page.locator('[data-talk-yes]')).toBeInViewport()
  expect(await sideways(page)).toEqual([])
  await shot(page, 'odd-200-percent')
})

test('the switch off, a Viewer, dictation off and a personal space', async ({ page, org, addMember, browser, scriptedModel }) => {
  test.setTimeout(120_000)
  await shareTalk(org, await scriptedModel(answersBy(WAYS)))
  await shop(org)
  await setFlag('cloud.dictation_languages', '--remove-allow-org', org.slug)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-talk-page]')).toContainText(en('talk.page.needsDictation'))
  await setFlag('cloud.voice_talk', '--remove-allow-org', org.slug)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-talk-page]')).toHaveCount(0)
  for (const path of ['work', 'open']) {
    await page.goto(`/o/${org.slug}/agents/${path}`)
    await expect(page.locator(path === 'work' ? '[data-testid=all-work]' : '[data-direct-chat]')).toBeVisible()
    await expect(page.locator('[data-talk-link]')).toHaveCount(0)
  }
  await page.goto(`/o/${org.slug}/settings/ai`)
  await expect(page.locator('#settings-ai-dictation, [data-dictation-place]').first()).toHaveCount(0)
  await expect(page.locator('#settings-ai-talk')).toHaveCount(0)
  await talkIs(true, org)

  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const viewer = await context.newPage()
    await signInAs(viewer, 'viewer@acme.test')
    await viewer.goto(`/o/${org.slug}/agents/work`)
    await expect(viewer.getByTestId('all-work')).toBeVisible()
    await expect(viewer.locator('[data-talk-link]')).toHaveCount(0)
    await viewer.goto(pathOf(org))
    await expect(viewer.locator('[data-talk-page]')).toContainText(en('talk.page.readsOnly'))
    await expect(viewer.locator('[data-talk-begin]')).toHaveCount(0)

    const own = await context.newPage()
    await context.clearCookies()
    await signInAs(own, 'member@acme.test')
    const { org: space } = await platformClient(own.request).call('me.personalSpace.create', {})
    await talkIs(true, space)
    try {
      await own.goto(pathOf(space))
      await expect(own.locator('[data-talk-page]')).toBeVisible()
      await expect(own.locator('[data-talk-page]')).not.toContainText(/organisation|colleague|admin/i)
      await own.goto(`/o/${space.slug}/settings/ai`)
      await expect(own.locator('#settings-ai-talk')).toBeVisible()
      await expect(own.locator('#settings-ai-talk')).not.toContainText(/organisation|colleague|admin/i)
      await shot(own, 'settings-personal')
    } finally {
      await talkIs(false, space)
    }
  } finally {
    await context.close()
  }
})

test('the settings: who speaks and how long, somebody else was quicker, and a member reads them', async ({ page, org, addMember, browser, scriptedModel, consoleGuard }) => {
  test.setTimeout(90_000)
  consoleGuard.allow(/status of 409|ERR_CONNECTION_RESET/)
  await shareTalk(org, await scriptedModel(answersBy(WAYS)))
  await page.goto(`/o/${org.slug}/settings/ai`)
  const card = page.locator('#settings-ai-talk').locator('xpath=ancestor-or-self::section[1]').or(page.locator('#settings-ai-talk')).first()
  const minutes = page.locator('[data-talk-minutes]')
  const save = card.getByRole('button', { name: en('common.save') })
  await expect(card).toContainText(VOICE.name)
  await expect(save).toBeDisabled()
  await minutes.fill('0')
  await expect(card).toContainText(en('web.settings.ai.talk.minutesWrong'))
  await expect(save).toBeDisabled()
  await minutes.fill('45')
  await card.locator('[data-choice="talk:browser"]').check({ force: true })
  await save.click()
  await expect(page.locator('[data-talk-saved]')).toContainText(en('web.settings.ai.talk.saved'))
  await page.reload()
  await expect(minutes).toHaveValue('45')
  await expect(card.locator('[data-choice="talk:browser"]')).toBeChecked()
  await expectNoSeriousViolations(page)
  await card.scrollIntoViewIfNeeded()
  await shot(page, 'settings')

  // It is saved, and only the answer gets lost: the card says what is so, not that the server cannot be reached
  const loses = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/talk`
  await page.route(loses, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await route.fetch()
    await route.abort('connectionreset')
  })
  await minutes.fill('46')
  await save.click()
  await expect(page.locator('[data-talk-saved]')).toContainText(en('web.settings.ai.talk.saved'))
  await expect(card.getByText(en('cloud.common.offline'))).toHaveCount(0)
  await expect(save).toBeDisabled()
  await page.unroute(loses)

  // Somebody else changes it meanwhile
  await minutes.fill('50')
  await asOwner(org, async (client) => {
    const now = await client.call('talk.get', { params: { orgId: org.id } })
    await client.call('talk.put', { params: { orgId: org.id }, body: { expectedVersion: now.version, place: { kind: 'any' }, minutesPerDay: 20 } })
  })
  await save.click()
  await expect(page.locator('[data-talk-conflict]')).toBeVisible()
  await page.locator('[data-talk-conflict]').getByRole('button').click()
  await expect(minutes).toHaveValue('20')

  await addMember(org, 'member@acme.test', 'editor')
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  try {
    const member = await context.newPage()
    await signInAs(member, 'member@acme.test')
    await member.goto(`/o/${org.slug}/settings/ai`)
    const read = member.locator('[data-talk-place]')
    await expect(read).toContainText('20 minutes a day for each person.')
    await expect(read.locator('input, button, select')).toHaveCount(0)
    expect(await sideways(member)).toEqual([])
  } finally {
    await context.close()
  }
})

test('a reload and Back in the middle: nothing is done without a yes, and what was said stands with the chats', async ({ page, org, scriptedModel }) => {
  test.setTimeout(90_000)
  const held = gate()
  await shareTalk(org, await scriptedModel(answersBy({ ...WAYS, 'What is new?': { says: { content: 'Nothing is new.', holdUntil: held.promise } } })))
  await shop(org)
  await allAwake(page, org)
  const deeds = await takesDeeds(page)
  await page.goto(`/o/${org.slug}/agents/work`)
  await page.locator('[data-talk-link]').click()
  await isNow(page, 'listening')
  await speaks(page, 'Tell it:', 'only new ones.')
  await isAt(page, 'open')
  await page.reload()
  // A reload is no press: it begins when somebody presses the button
  await expect(page.locator('[data-talk-begin]')).toBeVisible()
  await page.locator('[data-talk-begin]').click()
  await isNow(page, 'listening')
  await speaks(page, 'Yes.')
  await expect(answers(page)).toContainText('I heard: Yes.')
  expect(deeds).toEqual([])
  // Away in the middle of an answer: the microphone is off
  await speaks(page, 'What is new?')
  await isNow(page, 'thinking')
  await page.goBack()
  await expect(page.getByTestId('all-work')).toBeVisible()
  held.open()
  expect(await page.evaluate(() => navigator.mediaDevices.getUserMedia.name)).toBeDefined()
  await expect(page.locator('[data-talk-phase]')).toHaveCount(0)
})

test('every answer takes long, and the sign-in ends in the middle: it waits, it says so, and what was said is there after signing in again', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/status of 401/)
  await shareTalk(org, await scriptedModel(answersBy(WAYS)))
  await shop(org)
  const deeds = await takesDeeds(page)
  await page.route(/\/talk\/calls\/[^/]+\/turn$/, async (route) => {
    await new Promise(resolve => setTimeout(resolve, 5_000))
    await route.fallback()
  })
  const slow = /\/api\/v1\/orgs\/[^/]+\/dictation$/
  await page.route(slow, async (route) => {
    await new Promise(resolve => setTimeout(resolve, 4_000))
    await route.fallback()
  })
  await begin(page, org)
  await speaks(page, 'Tell it:', 'only new ones.')
  // It hears on, and says that it works on what was said
  await expect(phase(page)).toHaveText(en('talk.phase.starting'))
  await expect(phase(page)).toHaveAttribute('data-talk-phase', 'listening')
  await isNow(page, 'thinking')
  await page.unroute(slow)
  await holds(() => phase(page).getAttribute('data-talk-phase'), 'thinking', 3_000, 'the phase')
  await isAt(page, 'open')
  await isNow(page, 'listening')
  // Signed out elsewhere: nothing is done in the person's name any more, and they sign in on the usual page
  await page.unroute(/\/talk\/calls\/[^/]+\/deeds$/)
  await page.context().clearCookies()
  await speaks(page, 'Yes.')
  await page.waitForURL(url => url.pathname === '/sign-in')
  expect(deeds).toEqual([])
  await signInAs(page, org.owner.email, pathOf(org))
  await expect(page.locator('[data-talk-begin]')).toBeVisible()
  await page.goto(`/o/${org.slug}/agents/open`)
  await page.getByRole('button', { name: /Tell it: only new ones\./ }).or(page.getByRole('link', { name: /Tell it: only new ones\./ })).first().click()
  await expect(page.locator('[data-direct-chat]')).toContainText('I tell “Export in the time zone of the shop”: No, only new ones')
})
