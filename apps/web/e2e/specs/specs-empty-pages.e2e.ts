/**
 * HLP-3 in the browser: what the seven places of a project say that can have nothing in them, and the small cards that explain ten words
 * (docs/specs/getting-started.md, "The ten words").
 *
 * - Each place says what it is for, has one main way and at most three others, and one press of the main way is where it leads.
 * - A person who can only read is never shown a button that would be refused: they read who can, and get a good example.
 * - A card opens by itself once, where the first one is made; closed, it stays closed until the (i) opens it again.
 * - A search or a filter that finds nothing says what was looked for, and one press shows everything again. That is not an empty place.
 * - Skills is none of them: a project begins with those of Nexgile (`specs-skill-uses.e2e.ts`, "a first visit").
 * - On a phone, zoomed, in the dark, with the keyboard, with late answers, with a second tab, and with parts switched off.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { READ_BEFORE_MS } from '@nexgile/spec-editor/collab/events'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { signInNew } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { connectModel } from './support/connect-model.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

const empty = (page: Page) => page.locator('[data-place-empty]')
const mainWay = (page: Page) => empty(page).locator('[data-piece-action="main"]')
const ways = (page: Page) => empty(page).locator('[data-piece-action]')
const card = (page: Page) => page.locator('[data-word-tip]')
const about = (page: Page) => page.locator('main [data-word-tip-open]')
const nothing = (page: Page) => page.locator('[data-nothing-found]')
const question = (page: Page) => page.locator('[data-agent-drawer] [data-chat-question]')
const asked = (page: Page) => page.locator('[data-chat-message="person"]').filter({ visible: true })
const home = (team: SpecsTeam, key = 'SHOP') => specsPaths.project(team.orgSlug, key)
const words = (key: string) => en(`specs.help.empty.${key}`)

interface EmptyPlace {
  path: string
  place: string
  /** The group of its words in the locale. */
  of: string
  /** Its ways, the main one first. */
  ways: readonly string[]
  /** The one after the main one, with its words from elsewhere: a whole folder at once (EAS-4). */
  second?: string
  /** Those after them that have their words from elsewhere (MAP-2). */
  more?: readonly string[]
  /** Its first way drafts from a requirement: while the project has none, that is where one begins. */
  rests?: true
  /** The word that its card explains. */
  word: string
  question: string
  /** One press of the main way is there. */
  leads(page: Page): Promise<void>
}

/** HLP-2: the page with the one large field, and the same card beside it. */
async function writesNewChange(page: Page) {
  await expect(page.locator('[data-new-change] textarea')).toBeVisible()
  await expect(card(page)).toHaveAttribute('data-word-tip', 'requirement-page')
  await expect(page.locator('main [data-word-tip-open]')).toHaveAttribute('aria-expanded', 'true')
}

const PLACES: readonly EmptyPlace[] = [
  { path: '/requirements', place: 'specs', of: 'requirements', ways: ['draft', 'write', 'fromCode'], word: 'requirement-page', question: 'requirementPage', leads: writesNewChange },
  { path: '/design', place: 'design', rests: true, of: 'designs', ways: ['draft'], more: ['fromCode', 'paper', 'part'].map(way => en(`specs.designMap.empty.${way}`)), word: 'design', question: 'design', leads: async page => expect(page).toHaveURL(/\/s\/keep-the-basket\/design$/) },
  { path: '/items', place: 'items', rests: true, of: 'work', ways: ['make', 'write'], word: 'work-item', question: 'workItem', leads: async page => expect(asked(page).last()).toContainText(en('specs.help.ask.workItems'), { timeout: 30_000 }) },
  { path: '/tests', place: 'tests', rests: true, of: 'tests', ways: ['draft', 'write', 'import'], word: 'test', question: 'test', leads: async page => expect(page.getByRole('dialog').locator('[data-draft-open-agent]')).toBeVisible() },
  { path: '/feedback', place: 'feedback', of: 'feedback', ways: ['connect', 'write'], word: 'feedback-theme', question: 'theme', leads: async page => expect(page).toHaveURL(/\/feedback\/connect$/) },
  { path: '/knowledge', place: 'knowledge', of: 'knowledge', ways: ['addFiles', 'note'], second: en('specs.knowledge.adding.addFolder'), word: 'knowledge', question: 'knowledge', leads: async () => {} },
  { path: '/automations', place: 'automations', of: 'automations', ways: ['choose', 'write'], word: 'automation', question: 'automation', leads: async page => expect(page.locator('[data-line-switch]:focus, [data-recommended-add]:focus')).toBeVisible() },
]
const placeOf = (path: string) => PLACES.find(one => one.path === path)!
/** WHL-6: with the depth of Specs the page of the requirements begins the whole product, not a change from the code. */
const WHOLE = en('specs.wholeProduct.title')
/** What a place offers to somebody who may write, with the agent. */
const labelsOf = (one: EmptyPlace, hasRequirement: boolean, isDeep: boolean) => {
  const [first, ...others] = one.ways.map((way, index) => (isDeep && one.place === 'specs' && way === 'fromCode') ? WHOLE : words(one.rests && index === 0 && !hasRequirement ? 'first' : `${one.of}.${way}`))
  return [first, ...(one.second ? [one.second] : []), ...others, ...(one.more ?? [])]
}

