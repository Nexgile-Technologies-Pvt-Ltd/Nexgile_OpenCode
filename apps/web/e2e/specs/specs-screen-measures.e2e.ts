/**
 * How crowded every page of a project is (UIK-5, plan #1848; docs/quality.md, "How crowded a screen is").
 *
 * Screens fill up one small button at a time, and nobody notices. So this test opens every page of a full project
 * (`bigProject()`) at three sizes and measures (`support/measure.ts`):
 *
 * - **first**: how many pixels from the top of the window the content starts. What the content of a page is, says its row: the
 *   text of a document, the table of a list with its headings, the purpose of a work item.
 * - **controls**: how many buttons, links and fields stand above that line, the header of the app included. The project's side
 *   menu is not counted: it is the same on every page.
 * - nothing is wider than the window; and for the 22 places, how many presses lead there from the project's home.
 *
 * **The numbers of a row belong to the task that rebuilds the page, and to nobody else.** Until then a page is held to `today`,
 * what was measured on 28 December 2026: it may become better, not worse. A row is never changed to make this test green: a
 * control that is too many goes into the page's menu, or away.
 *
 * Once the numbers were set again, on 31 December 2026: Specs got a calmer look with more room around its lists and larger rows, and the
 * owner of the product chose to keep it. Most pages begin 6 pixels further down than the plan had asked for, the texts of a spec 12, and
 * the lists of Knowledge and Skills show 12 and 11 rows where 20 and 18 stood. `target` is what each page measured that day; where the
 * letters of the machine decide how many lines a phone needs, it is the longer one.
 *
 * To rebuild a page: give its row `reached`, with what the new page keeps (`'first'`, `'controls'` or both), and the `content`
 * of the new page when it is another. The page is then held to `TARGET`
 * (or the row's own `target`, which may be for one size) in what it has reached, and to `today` in the rest.
 *
 * A message in the corner is closed first; a notice that is part of a page is counted, as a person sees it. The agent's panel is
 * closed, but for the rows that say otherwise. The browser is a new one for every page: it remembers no choice of the page
 * before. The numbers are Chromium's: other browsers draw the same letters a pixel higher or lower, and add nothing here.
 *
 * At the end the run prints a line for each page and size, and writes them to `test-results/screen-measures.json`. To measure
 * only the pages you work on, in some 20 s, give their names:
 *
 *   NEXGILE_MEASURE_PAGES='spec, feature' bun run test:e2e:web -- specs-screen-measures.e2e.ts --project=chromium
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { loadUntilShown } from '../support/load.ts'
import { controlsAbove, firstTextLine, openStill, overflow, pressesToEach, rowsShown } from './support/measure.ts'
import { expect, isInDepth, specsPaths, test } from './support/specs-fixtures.ts'
import type { BigProject } from './support/big-project.ts'
import { pagesOfRun, problemsOf, rowInDepth, SIZES, TARGET, type Measured, type Row, type Size } from './support/screen-rows.ts'

const DOCUMENT = '[data-spec-editor-content]'
/** PGE-1: the column of the text, which begins with the document's name. */
const PAPER = '[data-spec-page]'
/** PGE-5: the same column of a page that belongs to no spec. */
const PROJECT_PAPER = '[data-project-doc]'
const spec = (tab: string) => (shop: BigProject) => `/s/${shop.specs[0]!.slug}/${tab}`

