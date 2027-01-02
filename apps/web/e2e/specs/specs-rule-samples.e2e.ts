/**
 * OLD-5 (#1950) in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the demo system `policy-demo` on
 * the fake GitHub): **How sure can we be?** in the step Experts of an old system.
 *
 * - **A goal, a sample, two people, a figure, enough**: the draw with its faults and by keyboard, what a rule shows, the five answers by
 *   keyboard and what each does, a reload and a second tab, no figure before twenty grades, the figure of the platform's answer with its
 *   range, more rules after wrong ones, an answer that is changed, "Enough"; who grades, a Viewer, an organisation next door; axe in light
 *   and dark; 1440, 1280, 390 and 320 px and 200 % zoom.
 * - **When something fails**: no connection in the middle and a page that is opened again before there is one, answers that take three
 *   seconds and a second press, an answer that fails, a sample that somebody ends and a person who is taken out while they grade, the switch.
 * - **A small system**: all of its rules are graded and one number is all there is to say; a rule with other words since the draw, one that
 *   is gone, one that nobody knows.
 * - **New words that the check against the code found**: the question names them and leads to them, the rule to grade shows them, and once
 *   they are accepted the page says that a new sample asks about the words of today.
 *
 * The draw, its layers, the range and a thousand simulated samples are tested in spec-model (`rule-samples.test.ts`); two people at one
 * rule, doubles, rights, effects and 10,000 rules in platform-api (`rule-samples.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { RuleGrade } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds, steady } from '../support/waits.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { gradeSome, POLICY_FILE, POLICY_PROGRAM, refOf, sampledSystem, type SampledArea } from './support/rule-samples.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { clientOf, expect, openInbox, openShown, reloadShown, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const EXPERT = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'
const KEY = 'POL'
const TEAM = [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const
const ROLES = [[EDITOR, 'editor'], [EXPERT, 'commenter'], [VIEWER, 'viewer']] as const
const w = (key: string, values?: Record<string, string | number>) => en(`specs.ruleSamples.${key}`, values)

const COSTS: SampledArea = { name: 'costs', title: 'Reminder costs', prefix: 'COS', rules: Array.from({ length: 40 }, (_, i) => `Reminder number ${i + 1} costs ${i + 2}.00 euros.`) }
const LETTERS: SampledArea = { name: 'letters', title: 'Letters', prefix: 'LET', rules: Array.from({ length: 60 }, (_, i) => `Letter number ${i + 1} is sent after ${i + 3} days.`) }

const dialog = (page: Page) => page.locator('dialog[open]')
const card = (page: Page) => page.locator('[data-grade-rule]')
const button = (page: Page, answer: RuleGrade) => page.locator(`[data-grade="${answer}"]`)
const last = (page: Page, answer: RuleGrade) => page.locator(`[data-grade-last="${answer}"]`)
const sure = (page: Page, state: string) => page.locator(`[data-sure="${state}"]`)
const figure = (page: Page) => page.locator('[data-sure-figure]')
const graded = (page: Page) => page.locator('[data-sure-graded]')
const act = (page: Page, what: string) => page.locator(`[data-sure-act="${what}"]`)
const person = (page: Page, userId: string) => dialog(page).locator(`[data-sample-person="${userId}"]`)
const step = (page: Page) => page.locator('[data-old-step="experts"]')
const fits = (page: Page, what: string) => expect.poll(() => sideways(page), { message: `${what} fits` }).toEqual([])
const ruleId = async (page: Page) => (await card(page).getAttribute('data-grade-rule'))!
const words = (page: Page) => card(page).locator('[data-grade-text]')

/** The rule has been on the screen for the moment in which a press does nothing, and its lines of code are there. */
async function settled(page: Page): Promise<string> {
  await expect(card(page).locator('[data-grade-code] a').first()).toBeVisible()
  return steady(() => ruleId(page), 320, { what: 'the rule on the screen' })
}
/** Presses a key about the rule on the screen; the next one is there afterwards. */
async function press(page: Page, key: '1' | '3' | '5'): Promise<string> {
  const id = await settled(page)
  await page.keyboard.press(key)
  await expect(card(page)).not.toHaveAttribute('data-grade-rule', id)
  return id
}
async function fitsEverywhere(page: Page, what: string): Promise<void> {
  // 720 is a page of 1440 pixels that is enlarged to 200 %
  for (const width of [1440, 1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page, `${what} at ${width} px`)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('OLD-5: a goal, a sample, grades by two people and by keyboard, the figure with its range, more rules, enough; a reader, a stranger; axe; narrow and enlarged', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [COSTS, LETTERS])
  const [eddie, mia, victor] = [team.people[EDITOR]!, team.people[EXPERT]!, team.people[VIEWER]!]
  const [editor, expert, viewer] = [eddie.page, mia.page, victor.page]
  const view = () => clientOf(team, eddie).call('specs.ruleSamples.get', { params: s.params, query: { system: s.systemId } })

  // nobody has drawn yet: what it is for; a reader has no button
  await openShown(viewer, team, s.url, viewer.locator('[data-sample-none]'))
  await expect(viewer.locator('[data-sample-none]')).toContainText(w('first.reader'))
  await expect(viewer.locator('[data-sample-first]')).toHaveCount(0)
  await openShown(editor, team, s.url, editor.locator('[data-sample-first]'))
  await expect(editor.locator('[data-sample-none]')).toContainText(w('first.title'))
  await expectNoSeriousViolations(editor, { include: 'main' })

  // the question, by keyboard: how many it takes follows the goal; nobody chooses a rule
  await editor.locator('[data-sample-first]').focus()
  await editor.keyboard.press('Enter')
  const plan = dialog(editor).locator('[data-sample-plan]')
  await expect(plan).toHaveAttribute('data-sample-plan', /^\d+\/100\/40$/)
  const strict = Number((await plan.getAttribute('data-sample-plan'))!.split('/')[0])
  await dialog(editor).locator('[data-sample-within]').selectOption('5')
  await expect.poll(async () => Number((await plan.getAttribute('data-sample-plan'))!.split('/')[0] || 999)).toBeLessThan(strict)
  await dialog(editor).locator('[data-sample-share]').fill('100')
  await expect(dialog(editor).locator('[data-sample-share]')).toHaveAccessibleDescription(new RegExp(w('draw.shareFault', { min: '50%', max: '99%' })))
  await dialog(editor).locator('[data-sample-share]').fill('97')
  await dialog(editor).locator('[data-sample-draw]').focus()
  await editor.keyboard.press('Enter')
  await expect(dialog(editor).locator('[data-sample-people-fault]')).toHaveText(w('draw.peopleMissing'))
  await expect(dialog(editor).locator('[data-sample-people]')).toBeFocused()
  // who may not suggest is not offered
  await expect(person(editor, victor.userId)).toHaveCount(0)
  for (const scheme of ['light', 'dark'] as const) {
    await editor.emulateMedia({ colorScheme: scheme })
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  }
  await editor.emulateMedia({ colorScheme: 'light' })
  await fitsEverywhere(editor, 'the question')
  await person(editor, mia.userId).focus()
  await editor.keyboard.press('Space')
  await person(editor, eddie.userId).check()
  await dialog(editor).locator('[data-sample-draw]').focus()
  await editor.keyboard.press('Enter')
  await expect(dialog(editor)).toHaveCount(0)
  await expect(sure(editor, 'open')).toBeVisible()
  const { sample: drawn } = await view()
  const sampleId = drawn!.id
  expect(drawn!.people.map((p) => p.id).toSorted()).toEqual([eddie.userId, mia.userId].toSorted())

  // it waits for the expert on their home, and on the page of the rules that are sent one by one, which has none
  await openShown(expert, team, `/o/${team.orgSlug}/specs/${KEY}/checks`, expert.locator('[data-rule-checks-samples]'))
  await expect(expert.locator('[data-rule-checks-samples]')).toContainText(en('specs.ruleSamples.waiting.go'))
  for (const none of ['none', 'done']) await expect(expert.locator('main')).not.toContainText(en(`specs.ruleChecks.empty.${none}`))
  await expectNoSeriousViolations(expert, { include: 'main' })
  await fitsEverywhere(expert, 'a sample beside the rules to check')
  await expert.locator('[data-rule-checks-grade]').click()
  await expect(card(expert)).toBeVisible({ timeout: 30_000 })
  await openShown(expert, team, `/o/${team.orgSlug}/specs/${KEY}`, expert.locator('[data-wait-kind="rule_sample"]'))
  await expert.locator('[data-wait-kind="rule_sample"]').getByRole('link').last().click()
  await expect(expert).toHaveURL(new RegExp(`old-system\\?system=${s.systemId}&step=experts`))
  await expect(card(expert)).toBeVisible({ timeout: 30_000 })

  // the expert is told, and the notice leads to the rule
  await openInbox(expert, team)
  await expert.locator('[data-inbox-item] a, a[data-inbox-link]').first().click()
  await expect(expert).toHaveURL(/old-system\?system=[0-9a-f-]+&step=experts/)
  await expect(card(expert)).toBeVisible({ timeout: 30_000 })
  // no figure, and nothing that would lead a grader: no word of money, of a second person, of what others said
  await expect(expert.locator('[data-sure-none]')).toHaveText(w('sure.none', { number: 20 }))
  await expect(card(expert)).not.toContainText(w('sure.money'))
  await expect(card(expert).locator('[data-grade-code]').getByRole('group')).toContainText('WS-DAYS-LATE')
  const mine = await settled(expert)
  expect(await ruleId(editor)).not.toBe(mine)
  // the same rule after a reload, and in a second tab
  await reloadShown(expert, team, card(expert))
  expect(await ruleId(expert)).toBe(mine)
  const second = await mia.context.newPage()
  await openShown(second, team, s.url, card(second))
  expect(await ruleId(second)).toBe(mine)
  await second.close()

  // five answers by keyboard, in one load of the page
  await expert.evaluate(() => Object.assign(window, { sameLoad: true }))
  await press(expert, '1')
  await expect(last(expert, 'right')).toHaveAttribute('data-grade-effect', 'confirmed')
  await expect(expert.locator('[data-grade-said]')).toContainText(en('specs.ruleChecks.said', { answer: w('graded.right') }))
  await expect(card(expert).locator('h3').first()).toBeFocused()
  // nearly: the words as they are send nothing, Escape goes back, Enter sends the right ones
  const nearly = await settled(expert)
  const before = (await words(expert).textContent())!
  await expert.keyboard.press('2')
  const field = expert.locator('[data-grade-right]')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(before)
  await expert.keyboard.press('Enter')
  await expect(expert.locator('[data-grade-problem="same"]')).toHaveText(w('write.same'))
  await expert.keyboard.press('Escape')
  await expect(button(expert, 'nearly')).toBeFocused()
  await expert.keyboard.press('Enter')
  await field.fill(`${before.slice(0, -1)}, at the latest.`)
  await expectNoSeriousViolations(expert, { include: '[data-grade-rule]' })
  await expert.keyboard.press('Enter')
  await expect(card(expert)).not.toHaveAttribute('data-grade-rule', nearly)
  await expect(last(expert, 'nearly')).toHaveAttribute('data-grade-effect', 'suggested')
  // the document has the old words until somebody accepts the new ones
  const texts = await Promise.all(Object.values(s.documents).map((id) => storedMarkdown(team, id)))
  expect(texts.join('\n')).toContain(before)
  expect(texts.join('\n')).not.toContain('at the latest')
  await press(expert, '3')
  await expect(last(expert, 'wrong')).toHaveAttribute('data-grade-effect', 'marked')
  await settled(expert)
  const atHandbook = await ruleId(expert)
  await expert.keyboard.press('4')
  await field.fill('It is meant as the handbook has it: after 14 working days.')
  // a look at the answer from before, which stays as it is: what was begun here is there again
  await expert.locator('[data-grade-change]').click()
  await expect(expert.locator('[data-grade-before="wrong"]')).toBeVisible()
  await expert.locator('[data-grade-keep]').click()
  await expect(card(expert)).toHaveAttribute('data-grade-rule', atHandbook)
  await expect(field).toHaveValue('It is meant as the handbook has it: after 14 working days.')
  await field.focus()
  await expert.keyboard.press('Enter')
  await expect(card(expert)).not.toHaveAttribute('data-grade-rule', atHandbook)
  await expect(last(expert, 'handbook')).toHaveAttribute('data-grade-effect', 'point')
  await expect(expert.locator('[data-grade-point]')).toHaveAttribute('href', /open-points|points/)
  const unknown = await press(expert, '5')
  await expect(last(expert, 'unknown')).toHaveAttribute('data-grade-effect', 'none')
  expect(await expert.evaluate(() => (window as { sameLoad?: boolean }).sameLoad)).toBe(true)
  // a key in another field, or with a modifier, is no answer
  const kept = await settled(expert)
  await expert.keyboard.press('Control+1')
  await holds(() => ruleId(expert), kept, 400, 'the rule after a key with a modifier')

  // an answer that is changed takes the place of the first
  await expect(expert.locator('[data-graded-rule]')).toHaveCount(5)
  await expert.locator(`[data-graded-rule="${nearly}"] [data-graded-change]`).click()
  await expect(expert.locator('[data-grade-before="nearly"]')).toBeVisible()
  await settled(expert)
  await expert.keyboard.press('1')
  await expect(expert.locator('[data-grade-before]')).toHaveCount(0)
  await expect(expert.locator(`[data-graded-rule="${nearly}"] [data-graded-replaced]`)).toHaveCount(1)
  expect(await ruleId(expert)).toBe(kept)

  // the other person's page follows by itself, and gets the rule that the first one does not know
  await expect(graded(editor)).toHaveText(w('sure.gradedOf', { graded: 4, size: drawn!.size }), { timeout: 30_000 })
  await expect(figure(editor)).toHaveCount(0)
  const seen: string[] = []
  await gradeSome(clientOf(team, eddie), s, sampleId, 20, (rule, i) => {
    seen.push(rule.id)
    return { answer: i % 7 === 0 ? 'wrong' : 'right' }
  })
  // but never the one that the first one has before them now
  expect(seen).not.toContain(kept)
  expect(seen).toContain(unknown)
  // twenty grades and more: the figure of the platform, never without its range
  const { sample: now } = await view()
  expect(now!.graded).toBeGreaterThanOrEqual(20)
  const percent = (share: number, how: (n: number) => number) => `${how(share * 100)}%`
  const shown = [percent(now!.figure!.share, Math.round), percent(now!.figure!.from, Math.floor), percent(now!.figure!.to, Math.ceil)]
  await expect(figure(expert)).toHaveAttribute('data-sure-figure', shown.join(' '), { timeout: 30_000 })
  await expect(figure(expert)).toHaveText(`${shown[0]} ${w('sure.range', { from: shown[1]!, to: shown[2]! })}`)
  await expect(step(viewer)).toContainText('%', { timeout: 90_000 })

  // the first rules are graded, and too many were wrong: chance adds more
  await gradeSome(clientOf(team, mia), s, sampleId, 25)
  await gradeSome(clientOf(team, eddie), s, sampleId, 25, (_, i) => ({ answer: i % 9 === 0 ? 'wrong' : 'right' }))
  const { sample: more } = await view()
  expect(more!.size).toBeGreaterThan(drawn!.size)
  await reloadShown(editor, team, sure(editor, 'open'))
  await expect(editor.locator('[data-sure-words]')).toContainText(w('sure.goal', { goal: '97%' }))
  // why it is more than the question said
  const notRight = more!.answers.nearly + more!.answers.wrong + more!.answers.handbook
  await expect(editor.locator('[data-sure-grown]')).toHaveText(w('sure.grownWrong_other', { first: drawn!.size, size: more!.size, number: notRight }))
  // the home of who grades and the page name the same numbers
  const left = (await clientOf(team, mia).call('specs.ruleSamples.get', { params: s.params, query: { system: s.systemId } })).sample!.mine.left
  expect(left).toBeGreaterThan(0)
  await openShown(expert, team, `/o/${team.orgSlug}/specs/${KEY}`, expert.locator('[data-wait-kind="rule_sample"]'))
  await expect(expert.locator('[data-wait-kind="rule_sample"]')).toContainText(w('waiting.rulesOf_other', { number: left, size: more!.size }))
  await expert.locator('[data-wait-kind="rule_sample"]').getByRole('link').last().click()
  await expect(card(expert).locator(`[data-grade-left="${left}"]`)).toHaveText(`· ${w('card.leftForYou_other', { number: left })}`, { timeout: 30_000 })
  await expect(graded(expert)).toHaveText(w('sure.gradedOf', { graded: more!.graded, size: more!.size }))
  await expect(editor.locator('[data-sure-answers]')).toContainText(w('sure.notRight'))
  for (const scheme of ['light', 'dark'] as const) {
    await editor.emulateMedia({ colorScheme: scheme })
    await editor.locator('[data-sure-layers] > summary, [data-sure-how] > summary').first().click()
    await expectNoSeriousViolations(editor, { include: 'main' })
  }
  await editor.emulateMedia({ colorScheme: 'light' })
  await expect(card(editor)).toBeVisible()
  await fitsEverywhere(editor, 'the grading')
  // a thumb hits every answer
  await expert.setViewportSize({ width: 390, height: 800 })
  await expect(card(expert)).toBeVisible()
  for (const answer of ['right', 'nearly', 'wrong', 'handbook', 'unknown'] as const) expect((await button(expert, answer).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expert.setViewportSize({ width: 1280, height: 900 })

  // the rest: enough, with the range
  for (let round = 0; round < 3; round += 1) for (const who of [eddie, mia]) await gradeSome(clientOf(team, who), s, sampleId, 50)
  const { sample: end } = await view()
  expect(['enough', 'all']).toContain(end!.state)
  await expect(sure(editor, end!.state)).toBeVisible({ timeout: 60_000 })
  await expect(editor.locator('[data-sample-idle] h3')).toHaveText(w('idle.enough'))
  await expect(editor.locator('[data-sure-words]')).toContainText(/^Enough/)
  await expect(figure(editor)).toHaveText(end!.state === 'all' ? /of the rules are right$/ : /between \d+% and \d+%$/)
  await expect(step(editor)).toContainText('% ')
  // what was not right, for who looks after the documents
  await editor.locator('[data-graded-show="not_right"]').click()
  await expect(editor.locator('[data-graded-rule]').first()).toBeVisible()
  await expectNoSeriousViolations(editor, { include: 'main' })
  expect(unknown).not.toBe('')

  // a reader has the figure and no names, no buttons, no answers of others
  await reloadShown(viewer, team, figure(viewer))
  await expect(viewer.locator('[data-sure-people], [data-sure-act], [data-graded-show], [data-grade]')).toHaveCount(0)
  // somebody of another organisation learns nothing
  const theirs = await browser.newContext()
  try {
    const stranger = await theirs.newPage()
    await signInAs(stranger, OUTSIDER)
    const api = await theirs.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${s.params.projectId}/rule-samples?system=${s.systemId}`)
    expect(api.status()).toBe(404)
    await stranger.goto(s.url)
    await expect(stranger.locator('main')).toBeVisible()
    await expect(stranger.locator('[data-sample], [data-sure]')).toHaveCount(0)
  } finally {
    await theirs.close()
  }
})

test('OLD-5: no connection, answers that take three seconds, a second press, an answer that fails, a sample that ends and a person who is taken out while they grade, the switch', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [COSTS])
  const [eddie, mia] = [team.people[EDITOR]!, team.people[EXPERT]!]
  const [editor, expert] = [eddie.page, mia.page]
  mia.consoleGuard.allow(/rule-samples/)
  mia.consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|WebSocket|Failed to load resource|Failed to fetch/)
  const client = clientOf(team, eddie)
  const draw = (personIds: string[], more: object = {}) => client.call('specs.ruleSamples.create', { params: s.params, body: { systemId: s.systemId, goal: { share: 0.97, within: 0.03 }, personIds, ...more } }, { idempotencyKey: randomUUID() })
  const answersOf = async (sampleId: string) => (await clientOf(team, mia).call('specs.ruleSamples.rules', { params: { ...s.params, sampleId }, query: { show: 'mine' } })).items
  const first = await draw([mia.userId])
  await openShown(expert, team, s.url, card(expert))

  // no connection: the answer is kept, said, and sent once there is one; the next rule comes with it
  const offline = await settled(expert)
  await mia.context.setOffline(true)
  await expert.keyboard.press('1')
  await expect(expert.locator('[data-grade-kept="right"]')).toContainText(w('kept.title'))
  await expect(button(expert, 'wrong')).toBeDisabled()
  expect(await answersOf(first.id)).toEqual([])
  await expectNoSeriousViolations(expert, { include: '[data-sample]' })
  await mia.context.setOffline(false)
  await expect(expert.locator('[data-grade-kept]')).toHaveCount(0, { timeout: 30_000 })
  await expect(card(expert)).not.toHaveAttribute('data-grade-rule', offline)
  await expect(last(expert, 'right')).toBeVisible()
  await expect(expert.locator('[data-grade-was-kept]')).toHaveText(w('did.sentNow'))
  expect((await answersOf(first.id)).map((r) => [r.id, r.answers.length])).toEqual([[offline, 1]])

  // the page is closed before there is a connection: the one that is opened next sends the answer
  const closed = await settled(expert)
  const grades = '**/rule-samples/*/rules/*/grade'
  await expert.route(grades, (route) => route.abort('internetdisconnected'))
  await expert.keyboard.press('3')
  await expect(expert.locator('[data-grade-kept="wrong"]')).toBeVisible()
  await expert.unroute(grades)
  await reloadShown(expert, team, last(expert, 'wrong'))
  await expect(card(expert)).not.toHaveAttribute('data-grade-rule', closed)
  expect((await answersOf(first.id)).find((r) => r.id === closed)?.answers.map((a) => a.answer)).toEqual(['wrong'])

  // three seconds: it says that it waits, and a second press does nothing
  let sent = 0
  await expert.route(grades, async (route) => {
    sent += 1
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  const slow = await settled(expert)
  await expert.keyboard.press('1')
  await expert.keyboard.press('3')
  await expect(expert.locator('[data-grade-busy=""]')).toHaveText(w('card.sending'))
  await expect(button(expert, 'right')).toBeDisabled()
  await expect(card(expert)).not.toHaveAttribute('data-grade-rule', slow, { timeout: 15_000 })
  expect(sent).toBe(1)
  await expert.unroute(grades)

  // an answer that fails: the rule stays, it is said, and the same press sends it again
  await expert.route(grades, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no' } }) }), { times: 1 })
  const failed = await settled(expert)
  await expert.keyboard.press('1')
  await expect(expert.locator('.web-request-error').first()).toBeVisible()
  expect(await ruleId(expert)).toBe(failed)
  await expect(button(expert, 'right')).toBeEnabled()
  await press(expert, '1')

  // somebody ends the sample while the expert writes: the answer is not stored, the page says why, and the words stand there to copy
  await settled(expert)
  await button(expert, 'nearly').click()
  await expert.locator('[data-grade-right]').fill('It costs the same for every reminder, in every year.')
  const count = (await answersOf(first.id)).length
  await openShown(editor, team, s.url, act(editor, 'end'))
  await act(editor, 'end').click()
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await dialog(editor).getByRole('button', { name: w('end.save') }).click()
  await expect(sure(editor, 'ended')).toBeVisible()
  await expect(expert.locator('[data-sample-idle="ended"]')).toBeVisible({ timeout: 90_000 })
  await expect(expert.locator('[data-kept-typing] [data-kept-words]')).toHaveText('It costs the same for every reminder, in every year.')
  await expert.locator('[data-kept-close]').click()
  expect((await answersOf(first.id)).length).toBe(count)

  // another draw; the former sample can still be looked at
  await act(editor, 'draw').click()
  await expect(dialog(editor).locator('[data-sample-plan]')).toHaveAttribute('data-sample-plan', /^\d+\/40\/40$/)
  await person(editor, mia.userId).check()
  await dialog(editor).locator('[data-sample-draw]').click()
  await expect(dialog(editor)).toHaveCount(0)
  await expect(sure(editor, 'open')).toBeVisible()
  await editor.locator('select[data-sure-samples]').selectOption(first.id)
  await expect(editor).toHaveURL(new RegExp(`sample=${first.id}`))
  await expect(sure(editor, 'ended')).toBeVisible()
  await reloadShown(editor, team, sure(editor, 'ended'))
  await editor.goBack().catch(() => null)

  // who is taken out grades no more, and their answers stay
  await openShown(expert, team, s.url, card(expert))
  await press(expert, '1')
  await openShown(editor, team, s.url, act(editor, 'people'))
  await act(editor, 'people').click()
  await person(editor, mia.userId).uncheck()
  await person(editor, eddie.userId).check()
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await dialog(editor).locator('[data-sample-people-save]').click()
  await expect(dialog(editor)).toHaveCount(0)
  await expect(expert.locator('[data-sample-idle="open"]')).toContainText(w('idle.others'), { timeout: 90_000 })
  await expect(expert.locator('[data-graded-rule]')).toHaveCount(1)

  // the switch: the step shows what it showed before there were samples, and says nothing of a fault
  eddie.consoleGuard.allow(/\/rule-samples\?/)
  await setFlag('specs.rule_samples', '--deny-org', team.orgSlug)
  try {
    await expect
      .poll(async () => {
        await editor.reload()
        await expect(step(editor)).toBeVisible()
        await expect(editor.locator('[data-specs-skeleton]')).toHaveCount(0)
        return editor.locator('[data-sample]').count()
      }, { timeout: 60_000, intervals: [2_000] })
      .toBe(0)
    await expect(editor.locator('[data-old-step-work="experts"]')).toBeVisible()
  } finally {
    await setFlag('specs.rule_samples', '--remove-deny-org', team.orgSlug)
  }
})

test('OLD-5: a small system: every rule is graded and the number is certain; other words since the draw, a rule that is gone, one that nobody knows', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...TEAM])
  const small: SampledArea = { ...COSTS, rules: COSTS.rules.slice(0, 6) }
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [small])
  const [eddie, mia] = [team.people[EDITOR]!, team.people[EXPERT]!]
  const [editor, expert] = [eddie.page, mia.page]
  await openShown(editor, team, s.url, editor.locator('[data-sample-first]'))
  await editor.locator('[data-sample-first]').click()
  await expect(dialog(editor).locator('[data-sample-plan]')).toHaveText(w('draw.planAll_other', { number: 6 }))
  await person(editor, mia.userId).check()
  await dialog(editor).locator('[data-sample-draw]').click()
  await expect(sure(editor, 'open')).toBeVisible()

  await openShown(expert, team, s.url, card(expert))
  // while the expert reads: a push changes the lines that the rule rests on
  await settled(expert)
  const lines = card(expert).locator('[data-grade-code]')
  await expect(lines).toContainText('WS-DAYS-LATE > 14')
  await expect(lines.locator('[data-grade-code-changed]')).toHaveCount(0)
  await fakeGithub.pushCommit(s.repository, { [POLICY_PROGRAM]: POLICY_FILE.replace('WS-DAYS-LATE > 14', 'WS-DAYS-LATE > 21') }, 'The first reminder after 21 days')
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: s.repository })).status).toBeLessThan(300)
  await expect(lines.locator('[data-grade-code-changed]')).toHaveText(w('card.codeChanged'), { timeout: 30_000 })
  await expect(lines).toContainText('WS-DAYS-LATE > 21')
  // then the rule gets other words, and another one leaves the document
  const now = await settled(expert)
  const text = (await words(expert).textContent())!
  const at = small.rules.indexOf(text)
  const other = (at + 1) % small.rules.length
  const editing = clientOf(team, eddie)
  const change = async (body: { kind: 'replace' | 'delete'; exact: string; text?: string }) => {
    const { exact, ...rest } = body
    const { id } = await editing.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: s.documents.costs! }, body: { ...rest, anchor: { quote: { exact } } } })
    await editing.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: id } })
  }
  await change({ kind: 'replace', exact: text, text: text.replace('costs', 'may cost') })
  await change({ kind: 'delete', exact: `${refOf(small, other)}: ${small.rules[other]!}` })
  // it says so while it is open, and so does the page that is loaded again
  await expect(card(expert).locator('[data-grade-now="words"]')).toContainText('may cost', { timeout: 15_000 })
  expect(await ruleId(expert)).toBe(now)
  await reloadShown(expert, team, card(expert).locator('[data-grade-now="words"]'))
  expect(await ruleId(expert)).toBe(now)
  await expect(words(expert)).toHaveText(text)
  await expect(card(expert).locator('[data-grade-now="words"]')).toContainText('may cost')
  await expectNoSeriousViolations(expert, { include: 'main' })
  await fitsEverywhere(expert, 'a rule with other words')
  await steady(() => ruleId(expert), 400, { what: 'the rule on the screen' })
  await expert.keyboard.press('1')
  // it counts for the sample, and confirms nothing that nobody read
  await expect(last(expert, 'right')).toHaveAttribute('data-grade-effect', 'none')
  let gone = 0
  for (let i = 1; i < small.rules.length; i += 1) {
    const id = await steady(() => ruleId(expert), 400, { what: 'the rule on the screen' })
    if ((await words(expert).textContent()) === small.rules[other]) {
      gone += 1
      await expect(card(expert).locator('[data-grade-now="gone"]')).toHaveText(w('card.gone'))
    }
    // nobody knows the last one, and there is none to take its place
    await expert.keyboard.press(i === small.rules.length - 1 ? '5' : '1')
    await expect(card(expert).and(expert.locator(`[data-grade-rule="${id}"]`))).toHaveCount(0)
  }
  expect(gone).toBe(1)
  const { sample } = await editing.call('specs.ruleSamples.get', { params: s.params, query: { system: s.systemId } })
  expect([sample!.graded, sample!.unknown]).toEqual([5, 1])
  await expect(expert.locator('[data-grade-waits="unknown"], [data-sample-idle="all"]')).toBeVisible({ timeout: 30_000 })
  await expect(sure(editor, sample!.state)).toBeVisible({ timeout: 90_000 })
  await reloadShown(editor, team, sure(editor, sample!.state))
  await expect(editor.locator('[data-sure-unknown]')).toHaveText(w('sure.unknownOfAll_one', { number: 1 }))
  await expect(editor.locator('[data-sure-none]')).toHaveText(w('sure.noneOfAll', { number: sample!.population }))
})

test('OLD-5: new words that the check against the code found: the question names them and leads to them, the rule to grade shows them, and once they are accepted a new sample asks about them; axe; narrow', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [{ ...COSTS, rules: COSTS.rules.slice(0, 4) }])
  const [eddie, mia] = [team.people[EDITOR]!, team.people[EXPERT]!]
  const [editor, expert] = [eddie.page, mia.page]
  const [client, grader] = [clientOf(team, eddie), clientOf(team, mia)]
  const project = literal(s.params.projectId)
  // the reading that came with the system is over, and a check of the rules ran: for two of them a person chose other words
  await expect.poll(async () => (await client.call('specs.oldSystem.get', { params: s.params, query: {} })).system!.steps.find((x) => x.step === 'write')!.reason, { timeout: 60_000 }).toBe('planned')
  await systemSql([
    `update code_sorts set state = 'done', budget_usd = 1, started_at = now(), ended_at = now() where project_id = ${project}`,
    `update recovery_areas set state = 'done', reason = null where run_id in (select id from recovery_runs where project_id = ${project})`,
    `update recovery_runs set state = 'done', started_at = now(), started_by = created_by, ended_at = now() where project_id = ${project} and state = 'planned'`,
  ])
  const { id: runId } = await client.call('specs.recovery.create', { params: s.params, body: { kind: 'check' } })
  const version = (text: string, verdict: string) => ({ text, verdict, says: 'It adds 5.00.', why: '', needs: null, at: '2026-12-28T09:00:00.000Z' })
  const NEW = [0, 1].map((i) => [refOf(COSTS, i), COSTS.rules[i]!, COSTS.rules[i]!.replace('euros', 'euros, and nothing before that')] as const)
  await systemSql([
    `update recovery_runs set state = 'done', started_at = now(), started_by = created_by, ended_at = now() where id = ${literal(runId)}`,
    `update rule_verdicts set state = 'agrees', verdict = 'agrees', versions = ${literal(JSON.stringify([version('As it is.', 'agrees')]))}::jsonb, checked_at = now(), commit_sha = '${'a'.repeat(40)}' where run_id = ${literal(runId)}`,
    ...NEW.map(([ref, old, right]) => `update rule_verdicts set state = 'person', reason = 'rounds', verdict = 'cannot_tell', versions = ${literal(JSON.stringify([version(old, 'wrong'), version(right, 'cannot_tell')]))}::jsonb where run_id = ${literal(runId)} and anchor = ${literal(ref)}`),
  ])
  const ofRun = { ...s.params, runId }
  for (const r of (await client.call('specs.ruleVerdicts.list', { params: ofRun, query: { state: 'person' } })).items) await client.call('specs.ruleVerdicts.decide', { params: { ...ofRun, verdictId: r.id }, body: { version: 1 } })

  // the question says it before anybody grades old words
  await openShown(editor, team, s.url, editor.locator('[data-sample-first]'))
  await editor.locator('[data-sample-first]').click()
  const warning = dialog(editor).locator('[data-sample-to-accept="2"]')
  await expect(warning).toContainText(w('draw.toAccept_other', { number: 2 }))
  for (const scheme of ['light', 'dark'] as const) {
    await editor.emulateMedia({ colorScheme: scheme })
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  }
  await editor.emulateMedia({ colorScheme: 'light' })
  await fitsEverywhere(editor, 'the question with new words')
  // drawn all the same, it takes the words that stand
  await person(editor, mia.userId).check()
  await dialog(editor).locator('[data-sample-draw]').click()
  await expect(sure(editor, 'open')).toBeVisible()
  const { sample } = await client.call('specs.ruleSamples.get', { params: s.params, query: { system: s.systemId } })
  const of = { ...s.params, sampleId: sample!.id }
  let { next } = await grader.call('specs.ruleSamples.next', { params: of })
  let done = 0
  for (; next && next.newWords === null; done += 1) next = (await grader.call('specs.ruleSamples.grade', { params: { ...of, ruleId: next.id }, body: { answer: 'right' } })).next
  const [ref, old, right] = NEW.find(([r]) => r === next!.ref)!
  await openShown(expert, team, s.url, card(expert))
  await expect(words(expert)).toHaveText(old)
  const found = card(expert).locator('[data-grade-new-words]')
  await expect(found).toContainText(w('card.newWords'))
  await expect(found.locator('[dir="auto"]')).toHaveText(right)
  await expect(found.locator('mark').first()).toBeVisible()
  await expect(card(expert).locator('[data-grade-left]')).toHaveText(`· ${w('card.leftForYou_other', { number: 4 - done })}`)
  await expectNoSeriousViolations(expert, { include: 'main' })
  await fitsEverywhere(expert, 'a rule with new words')

  // the way from the question to the words, by keyboard: accepted there, the sample says what is old in it
  await act(editor, 'draw').click()
  await expect(warning).toBeVisible()
  await warning.getByRole('link').focus()
  await editor.keyboard.press('Enter')
  await expect(editor).toHaveURL(/step=check/)
  await expect(dialog(editor)).toHaveCount(0)
  await expect(editor.locator('[data-old-check-words="2"]')).toBeVisible({ timeout: 30_000 })
  await editor.locator('[data-old-step-accept-all]').first().click()
  await dialog(editor).locator('button[type="submit"]').click()
  await expect(editor.locator('[data-old-check-words]')).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => storedMarkdown(team, s.documents.costs!)).toContain(`${ref}: ${right}`)
  await openShown(editor, team, s.url, editor.locator('[data-sure-reworded]'))
  await expect(editor.locator('[data-sure-reworded="2"]')).toHaveText(w('sure.reworded_other', { number: 2 }))
  await expectNoSeriousViolations(editor, { include: 'main' })
  await fitsEverywhere(editor, 'a sample of old words')
  // who grades has the words of the draw, and those of today beside them
  await reloadShown(expert, team, card(expert).locator('[data-grade-now="words"]'))
  await expect(words(expert)).toHaveText(old)
  await expect(found).toHaveCount(0)
  await expect(expert.locator('[data-sure-reworded]')).toHaveCount(0)
  // nothing waits any more: the new sample has the words of today
  await act(editor, 'draw').click()
  await expect(dialog(editor).locator('[data-sample-plan]')).toHaveAttribute('data-sample-plan', '4/4/4')
  await expect(dialog(editor).locator('[data-sample-to-accept]')).toHaveCount(0)
  await person(editor, mia.userId).check()
  await dialog(editor).locator('[data-sample-draw]').click()
  await expect(dialog(editor)).toHaveCount(0)
  await expect(editor.locator('[data-sure-reworded]')).toHaveCount(0)
  const texts: string[] = []
  const { sample: second } = await client.call('specs.ruleSamples.get', { params: s.params, query: { system: s.systemId } })
  await gradeSome(grader, s, second!.id, 9, (rule) => {
    texts.push(rule.text)
    return { answer: 'right' }
  })
  expect(texts.toSorted()).toEqual([...NEW.map((x) => x[2]), ...COSTS.rules.slice(2, 4)].toSorted())
})
