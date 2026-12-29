/**
 * WRK-5: ```mermaid blocks in the texts of Specs, on the local stack (a fresh organisation per test):
 *
 * - a flow written in an item with the keyboard, seen, opened large and saved as a picture;
 * - the same block looks the same in a design, an item, a comment on both, feedback and an answer of the agent;
 * - a page without a diagram loads nothing of what draws;
 * - what cannot be drawn shows its text and the reason, also when the code does not arrive, and the page goes on while one is tangled;
 * - the attacks of the design documents run nothing and load nothing;
 * - keyboard, dark theme, narrow windows, a Viewer; and without the new screens the text stands there as before.
 */
import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { ATTACKS } from '../../src/specs/design-docs/__tests__/fixtures/attacks.ts'
import { finishWith, shareConnection } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'

const EDITOR = 'eddie@specs.test'
const VIEWER = 'victor@specs.test'

const FLOW = 'flowchart LR\n  A[Basket] --> B{Signed in?}\n  B -->|yes| C[Pay]\n  B -->|no| D[Sign in]\n  D --> C'
/** A hundred boxes with 400 arrows between them, in no order: 5 KB of text whose layout takes some 20 seconds. */
const TANGLED = (() => {
  let last = 7
  const box = () => `n${(last = (last * 48271) % 2147483647) % 100}`
  return ['flowchart TD', ...Array.from({ length: 400 }, () => `  ${box()} --> ${box()}`)].join('\n')
})()
const chain = (boxes: number) => ['flowchart TD', ...Array.from({ length: boxes - 1 }, (_, i) => `  s${i}[Step ${i}] --> s${i + 1}[Step ${i + 1}]`)].join('\n')
const fence = (text: string) => `\`\`\`mermaid\n${text}\n\`\`\``

const purpose = (page: Page) => page.locator('[data-item-section="purpose"]')
const diagrams = (scope: Page | Locator) => scope.locator('[data-diagram]')
const drawn = (scope: Page | Locator) => scope.locator('[data-diagram="drawn"]')
const picture = (scope: Page | Locator) => scope.locator('[data-diagram-drawing] svg')
const large = (page: Page) => page.locator('[data-mermaid-large]')
const action = (page: Page, name: string) => large(page).locator(`[data-diagram-action="${name}"]`)

async function shop(team: SpecsTeam, key: string) {
  const project = await createProject(team, { name: 'Web shop', key, visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const item = async (title: string, text = '') => {
    const made = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, description: { purpose: text } } })
    return { key: made.key, address: specsPaths.item(team.orgSlug, key, made.key) }
  }
  return { project, item }
}

const noSidewaysScroll = (page: Page) => expect.poll(() => sideways(page)).toEqual([])

async function open(page: Page, item: { key: string; address: string }): Promise<void> {
  await page.goto(item.address)
  await expect(page.locator('[data-work-item]')).toHaveAttribute('data-work-item', item.key)
}

/** Every address that this page, or a worker of it, asks for from now on. */
function asked(page: Page): string[] {
  const addresses: string[] = []
  page.on('request', (request) => addresses.push(request.url()))
  return addresses
}
/** What only drawing needs: the worker and its code, the renderer, the cleaning. */
const forDrawing = (addresses: string[]) => addresses.filter((address) => /mermaid-raw|beautiful|diagram-worker|elk|dagre|sanitize-inline-svg|purify/i.test(address))