const PAGES: Record<string, Row> = {
  // The 22 places of a project
  // The home: what the project is in one sentence, and then its five numbers
  'home': { path: '', content: '[data-stages] [data-stage]', reached: ['first', 'controls'], target: { wide: [173, 15], laptop: [173, 15], phone: [232, 15] }, today: { wide: [546, 24], laptop: [546, 24], phone: [940, 17] } },
  // The page Requirements: the four lists, the two views and the filters are one line above the table, and its headings are what
  // is measured. Before: 200 and 13 on a computer to the line, on a phone 450 to the table
  'specs': { path: '/requirements', content: '[data-spec-list]', reached: ['first', 'controls'], target: { wide: [189, 18], laptop: [189, 18], phone: [348, 15] }, today: { wide: [546, 24], laptop: [546, 24], phone: [940, 17] }, presses: { today: 0, target: 1 } },
  // WRK-4 reached two of the four. Not yet: `first` on a phone (236 pixels, two lines of controls; 161 on a computer), and `shown`
  // (34: 15 above the list, 14 items, the headings of 3 phases, New item under 2)
  'work items': { path: '/items', content: '[data-work-list]', reached: ['controls', 'rows'], today: { wide: [409, 36], laptop: [449, 36], phone: [847, 29] }, presses: { today: 1, target: 1 }, list: { row: '[data-work-item-row]', today: { rows: 11, shown: 140 }, target: { shown: 29 } } },
  // A phone shows the list first, under the project's bar and the field that searches Specs. Each row of the tree counts: 32 are the
  // 12 files in the window with their folders and the name of the group, the header, the search and the bars, and the way to the
  // files that say nearly the same, which comes once they were compared
  'knowledge': { path: '/knowledge', content: '.document-tree', reached: ['first', 'controls', 'rows', 'shown'], target: { wide: [166, 15], laptop: [166, 15], phone: [205, 15] }, today: { wide: [737, 26], laptop: [737, 26], phone: [1099, 19] }, presses: { today: 1, target: 1 }, list: { row: '.document-tree > [data-kind="item"]', today: { rows: 0, shown: 31 }, target: { rows: 12, shown: 32 } } },
  // The six lists of the tests with the search and the filters are one line above the table, and its headings are what is measured: 10 controls
  // of the header and the bar, and 8 in the line. On a phone the lists take two lines, the search one, the filters one, and the tick one
  'tests': { path: '/tests', content: '[data-tests-table]', reached: ['first', 'controls'], target: { wide: [190, 18], laptop: [206, 18], phone: [348, 15] }, today: { wide: [478, 34], laptop: [478, 34], phone: [995, 27] }, presses: { today: 1, target: 1 } },
  // The themes that grow stand at the left; on a phone they are the page
  'feedback': { path: '/feedback', content: '[data-desk-list]', reached: ['first', 'controls'], today: { wide: [444, 28], laptop: [444, 28], phone: [731, 18] }, presses: { today: 1, target: 1 } },
  // The project's lists are one line; below it the name of the group and what it is for, above its first document. On a phone the lists take two
  'product': { path: '/product', content: '[data-product-list]', reached: ['first', 'controls'], target: { wide: [219, 15], laptop: [219, 15], phone: [324, 15] }, today: { wide: [347, 24], laptop: [347, 23], phone: [594, 14] }, presses: { today: 1, target: 2 } },
  // The project's four lists and the three orders of the tree with their search are one line: 8 controls, after 10 of the header and the bar. On a
  // phone the lists take two lines, the orders one and the search one
  // In full depth (EAS-1) the page says in a line above its list how many features there are, how many are complete and what is to decide, each a
  // press away, and orders the list there: four ways, where three were
  'features': { path: '/features', content: '[data-feature-tree]', reached: ['first', 'controls'], target: { wide: [195, 18], laptop: [195, 18], phone: [355, 15] }, depth: { target: { wide: [227, 24], laptop: [227, 24], phone: [423, 20] } }, today: { wide: [472, 32], laptop: [472, 31], phone: [759, 22] }, presses: { today: 1, target: 2 } },
  // MAP-2: the ground of the map, in whose middle its boxes stand; on a phone the list of the same. One control more than
  // elsewhere, where the agent stands beside it: the switch has the list too, for whoever does not read a picture
  'design': { path: '/design', content: '[data-map-room], [data-design-map-list]', reached: ['first', 'controls'], target: { wide: [160, 16], phone: [169, 15] }, today: { wide: [364, 24], laptop: [416, 23], phone: [709, 14] }, presses: { today: 2, target: 1 } },
  // LRN-2: above the first skill stand the one that nobody uses though there is work for it, the search with the order, and the name of the
  // area; on a phone that is two lines, two lines and one
  'skills': { path: '/skills', content: '[data-skill-area] [data-row]', reached: ['first', 'controls', 'rows', 'shown'], target: { wide: [264, 15], laptop: [264, 15], phone: [382, 15] }, today: { wide: [423, 25], laptop: [423, 24], phone: [662, 15] }, presses: { today: 2, target: 1 }, list: { row: '[data-skill-area] [data-row]', today: { rows: 4, shown: 42 }, target: { rows: 11, shown: 38 } } },
  // On a phone the list of the chats stands above the open one
  'ask the agent': { path: '/ask', content: '[data-chat-column]', reached: ['first', 'controls'], target: { wide: [166, 15], laptop: [166, 15], phone: [338, 15] }, today: { wide: [368, 20], laptop: [368, 20], phone: [690, 11] }, presses: { today: 2, target: 2 } },
  // On a phone the bar ends at 145 pixels; the first words stand in a box, one gap and one edge of the box below it
  'automations': { path: '/automations', content: '[data-automation-figure]', reached: ['first', 'controls'], target: { phone: [174, 15] }, today: { wide: [326, 21], laptop: [378, 21], phone: [517, 11] }, presses: { today: 2, target: 1 } },
  // Empty in this project: the state of the last check stands above what the place is for
  'security': { path: '/security', content: '[data-findings-empty]', reached: ['first', 'controls'], target: { wide: [269, 15], laptop: [269, 15], phone: [300, 15] }, today: { wide: [451, 22], laptop: [451, 22], phone: [621, 12] }, presses: { today: 2, target: 2 } },
  // Open points or oddities, the state and the filters are one line above the list; on a phone two
  'open points': { path: '/open-points', content: '[data-points-list]', reached: ['first', 'controls'], target: { wide: [189, 15], laptop: [189, 15], phone: [283, 15] }, today: { wide: [543, 35], laptop: [561, 35], phone: [994, 28] }, presses: { today: 2, target: 2 } },
  'question sets': { path: '/question-sets', content: '[data-set-part]', reached: ['first', 'controls'], target: { phone: [165, 15] }, today: { wide: [359, 23], laptop: [359, 23], phone: [613, 12] }, presses: { today: 2, target: 2 } },
  // Above the first topic stands how many there are, and on a phone the choice between the two views too
  'topics': { path: '/topics', content: '[data-topic-group]', reached: ['first', 'controls'], target: { wide: [175, 15], laptop: [175, 15], phone: [308, 15] }, today: { wide: [515, 23], laptop: [515, 23], phone: [729, 13] }, presses: { today: 2, target: 2 } },
  // Empty in this project: what the place is for begins below the line that says whom it is told to
  'sources to check': { path: '/sources-to-check', content: '[data-check-empty]', reached: ['first', 'controls'], target: { wide: [223, 15], laptop: [223, 15], phone: [254, 15] }, today: { wide: [489, 21], laptop: [489, 21], phone: [625, 11] }, presses: { today: 2, target: 2 } },
  // The two views of the demands are one line above the lists
  'demands': { path: '/demands', content: '[data-demand-lists]', reached: ['first', 'controls'], target: { wide: [192, 15], laptop: [192, 15], phone: [229, 15] }, today: { wide: [439, 24], laptop: [439, 24], phone: [632, 14] }, presses: { today: 2, target: 2 } },
  // What the board shows and the button of its days stand on one line above the columns; on a phone they take a line each
  'scope': { path: '/scope', content: '[data-scope-columns]', reached: ['first', 'controls'], target: { wide: [166, 15], laptop: [166, 15], phone: [205, 15] }, today: { wide: [664, 25], laptop: [664, 25], phone: [870, 18] }, presses: { today: 2, target: 2 } },
  // A phone starts no higher: the header, the name of the project and the bar take 154 pixels
  'releases': { path: '/releases', content: '[data-releases-list]', reached: ['first', 'controls'], target: { phone: [180, 15] }, today: { wide: [355, 22], laptop: [355, 22], phone: [548, 12] }, presses: { today: 2, target: 2 } },
  // A state is a choice only when it leaves some of the requests, and here there is one: the list is the first thing below the bar
  'changes': { path: '/changes', content: '[data-changes-list]', reached: ['first', 'controls'], target: { phone: [179, 15] }, today: { wide: [439, 28], laptop: [439, 28], phone: [690, 18] }, presses: { today: 2, target: 2 } },
  // The filters are one line above the first day
  'history': { path: '/history', content: '[data-history-day]', reached: ['first', 'controls'], target: { wide: [181, 15], laptop: [181, 15], phone: [264, 15] }, today: { wide: [441, 27], laptop: [441, 27], phone: [711, 17] }, presses: { today: 2, target: 2 } },
  // The name of the part and one sentence on what it is for stand above its first field; on a phone the choice of the part too
  'settings': { path: '/settings/general', content: '[data-project-settings] form', reached: ['first', 'controls'], target: { wide: [220, 15], laptop: [220, 15], phone: [329, 15] }, today: { wide: [342, 21], laptop: [342, 21], phone: [528, 11] }, presses: { today: 2, target: 1 } },
  // The kinds of documents
  'spec': { path: spec('requirements'), content: PAPER, reached: ['first', 'controls'], target: { wide: [172, 15], laptop: [172, 15], phone: [162, 15] }, today: { wide: [728, 75], laptop: [743, 74], phone: [1135, 45] }, live: '[data-presence="2"]',
    // How complete the page is stands above its text in full depth (DPH-4), and where the tree had its search it begins with a document
    depth: { target: { wide: [172, 17] } } },
  // The panel brings its own controls: its tabs, a new chat, the older ones, close. On a phone it covers the page
  'spec beside the agent': { path: spec('requirements'), content: PAPER, reached: ['first', 'controls'], today: { wide: [825, 69], laptop: [880, 57] }, target: { wide: [172, 20], laptop: [172, 20] }, agent: true, live: '[data-presence="2"]' },
  'design of a spec': { path: spec('design'), content: PAPER, reached: ['first', 'controls'], target: { wide: [172, 15], laptop: [172, 15], phone: [162, 15] }, today: { wide: [615, 63], laptop: [630, 62], phone: [956, 38] } },
  'tasks of a spec': { path: spec('tasks'), content: PAPER, reached: ['first', 'controls'], target: { wide: [172, 15], laptop: [172, 15], phone: [162, 15] }, today: { wide: [615, 65], laptop: [630, 64], phone: [956, 37] } },
  'feature': { path: '/features/saved-basket', content: PROJECT_PAPER, reached: ['first', 'controls'], today: { wide: [538, 67], laptop: [570, 67], phone: [818, 36] } },
  'design document': { path: '/design/checkout-service', content: PROJECT_PAPER, reached: ['first', 'controls'], today: { wide: [397, 37], laptop: [444, 37], phone: [668, 23] } },
  'product document': { path: '/product/who-buys-here', content: PROJECT_PAPER, reached: ['first', 'controls'], today: { wide: [514, 48], laptop: [512, 47], phone: [800, 28] } },
  'skill': { path: '/skills/get-started', content: PROJECT_PAPER, reached: ['first', 'controls'], today: { wide: [445, 42], laptop: [445, 41], phone: [609, 24] } },
  // PGE-5: a component is read in the paper of a document, and what it says begins with its name
  'component of the design': { path: '/design/components/Checkout', content: '.frame-column', reached: ['first', 'controls'], today: { wide: [255, 22], laptop: [255, 21], phone: [327, 12] } },
  'knowledge file': { path: shop => `/knowledge/${shop.files[0]}`, content: DOCUMENT, reached: ['first', 'controls'], today: { wide: [251, 9], laptop: [251, 9], phone: [233, 6] } },
  // The pages of one thing
  // On a phone the views take one line and the search with the filters another
  'board': { path: '/items/board', content: '[data-board-region]', reached: ['first', 'controls'], target: { phone: [197, 15] }, today: { wide: [398, 35], laptop: [398, 35], phone: [836, 28] } },
  // On a phone the fields are a line of chips between the title and the purpose (WRK-2)
  'work item': { path: shop => `/items/${shop.items[9]}`, content: '[data-item-section="purpose"] [data-comment-body]', reached: ['first', 'controls'], target: { phone: [286, 15] }, today: { wide: [788, 41], laptop: [788, 40], phone: [1610, 34] } },
  // The second thing of the page: title and purpose come first, and the four fields stand beside the purpose, not above it
  'criteria of a work item': { path: shop => `/items/${shop.items[9]}`, content: '[data-item-section="acceptance"] [data-comment-body]', reached: ['first', 'controls'], target: { wide: [237, 18], laptop: [237, 18], phone: [374, 15] }, today: { wide: [858, 44], laptop: [858, 43], phone: [1698, 35] } },
  // The steps come first, under their own heading
  'test case': { path: '/tests/cases/1', content: '[data-case-step-list]', reached: ['first', 'controls'], target: { wide: [179, 15], laptop: [179, 15], phone: [216, 15] }, today: { wide: [692, 30], laptop: [692, 29], phone: [1001, 23] } },
  // Executions or bugs, the search and the filters are one line above the table, and its headings are what is measured; on a phone three lines,
  // and then the box for all of them
  'test run': { path: shop => `/tests/runs/${shop.testRunId}`, content: '[data-run-table]', reached: ['first', 'controls'], target: { wide: [188, 15], laptop: [188, 15], phone: [300, 15] }, today: { wide: [652, 41], laptop: [652, 40], phone: [1112, 31] } },
  // The three views of the feedback, the filters and the order are one line above the list; on a phone two, the first of them with two lines of words
  'themes': { path: '/feedback/themes', content: '[data-themes-list]', reached: ['first', 'controls'], target: { wide: [189, 15], laptop: [189, 15], phone: [302, 15] }, today: { wide: [443, 26], laptop: [443, 26], phone: [588, 16] } },
  // The question stands below the key and the title of the theme; on a phone the way back to the list stands above them
  'theme': { path: shop => `/feedback/themes/${shop.themes[0]}`, content: '[data-desk-question]', reached: ['first', 'controls'], target: { wide: [205, 15], laptop: [205, 15], phone: [319, 15] }, today: { wide: [991, 38], laptop: [1009, 37], phone: [1409, 25] } },
  // The same, and who sent it, how, when and what became of it
  'feedback item': { path: shop => `/feedback/${shop.feedback[0]}`, content: '[data-feedback-body]', reached: ['first', 'controls'], target: { wide: [274, 15], laptop: [274, 15], phone: [374, 15] }, today: { wide: [353, 24], laptop: [353, 23], phone: [496, 14] } },
  'automation': { path: shop => `/automations/${shop.automationId}`, content: '[data-automation-form]', reached: ['first', 'controls'], target: { phone: [178, 15] }, today: { wide: [593, 26], laptop: [611, 25], phone: [788, 16] } },
  'run of an automation': { path: shop => `/automations/runs/${shop.automationRunId}`, content: '[data-run-reason], [data-automation-run-page] dl', reached: ['first', 'controls'], today: { wide: [287, 22], laptop: [317, 21], phone: [502, 12] } },
}