/** A project with nothing in it. */
async function shop(team: SpecsTeam, key = 'SHOP') {
  return createProject(team, { name: 'The shop', key })
}

/** A guest is told that a place is not theirs. */
async function isRefused(person: Page, path: string): Promise<boolean> {
  const refused = person.getByRole('heading', { name: en('web.shell.notFound.title') })
  await expect(empty(person).or(refused), `guest ${path}`).toBeVisible({ timeout: 30_000 })
  return refused.isVisible()
}

/** Presses Tab until `target` has the keyboard. */
async function tabsTo(page: Page, target: Locator, most: number): Promise<boolean> {
  for (let pressed = 0; pressed < most; pressed++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate(one => one === document.activeElement)) return true
  }
  return false
}

async function showsItself(page: Page, one: EmptyPlace, sentence = 'sentence'): Promise<void> {
  await expect(empty(page), one.path).toHaveCount(1)
  await expect(empty(page)).toHaveAttribute('data-place-empty', one.place)
  await expect(empty(page).getByRole('heading', { level: 2 })).toHaveText(words(`${one.of}.heading`))
  await expect(empty(page)).toContainText(words(`${one.of}.${sentence}`))
  await expect(mainWay(page)).toHaveCount(1)
}

test('Owner and Editor: each of the seven places says what it is for, and one press of its main way is where it leads', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await shop(team)
  const till = await createProject(team, { name: 'The till', key: 'TILL' })
  await connectModel(team)
  await addProjectMember(team, till.id, EDITOR, 'editor')
  const isDeep = await isInDepth(team)
  for (const [who, person, key] of [['Owner', page, 'SHOP'], ['Editor', team.people[EDITOR]!.page, 'TILL']] as const) {
    for (const [one, hasRequirement] of [...PLACES.map(one => [one, false] as const), ...PLACES.filter(one => one.rests).map(one => [one, true] as const)]) {
      const name = `${who} ${one.path}${hasRequirement ? ' with a requirement' : ''}`
      if (hasRequirement && one.path === '/design') await createSpec(team, key === 'SHOP' ? project.id : till.id, { name: 'Keep the basket', type: 'feature' })
      await openShown(person, team, `${home(team, key)}${one.path}`, mainWay(person))
      await showsItself(person, one)
      const labels = await ways(person).allTextContents()
      expect(labels, name).toEqual(labelsOf(one, hasRequirement, isDeep))
      await expect(empty(person).locator('[data-empty-note]'), name).toHaveCount(0)
      await expect(person.locator('main :is(button, a).bg-accent-solid:not([data-agent-drawer] *)'), `${name}: nothing else asks to be pressed first`).toHaveCount(1)
      // the card stands beside it, about the word of this place
      await expect(card(person), name).toHaveCount(1)
      await expect(card(person)).toHaveAttribute('data-word-tip', one.word)
      await expect(card(person)).toContainText(en(`specs.help.word.${one.question}.question`))
      await expect(card(person).locator('[data-word-tip-rule]')).toHaveCount(3)
      await expect(card(person).locator('[data-word-tip-example]')).toHaveAttribute('target', '_blank')
      await expect(about(person), name).toHaveAccessibleName(en(`specs.help.word.${one.question}.question`))
      await expect(about(person)).toHaveAttribute('aria-expanded', 'true')

      const chooser = one.place === 'knowledge' ? person.waitForEvent('filechooser') : null
      await mainWay(person).click()
      await (one.rests && !hasRequirement ? writesNewChange(person) : one.leads(person))
      if (chooser) {
        await (await chooser).setFiles({ name: 'prices.md', mimeType: 'text/markdown', buffer: Buffer.from('# Prices\n\nA basket costs nothing.') })
        await expect(person.locator('.document-tree')).toContainText('prices.md', { timeout: 60_000 })
        await expect(empty(person)).toHaveCount(0)
      }
    }
  }
})