test('a flow is written with the keyboard alone, shown, opened large, copied and saved; Undo takes the example back', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { item } = await shop(team, 'DW')
  await setNewScreens(team, true)
  const page = team.people[EDITOR]!.page
  const made = await item('Pay by card')
  await open(page, made)

  await purpose(page).locator('[data-item-say="purpose"]').click()
  const box = purpose(page).locator('textarea')
  const list = page.locator('[data-diagram-examples]')
  await expect(box).toHaveAccessibleDescription(en('specs.designDocs.mermaid.slash'))
  // A / inside a line is a / and opens nothing
  await box.fill('')
  await box.pressSequentially('and/')
  await expect(list).toHaveCount(0)
  await box.press('Enter')
  await box.pressSequentially('/')
  await expect(list.getByRole('option')).toHaveText([/^Flow/, /^Sequence/, /^States/])
  await expect(list.getByRole('option', { selected: true })).toHaveText(/^Flow/)
  await expectNoSeriousViolations(page)
  // Escape closes the list and leaves the edit open; the / stays
  await box.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(box).toHaveValue('and/\n/')
  await box.press('Backspace')
  await box.press('/')
  await box.press('ArrowUp')
  await expect(list.getByRole('option', { selected: true })).toHaveText(/^States/)
  await box.press('ArrowDown')
  await box.press('Enter')
  await expect(box).toHaveValue(`and/\n${fence(FLOW)}\n`)
  await box.press('ControlOrMeta+z')
  await expect(box).toHaveValue('and/\n/')
  await box.press('End')
  await box.pressSequentially('seq')
  await expect(list.getByRole('option')).toHaveText([/^Sequence/])
  await box.press('Tab')
  await expect(box).toHaveValue(/^and\/\n```mermaid\nsequenceDiagram\n/)
  await box.fill('The way through the shop:\n\n')
  await box.press('ControlOrMeta+End')
  await box.press('/')
  await list.locator('[data-diagram-example="flow"]').click()
  await expect(box).toBeFocused()
  await expect(box).toHaveValue(`The way through the shop:\n\n${fence(FLOW)}\n`)
  await purpose(page).getByRole('button', { name: en('specs.workItems.page.save') }).click()

  await expect(picture(drawn(purpose(page)))).toContainText('Signed in?')
  await expect(picture(purpose(page))).toHaveAttribute('aria-hidden', 'true')
  // Its text is there for whoever cannot see it
  await purpose(page).locator('details summary').click()
  await expect(purpose(page).locator('details pre')).toHaveText(FLOW)
  await expectNoSeriousViolations(page)

  // Large, with the keyboard
  await page.evaluate(() => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } })
    ;(window as unknown as { copied: string[] }).copied = copied
  })
  const opens = purpose(page).getByRole('button', { name: en('specs.designDocs.mermaid.openLarge') })
  await opens.focus()
  await page.keyboard.press('Enter')
  await expect(large(page)).toBeVisible()
  const width = () => large(page).locator('svg').evaluate((svg) => svg.getBoundingClientRect().width)
  const before = await width()
  await action(page, 'larger').click()
  expect(await width()).toBeGreaterThan(before * 1.2)
  await page.keyboard.press('0')
  await action(page, 'copy').click()
  await expect(large(page).locator('.spec-diagram-large-said')).toHaveText(en('specs.designDocs.mermaid.copied'))
  expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([FLOW])
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))
  const download = page.waitForEvent('download')
  // Pressed twice, it is saved once
  await action(page, 'save').dblclick()
  const file = await (await download).path()
  await expect(large(page).locator('.spec-diagram-large-said')).toHaveText(en('specs.designDocs.mermaid.saved'))
  expect(downloads).toEqual(['diagram.png'])
  expect([...readFileSync(file).subarray(1, 4)]).toEqual([...Buffer.from('PNG')])
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(large(page)).toHaveCount(0)
  await expect(opens).toBeFocused()

  // The same after a reload and in a second tab
  await page.reload()
  await expect(picture(drawn(purpose(page)))).toBeVisible()
  const second = await page.context().newPage()
  await open(second, made)
  await expect(picture(drawn(purpose(second)))).toBeVisible()
  expect(await picture(purpose(second)).evaluate((svg) => svg.textContent)).toBe(await picture(purpose(page)).evaluate((svg) => svg.textContent))
})

test('the same block looks the same in a design, an item, a comment on each, feedback and an answer', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, item } = await shop(team, 'DS')
  const page = team.people[EDITOR]!.page
  const owner = clientOf(team)
  const orgId = team.orgId
  const design = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'system_design', name: 'way', title: 'The way', scope: 'service' } })
  await seedDocument(team, design.id, `# The way\n\n${fence(FLOW)}\n`)
  const thread = await owner.call('specs.comments.createThread', { params: { orgId, documentId: design.id }, body: { anchor: { type: 'document' }, body: `Is it so?\n\n${fence(FLOW)}` } })
  const made = await item('Pay by card', fence(FLOW))
  await owner.call('specs.workItems.comment', { params: { orgId, key: made.key }, body: { body: `Rather so:\n\n${fence(FLOW)}` } })
  const feedback = await owner.call('specs.feedback.submit', { params: { orgId, projectId: project.id }, body: { title: 'The way to pay', body: `I would like:\n\n${fence(FLOW)}` } }, { idempotencyKey: 'diagram-1' })
  await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
  const me = clientOf(team, team.people[EDITOR]!)
  const { chat } = await me.call('specs.agentChats.create', { params: { orgId, projectId: project.id }, body: {} }, { idempotencyKey: 'diagram-chat' })
  await me.call('specs.agentChats.send', { params: { orgId, chatId: chat.id }, body: { text: 'Draw the way' } }, { idempotencyKey: 'diagram-question' })
  await finishWith(chat.id, `Here it is:\n\n${fence(FLOW)}`, {})
  await setNewScreens(team, true)

  /** The drawing without its size and without the ids, which are its own in every place. */
  const looks = async (scope: Locator) => {
    await expect(scope).toHaveCount(1)
    await expect(scope).toBeVisible({ timeout: 15_000 })
    return scope.evaluate((svg) => {
      const copy = svg.cloneNode(true) as SVGSVGElement
      copy.style.removeProperty('width')
      copy.style.removeProperty('height')
      copy.style.removeProperty('max-width')
      copy.style.removeProperty('max-height')
      return copy.outerHTML.replace(/drawing-\d+/g, 'drawing')
    })
  }
  const all: Record<string, string> = {}
  await page.goto(`${specsPaths.project(team.orgSlug, 'DS')}/design/way`)
  await expect(page.locator('[data-spec-editor-content] [data-mermaid-block]')).toHaveAttribute('data-mermaid-state', 'drawn', { timeout: 30_000 })
  all.design = await looks(page.locator('[data-spec-editor-content] [data-mermaid-preview] svg').first())
  await page.goto(`${specsPaths.project(team.orgSlug, 'DS')}/design/way?thread=${thread.id}`)
  all['comment on the design'] = await looks(picture(page.locator(`[data-comment-thread-view="${thread.id}"]`)))
  await open(page, made)
  all.item = await looks(picture(purpose(page)))
  all['comment on the item'] = await looks(picture(page.locator('[data-item-comment]')))
  await page.goto(`${specsPaths.project(team.orgSlug, 'DS')}/feedback/${feedback.item.key}`)
  all.feedback = await looks(picture(page.locator('main')))
  // The words stay as they were sent, because the quotes count them
  await expect(page.locator('[data-feedback-body]')).toHaveText(`I would like:\n\n${fence(FLOW)}`)
  await expectNoSeriousViolations(page)
  await page.goto(`${specsPaths.project(team.orgSlug, 'DS')}/ask`)
  await page.locator(`[data-agent-chat] [data-chat-item="${chat.id}"]`).click()
  all.answer = await looks(picture(page.locator('[data-chat-message="agent"]').last()))
  for (const [place, how] of Object.entries(all)) expect(how, place).toBe(all.item)
})