/** So many pages at a time, and one that counts presses: a person may have five live connections to a project. */
const LANES = 4

const pathOf = (row: Row, shop: BigProject) => specsPaths.project(shop.team.orgSlug, shop.project.key) + (typeof row.path === 'string' ? row.path : row.path(shop))

/**
 * For the pages it is tomorrow: what the test made a moment ago is from "yesterday", on a quick machine and on a slow one.
 * With "now" and "2 minutes ago" a sentence was one line of a phone in one run and two in the next. The app goes by the clock
 * of the server, which each answer names (`apps/web/src/server-clock.ts`), so that one is ahead too. Runs in the page.
 */
function tomorrow(): void {
  const AHEAD_MS = 26 * 3_600_000
  const now = Date.now.bind(Date)
  window.Date = new Proxy(Date, {
    construct: (target, given, as) => Reflect.construct(target, given.length === 0 ? [now() + AHEAD_MS] : given, as) as Date,
    get: (target, name, receiver) => (name === 'now' ? () => now() + AHEAD_MS : Reflect.get(target, name, receiver)),
  })
  const get = Headers.prototype.get
  Headers.prototype.get = function (name) {
    const value = get.call(this, name)
    return value !== null && name.toLowerCase() === 'date' ? new Date(Date.parse(value) + AHEAD_MS).toUTCString() : value
  }
}

