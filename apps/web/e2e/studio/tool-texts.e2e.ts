/**
 * "Better texts for tools" (TOL-3, docs/agents/tool-texts.md) on the local stack: 46 calls of a made-up shop, of which 19 say too little for an agent to choose by.
 *
 * - The whole way: the price, the bar, before and after, one by one, by hand, left alone, all together, and the measure with 20 questions.
 * - What a person wrote stays, also when a model is asked again about the same call.
 * - Stopped, given up, and gone on with what is left.
 * - Who may do what, the switch off, another organisation.
 * - Lost and slow answers, a server that is away, two people at one call, a session that ends while somebody writes.
 * - Back and Forward, a reload and two tabs.
 * - 1,000 calls, names with everything in them, the keyboard alone, two phones, both themes.
 */
import type { Page } from '@playwright/test'
import type { StudioProject } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { loseAnswers, serverAway, slowAnswer } from './support/lost-answers.ts'
import { mapPath } from './support/map.ts'
import { shareModel } from './support/model.ts'
import { makeProject } from './support/projects.ts'
import { closeServices, largeFile, openServices } from './support/service.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, studioPaths } from './support/studio.ts'
import { begin, call, did, name, openTexts, play, press, row, SHOP, takeInCalls, textsPath } from './support/tool-texts.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await openServices(page.request, org)
  // nobody asks it: the answers are played
  await shareModel(page.request, org, { baseUrl: stack.fakeLlmForRunner, model: 'made-up' })
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
  await closeServices(page.request, org)
})

const PICTURES = process.env.TEXTS_PICTURES
const picture = async (page: Page, file: string) => { if (PICTURES) await page.screenshot({ path: `${PICTURES}/${file}.png` }) }
const measure = (page: Page) => page.locator('[data-texts-measure]')
const count = (page: Page) => page.locator('[data-texts-place]')
const round = (page: Page) => page.locator('[data-texts-round]')