test('the other ways lead somewhere too: a form, a window, the sources, a new automation', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await shop(team)
  await connectModel(team)
  // a system can be connected once that was switched on for the organisation
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
  const dialog = page.getByRole('dialog')
  const press = async (path: string, way: string) => {
    await openShown(page, team, `${home(team)}${path}`, mainWay(page))
    await empty(page).getByText(path === '/design' ? en(`specs.designMap.empty.${way}`) : words(`${placeOf(path).of}.${way}`), { exact: true }).click()
  }
  const closes = async (path: string) => {
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    // nothing was made: the place says what it said, and the keyboard goes on where it was
    await showsItself(page, placeOf(path))
    await expect(empty(page).locator('[data-piece-action]:focus')).toHaveCount(1)
  }
  await press('/requirements', 'write')
  await expect(dialog.locator('[data-new-spec-fields]')).toBeVisible()
  await closes('/requirements')
  if (await isInDepth(team)) {
    await openShown(page, team, `${home(team)}/requirements`, mainWay(page))
    await empty(page).locator('[data-whole-product]').click()
    await expect(page.locator('[data-start-form]')).toBeVisible({ timeout: 30_000 })
  } else {
    await press('/requirements', 'fromCode')
    await expect(page).toHaveURL(/\/new\?from=code$/)
    await expect(page.locator('[data-new-change]').getByText(en('specs.newChange.code.none'))).toBeVisible()
  }
  await press('/design', 'part')
  await expect(dialog).toBeVisible()
  await closes('/design')
  await press('/design', 'fromCode')
  await expect(page.locator('[data-map-code-line="noRepository"]')).toBeVisible()
  // MAP-2: the documents of the design are a view of the same page
  await openShown(page, team, `${home(team)}/design?view=text`, mainWay(page))
  await expect(ways(page)).toHaveText(['first', 'designs.fromCode', 'designs.write'].map(words))
  await empty(page).locator('[data-new-design-doc]').click()
  await expect(dialog).toBeVisible()
  await closes('/design')
  await press('/items', 'write')
  await expect(dialog.locator('[data-new-item-title], input').first()).toBeVisible()
  await closes('/items')
  await press('/tests', 'write')
  await expect(dialog).toBeVisible()
  await closes('/tests')
  await press('/tests', 'import')
  await expect(dialog).toBeVisible()
  await closes('/tests')
  await press('/feedback', 'write')
  await expect(page.locator('[data-new-feedback] input[name="title"]')).toBeVisible()
  await press('/knowledge', 'connect')
  await expect(page.locator('[data-knowledge-connect-page]')).toBeVisible()
  await press('/knowledge', 'note')
  await expect(page.locator('dialog [data-knowledge-name]')).toBeVisible()
  await closes('/knowledge')
  await press('/automations', 'write')
  await expect(page).toHaveURL(/\/automations\/new$/)
})

test('a page that is read once more stays as it is: on a slow line each is read twice, and the button that somebody stands on does not go away', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await shop(team)
  await connectModel(team)
  // the page hears of the others so late that it may have missed something: it then reads everything again
  const isEvents = (url: string) => /\/spec-projects\/[^/]+\/events(\?|$)/.test(url)
  await page.route((url) => isEvents(url.href), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, READ_BEFORE_MS + 500))
    await route.continue()
  })
  const PAGES: ReadonlyArray<{ path: string; shown: Locator }> = [
    ...PLACES.map(({ path }) => ({ path, shown: ways(page).last() })),
    { path: '/tests/runs', shown: page.locator('[data-runs-empty]') },
    { path: '/tests/bugs', shown: page.locator('[data-bugs-empty]') },
    { path: '/feedback?view=list', shown: page.locator('[data-feedback-empty]') },
    // nothing found is no empty place, and stays too
    { path: '/tests?q=refund', shown: nothing(page) },
  ]
  const went: string[] = []
  for (const { path, shown } of PAGES) {
    const isHeard = page.waitForResponse((response) => isEvents(response.url()), { timeout: 60_000 })
    await openShown(page, team, `${home(team)}${path}`, shown)
    const isButton = await shown.evaluate((one) => {
      const seen = window as unknown as { __wentAway: boolean }
      seen.__wentAway = false
      new MutationObserver(() => { seen.__wentAway ||= !one.isConnected }).observe(document.body, { childList: true, subtree: true })
      if (one instanceof HTMLElement) one.focus()
      return document.activeElement === one
    })
    await isHeard
    // the second reading: a quarter of a second later, and its answers
    const wentAway = () => page.evaluate(() => (window as unknown as { __wentAway: boolean }).__wentAway)
    await holds(wentAway, false, 1_500).catch(() => went.push(path))
    if (isButton && !went.includes(path)) await expect(shown, path).toBeFocused()
  }
  expect(went, 'what went away while the page was read again').toEqual([])
})