/** The browser forgets the page before, and has the agent's panel closed. Runs in the page. */
function forget(): void {
  for (const key of Object.keys(localStorage)) if (key.startsWith('nexgile.specs.')) localStorage.removeItem(key)
  localStorage.setItem('nexgile.specs.agentDrawer', JSON.stringify({ open: false }))
}

/** Opens the pages of `names` at every size and measures them. */
async function measureAll(browser: Browser, shop: BigProject, names: readonly string[]): Promise<Measured[]> {
  const storageState = { cookies: (await shop.team.owner.page.context().storageState()).cookies, origins: [] }
  const measured: Measured[] = []
  // "Yesterday" is a day of the calendar: where it is after ten in the evening, 26 hours from now is the day after tomorrow, and "2 days ago" takes
  // a line more on a phone. So the person is where the day is not that late, whatever the clock of the machine says
  const timezoneId = new Date().getUTCHours() < 18 ? 'UTC' : 'America/Los_Angeles'
  // Those with the agent's panel last: no page after them has to close it again
  const left = [false, true].flatMap(agent => (Object.keys(SIZES) as Size[]).flatMap(size => names.filter(name => PAGES[name]!.today[size] && (PAGES[name]!.agent === true) === agent).map(name => ({ name, size }))))
  await Promise.all(Array.from({ length: LANES }, async () => {
    const context = await browser.newContext({ storageState, timezoneId })
    await context.addInitScript(tomorrow)
    await context.addInitScript(forget)
    try {
      const page = await context.newPage()
      let isOpen = false
      for (let next = left.shift(); next !== undefined; next = left.shift()) {
        const { name, size } = next
        const row = PAGES[name]!
        await page.setViewportSize(SIZES[size])
        if (isOpen) await page.evaluate(forget)
        await loadUntilShown(page, () => openStill(page, pathOf(row, shop), { inApp: isOpen }), page.locator(row.content).first())
        isOpen = true
        if (row.agent && !(await page.locator('[data-agent-drawer]').isVisible())) {
          await page.keyboard.press('Alt+j')
          await page.locator('[data-agent-drawer]').waitFor()
        }
        if (row.live) await page.locator(row.live).first().waitFor()
        const { top: first, text: line } = await firstTextLine(page, row.content)
        const isList = row.list && size === 'wide'
        measured.push({
          page: name, size, first, line,
          controls: await controlsAbove(page, first),
          wide: await overflow(page),
          ...(isList ? { rows: await rowsShown(page, row.list!.row), shown: (await controlsAbove(page, SIZES[size].height)).length } : {}),
        })
      }
    } finally {
      await context.close()
    }
  }))
  return measured
}