test('an item without a diagram loads nothing of what draws; with ten, each is drawn, by one worker; new ones come at once', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { item } = await shop(team, 'DT')
  await setNewScreens(team, true)
  const page = team.people[EDITOR]!.page
  const plain = await item('No diagram', 'Only words, and code:\n\n```ts\nconst mermaid = 1\n```')
  const ten = await item('Ten', Array.from({ length: 10 }, (_, i) => `Part ${i}:\n\n${fence(`flowchart LR\n  A[Way ${i}] --> B[End ${i}]`)}`).join('\n\n'))
  const addresses = asked(page)
  await open(page, plain)
  await expect(purpose(page)).toContainText('const mermaid = 1')
  await holds(() => forDrawing(addresses), [], 2_000, 'what a page without a diagram loads')
  expect(page.workers().filter((worker) => /diagram/.test(worker.url()))).toEqual([])
  await expect(diagrams(page)).toHaveCount(0)

  await open(page, ten)
  await expect(drawn(purpose(page))).toHaveCount(10)
  for (let i = 0; i < 10; i++) await expect(picture(diagrams(purpose(page)).nth(i))).toContainText(`Way ${i}`)
  expect(page.workers().filter((worker) => /diagram/.test(worker.url()))).toHaveLength(1)
  expect(forDrawing(addresses).length).toBeGreaterThan(0)
  // Every id stands once on the page, so that no arrow takes its head from another drawing
  expect(await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[data-diagram-drawing] [id]')].map((element) => element.id)
    return ids.length - new Set(ids).size
  })).toBe(0)

  // What another person writes meanwhile is drawn without a reload
  await clientOf(team).call('specs.workItems.comment', { params: { orgId: team.orgId, key: ten.key }, body: { body: fence('flowchart LR\n  New --> Newer') } })
  await expect(picture(page.locator('[data-item-comment]'))).toContainText('Newer', { timeout: 30_000 })
})

