/**
 * LNK-2 (#1906): everything connected to a page or a requirement, as a map and as a list beside the text, with the new screens
 * (`setNewScreens`) on the local stack.
 *
 * - From a requirement to the line of the meeting, back, to the test, back: with the pointer and with the keys alone. The requirement is
 *   marked in the text; a press on another one changes the map. The text beside it is read, scrolled and written meanwhile.
 * - A page with 60 and one with 200 connections: no box lies on another, every one is reached with the arrow keys, a cut title can be read,
 *   and the map is there within half a second. Many of a kind are one box that opens in its place. Map and list hold the same things.
 * - It opens for a spec, a feature, a design, an item, a theme, a test and a knowledge file.
 * - Nothing connected, only what the person may not open, a part that could not be read, an answer that takes three seconds, an address that
 *   names nothing.
 * - Somebody links a thing meanwhile; a reload and a second tab show the same.
 * - 1280 px, twice as large, 390 and 320 px: nothing goes beyond the window, on a phone the list comes first and its buttons are large enough.
 * - axe finds nothing serious, light and dark. With the switch off there is no button.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, editorSpec, openDocument, seedDocument, SPEC_NAME, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

const c = (key: string, values?: Record<string, string | number>) => en(`specs.connections.${key}`, values)
const SAID = 'We take everything back within 14 days.'
const LONG = `Ask the giver of a gift ${'who sends it back in the name of somebody else '.repeat(3)}`.trim().slice(0, 150)
const REQUIREMENTS = `# Requirements: Returns

## Introduction

A buyer sends something back.

## Requirements

### Requirement 1: Ask for a return

**User Story:** As a buyer, I want to send something back, so that I only pay for what I keep.

#### Acceptance Criteria

1. WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the return.
2. WHEN the order is a gift THE SYSTEM SHALL ask for the giver.
3. WHEN the parcel is lost THE SYSTEM SHALL ask the carrier.
`

const button = (page: Page) => page.locator('[data-connections-button]')
const sheet = (page: Page) => page.locator('[data-side-sheet]')
const content = (page: Page) => page.locator('[data-connections]')
const map = (page: Page) => page.locator('[data-connections-map]')
const list = (page: Page) => page.locator('[data-connections-list]')
const box = (page: Page, ref: string) => page.locator(`[data-map-box="${ref}"]`)
const group = (page: Page, kind: string) => page.locator(`[data-map-kind="${kind}"][data-map-group]`)
const detail = (page: Page) => page.locator('[data-connections-detail]')
const back = (page: Page) => page.locator('[data-connections-back]')
const view = (page: Page, which: 'map' | 'list') => page.locator(`[data-connections-view="${which}"]`)
const of = (page: Page, which: 'page' | 'place') => page.locator(`[data-connections-of="${which}"]`)
const criterion = (page: Page, n: number) => editorContent(page).locator('ol > li').nth(n - 1)
const openIn = (page: Page) => new URL(page.url()).searchParams.get('sheet')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Presses the words of a criterion, not the marks that stand in its line. */
const press = (page: Page, n: number) => criterion(page, n).click({ position: { x: 12, y: 8 } })