test('Viewer and guest: no button that would be refused; they read who can, and get a good example', async ({ browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await shop(team)
  await connectModel(team)
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const email = newAddress('ada')
  const endsOn = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
  const invited = await clientOf(team).call('specs.guests.invite', { params: { orgId: team.orgId, projectId: project.id }, body: { email, wholeProject: true, role: 'viewer', endsOn } })
  if (invited.result !== 'invited') throw new Error('the guest was one already')
  const guest = await newGuest(browser, email)
  await signInNew(guest.page, email, '/account')
  await guest.page.goto(invited.acceptUrl)
  await guest.page.locator('[data-guest-open]').click()
  await expect(guest.page.locator('[data-project-guest], [data-guest-project-link]').first()).toBeVisible()
  signedInNow(guest)

  for (const [who, person] of [['Viewer', team.people[VIEWER]!.page], ['guest', guest.page]] as const) {
    for (const one of PLACES) {
      const name = `${who} ${one.path}`
      await person.goto(`${home(team)}${one.path}`)
      // a guest of the project has not every place: what they have not is said, and is not in their menu
      if (who === 'guest' && (await isRefused(person, one.path))) continue
      await expect(mainWay(person), name).toBeVisible()
      // the agent asks nobody who may not write the page
      await showsItself(person, one, one.place === 'specs' ? 'sentenceAlone' : 'sentence')
      const said = await ways(person).allTextContents()
      const reads = [en('specs.pieces.tip.example')]
      if (one.place === 'feedback') expect([[words('feedback.write')], reads], name).toContainEqual(said)
      else expect(said, name).toEqual(reads)
      await expect(empty(person).locator('[data-empty-note]'), name).toHaveText(one.place === 'feedback' && said[0] === words('feedback.write') ? words('feedback.whoConnects') : en('specs.help.empty.who'))
      // the card does not open for who will not make one, and the (i) is there for whoever asks
      await expect(card(person), name).toHaveCount(0)
      await about(person).click()
      await expect(card(person)).toHaveAttribute('data-word-tip', one.word)
      await about(person).click()
      await expect(card(person)).toHaveCount(0)
      if (said[0] === en('specs.pieces.tip.example')) {
        await mainWay(person).click()
        await expect(person).toHaveURL(/good-examples#/)
      }
    }
  }
  // no page of a guest asked for something that was refused
  expect(guest.refused).toEqual([])
})

test('a card opens by itself once: closed, it stays closed after a reload, in another project and another tab, until the (i) opens it; each person has their own', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await shop(team)
  await createProject(team, { name: 'The till', key: 'TILL' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const url = `${home(team)}/items`
  await openShown(page, team, url, card(page))
  const second = await page.context().newPage()
  await openShown(second, team, url, card(second))

  await card(page).locator('[data-word-tip-close]').click()
  await expect(card(page)).toHaveCount(0)
  await expect(about(page)).toBeFocused()
  await expect(about(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(card(second)).toHaveCount(0)
  await expect(mainWay(second)).toBeVisible()
  await reloadShown(page, team, mainWay(page))
  await holds(() => card(page).count(), 0, 1_000)
  await openShown(page, team, `${home(team, 'TILL')}/items`, mainWay(page))
  await expect(card(page)).toHaveCount(0)
  // another word has a card of its own
  await openShown(page, team, `${home(team)}/tests`, mainWay(page))
  await expect(card(page)).toHaveAttribute('data-word-tip', 'test')

  // the (i) opens it with the keyboard, for every tab, and it stays until it is closed
  await openShown(page, team, url, mainWay(page))
  await about(page).focus()
  await page.keyboard.press('Enter')
  await expect(card(page)).toBeVisible()
  await expect(card(second)).toBeVisible()
  await reloadShown(page, team, card(page))
  await second.close()

  // an item is there now: the place is not empty any more; a card that somebody opened stays, above the list
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Make the table' } })
  await reloadShown(page, team, page.locator('[data-work-item-row], [data-board-card], [data-item-key]').first())
  await expect(empty(page)).toHaveCount(0)
  await expect(card(page)).toBeVisible()
  await about(page).click()
  await expect(card(page)).toHaveCount(0)
  // for a colleague who touched nothing it does not open where the first one is made already
  const eddie = team.people[EDITOR]!.page
  await openShown(eddie, team, url, about(eddie))
  await expect(eddie.locator('[data-work-item-row], [data-board-card], [data-item-key]').first()).toBeVisible()
  await expect(card(eddie)).toHaveCount(0)
  await about(eddie).click()
  await expect(card(eddie)).toHaveAttribute('data-word-tip', 'work-item')

  // at rest the page has no control more than before; the pointer in the bar shows the (i), and so does the keyboard
  await about(eddie).click()
  await expect(card(eddie)).toHaveCount(0)
  await eddie.locator('main h1').focus()
  await eddie.mouse.move(700, 600)
  await expect(about(eddie)).toHaveCSS('opacity', '0')
  await eddie.locator('main h1').hover()
  await expect(about(eddie)).toHaveCSS('opacity', '1')
  await eddie.mouse.move(700, 600)
  await expect(about(eddie)).toHaveCSS('opacity', '0')
  await eddie.locator('main [data-new-item-open]').focus()
  await expect(about(eddie)).toHaveCSS('opacity', '0')
  await eddie.keyboard.press('Shift+Tab')
  await expect(about(eddie)).toBeFocused()
  await expect(about(eddie)).toHaveCSS('opacity', '1')
  // a finger has no pointer to rest in the bar: there it stands always
  const touch = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, storageState: await eddie.context().storageState() })
  const tablet = await touch.newPage()
  await openShown(tablet, team, url, about(tablet))
  await expect(about(tablet)).toHaveCSS('opacity', '1')
  await touch.close()
})

test('a search or a filter that finds nothing says what was looked for, and one press shows everything again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.workItems.create', { params, body: { title: 'Make the table' } })
  await client.call('specs.testCases.create', { params, body: { title: 'The table is there', steps: [{ action: 'Look', expected: 'It is there' }], status: 'active' } })
  await client.call('specs.knowledge.project.createNote', { params, body: { name: 'decisions.md', markdown: '# Decisions\n\nA basket is kept for thirty days.' } })
  await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  const strange = '<b>drft</b> & "co"'
  const says = (key: string, over: Record<string, string>) => Object.entries(over).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), en(`specs.help.nothing.${key}`))

  await openShown(page, team, `${home(team)}/items?q=${encodeURIComponent(strange)}`, nothing(page))
  await expect(nothing(page).getByRole('status')).toHaveText(says('words', { words: strange }))
  await expect(empty(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await nothing(page).locator('[data-nothing-clear]').click()
  await expect(nothing(page)).toHaveCount(0)
  await expect(page.getByText('Make the table').first()).toBeVisible()
  await expect(page).not.toHaveURL(/[?&]q=/)
  await expect(page.locator('main input[type="search"]:focus, main h1:focus')).toHaveCount(1)
  // words and a filter
  await openShown(page, team, `${home(team)}/items?q=basket&priority=high`, nothing(page))
  await expect(nothing(page).getByRole('status')).toHaveText(says('both', { words: 'basket', filters: en('specs.workItems.field.priority') }))
  await expect(nothing(page).locator('[data-nothing-clear]')).toHaveText(en('specs.help.nothing.clearAll'))

  await openShown(page, team, `${home(team)}/tests?q=basket`, nothing(page))
  await expect(nothing(page).getByRole('status')).toHaveText(says('words', { words: 'basket' }))
  await nothing(page).locator('[data-nothing-clear]').click()
  await expect(page.getByText('The table is there').first()).toBeVisible()

  await openShown(page, team, `${home(team)}/knowledge?q=zebra`, nothing(page))
  await expect(nothing(page).getByRole('status')).toHaveText(says('words', { words: 'zebra' }))
  await nothing(page).locator('[data-nothing-clear]').click()
  await expect(nothing(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/knowledge$/)
  await expect(page.locator('[data-knowledge-home]')).toBeVisible()

  // a filter alone: every test is active, so none is a draft
  await openShown(page, team, `${home(team)}/tests?status=draft`, nothing(page))
  await expect(nothing(page).getByRole('status')).toHaveText(says('filters', { filters: en('specs.tests.field.status') }))
})

test('empty for another reason has another sentence: everything is archived, and the place is switched off', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }

  // Feedback: the one message is in a theme, and the theme is archived
  await openShown(page, team, `${home(team)}/feedback`, mainWay(page))
  await expect(empty(page)).toContainText(words('feedback.sentence'))
  const { theme } = await client.call('specs.themes.create', { params: at, body: { title: 'The basket forgets' } }, { idempotencyKey: 'empty-pages-theme' })
  const sent = await client.call('specs.feedback.submit', { params: at, body: { title: 'My basket was empty', body: 'It was gone.' } }, { idempotencyKey: 'empty-pages-message' })
  const { item } = await client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: sent.item.id } })
  await client.call('specs.feedback.update', { params: { orgId: team.orgId, itemId: item.id }, body: { themeId: theme.id, updatedAt: item.updatedAt } })
  await client.call('specs.themes.update', { params: { orgId: team.orgId, themeId: theme.id }, body: { status: 'archived' } })
  await openShown(page, team, `${home(team)}/feedback`, mainWay(page))
  await expect(empty(page)).toContainText(words('feedback.sentenceDone'))
  await expect(empty(page)).not.toContainText(words('feedback.sentence'))
  await expect(ways(page)).toHaveText([words('feedback.seeAll'), words('feedback.seeThemes')])
  await expectNoSeriousViolations(page)
  await mainWay(page).click()
  await expect(page.getByText('My basket was empty').first()).toBeVisible()
  // a new message arrives: the list is back, and does not say that there never was a theme
  await openShown(page, team, `${home(team)}/feedback`, mainWay(page))
  await client.call('specs.feedback.submit', { params: at, body: { title: 'It forgets again', body: 'Gone after lunch.' } }, { idempotencyKey: 'empty-pages-again' })
  await expect(page.locator('[data-desk-list]')).toContainText('It forgets again', { timeout: 30_000 })
  await expect(empty(page)).toHaveCount(0)
  await expect(page.locator('[data-desk-themes]')).toContainText(en('specs.feedback.desk.themes.noneOpen'))

  // Automations: switched off for the organisation. The page says that, and offers nothing that would be refused.
  await openShown(page, team, `${home(team)}/automations`, mainWay(page))
  await expect(ways(page)).toHaveText([words('automations.choose'), words('automations.write')])
  await setFlag('specs.automations', '--deny-org', team.orgSlug)
  try {
    const off = empty(page).getByText(en('specs.automations.errors.featureDisabled'))
    await expect.poll(async () => {
      await openShown(page, team, `${home(team)}/automations`, empty(page))
      return off.isVisible()
    }, { timeout: 60_000 }).toBe(true)
    await expect(empty(page)).toContainText(words('automations.sentence'))
    await expect(empty(page)).not.toContainText(en('specs.help.empty.who'))
    await expect(ways(page)).toHaveText([en('specs.pieces.tip.example')])
  } finally {
    await setFlag('specs.automations', '--remove-deny-org', team.orgSlug)
  }
})