test('what cannot be drawn shows its text and the reason; a tangled one is given up while the page goes on; 300 boxes and a very long name fit', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { item } = await shop(team, 'DX')
  await setNewScreens(team, true)
  const page = team.people[EDITOR]!.page
  const reasons: Array<[string, string, string]> = [
    ['error', 'flowchart XX\n  A --> B', 'Invalid mermaid header'],
    ['notDrawn', 'gantt\n  title Plan\n  Task :a1, 2026-01-01, 3d', en('specs.designDocs.mermaid.otherKind')],
    ['nothing', 'flowchart LR', en('specs.designDocs.mermaid.nothing')],
    ['tooSlow', TANGLED, en('specs.designDocs.mermaid.tooSlow')],
  ]
  const made = await item('Broken ones', [...reasons.map(([, text]) => text), FLOW].map(fence).join('\n\n'))
  await open(page, made)
  await expect(diagrams(purpose(page)).nth(3)).toHaveAttribute('data-diagram', 'drawing')
  await expect(diagrams(purpose(page)).nth(3)).toHaveAttribute('aria-busy', 'true')
  await expect(diagrams(purpose(page)).nth(3)).toContainText(en('specs.designDocs.mermaid.drawing'))
  // Meanwhile a person can write: no key waits longer than a moment
  const comment = page.locator('[data-item-comment-input]')
  await comment.focus()
  const slowest = await comment.evaluate(async () => {
    let longest = 0
    for (let i = 0, last = performance.now(); i < 60; i++) {
      await new Promise(requestAnimationFrame)
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }
    return longest
  })
  expect(slowest).toBeLessThan(500)
  for (const [n, [kind, text, reason]] of reasons.entries()) {
    const it = diagrams(purpose(page)).nth(n)
    await expect(it).toHaveAttribute('data-diagram', kind, { timeout: 30_000 })
    await expect(it.locator('figcaption')).toContainText(reason)
    await expect(it.locator('pre')).toHaveText(text)
  }
  // The one after the tangled one is drawn all the same
  await expect(picture(diagrams(purpose(page)).nth(4))).toContainText('Signed in?')
  await expectNoSeriousViolations(page)

  const wide = await item('Large ones', `${fence(chain(300))}\n\n${fence(`flowchart LR\n  A["${'a very long name '.repeat(20)}"] --> B[${'x'.repeat(400)}]`)}\n\n${fence('flowchart LR\n  A --> B\n  this is no line of a flowchart')}`)
  await open(page, wide)
  await expect(drawn(purpose(page))).toHaveCount(3, { timeout: 30_000 })
  await expect(diagrams(purpose(page)).nth(2).locator('figcaption')).toHaveText(en('specs.designDocs.mermaid.unread', { text: 'this is no line of a flowchart' }))
  await noSidewaysScroll(page)
  await diagrams(purpose(page)).first().locator('[data-diagram-open]').click()
  await expect(large(page).locator('svg')).toContainText('Step 299')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 320, height: 700 })
  await noSidewaysScroll(page)
})