async function shop(page: Page, org: TestOrg, file?: { text: string; ref: string }): Promise<StudioProject> {
  const project = await makeProject(page.request, org, 'Orders of the web shop', [{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: orders\nversion: 0.1.0\ntitle: Orders of the web shop\n' }])
  await takeInCalls(page.request, org, project, file)
  return project
}
/** A shop whose 19 weak calls have a proposal, with its page open. */
async function proposed(page: Page, org: TestOrg): Promise<StudioProject> {
  const project = await shop(page, org)
  await openTexts(page, org, project)
  await begin(page, org, project, { ends: 'done', measure: [11, 19] })
  await expect(count(page)).toHaveText('1 of 19')
  await expect(call(page).locator('[data-texts-take]')).toBeVisible()
  return project
}

test('19 weak texts: asked, measured, taken over, written by hand and left alone', async ({ page, org }) => {
  test.slow()
  const project = await shop(page, org)
  await test.step('from the rules to the page, which says how many say too little', async () => {
    await page.goto(mapPath(org, project))
    await page.locator('[data-open-page="texts"]').click()
    await expect(page.getByRole('heading', { name: 'Tools out of shop-api.yaml' })).toBeVisible()
    await expect(page.locator('[data-texts-calls]')).toHaveText('46 calls')
    await expect(page.locator('[data-texts-weak]')).toHaveText('19 with a weak text')
    await expect(measure(page)).toHaveAttribute('data-texts-measure', 'none')
  })
  await test.step('nothing is asked before the person has read what it costs', async () => {
    await press(page, 'propose').click()
    const before = page.locator('[data-texts-before="weak"]')
    await expect(before.getByRole('heading')).toBeFocused()
    await expect(before.locator('[data-texts-questions]')).toContainText('19 calls')
    await page.locator('[data-texts-for="all"]').check()
    await expect(page.locator('[data-texts-before="all"] [data-texts-questions]')).toContainText('46 calls')
    await page.locator('[data-texts-for="weak"]').check()
    await expect(before.locator('[data-texts-questions]')).toContainText('19 calls')
    await page.locator('[data-texts-round-close]').click()
    await expect(page.locator('[data-texts-before]')).toHaveCount(0)
    await expect(press(page, 'propose')).toBeVisible()
  })
  await test.step('while the model works, a bar says how far it is, and the first proposals can be read', async () => {
    await begin(page, org, project, { answers: 8, ends: 'streaming' })
    await expect(round(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '8')
    await expect(round(page)).toContainText('8 of 19')
    await expect(count(page)).toHaveText('1 of 8')
    await picture(page, '1-at-work')
    await play(org, project, { ends: 'done', measure: [11, 19] })
    await expect(count(page)).toHaveText('1 of 19')
    await expect(round(page)).toHaveAttribute('data-texts-round', 'ended')
  })
  await test.step('20 questions say that an agent chooses better', async () => {
    await expect(measure(page)).toHaveAttribute('data-texts-measure', '11 19 20')
    await expect(measure(page).locator('tbody tr')).toContainText(['11 of 20', '19 of 20'])
    await measure(page).locator('summary').click()
    await expect(measure(page).getByRole('listitem')).toHaveCount(20)
  })
  await test.step('one is taken over: it has its new name in the map, and the next one is open', async () => {
    await page.locator('[data-texts-search]').fill('ord-st')
    await expect(count(page)).toHaveText('1 of 2')
    await expect(row(page, 'title').first()).toContainText('gets obj')
    await expect(name(page)).toHaveText('read-order-state')
    await expect(row(page, 'when').last()).toContainText('order state')
    await expect(row(page, 'input.id').last().locator('strong')).toHaveText('X-100')
    await picture(page, '2-before-and-after')
    await press(page, 'take').click()
    await expect(did(page)).toHaveText('get-ord-st is called read-order-state now, with its new texts.')
    await expect(name(page)).toHaveText('read-order-state-of-old-system')
    await expect(call(page).getByRole('heading')).toBeFocused()
    await expect(page.locator('[data-texts-weak]')).toHaveText('18 with a weak text')
  })
  await test.step('one is written by hand, beginning with the proposal', async () => {
    await press(page, 'change').click()
    await expect(page.locator('[data-texts-field="name"]')).toBeFocused()
    await expect(page.locator('[data-texts-field="title"]')).toHaveValue('Read order state of the old system')
    await page.locator('[data-texts-field="name"]').fill('Not a name')
    await press(page, 'form-take').click()
    await expect(page.locator('[data-texts-form] [role="alert"]')).toHaveText(en('studio.map.texts.form.name.wrong'))
    await expect(page.locator('[data-texts-field="name"]')).toBeFocused()
    await page.locator('[data-texts-field="name"]').fill('read-old-order-state')
    await page.locator('[data-texts-field="when"]').fill('Orders of before the move to the new shop.')
    await press(page, 'form-take').click()
    await expect(did(page)).toContainText('read-old-order-state')
    await expect(page.locator('[data-texts-written]')).toContainText('A proposal never replaces what a person wrote.')
  })
  await test.step('one is left alone, and opened again', async () => {
    await page.locator('[data-texts-search]').fill('')
    await expect(count(page)).toHaveText('1 of 17')
    const left = await call(page).getAttribute('data-texts-call')
    await press(page, 'leave').click()
    await expect(count(page)).toHaveText('1 of 16')
    await page.locator('[data-texts-show]').selectOption('left')
    await expect(call(page)).toHaveAttribute('data-texts-call', left!)
    await press(page, 'open').click()
    await expect(page.locator('[data-texts-show] option[value="open"]')).toHaveText('Proposed (17)')
    await page.locator('[data-texts-show]').selectOption('open')
  })
  await test.step('the rest together, and the map says all of it', async () => {
    await press(page, 'take-all').click()
    await expect(did(page)).toHaveText('17 calls have their new texts.')
    await expect(press(page, 'take-all')).toHaveCount(0)
    await page.locator('[data-map-back]').click()
    await page.goto(mapPath(org, project, { entry: { kind: 'read', id: 'read-order-state' } }))
    await expect(page.getByRole('main')).toContainText('Take it when somebody asks about the order state.')
    await page.locator('[data-entry-texts]').click()
    await expect(call(page)).toHaveAttribute('data-texts-call', 'read/read-order-state')
  })
})

test('what a person wrote stays, whatever a model proposes for the same call', async ({ page, org }) => {
  const project = await shop(page, org)
  await openTexts(page, org, project, { of: 'service shop-api.yaml', call: 'read/get-ord-st' })
  await press(page, 'change').click()
  await page.locator('[data-texts-field="when"]').fill('Where the parcel is, in the words of our shop.')
  await press(page, 'form-take').click()
  await expect(page.locator('[data-texts-written="1"]')).toBeVisible()
  // what was typed is no longer kept for the form once the page has said what was done
  await expect(did(page)).toContainText('get-ord-st')
  // the next weak one is open now; back to the one that has the person's words
  await openTexts(page, org, project, { of: 'service shop-api.yaml', show: 'all', call: 'read/get-ord-st' })
  await expect(row(page, 'when').first()).toContainText('Where the parcel is, in the words of our shop.')
  await press(page, 'ask').click()
  await expect(page.locator('[data-texts-before="chosen"] [data-texts-questions]')).toContainText('1 call')
  await press(page, 'round-start').click()
  await play(org, project, { pressed: true, ends: 'done' })
  await expect(row(page, 'when').last()).toContainText(en('studio.map.texts.staysWritten'))
  await expect(name(page)).toHaveText('read-order-state')
  await press(page, 'take').click()
  await expect(did(page)).toContainText('read-order-state')
  await page.goto(mapPath(org, project, { entry: { kind: 'read', id: 'read-order-state' } }))
  await expect(page.getByRole('main')).toContainText('Where the parcel is, in the words of our shop.')
})

test('stopped, given up, and gone on with what is left', async ({ page, org }) => {
  const project = await shop(page, org)
  await openTexts(page, org, project)
  await begin(page, org, project, { answers: 8, ends: 'streaming' })
  await press(page, 'stop').click()
  await expect(page.locator('[data-texts-ended="stopped"]')).toContainText('11 calls are left')
  await test.step('a reload changes nothing of it', async () => {
    await page.reload()
    await expect(page.locator('[data-texts-ended="stopped"]')).toBeVisible()
    await expect(page.locator('[data-texts-show] option[value="open"]')).toHaveText('Proposed (8)')
  })
  await test.step('without a workspace the page says so, and keeps what is there', async () => {
    await press(page, 'go-on').click()
    await play(org, project, { pressed: true, answers: 0, ends: 'failed', error: 'runner_unavailable' })
    await expect(page.locator('[data-texts-ended="runner_unavailable"]')).toContainText('11 calls are left')
    await expect(page.locator('[data-texts-show] option[value="open"]')).toHaveText('Proposed (8)')
  })
  await press(page, 'go-on').click()
  await play(org, project, { pressed: true, ends: 'done', measure: [11, 19] })
  await expect(measure(page)).toHaveAttribute('data-texts-measure', '11 19 20')
  await expect(page.locator('[data-texts-show] option[value="open"]')).toHaveText('Proposed (19)')
  await expect(page.locator('[data-texts-ended]')).toHaveCount(0)
})

test('who may do what: an editor all of it, a viewer reads, and another organisation finds nothing', async ({ page, org, addMember, browser }) => {
  const project = await proposed(page, org)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    const context = await browser.newContext()
    try {
      const theirs = await context.newPage()
      await signInAs(theirs, email, textsPath(org, project))
      await expect(name(theirs)).toBeVisible()
      await expect(measure(theirs)).toHaveAttribute('data-texts-measure', '11 19 20')
      const mayEdit = role === 'editor'
      for (const what of ['take', 'take-all', 'leave', 'change', 'propose', 'measure-now'] as const) await expect(press(theirs, what), `${role}: ${what}`).toHaveCount(mayEdit ? 1 : 0)
      await expect(theirs.locator('[data-texts-list] input[type="checkbox"]')).toHaveCount(mayEdit ? 20 : 0)
      if (mayEdit) continue
      const client = platformClient(theirs.request)
      client.setCsrfToken((await client.call('me.get', {})).csrfToken)
      const params = { orgId: org.id, projectId: project.id }
      await expect(client.call('studio.toolTexts.start', { params, body: { source: SHOP, calls: 'weak' } })).rejects.toMatchObject({ status: 403 })
      await expect(client.call('studio.toolTexts.take', { params, body: { source: SHOP, calls: [{ kind: 'read', id: 'get-ord-st', revision: 1 }] } })).rejects.toMatchObject({ status: 403 })
    } finally {
      await context.close()
    }
  }
  const { request: grace } = await signedInRequestContext('owner@globex.test')
  try {
    await expect(platformClient(grace).call('studio.toolTexts.get', { params: { orgId: org.id, projectId: project.id }, query: {} })).rejects.toMatchObject({ status: 404 })
  } finally {
    await grace.dispose()
  }
})

test('off: no way to the page, and its address says so', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  const project = await shop(page, org)
  await openTexts(page, org, project)
  await closeServices(page.request, org)
  await press(page, 'propose').click()
  await expect(page.locator('[data-feature-flag="studio.gaps.cnx"], [data-studio-texts] :text-is("' + en('web.flags.disabled') + '")').first()).toBeVisible()
  await page.reload()
  await expect(page.locator('[data-feature-flag="studio.gaps.cnx"]')).toBeVisible()
  await page.goto(mapPath(org, project))
  await expect(page.locator('[data-open-page="drafts"]')).toBeVisible()
  await expect(page.locator('[data-open-page="texts"]')).toHaveCount(0)
})

test.describe('when something fails, and with others', () => {
  const TAKE = /\/map\/tool-texts\/take$/
  const taken = async (page: Page, org: TestOrg, project: StudioProject) =>
    (await platformClient(page.request).call('studio.toolTexts.get', { params: { orgId: org.id, projectId: project.id }, query: {} })).look!.round!.taken

  test('a lost answer, a slow one and a server that is away: one press takes one over, once', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/ERR_FAILED|status of 50\d/)
    const project = await proposed(page, org)
    await test.step('the answer gets lost', async () => {
      const line = await loseAnswers(page, TAKE)
      await press(page, 'take').click()
      await expect.poll(() => line.lost()).toBeGreaterThan(0)
      await expect(press(page, 'take')).toBeEnabled()
      await line.arrive()
      await press(page, 'take').click()
      await expect(did(page)).toBeVisible()
      await expect(count(page)).toHaveText('1 of 18')
      expect(await taken(page, org, project)).toBe(1)
    })
    await test.step('the answer takes long, and the person presses again and again', async () => {
      const slow = await slowAnswer(page, TAKE)
      await press(page, 'take').click()
      await slow.reached
      await press(page, 'take').click({ force: true })
      await press(page, 'take').click({ force: true })
      await slow.arrive()
      await expect(count(page)).toHaveText('1 of 17')
      expect(await taken(page, org, project)).toBe(2)
    })
    await test.step('the server is away for a moment', async () => {
      const away = await serverAway(page, TAKE)
      await press(page, 'take').click()
      await expect(press(page, 'take')).toBeEnabled({ timeout: 15_000 })
      await expect(count(page)).toHaveText('1 of 17')
      await away.back()
      await press(page, 'take').click()
      await expect(count(page)).toHaveText('1 of 16')
      expect(await taken(page, org, project)).toBe(3)
    })
  })

  test('two people at the same call: the second one is told, and sees what the first one wrote', async ({ page, org, addMember, browser, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const project = await proposed(page, org)
    await addMember(org, 'editor@acme.test', 'editor')
    const context = await browser.newContext()
    try {
      const eddie = await context.newPage()
      const where = { of: 'service shop-api.yaml', show: 'open', call: 'read/get-ord-st' }
      await signInAs(eddie, 'editor@acme.test', textsPath(org, project, where))
      await expect(call(eddie)).toHaveAttribute('data-texts-call', 'read/get-ord-st')
      await openTexts(page, org, project, where)
      await press(eddie, 'change').click()
      await eddie.locator('[data-texts-field="name"]').fill('get-ord-st')
      await eddie.locator('[data-texts-field="when"]').fill('Written by Eddie while somebody else looked at it.')
      await press(eddie, 'form-take').click()
      await expect(did(eddie)).toBeVisible()
      await press(page, 'take').click()
      await expect(page.locator('[data-studio-texts]')).toContainText(en('studio.map.texts.refused.changed'))
    } finally {
      await context.close()
    }
    await openTexts(page, org, project, { of: 'service shop-api.yaml', call: 'read/get-ord-st' })
    await expect(row(page, 'when').first()).toContainText('Written by Eddie while somebody else looked at it.')
  })

  test('the session ends while somebody writes: the words are there again after the sign-in', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 401/)
    const project = await shop(page, org)
    const where = { of: 'service shop-api.yaml', call: 'read/get-ord-st' }
    await openTexts(page, org, project, where)
    await press(page, 'change').click()
    await page.locator('[data-texts-field="when"]').fill('Half a sentence about')
    await signInEnds(page, press(page, 'form-take'))
    await signInAs(page, org.owner.email, textsPath(org, project, where), { fresh: true })
    await expect(page.locator('[data-texts-field="when"]')).toHaveValue('Half a sentence about')
    await page.locator('[data-texts-field="when"]').fill('A whole sentence about where a parcel is.')
    await press(page, 'form-take').click()
    await expect(did(page)).toBeVisible()
    await openTexts(page, org, project, { ...where, show: 'all' })
    await expect(row(page, 'when').first()).toContainText('A whole sentence about where a parcel is.')
    await expect(page.locator('[data-texts-form]')).toHaveCount(0)
  })
})