test('an empty folder says so and offers to write in it; All tools and the two windows explain themselves', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await shop(team)
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  const { folderId } = await clientOf(team).call('specs.contents.addFolder', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Checkout', parentId: null } })
  const folder = `${home(team)}/contents/${folderId}`
  await openShown(page, team, folder, mainWay(page))
  await expect(empty(page)).toHaveAttribute('data-place-empty', 'folder')
  await expect(mainWay(page)).toHaveText(words('folder.write'))
  await mainWay(page).click()
  await expect(page.getByRole('dialog').locator('[data-new-spec-folder]')).toHaveValue(folderId)
  await page.keyboard.press('Escape')
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, folder, mainWay(viewer))
  await expect(ways(viewer)).toHaveText([words('folder.all')])
  await mainWay(viewer).click()
  await expect(viewer).toHaveURL(/\/contents$/)

  // the window for the phases: the card is there while there is no phase
  await openShown(page, team, `${home(team)}/items/roadmap`, page.locator('main h1'))
  const phases = page.locator('[data-settings-dialog="phases"]')
  if (await page.locator('[data-roadmap-phases]').isVisible()) {
    await page.locator('[data-roadmap-phases]').click()
    await expect(phases.locator('[data-word-tip="phase"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await phases.locator('[data-word-tip-close]').click()
    await expect(phases.locator('[data-word-tip]')).toHaveCount(0)
    await expect(phases.locator('[data-word-tip-open]')).toBeFocused()
    // Escape closes the window, not the card first
    await page.keyboard.press('Escape')
    await expect(phases).toHaveCount(0)
  }
  expect(spec.slug).toBeTruthy()
})

test('late answers and hurried hands: a place is not called empty before it is known, and pressing twice asks the agent once', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  await connectModel(team)
  // the list of tests is three seconds late, then refused, then there
  let answer: 'late' | 'refused' = 'late'
  const lists = new RegExp(`/spec-projects/${project.id}/test-cases(\\?|$)`)
  team.owner.consoleGuard.allow(/status of 503/)
  await page.route(lists, async route => {
    if (answer === 'refused') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'test hook', requestId: 'e2e' } }) })
    await new Promise(done => setTimeout(done, 3_000))
    return route.continue()
  })
  await page.goto(`${home(team)}/tests`)
  await expect(about(page)).toBeVisible()
  await holds(() => empty(page).count(), 0, 1_500, 'an empty page while the answer is on its way')
  await expect(empty(page)).toBeVisible({ timeout: 15_000 })
  answer = 'refused'
  await page.goto(`${home(team)}/tests`)
  await expect(page.locator('[data-tests-retry]')).toBeVisible({ timeout: 30_000 })
  await expect(empty(page)).toHaveCount(0)
  await page.unroute(lists)

  // the first way does not change under the pointer: it waits until the requirements are read
  const specs = new RegExp(`/spec-projects/${project.id}/specs(\\?|$)`)
  await page.route(specs, async route => {
    await new Promise(done => setTimeout(done, 3_000))
    return route.continue()
  })
  await page.goto(`${home(team)}/items`)
  await expect(about(page)).toBeVisible()
  await holds(() => ways(page).count(), 0, 1_500, 'a way that is not known yet')
  await expect(mainWay(page)).toHaveText(words('first'), { timeout: 15_000 })
  await page.unroute(specs)
  // somebody else writes the first one while the page is open
  await createSpec(team, project.id, { name: 'Pay later', type: 'feature' })
  await expect(mainWay(page)).toHaveText(words('work.make'), { timeout: 30_000 })

  // one page can be meant, and its requirement is not agreed yet: it opens, and says what comes first
  await openShown(page, team, `${home(team)}/design`, mainWay(page))
  await mainWay(page).dblclick()
  await expect(page).toHaveURL(/\/s\/pay-later\/design$/)
  await holds(() => page.locator('[data-chat-message]').count(), 0, 1_000)
  // of several the agent asks which
  await createSpec(team, project.id, { name: 'Pay at once', type: 'feature' })
  await openShown(page, team, `${home(team)}/design`, mainWay(page))
  await mainWay(page).dblclick()
  await expect(asked(page)).toContainText([en('specs.help.ask.design')], { timeout: 30_000 })
  // what the person writes there then is theirs, and the second press asked nothing more
  await question(page).fill('A basket that is kept')
  await holds(() => asked(page).count(), 1, 1_000)
  await expect(question(page)).toHaveValue('A basket that is kept')
  await openShown(page, team, `${home(team)}/requirements`, page.getByText('Pay later').first())
  await expect(empty(page)).toHaveCount(0)
})