interface Shop {
  team: SpecsTeam
  target: EditorSpec
  at: { orgId: string; projectId: string }
  requirements: string
}
async function shop(team: SpecsTeam, key = 'CNX'): Promise<Shop> {
  const target = await editorSpec(team, { [EDDIE]: 'editor', [VICTOR]: 'viewer' }, key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await setNewScreens(team, true)
  return { team, target, at: { orgId: team.orgId, projectId: target.project.id }, requirements: target.documents.requirements! }
}
async function aFile(s: Shop, name: string, text: string): Promise<string> {
  const client = clientOf(s.team)
  const bytes = Buffer.from(text)
  const files = [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }]
  const to = (await client.call('specs.knowledge.project.upload', { params: s.at, body: { files } }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })).ok).toBe(true)
  await client.call('objects.complete', { params: { orgId: s.team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: s.team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return to.fileId
}
const aSource = (s: Shop, anchor: string, fileId: string, quote: string) =>
  clientOf(s.team).call('specs.sources.create', { params: { orgId: s.team.orgId, documentId: s.requirements }, body: { anchor, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })
const anItem = (s: Shop, title: string, requirementIds?: string[]) => clientOf(s.team).call('specs.workItems.create', { params: s.at, body: { title, specId: s.target.spec.id, ...(requirementIds ? { requirementIds } : {}) } })
async function aTest(s: Shop, title: string, anchor: string): Promise<{ id: string; key: string }> {
  const body = { title, status: 'active' as const, steps: [{ action: 'Ask for a return', expected: 'It is accepted' }], criteria: [`${s.target.spec.slug}:${anchor}`] }
  return (await clientOf(s.team).call('specs.testCases.create', { params: s.at, body }, { idempotencyKey: randomUUID() })).testCase
}
async function results(s: Shop, of: ReadonlyArray<{ id: string; result: 'pass' | 'fail' }>): Promise<void> {
  const client = clientOf(s.team)
  const org = { orgId: s.team.orgId }
  const made = await client.call('specs.testRuns.create', { params: s.at, body: { name: 'Release 4', caseIds: of.map((t) => t.id) } })
  await client.call('specs.testRuns.start', { params: { ...org, runId: made.run.id } })
  const { items } = await client.call('specs.testRuns.executions', { params: { ...org, runId: made.run.id }, query: { limit: 100, groupBy: 'none' } })
  for (const one of items) {
    const { execution } = await client.call('specs.testExecutions.get', { params: { ...org, executionId: one.id } })
    await client.call('specs.testExecutions.update', { params: { ...org, executionId: one.id }, body: { version: execution.version, result: of.find((t) => t.id === one.caseId)!.result, comment: 'By hand' } })
  }
}

/** The map is drawn, and no answer is on its way that could change it. */
async function settled(page: Page): Promise<void> {
  await expect(map(page).or(list(page)).first()).toBeVisible()
  await expect(content(page)).not.toHaveAttribute('data-connections-reading', '')
}
/** Pairs of boxes that lie on each other, as the browser drew them, and those that go beyond the map. */
const onEachOther = (page: Page) =>
  map(page).evaluate((element) => {
    const at = [...element.querySelectorAll<HTMLElement>('[data-map-box]')].map((one) => ({ name: one.dataset.mapBox!, r: one.getBoundingClientRect() }))
    const canvas = element.querySelector('.connections-canvas')!.getBoundingClientRect()
    const found = at.flatMap((a, i) => at.slice(i + 1).flatMap((b) => (a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom ? [`${a.name} on ${b.name}`] : [])))
    return [...found, ...at.flatMap(({ name, r }) => (r.left < canvas.left - 1 || r.right > canvas.right + 1 || r.bottom > canvas.bottom + 1 ? [`${name} beyond the map`] : []))]
  })
/** The boxes whose words are cut on the screen and stand nowhere else. */
const cutForGood = (page: Page) =>
  map(page).evaluate((element) =>
    [...element.querySelectorAll<HTMLElement>('[data-map-box]')].flatMap((one) => {
      const words = [...one.querySelectorAll<HTMLElement>('.connections-box-title, .connections-box-line > span')]
      const isCut = words.some((w) => w.scrollWidth > w.clientWidth)
      return isCut && !(one.title.length > 0 && words.every((w) => one.title.includes(w.textContent!.trim()) || one.getAttribute('aria-label')?.includes(w.textContent!.trim()))) ? [one.dataset.mapBox!] : []
    }),
  )
/** The boxes that the arrow keys reach from the start, by trying all four at each. */
async function byArrows(page: Page): Promise<{ reached: number; all: number }> {
  await map(page).locator('[aria-current="true"]').focus()
  return await map(page).evaluate((element) => {
    const all = element.querySelectorAll('[data-map-box]').length
    const reached = new Set<string>()
    const todo = [document.activeElement as HTMLElement]
    while (todo.length > 0) {
      const at = todo.pop()!
      if (reached.has(at.dataset.mapBox!)) continue
      reached.add(at.dataset.mapBox!)
      for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
        at.focus()
        at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        const now = document.activeElement as HTMLElement
        if (now.dataset.mapBox && !reached.has(now.dataset.mapBox)) todo.push(now)
      }
    }
    return { reached: reached.size, all }
  })
}

test.describe('everything connected', () => {
  test('from a requirement to the line of the meeting, back, to its test, back; the text beside it is written; by keyboard, light and dark', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const s = await shop(await specsTeam(browser, TEAM))
    const { team } = s
    const meeting = await aFile(s, 'Meeting of 3 March.md', `# Decisions\n\n${SAID}\n\nThe box has to be there.\n`)
    await aSource(s, '1.1', meeting, SAID)
    await anItem(s, 'Accept returns within 14 days', ['1.1'])
    await anItem(s, LONG, ['1.2'])
    const [day14, day15] = [await aTest(s, 'A return on day 14 is accepted', '1.1'), await aTest(s, 'A return on day 15 is refused', '1.1')]
    await results(s, [{ id: day14.id, result: 'pass' }, { id: day15.id, result: 'fail' }])
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openDocument(page, team, s.target, 'requirements')

    await test.step('the whole page, then only the requirement that is pressed, marked in the text', async () => {
      // pressed twice, it is open once
      await button(page).dblclick()
      await settled(page)
      await expect(sheet(page)).toHaveCount(1)
      await expect(page.locator('[data-sheet-title]')).toHaveText(c('title', { name: SPEC_NAME }))
      await expect(of(page, 'place')).toHaveCount(0)
      await press(page, 1)
      await of(page, 'place').click()
      await expect(box(page, `criterion:${s.requirements}/1.1`)).toHaveAttribute('aria-current', 'true')
      await expect(of(page, 'place')).toHaveText(c('of.only', { place: '1.1' }))
      await expect(editorContent(page).locator('.spec-connected-place')).toContainText('within 14 days')
      await settled(page)
      expect(await onEachOther(page)).toEqual([])
      // what is not proved says so in words
      await expect(box(page, `test:${day15.id}`)).toHaveAttribute('data-unproved', '')
      await expect(box(page, `test:${day15.id}`)).toContainText(c('fact.failed', { day: c('day.today') }))
      await expect(box(page, `test:${day14.id}`)).not.toHaveAttribute('data-unproved', '')
    })
    await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
    await test.step('dark', async () => {
      await page.emulateMedia({ colorScheme: 'dark' })
      await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
      await page.emulateMedia({ colorScheme: 'light' })
    })
    await test.step('on paper there is the list, within the page', async () => {
      await page.emulateMedia({ media: 'print' })
      await expect(map(page)).toBeHidden()
      await expect(page.locator('[data-page-bar]').first()).toBeHidden()
      const beyond = await list(page).locator('[data-list-row]').evaluateAll((rows) => rows.filter((one) => one.getBoundingClientRect().width === 0 || one.getBoundingClientRect().right > document.documentElement.clientWidth).length)
      expect(beyond).toBe(0)
      await page.emulateMedia({ media: null })
    })

    await test.step('the line of the meeting, back, the test, back', async () => {
      await box(page, `knowledge:${meeting}`).click()
      await expect(detail(page).locator('[data-detail-quote]')).toHaveText(SAID)
      await expect(detail(page).locator('[data-detail-open]')).toHaveAttribute('href', new RegExp(`/knowledge/${meeting}\\?.*passage=[0-9a-f-]{36}`))
      await back(page).click()
      await expect(box(page, `knowledge:${meeting}`)).toBeFocused()
      await box(page, `test:${day14.id}`).click()
      await expect(detail(page)).toContainText('It is accepted')
      await back(page).click()
      await expect(box(page, `test:${day14.id}`)).toBeFocused()
      // and the browser's own way
      await page.goBack()
      await expect(sheet(page)).toHaveCount(0)
      await page.goForward()
      await expect(map(page)).toBeVisible()
    })

    await test.step('the text beside it is written and scrolled', async () => {
      await criterion(page, 3).click()
      await page.keyboard.press('End')
      await page.keyboard.type(' within 2 days')
      await expect(sheet(page)).toBeVisible()
      await untilStored(team, s.requirements, (text) => text.includes('ask the carrier. within 2 days'), 'the words written beside the map')
      expect(await storedMarkdown(team, s.requirements)).not.toContain('spec-connected-place')
      // the map went on to the requirement that is written in
      await expect(box(page, `criterion:${s.requirements}/1.3`)).toHaveAttribute('aria-current', 'true')
      expect(await editorContent(page).evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(await sheet(page).evaluate((element) => element.getBoundingClientRect().left))
    })

    await test.step('another requirement, whose item has a very long title', async () => {
      await press(page, 2)
      await expect(box(page, `criterion:${s.requirements}/1.2`)).toHaveAttribute('aria-current', 'true')
      await settled(page)
      expect(await cutForGood(page)).toEqual([])
      await expect(map(page).locator('[data-map-kind="work_item"]')).toHaveAttribute('title', new RegExp(LONG.slice(0, 60)))
      await expect(map(page).locator('[data-map-kind="work_item"]')).toHaveAttribute('aria-label', new RegExp(`${LONG.slice(-30)}$`))
    })

    await test.step('with the keys alone', async () => {
      await page.locator('[data-sheet-title]').focus()
      for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement?.matches('[data-map-box]'))); i++) await page.keyboard.press('Tab')
      await expect(map(page).locator('[aria-current="true"]')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await expect(detail(page)).toBeVisible()
      await expect(detail(page).locator('[data-detail-title]')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
    })

    await test.step('a panel of the text that is asked for opens over it, and the map stays', async () => {
      await button(page).click()
      await settled(page)
      await expect(page.locator('[data-side-panel]')).toBeHidden()
      await page.locator('[data-spec-editor-content] [data-source-mark="1.1"]').click()
      await expect(page.locator('[data-sources-panel]')).toBeVisible()
      await expect(map(page)).toBeVisible()
    })
  })

  test('@speed 60 and 200 connections: no box on another, all by keyboard, within half a second; the same in the list', async ({ browser, specsTeam }) => {
    test.setTimeout(420_000)
    const s = await shop(await specsTeam(browser, TEAM), 'BIG')
    const { team } = s
    for (let n = 1; n <= 30; n++) await anItem(s, `Part ${n} of the returns`, [`1.${(n % 3) + 1}`])
    const tests = []
    for (let n = 1; n <= 28; n++) tests.push(await aTest(s, `Case ${n}`, `1.${(n % 3) + 1}`))
    await results(s, tests.slice(0, 14).map(({ id }, i) => ({ id, result: i < 2 ? 'fail' : 'pass' })))
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openDocument(page, team, s.target, 'requirements')
    /** From the press to the map that can be seen, in the page itself. */
    const opened = async (): Promise<number> => {
      await page.evaluate(() => performance.clearMeasures('specs.connections.shown'))
      await button(page).click()
      await expect(map(page)).toBeVisible()
      await expect.poll(() => page.evaluate(() => performance.getEntriesByName('specs.connections.shown').length)).toBe(1)
      return await page.evaluate(() => performance.getEntriesByName('specs.connections.shown')[0]!.duration)
    }
    /** The number of things the sheet names, of its boxes and of its rows, with every kind unfolded. */
    const counted = async () => {
      await settled(page)
      for (const kind of await map(page).locator('[data-map-group][aria-expanded="false"]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.mapKind!))) {
        await group(page, kind).click()
        await expect(group(page, kind)).toHaveAttribute('aria-expanded', 'true')
      }
      const boxes = await map(page).locator('[data-map-box]:not([data-map-group])').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.mapBox!).sort())
      const said = Number(await map(page).getAttribute('data-connections-map'))
      return { boxes, said }
    }

    const first = await opened()
    await settled(page)
    await test.step('many of a kind are one box, which says how many are not proved and opens in its place', async () => {
      await expect(group(page, 'test')).toContainText(c('group', { kind: c('kinds.test'), number: 28 }))
      const before = await group(page, 'test').boundingBox()
      await group(page, 'test').click()
      await expect(group(page, 'test')).toHaveAttribute('aria-expanded', 'true')
      await expect(map(page).locator('[data-map-kind="test"]:not([data-map-group])')).toHaveCount(28)
      expect(await group(page, 'test').boundingBox()).toEqual(before)
      await group(page, 'test').click()
      await expect(map(page).locator('[data-map-kind="test"]:not([data-map-group])')).toHaveCount(0)
    })
    await test.step('60: every box in its own place, by keyboard, and the list holds the same', async () => {
      const { boxes, said } = await counted()
      expect(boxes.length).toBeGreaterThanOrEqual(60)
      expect(boxes.length).toBe(said + 1)
      expect(await onEachOther(page)).toEqual([])
      expect(await cutForGood(page)).toEqual([])
      const { reached, all } = await byArrows(page)
      expect(reached).toBe(all)
      await view(page, 'list').click()
      expect(await list(page).locator('[data-list-row]').evaluateAll((rows) => rows.map((one) => (one as HTMLElement).dataset.listRow!).sort())).toEqual(boxes)
      // what is unfolded is in the address
      await reloadShown(page, team, list(page))
      await expect(list(page).locator('[data-list-row]')).toHaveCount(boxes.length)
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
    })
    const times = [first]
    for (let i = 0; i < 4; i++) {
      await reloadShown(page, team, button(page))
      times.push(await opened())
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
    }
    const median = [...times].sort((a, b) => a - b)[2]!
    test.info().annotations.push({ type: 'from the press to the map with 60 connections', description: `${times.map(Math.round).join(', ')} ms` })
    if (await budgetCounts(page)) expect(median).toBeLessThan(500)

    await test.step('200', async () => {
      for (let n = 31; n <= 171; n++) await anItem(s, `Part ${n} of the returns`, [`1.${(n % 3) + 1}`])
      await openShown(page, team, page.url(), button(page))
      await button(page).click()
      await settled(page)
      const { boxes, said } = await counted()
      expect(boxes.length).toBeGreaterThanOrEqual(200)
      expect(boxes.length).toBe(said + 1)
      expect(await onEachOther(page)).toEqual([])
      const { reached, all } = await byArrows(page)
      expect(reached).toBe(all)
      await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
    })
  })

  test('nothing connected, only what the person may not open, a part that is missing, three seconds, an address that names nothing', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const s = await shop(await specsTeam(browser, TEAM), 'NON')
    const { team } = s
    const client = clientOf(team)
    const lonely = await client.call('specs.projectDocs.create', { params: s.at, body: { kind: 'feature', name: 'gifts', title: 'Gifts' } })
    await seedDocument(team, lonely.id, '# Gifts\n\n## Requirements\n\n- REQ-GIF-001: The system shall wrap a gift.\n')
    const contract = await aFile(s, 'Contract.md', 'A gift is wrapped in paper.\n')
    const { page, consoleGuard } = team.people[EDDIE]!
    const viewer = team.people[VICTOR]!.page
    const gifts = `${specsPaths.project(team.orgSlug, 'NON')}/features/gifts`
    const ready = (p: Page) => p.locator('[data-editor-ready="true"]')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, gifts, ready(page))

    await test.step('nothing: what can be done about it', async () => {
      await button(page).click()
      await expect(page.locator('[data-connections-empty="0"]')).toContainText(c('nothing'))
      await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
      await page.locator('[data-connections-link]').click()
      await expect(sheet(page)).toHaveCount(0)
      await expect(page.locator('[data-settings-dialog="add-source"]')).toBeVisible()
      await page.keyboard.press('Escape')
    })
    await test.step('who may not link has no button for it', async () => {
      await openShown(viewer, team, gifts, ready(viewer))
      await button(viewer).click()
      await expect(viewer.locator('[data-connections-empty="0"]')).toBeVisible()
      await expect(viewer.locator('[data-connections-link]')).toHaveCount(0)
    })
    await test.step('only what they may not open: how many, and nothing about it', async () => {
      await client.call('specs.demandLists.create', { params: s.at, body: { name: 'Contract', kind: 'contract', fileIds: [contract], people: [] } }, { idempotencyKey: randomUUID() })
      await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId: lonely.id }, body: { anchor: 'REQ-GIF-001', target: { kind: 'knowledge', fileId: contract, quote: 'A gift is wrapped in paper' } } }, { idempotencyKey: randomUUID() })
      await openShown(viewer, team, `${gifts}?sheet=links:document:${lonely.id}`, viewer.locator('[data-connections-hidden="1"]'))
      await expect(viewer.locator('[data-connections-hidden="1"]')).toHaveText(c('hidden_one', { count: 1 }))
      await expect(viewer.locator('[data-connections-empty="1"]')).not.toContainText(c('nothing'))
      await expect(sheet(viewer)).not.toContainText('Contract')
    })
    await test.step('one part could not be read: it is named, the rest is there', async () => {
      const notes = await aFile(s, 'Notes.md', 'Every gift gets a card.\n')
      await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId: lonely.id }, body: { anchor: 'REQ-GIF-001', target: { kind: 'knowledge', fileId: notes, quote: 'Every gift gets a card' } } }, { idempotencyKey: randomUUID() })
      let isBroken = true
      await page.route('**/connections?*', async (route) => {
        if (!isBroken) return route.continue()
        const answer = await route.fetch()
        await route.fulfill({ response: answer, json: { ...(await answer.json()), missing: ['tests'], closed: ['feedback'] } })
      })
      await openShown(page, team, `${gifts}?sheet=links:document:${lonely.id}`, page.locator('[data-connections-missing="1"]'))
      await expect(page.locator('[data-connections-missing]')).toContainText(c('missing', { parts: c('part.tests') }))
      await expect(page.locator('[data-connections-closed]')).toHaveText(c('closed', { parts: c('part.feedback') }))
      await expect(map(page)).toBeVisible()
      isBroken = false
      await page.locator('[data-connections-missing] button').click()
      await expect(page.locator('[data-connections-missing]')).toHaveCount(0)
      await page.unroute('**/connections?*')
    })
    await test.step('an answer of three seconds: the sheet is there and waits, and pressed twice it is asked once', async () => {
      await openShown(page, team, gifts, ready(page))
      let asked = 0
      await page.route('**/connections?*', async (route) => {
        asked++
        await new Promise((resolve) => setTimeout(resolve, 3_000))
        await route.continue()
      })
      await button(page).dblclick()
      await expect(page.locator('[data-side-sheet][data-sheet-is="loading"]')).toBeVisible({ timeout: 1_000 })
      await expect(map(page)).toBeVisible()
      expect(asked).toBe(1)
      await page.unroute('**/connections?*')
    })
    await test.step('it fails: Try again; what is not there, and an address that names nothing, are one sentence', async () => {
      consoleGuard.allow(/status of (400|404|500|503)/)
      await page.route('**/connections?*', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } }))
      await openShown(page, team, `${gifts}?sheet=links:document:${lonely.id}`, page.locator('[data-side-sheet][data-sheet-is="failed"]'))
      await page.unroute('**/connections?*')
      await sheet(page).getByRole('button', { name: en('specs.project.retry') }).click()
      await expect(map(page)).toBeVisible()
      for (const none of [`document:${randomUUID()}`, `criterion:${s.requirements}/9.9`, 'document:gifts'])
        await openShown(page, team, `${gifts}?sheet=links:${encodeURIComponent(none)}`, page.locator('[data-side-sheet][data-sheet-is="missing"]'))
    })
  })

  test('it opens for each kind of page, changes while others link, and is the same after a reload, in a second tab and on a phone', async ({ browser, specsTeam }) => {
    test.setTimeout(420_000)
    const s = await shop(await specsTeam(browser, TEAM), 'ALL')
    const { team } = s
    const client = clientOf(team)
    const feature = await client.call('specs.projectDocs.create', { params: s.at, body: { kind: 'feature', name: 'checkout', title: 'Checkout' } })
    await client.call('specs.features.setForSpec', { params: { orgId: team.orgId, specId: s.target.spec.id }, body: { documentIds: [feature.id] } })
    const meeting = await aFile(s, 'Meeting of 3 March.md', `# Decisions\n\n${SAID}\n`)
    await aSource(s, '1.1', meeting, SAID)
    const item = await anItem(s, 'Accept returns', ['1.1'])
    const testCase = await aTest(s, 'A return on day 14 is accepted', '1.1')
    const { theme } = await client.call('specs.themes.create', { params: s.at, body: { title: 'Returns are hard' } }, { idempotencyKey: randomUUID() })
    await client.call('specs.feedbackLinks.create', { params: { orgId: team.orgId }, body: { fromKind: 'theme', fromId: theme.id, toKind: 'spec', toId: s.target.spec.id } })
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    const project = specsPaths.project(team.orgSlug, 'ALL')
    const spec = `${project}/s/${s.target.spec.slug}`
    const pages = {
      spec: `${spec}/requirements`,
      design: `${spec}/design`,
      feature: `${project}/features/checkout`,
      item: `${project}/items/${item.key}`,
      theme: `${project}/feedback/themes/${theme.key}`,
      test: `${project}/tests/cases/${testCase.key.replace('TC-', '')}`,
      knowledge: `${project}/knowledge/${meeting}`,
    }
    for (const [kind, address] of Object.entries(pages))
      await test.step(`a page of the kind ${kind}: map and list hold the same things`, async () => {
        await openShown(page, team, address, button(page))
        await button(page).click()
        await settled(page)
        const boxes = await map(page).locator('[data-map-box]:not([data-map-group])').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.mapBox!).sort())
        expect(boxes.length).toBeGreaterThan(1)
        expect(await onEachOther(page)).toEqual([])
        await view(page, 'list').click()
        expect(await list(page).locator('[data-list-row]').evaluateAll((rows) => rows.map((one) => (one as HTMLElement).dataset.listRow!).sort())).toEqual(boxes)
      })

    await test.step('somebody else links an item while it is open: it comes by itself', async () => {
      await openShown(page, team, `${pages.spec}?sheet=links-map:document:${s.requirements}`, map(page))
      await settled(page)
      const before = Number(await map(page).getAttribute('data-connections-map'))
      await anItem(s, 'Tell the buyer', ['1.2'])
      await expect(map(page)).toHaveAttribute('data-connections-map', String(before + 1), { timeout: 15_000 })
    })
    await test.step('an open box, after a reload and in a second tab', async () => {
      await box(page, `test:${testCase.id}`).click()
      await expect(detail(page)).toHaveAttribute('data-connections-detail', `test:${testCase.id}`)
      const address = page.url()
      await reloadShown(page, team, detail(page))
      await expect(detail(page)).toHaveAttribute('data-connections-detail', `test:${testCase.id}`)
      const second = await page.context().newPage()
      await openShown(second, team, address, detail(second))
      // nothing was shown before in this tab: the way back leads to the map all the same
      await back(second).click()
      await expect(map(second)).toBeVisible()
      expect(openIn(second)).toMatch(/^links(-map)?:/)
      await second.close()
      await back(page).click()
      await expect(map(page)).toBeVisible()
    })
    await test.step('1280 pixels, and the same window twice as large', async () => {
      for (const [width, height] of [[1280, 800], [640, 400]] as const) {
        await page.setViewportSize({ width, height })
        await expect(map(page)).toBeVisible()
        await expect.poll(() => sideways(page)).toBe(0)
        expect(await onEachOther(page)).toEqual([])
      }
    })
    await test.step('on a phone the list comes first, and everything can be pressed with a thumb', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
      const phone = await context.newPage()
      await signInAs(phone, EDDIE)
      for (const width of [390, 320]) {
        await phone.setViewportSize({ width, height: width === 390 ? 844 : 640 })
        await openShown(phone, team, pages.spec, phone.locator('[data-editor-ready="true"]'))
        // the bar of the page has no room for it there: its menu has
        await phone.locator('[data-page-bar-menu]').tap()
        await phone.locator('[role="menuitem"][data-connections-button]').tap()
        await expect(list(phone)).toBeVisible()
        await expect(map(phone)).toHaveCount(0)
        await expect.poll(() => sideways(phone)).toBe(0)
        const small = await content(phone).locator('button').evaluateAll((all) => all.flatMap((one) => (one.getBoundingClientRect().height < 40 ? [one.textContent] : [])))
        expect(small).toEqual([])
        await expectNoSeriousViolations(phone, { include: '[data-side-sheet]' })
        await list(phone).locator('[data-list-row]').nth(1).tap()
        await expect(detail(phone)).toBeVisible()
        await back(phone).tap()
        await expect(list(phone)).toBeVisible()
      }
      await context.close()
    })
    await test.step('with the switch off there is no button', async () => {
      await setNewScreens(team, false)
      await page.setViewportSize({ width: 1440, height: 900 })
      await openShown(page, team, pages.spec, page.locator('[data-editor-ready="true"]'))
      await expect(button(page)).toHaveCount(0)
      await openShown(page, team, `${pages.spec}?sheet=links:document:${s.requirements}`, page.locator('[data-editor-ready="true"]'))
      await expect(sheet(page)).toHaveCount(0)
    })
  })
})