test('when the code that draws comes late a line says so, when it does not come the text stays with Retry', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { item } = await shop(team, 'DM')
  await setNewScreens(team, true)
  const { page, consoleGuard } = team.people[EDITOR]!
  const made = await item('Pay by card', `${fence(FLOW)}\n\nThen:\n\n${fence('flowchart LR\n  Then --> Last')}`)
  consoleGuard.allow(/diagram-worker|Failed to load resource/)
  let isLost = true
  await page.context().route(/diagram-worker/, async (route) => {
    if (isLost) return route.abort()
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  })
  await open(page, made)
  const first = diagrams(purpose(page)).first()
  await expect(page.locator('[data-diagram="missing"]')).toHaveCount(2)
  await expect(first.locator('figcaption')).toContainText(en('specs.designDocs.mermaid.missing'))
  await expect(first.locator('pre')).toHaveText(FLOW)
  await expectNoSeriousViolations(page)
  isLost = false
  const again = first.getByRole('button', { name: en('common.retry') })
  await again.dblclick()
  await expect(first).toHaveAttribute('data-diagram', 'drawing')
  await expect(first.locator('pre')).toHaveText(FLOW)
  await expect(picture(first)).toContainText('Signed in?', { timeout: 15_000 })
  // The second one is below the fold of the long text
  await page.locator('[data-read-on="folded"] [data-read-on-toggle]').click()
  await diagrams(purpose(page)).nth(1).getByRole('button', { name: en('common.retry') }).click()
  await expect(drawn(purpose(page))).toHaveCount(2)
  // Leaving in the middle of it leaves nothing behind
  await page.reload()
  await expect(first).toHaveAttribute('data-diagram', 'drawing')
  await page.goto(`${specsPaths.project(team.orgSlug, 'DM')}/items`)
  await expect(page.locator('[data-work-item-row]')).toHaveCount(1)
})