test('"Draft from a requirement" is the question itself: on the one page whose turn it is, and with several the agent asks which', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  // the agent answers in a container; without one the question itself is looked at
  const answers = runnerContainers()
  const answered = page.locator('[data-chat-message="agent"][data-answer-status="done"]').filter({ visible: true })
  const only = await createSpec(team, project.id, { name: 'Pay later', type: 'feature', flow: 'design-first' })
  // without an AI connection the page opens and says what is missing; no empty chat is left behind
  await openShown(page, team, `${home(team)}/design`, mainWay(page))
  await mainWay(page).dblclick()
  await expect(page).toHaveURL(new RegExp(`/s/${only.slug}/design$`))
  await expect(page.locator('[data-agent-drawer] [data-agent-setup="no_default_connection"]')).toBeVisible()
  const chats = async () => (await clientOf(team).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id } })).items.length
  await holds(chats, 0, 1_000, 'chats of a question that was not sent')
  await connectModel(team, await scriptedModel(() => undefined, { reply: 'Here it is.' }))
  for (const view of ['', '?view=text']) {
    await openShown(page, team, `${home(team)}/design${view}`, mainWay(page))
    await mainWay(page).dblclick()
    await expect(page, view).toHaveURL(new RegExp(`/s/${only.slug}/design$`))
    await expect(asked(page).last(), view).toContainText(en('specs.firstSteps.ask.design', { title: only.title }), { timeout: 30_000 })
    if (answers) await expect(answered, view).toHaveCount(1, { timeout: 60_000 })
    await expect(asked(page), 'asked once').toHaveCount(1)
    await expect(question(page)).toHaveValue('')
  }
  await expectNoSeriousViolations(page)
  // work items are made of a design: there is none yet, so the agent says so; and with two pages it asks which one
  await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
  for (const [path, words] of [['/items', 'workItems'], ['/design', 'design']] as const) {
    await openShown(page, team, `${home(team)}${path}`, mainWay(page))
    await mainWay(page).click()
    await expect(asked(page).last(), path).toContainText(en(`specs.help.ask.${words}`), { timeout: 30_000 })
    if (answers) await expect(answered.last(), path).toContainText('Here it is.', { timeout: 60_000 })
    await expect(page, path).toHaveURL((url) => url.pathname.endsWith(path))
  }
})