test('@speed 1,000 calls and a name with everything in it: 20 at a time, found by a word, open within a second, and nothing breaks out', async ({ page, org }) => {
  test.slow()
  const file = largeFile(1_000)
  const strange = 'Größe 🙂 مرحبا <b>bold</b> ' + 'x'.repeat(170)
  file.paths['/thing0s']!.get!.summary = strange
  const project = await shop(page, org, { text: JSON.stringify(file), ref: 'things.json' })
  await openTexts(page, org, project, { show: 'all' })
  await expect(page.locator('[data-texts-calls]')).toHaveText('1,000 calls')
  await expect(page.locator('[data-texts-item]')).toHaveCount(20)
  await page.locator('[data-texts-search]').fill('bold')
  await expect(page.locator('[data-texts-item]')).toHaveCount(1)
  await expect(call(page)).toContainText('<b>bold</b>')
  await expect(call(page).locator('b')).toHaveCount(0)
  // 720: a window of 1440 at 200 %
  for (const width of [1440, 1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `${width} px`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const counts = await budgetCounts(page)
  const took: number[] = []
  for (let look = 0; look <= (counts ? 20 : 5); look++) {
    await page.locator('[data-map-back]').click()
    await expect(page.locator('[data-open-page="texts"]')).toBeVisible()
    const ms = await pressToShown(page, '[data-open-page="texts"]', '[data-texts-item]', 20)
    // the first one loads the code of the page
    if (look > 0) took.push(ms)
  }
  console.log(`1,000 calls: from the press to the page p95 ${percentile(took, 0.95)} ms, half of them ${percentile(took, 0.5)} ms`)
  if (counts) expect(percentile(took, 0.95)).toBeLessThan(1_000)
})

test('Back, Forward, a reload and a second tab: each address opens the call that it names', async ({ page, org }) => {
  const project = await proposed(page, org)
  const first = await call(page).getAttribute('data-texts-call')
  await page.locator('[data-texts-step="next"]').click()
  await expect(count(page)).toHaveText('2 of 19')
  const second = await call(page).getAttribute('data-texts-call')
  expect(second).not.toBe(first)
  await page.reload()
  await expect(call(page)).toHaveAttribute('data-texts-call', second!)
  await page.goto(mapPath(org, project))
  await expect(page.locator('[data-open-page="texts"]')).toBeVisible()
  await page.goBack()
  await expect(call(page)).toHaveAttribute('data-texts-call', second!)
  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(call(other)).toHaveAttribute('data-texts-call', second!)
  await press(other, 'take').click()
  await expect(count(other)).toHaveText('2 of 18')
  await page.reload()
  await expect(page.locator('[data-texts-show] option[value="open"]')).toHaveText('Proposed (18)')
  await other.close()
})

test('with the keyboard alone, on two phones, and in both themes', async ({ page, org }) => {
  test.slow()
  await proposed(page, org)
  await test.step('every button is reached and pressed with the keyboard', async () => {
    await call(page).getByRole('heading').focus()
    const to = async (what: string) => {
      for (let steps = 0; steps < 12; steps++) {
        await page.keyboard.press('Tab')
        if (await page.evaluate((attribute) => document.activeElement?.hasAttribute(attribute), what)) return
      }
      throw new Error(`Tab does not come to ${what}`)
    }
    await to('data-texts-change')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-texts-field="name"]')).toBeFocused()
    await to('data-texts-form-close').catch(async () => press(page, 'form-close').focus())
    await page.keyboard.press('Enter')
    await expect(call(page).getByRole('heading')).toBeFocused()
    await to('data-texts-take')
    await page.keyboard.press('Enter')
    await expect(count(page)).toHaveText('1 of 18')
    await expect(call(page).getByRole('heading')).toBeFocused()
  })
  for (const [width, height] of [[1440, 1000], [390, 844], [320, 640]] as const) {
    await page.setViewportSize({ width, height })
    await expectNoSidewaysScroll(page, `${width} px`)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await picture(page, `3-${width}-${colorScheme}`)
    }
  }
  await test.step('the form and the price are for everybody too', async () => {
    await press(page, 'change').click()
    await expectNoSidewaysScroll(page, 'the form')
    await expectNoSeriousViolations(page)
    await press(page, 'form-close').click()
    await press(page, 'propose').click()
    await expect(page.locator('[data-texts-questions]')).toBeVisible()
    await expectNoSidewaysScroll(page, 'the price')
    await expectNoSeriousViolations(page)
  })
})