test('every page of a project keeps to its numbers', async ({ browser, page, browserName, bigProject }, testInfo) => {
  test.skip(browserName !== 'chromium', 'The numbers are those of Chromium: a letter stands a pixel higher or lower in another browser')
  // About a minute here; a machine with two workers may need twice that
  test.setTimeout(240_000)
  const names = pagesOfRun(Object.keys(PAGES), process.env.NEXGILE_MEASURE_PAGES)
  const shop = await bigProject()
  await page.setViewportSize(SIZES.wide)
  const presses: Record<string, number | null> = {}
  const readPresses = async () => {
    const asked = names.filter(name => PAGES[name]!.presses)
    const home = specsPaths.project(shop.team.orgSlug, shop.project.key)
    const addressOf = (name: string) => pathOf(PAGES[name]!, shop)
    const counts = await pressesToEach(page, home, asked.map(addressOf))
    for (const name of asked) presses[name] = counts.get(addressOf(name))!
  }
  // The presses are counted in the side menu (SHL-1)
  const [measured] = await Promise.all([measureAll(browser, shop, names), readPresses()])

  const sizes = Object.keys(SIZES) as Size[]
  measured.sort((a, b) => names.indexOf(a.page) - names.indexOf(b.page) || sizes.indexOf(a.size) - sizes.indexOf(b.size))
  mkdirSync(testInfo.project.outputDir, { recursive: true })
  writeFileSync(join(testInfo.project.outputDir, 'screen-measures.json'), `${JSON.stringify({ target: TARGET, presses, pages: measured }, null, 2)}\n`)
  const line = (cells: ReadonlyArray<string | number | undefined>) => cells.map((cell, at) => (at === 0 ? String(cell).padEnd(26) : String(cell ?? '').padStart(at === 1 ? 9 : 10))).join('')
  console.log([
    line(['page', 'size', 'first px', 'controls', 'rows', 'in window', 'presses']),
    ...measured.map(each => line([each.page, `${SIZES[each.size].width}×${SIZES[each.size].height}`, each.first, each.controls.length, each.rows, each.shown, each.size === 'wide' && each.page in presses ? presses[each.page] ?? 'over 2' : undefined])),
  ].join('\n'))

  const depth = await isInDepth(shop.team)
  const rowOf = (name: string) => (depth ? rowInDepth(PAGES[name]!) : PAGES[name]!)
  const problems = measured.flatMap(each => problemsOf(rowOf(each.page), each))
  for (const [name, count] of Object.entries(presses)) {
    const most = PAGES[name]!.presses!.target
    if (count === null || count > most) problems.push(`${name}: ${count ?? 'more than 2'} presses from the project's home, at most ${most}`)
  }
  expect(problems, `${problems.length} number(s) are worse than allowed. Take something off the page; the numbers belong to the task that rebuilds it`).toEqual([])
})