test('what is switched off is not offered: without the agent the first way is to write', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const project = await shop(team)
  await setFlag('specs.agent_writes', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => {
      await openShown(page, team, `${home(team)}/requirements`, mainWay(page))
      return ways(page).allTextContents()
    }, { timeout: 60_000 }).toEqual([words('requirements.write'), ...((await isInDepth(team)) ? [WHOLE] : [])])
    await expect(empty(page)).toContainText(words('requirements.sentenceAlone'))
    for (const [path, left] of [['/design', [en('specs.designMap.empty.fromCode'), en('specs.designMap.empty.part')]], ['/items', [words('work.write')]], ['/tests', [words('tests.write'), words('tests.import')]]] as const) {
      await openShown(page, team, `${home(team)}${path}`, mainWay(page))
      await expect(ways(page)).toHaveText([words('first'), ...left])
    }
    // without the agent one begins on the page of the requirements
    await mainWay(page).click()
    await expect(page).toHaveURL(/\/requirements$/)
    await expect(mainWay(page)).toHaveText(words('requirements.write'))
    await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
    await openShown(page, team, `${home(team)}/items`, mainWay(page))
    await expect(ways(page)).toHaveText([words('work.write')])
  } finally {
    await setFlag('specs.agent_writes', '--remove-deny-org', team.orgSlug)
  }
})