test('nothing of a diagram runs or loads: the twelve attacks, in the item and large', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { item } = await shop(team, 'DZ')
  await setNewScreens(team, true)
  const page = team.people[EDITOR]!.page
  const dialogs: string[] = []
  page.on('dialog', (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss() })
  const addresses = asked(page)
  const made = await item('Hostile', ATTACKS.map(fence).join('\n\n'))
  await open(page, made)
  await expect(diagrams(purpose(page))).toHaveCount(12)
  await expect(page.locator('[data-diagram="drawing"]')).toHaveCount(0)
  expect(await drawn(purpose(page)).count()).toBeGreaterThanOrEqual(10)
  const bad = (scope: Locator) => scope.evaluateAll((drawings) => drawings.flatMap((drawing) => [drawing, ...drawing.querySelectorAll('*')].flatMap((element) => [
    ...(/^(script|foreignobject|iframe|object|embed|img|image|a|link)$/i.test(element.localName) ? [`<${element.localName}>`] : []),
    ...[...element.attributes].filter(({ name, value }) => /^on/i.test(name) || /(^|:)href$|^src$/i.test(name) || (!name.startsWith('data-') && /evil\.test|javascript:|url\(\s*['"]?[^#'"]/i.test(value))).map(({ name, value }) => `${element.localName}[${name}=${value}]`),
    ...(element.localName === 'style' && /evil|@import/i.test(element.textContent ?? '') ? ['style'] : []),
  ])))
  expect(await bad(picture(purpose(page)))).toEqual([])
  for (const at of [0, 4, 6]) {
    await diagrams(purpose(page)).nth(at).locator('[data-diagram-open]').click()
    expect(await bad(large(page).locator('svg'))).toEqual([])
    // where the text is drawn: "click" looks for it elsewhere in Safari's engine
    const { x, y } = await large(page).locator('svg text').first().evaluate((one) => {
      const { left, top, width, height } = one.getBoundingClientRect()
      return { x: left + width / 2, y: top + height / 2 }
    })
    await page.mouse.click(x, y)
    await page.keyboard.press('Escape')
  }
  expect(await page.evaluate(() => (window as unknown as { ran?: number }).ran)).toBeUndefined()
  expect(dialogs).toEqual([])
  expect(addresses.filter((address) => address.includes('evil'))).toEqual([])
})

test('forty boxes are there in half a second', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { item } = await shop(team, 'DP')
  await setNewScreens(team, true)
  const page = team.people[EDITOR]!.page
  const made = await item('Forty', fence(FLOW))
  await open(page, made)
  await expect(drawn(purpose(page))).toHaveCount(1)
  const times: number[] = []
  for (let run = 0; run < 5; run++) {
    await page.evaluate(() => {
      const at = window as unknown as { shown?: number }
      delete at.shown
      const list = document.querySelector('[data-item-discussion] ol')!
      let began = 0
      new MutationObserver((_, observer) => {
        const last = list.lastElementChild
        if (!last?.querySelector('[data-diagram]')) return
        began ||= performance.now()
        if (last.querySelector('[data-diagram="drawn"]')) {
          at.shown = performance.now() - began
          observer.disconnect()
        }
      }).observe(list, { subtree: true, childList: true, attributes: true })
    })
    await page.locator('[data-item-comment-input]').fill(fence(`${chain(40)}\n  s0 --> s${run + 5}`))
    await page.getByRole('button', { name: en('specs.workItems.page.postComment') }).click()
    await expect(page.locator('[data-item-comment] [data-diagram="drawn"]')).toHaveCount(run + 1)
    times.push(await page.waitForFunction(() => (window as unknown as { shown?: number }).shown).then((value) => value.jsonValue()) as number)
  }
  test.info().annotations.push({ type: 'measured', description: `40 boxes: ${times.map(Math.round).join(', ')} ms` })
  expect(times.sort((a, b) => a - b)[2]).toBeLessThan(500)
})

test('light and dark, wide and narrow, with a finger and for a Viewer; without the new screens the text stands as before', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { item } = await shop(team, 'DL')
  const made = await item('Pay by card', `The way:\n\n${fence(FLOW)}\n\nBroken:\n\n${fence('flowchart XX\n  A --> B')}`)
  const page = team.people[EDITOR]!.page
  // Without the new screens: code, no list, and nothing loaded
  if (HAS_NEW_SCREENS) await setNewScreens(team, false)
  const addresses = asked(page)
  await open(page, made)
  await expect(purpose(page).locator('pre')).toHaveText([FLOW, 'flowchart XX\n  A --> B'])
  await expect(diagrams(page)).toHaveCount(0)
  await purpose(page).getByRole('button', { name: en('specs.workItems.page.editSection', { section: en('specs.workItems.field.purpose') }) }).click()
  await purpose(page).locator('textarea').fill('/')
  await expect(page.locator('[data-diagram-examples]')).toHaveCount(0)
  await expect(purpose(page)).not.toContainText(en('specs.designDocs.mermaid.slash'))
  expect(forDrawing(addresses)).toEqual([])

  await setNewScreens(team, true)
  const viewer = team.people[VIEWER]!.page
  await open(viewer, made)
  const colours = new Set<string>()
  for (const colorScheme of ['light', 'dark'] as const) {
    await viewer.emulateMedia({ colorScheme })
    for (const [width, height] of [[1440, 900], [1280, 800], [640, 400], [390, 780], [320, 640]] as const) {
      await viewer.setViewportSize({ width, height })
      await expect(drawn(purpose(viewer))).toHaveCount(1)
      const inside = await picture(purpose(viewer)).evaluate((svg) => {
        const [mine, around] = [svg.getBoundingClientRect(), svg.closest('figure')!.getBoundingClientRect()]
        return mine.width > 0 && mine.left >= around.left && mine.right <= around.right + 0.5 && mine.height <= 481
      })
      expect(inside, `${colorScheme} ${width}`).toBe(true)
      await noSidewaysScroll(viewer)
      await purpose(viewer).locator('[data-diagram-open]').click()
      await expect(large(viewer)).toBeVisible()
      await noSidewaysScroll(viewer)
      // Every button of the large view is on the screen
      for (const button of await large(viewer).getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 })
      if (width === 1440 || width === 320) await expectNoSeriousViolations(viewer)
      await action(viewer, 'close').click()
      if (width === 1440 || width === 320) await expectNoSeriousViolations(viewer)
    }
    colours.add(await picture(purpose(viewer)).evaluate((svg) => getComputedStyle(svg.querySelector('text')!).fill))
  }
  expect(colours.size, 'the words follow the theme').toBe(2)

  const phone = await browser.newContext({ storageState: await viewer.context().storageState(), viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, baseURL: test.info().project.use.baseURL })
  const touched = await phone.newPage()
  await open(touched, made)
  await purpose(touched).locator('[data-diagram-open]').tap()
  for (const button of await large(touched).getByRole('button').all()) {
    const { width, height } = (await button.boundingBox())!
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(40)
  }
  await action(touched, 'close').tap()
  await expect(large(touched)).toHaveCount(0)
  await phone.close()
})
