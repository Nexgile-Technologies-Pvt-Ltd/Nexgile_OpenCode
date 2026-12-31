/**
 * What the steps with a score came to in the newest try, on the picture of the workflow (FLW-6, docs/agents/scores.md) on the local stack, with a
 * made-up Runtime.
 *
 * - The card of each kind of step, the same in the list on a phone, and the answers with their texts beside the picture.
 * - What does not show it: before the first try, after the classes changed, a try that nobody can read, with the switch off.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { filePath } from '@nexgile/agent-spec/schema'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { makeProject, projectPath, type TextFile } from './support/projects.ts'
import { changed, EDITOR, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { triesPath, TryRuntime, value, type ToldStep } from './support/tries.ts'

const FLOW = filePath('workflows', 'offer')
const FILES: TextFile[] = [
  { path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: offer\nversion: "1.0.0"\ntitle: Offer\ndescription: Offers are written.\nowner: role:service-lead\n' },
  { path: 'models.yaml', content: 'models:\n  main: { description: Writes. }\n  small: { description: Decides. }\n  judge: { description: Judges. }\n' },
  {
    path: filePath('agents', 'writer'),
    content: `id: writer
title: Letter writer
role: You work in the sales of a shop.
instructions: Write a short letter with the offer.
model: main
mode: read
tools: []
input: { type: object, properties: { letter: { type: string, maxLength: 20000 } }, required: [letter] }
output: { type: object, properties: { text: { type: string, maxLength: 5000 } }, required: [text] }
budget: { money: { amount: "0.05", currency: EUR } }
max_model_calls: 3
`,
  },
  {
    path: filePath('judges', 'good-answer'),
    content: `id: good-answer
title: A good answer
question: How good is this letter?
scale: { points: [It is friendly., It is short., It names the price., It names the day., It says what happens next.] }
model: judge
of: \${output.text}
`,
  },
  {
    path: FLOW,
    content: `id: offer
title: Offer for a large order
time_zone: Europe/Berlin
case: { key: "\${input.id}" }
triggers: []
deadline: 1h
input:
  type: object
  properties: { id: { type: string }, letter: { type: string }, shops: { type: array, items: { type: string, maxLength: 100 }, maxItems: 20 } }
  required: [id, letter, shops]
steps:
  - id: about
    title: What is it about?
    kind: classify
    of: \${input.letter}
    classes:
      - { id: order, title: Order, description: The customer wants to buy something. }
      - { id: question, title: Question, description: The customer wants to know something. }
      - { id: other, title: Other, description: "Everything else, such as advertising." }
    model: small
    budget: { money: { amount: "0.02", currency: EUR } }
  - id: nearest
    title: Which shop is the best?
    kind: rank
    items: \${input.shops}
    by: The nearest one first.
    max: 20
    model: small
    budget: { money: { amount: "0.02", currency: EUR } }
  - id: write
    title: Write the letter
    kind: improve
    agent: writer
    with: { letter: "\${input.letter}" }
    score: { judges: [good-answer] }
    good_from: "4.5"
    at_once: 2
    max: 6
    without_gain: 2
    budget: { money: { amount: "0.50", currency: EUR } }
  - { id: done, title: Done, kind: end, result: done }
`,
  },
]

const DONE = { state: 'done', endedAt: '2026-12-28T10:00:02.500Z' } as const
const ABOUT: ToldStep = {
  key: 'about', kind: 'classify', ...DONE, input: value({ of: 'Please send 40 lamps.' }),
  output: value({ class: 'order', score: '0.93', scores: [{ class: 'order', score: '0.93' }, { class: 'question', score: '0.05' }, { class: 'other', score: '0.02' }], reason: 'The customer asks for 40 lamps.' }),
}
const SHOPS = ['Kiel', 'Ulm', 'Bonn', 'Trier <b>& more</b>']
const NEAREST: ToldStep = {
  key: 'nearest', kind: 'rank', ...DONE, input: value({}),
  output: value({ best: SHOPS[0]!, entries: SHOPS.map((entry, index) => ({ place: index + 1, entry, score: `0.${90 - index * 10}`, reason: `Reason ${index + 1}`, before: SHOPS.length - index })) }),
}
const TRIED = ['3.8', '4.1', '3.5', '4.6'].map((score, index) => ({ number: index + 1, round: Math.ceil((index + 1) / 2), score, reason: `Judged ${index + 1}` }))
const WRITE: ToldStep = {
  key: 'write', kind: 'improve', ...DONE, input: value({ letter: 'Please send 40 lamps.' }),
  answers: TRIED.map(({ number, round, score, reason }) => ({ number, round, score, most: '5', reason, output: value({ text: `Letter number ${number} 📨` }) })) as ToldStep['answers'],
  output: value({ best: { text: 'Letter number 4 📨' }, score: '4.6', most: '5', stopped: 'good', answers: TRIED }),
}

async function tryIt(request: APIRequestContext, org: StudioOrg, project: { id: string }, runtime: TryRuntime, steps: ToldStep[]): Promise<string> {
  const { tries: [started] } = await platformClient(request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id },
    body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'offer' }, models: [null], input: { id: 'A-1', letter: 'Please send 40 lamps.', shops: SHOPS } },
  })
  const [order] = await runtime.take()
  await runtime.tell(order!.id, { steps })
  await runtime.end(order!.id, { result: { state: 'done', output: value({}), problem: null, costUsd: '0', startedAt: '2026-12-28T10:00:00.000Z', endedAt: '2026-12-28T10:00:03.000Z' } })
  return started!.id
}

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const card = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const cardScores = (page: Page) => page.locator('[data-card-scores]')
const last = (page: Page) => page.locator('[data-last-scores]')

test('after a try the cards say what came out, the answers stand beside the picture, and other classes make the scores go', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Offer', FILES)
  const path = projectPath(org, project, { workflow: 'offer' })

  await page.goto(path)
  await expect(card(page, 'about')).toContainText('Order, Question, or Other, each with a score')
  await expect(cardScores(page)).toHaveCount(0)
  const before = await card(page, 'write').boundingBox()

  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { link: 9 })
  const tryId = await tryIt(page.request, org, project, runtime, [ABOUT, NEAREST, WRITE])
  await page.goto(path)
  await expect(card(page, 'about')).toContainText('In the newest try: Order 0.93 · Question 0.05 · Other 0.02')
  await expect(card(page, 'nearest')).toContainText('In the newest try: Kiel 0.90 · Ulm 0.80 · Bonn 0.70')
  await expect(card(page, 'write').locator('[data-mark]')).toHaveText('4.6 of 5')
  await expect(card(page, 'write').locator('[data-card-scores] span:not(.sr-only)')).toHaveText(['3.8', '4.1', '3.5', '4.6'])
  await expect(card(page, 'write').locator('[data-best]')).toHaveText('4.6')
  await expect(card(page, 'write')).toContainText('2 answers at once, good from 4.5, at most 6')
  // the picture does not move when the scores arrive
  expect(await card(page, 'write').boundingBox()).toEqual(before)
  await page.screenshot({ path: test.info().outputPath('canvas.png') })

  await test.step('the answers with their texts, with the keyboard', async () => {
    await card(page, 'write').focus()
    await page.keyboard.press('Enter')
    await expect(last(page)).toContainText('What came out of the try of')
    const tiles = last(page).locator('[data-answer]')
    await expect(tiles).toHaveCount(4)
    await expect(last(page).locator('[data-answer-shown="4"]')).toContainText('Letter number 4 📨')
    await tiles.nth(1).focus()
    await page.keyboard.press('Enter')
    await expect(last(page).locator('[data-answer-shown="2"]')).toContainText('Judged 2')
    await page.screenshot({ path: test.info().outputPath('answers.png') })
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await expect(last(page).locator('[data-to-last-try]')).toHaveAttribute('href', new RegExp(`/try\\?open=${tryId}$`))
  })

  await test.step('a list in its order, and what looks like code is text', async () => {
    await card(page, 'nearest').click()
    await expect(last(page).locator('[data-order="4"] li')).toHaveCount(4)
    await expect(last(page)).toContainText('Trier <b>& more</b>')
    await card(page, 'about').click()
    await expect(last(page).locator('[data-class="order"]')).toContainText('0.93')
    await expect(page.locator('[data-scores-right]')).toBeVisible()
  })

  await test.step('the list on a phone says the same', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(path)
    await expect(card(page, 'about')).toContainText('Order 0.93 · Question 0.05 · Other 0.02')
    await expect(card(page, 'write').locator('[data-mark]')).toHaveText('4.6 of 5')
    await expectNoSidewaysScroll(page, 'the list with scores')
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1440, height: 1000 })
  })

  await test.step('a class of the try is gone: its scores say nothing about the step any more', async () => {
    await save(page.request, org, project, (files) => changed(files, FLOW, 'id: question,', 'id: asks,'))
    await page.goto(path)
    await expect(card(page, 'write').locator('[data-mark]')).toHaveText('4.6 of 5')
    await expect(card(page, 'about')).toContainText('Order, Question, or Other, each with a score')
  })

  await test.step('without the switch there is nothing of it, and no try is read', async () => {
    await setGaps(page.request, org, 'flw', false)
    const asked: string[] = []
    page.on('request', (request) => { if (/\/tries(\?|$)/.test(request.url())) asked.push(request.url()) })
    await page.goto(path)
    await expect(card(page, 'write')).toBeVisible()
    // the page asks every few seconds whether there is a newer version: by then it would have asked for the try
    await page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/studio/projects/${project.id}`))
    await expect(cardScores(page)).toHaveCount(0)
    expect(asked).toEqual([])
    await setGaps(page.request, org, 'flw', true)
  })
})

test('a try that cannot be read disturbs nobody: the picture says what each step does, and can be edited', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Offer', FILES)
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { link: 9 })
  await tryIt(page.request, org, project, runtime, [ABOUT, NEAREST, WRITE])
  await page.route(/\/api\/.*\/tries/, (route) => route.fulfill({ status: 500, body: '{}' }))
  await page.goto(projectPath(org, project, { workflow: 'offer' }))
  await expect(card(page, 'about')).toContainText('each with a score')
  await expect(cardScores(page)).toHaveCount(0)
  await card(page, 'about').click()
  await expect(page.locator('[data-scores-right]')).toBeVisible()
  await expect(last(page)).toHaveCount(0)
  await page.unroute(/\/api\/.*\/tries/)

  await test.step('a newer try takes the place of the one before, also for somebody else', async () => {
    const less = { ...ABOUT, output: value({ class: 'question', score: '0.60', scores: [{ class: 'question', score: '0.60' }, { class: 'order', score: '0.40' }, { class: 'other', score: '0' }], reason: 'It asks.' }) }
    await tryIt(page.request, org, project, runtime, [less])
    await signInAs(page, EDITOR, '/unsubscribe')
    await page.goto(projectPath(org, project, { workflow: 'offer' }))
    await expect(card(page, 'about')).toContainText('Question 0.60 · Order 0.40 · Other 0')
    // the other steps did not come so far in this try
    await expect(card(page, 'write').locator('[data-mark]')).toHaveCount(0)
  })
})