test('every empty place fits: 320 to 1440 pixels, zoomed, dark, with the keyboard, without a serious finding', async ({ page, browser, specsTeam }) => {
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  await shop(team)
  await connectModel(team)
  for (const one of PLACES) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${home(team)}${one.path}`, card(page))
    // on a wide page the way on is seen without scrolling, the card on the left of it
    await expect(mainWay(page), one.path).toBeInViewport({ ratio: 1 })
    const [tip, way] = [(await card(page).boundingBox())!, (await mainWay(page).boundingBox())!]
    // beside the place where it has the room, and above it where the tabs of a document (PGE-3) leave less
    const room = (await empty(page).boundingBox())!.width
    if (room >= 672) expect(tip.x + tip.width, `${one.path}: the card is beside`).toBeLessThan(way.x)
    else expect(tip.y + tip.height, `${one.path}: the card is above`).toBeLessThan(way.y)
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'light' })
    // 720 is a window of 1440 at 200 %
    for (const [width, height] of [[1024, 768], [720, 450], [390, 844], [320, 640]] as const) {
      await page.setViewportSize({ width, height })
      await expect(mainWay(page)).toBeVisible()
      expect(await sideways(page), `${one.path} at ${width}`).toEqual([])
      if (width > 640) continue
      const heights = await ways(page).evaluateAll(all => all.map(way => way.getBoundingClientRect().height))
      expect(Math.min(...heights), `${one.path} at ${width}: a thumb hits it`).toBeGreaterThanOrEqual(44)
    }
    await expectNoSeriousViolations(page)
  }
  // with the keyboard only: from the name of the page to the main way, and Enter
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, `${home(team)}/tests`, mainWay(page))
  await about(page).focus()
  const reached = await tabsTo(page, mainWay(page), 12)
  expect(reached).toBe(true)
  await page.keyboard.press('Enter')
  await writesNewChange(page)
})
