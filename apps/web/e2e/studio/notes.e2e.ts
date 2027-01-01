/**
 * Notes on the picture of a workflow (FLW-8, #2069) on the local stack: a question to a colleague at a step or at a free place, answered,
 * closed, opened again and deleted. What a note never reaches (a release, a model, a customer) is tested in packages/agent-spec and in
 * apps/platform-api.
 */
import type { Browser, Page } from '@playwright/test'
import { parse } from 'yaml'
import type { PackageNote } from '../../../../packages/agent-spec/src/schema/index.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { budgetCounts } from '../support/perf.ts'
import { filesOf } from './support/code.ts'
import { boxOf, card, cards, isSaved, list, newNote, noteFile, notePage, openCount, press, row, step, words, write } from './support/notes.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const REFUND = example('refund')
const note = (id: string, at: object, more: Partial<PackageNote> = {}): PackageNote => ({ id, text: `The text of ${id}`, at: { workflow: 'refund', ...at }, by: 'Adam Admin', on: '2026-12-01', ...more }) as PackageNote
const withNotes = (...notes: PackageNote[]) => [...REFUND, ...notes.map(noteFile)]
async function asPerson(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    await use(page)
  } finally {
    await context.close()
  }
}
const covers = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1 && a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1

test('a question beside a step: written, answered, closed, opened again, deleted and taken back', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', REFUND)
  await page.goto(projectPath(org, project))
  await openCount(page, 0)
  await page.locator('[data-new-note-open]').click()
  await expect(words(newNote(page), 'studio.notes.text')).toBeFocused()
  await step(page, 'invoice').click()
  await expect(newNote(page).locator('[data-note-place]')).toHaveValue('step invoice')
  await shot(page, 'new-note')
  const id = await write(page, '**Which limit** holds here?\n\n- the one of the shop\n- <b>or ours</b>')
  await expect(card(page, id)).toBeFocused()
  await expect(card(page, id)).toContainText('Which limit holds here?')
  await expect(card(page, id)).toContainText('<b>or ours</b>')
  await isSaved(page)
  await openCount(page, 1)
  const [note, at] = [await boxOf(card(page, id)), await boxOf(step(page, 'invoice'))]
  expect(note.x).toBeGreaterThanOrEqual(at.x + at.width)
  expect(Math.abs(note.y - at.y)).toBeLessThan(3)
  await shot(page, 'one-note')
  const { version, files } = await filesOf(page, org, project)
  expect(version).toBe(2)
  expect([...files.keys()].filter((path) => !REFUND.some((file) => file.path === path))).toEqual([`notes/${id}.yaml`])
  expect(parse(files.get(`notes/${id}.yaml`)!)).toMatchObject({ id, at: { workflow: 'refund', step: 'invoice' }, by: 'Olivia Owner' })

  await card(page, id).click()
  await expect(notePage(page, id)).toContainText('Which limit')
  await expect(page).toHaveURL(new RegExp(`note=${id}`))
  await words(notePage(page), 'studio.notes.answerTo').fill('Ours, since *May*.')
  await press(notePage(page), 'studio.notes.answer')
  await expect(notePage(page).locator('[data-note-answer]')).toHaveCount(1)
  await expect(card(page, id).locator('[data-note-answers="1"]')).toBeVisible()
  await shot(page, 'answered')
  await expectNoSeriousViolations(page)
  // the button turns into "Open it again" under the pointer: a double click closes it all the same, and the next one opens it
  await page.locator('[data-note-close]').dblclick()
  await expect(page.locator('[data-note-closed]')).toBeVisible()
  await openCount(page, 0)
  await shot(page, 'closed')
  await page.locator('[data-note-open-again]').dblclick()
  await openCount(page, 1)
  await page.locator('[data-note-delete]').click()
  await expect(cards(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/note=/)
  await isSaved(page)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(card(page, id)).toBeVisible()
  await isSaved(page)
  expect(parse((await filesOf(page, org, project)).files.get(`notes/${id}.yaml`)!).answers).toEqual([{ text: 'Ours, since *May*.', by: 'Olivia Owner', on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) }])
})

test('a note is pulled with the mouse: onto a step, to a free place, and nowhere with Escape', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(note('mine', { step: 'read-letter' })))
  await page.goto(projectPath(org, project))
  const mine = card(page, 'mine')
  const from = await boxOf(mine)
  const hold = async () => {
    const box = await boxOf(mine)
    await page.mouse.move(box.x + 30, box.y + 12)
    await page.mouse.down()
  }
  const target = await boxOf(step(page, 'invoice'))
  // Escape lets it go where it was, and opens nothing
  await hold()
  await page.mouse.move(target.x + 60, target.y + 40, { steps: 6 })
  await expect(page.locator('[data-note-over]')).toBeVisible()
  await shot(page, 'pulled')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('[data-note-over]')).toHaveCount(0)
  await expect.poll(async () => (await boxOf(mine)).y).toBeCloseTo(from.y, 0)
  await expect(notePage(page)).toHaveCount(0)

  await hold()
  await page.mouse.move(target.x + 60, target.y + 40, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await boxOf(mine)).y - target.y)).toBeLessThan(3)
  await expect(notePage(page)).toHaveCount(0)
  await isSaved(page)
  expect(parse((await filesOf(page, org, project)).files.get('notes/mine.yaml')!).at).toEqual({ workflow: 'refund', step: 'invoice' })

  const to = { x: target.x - 330, y: target.y + 90 }
  await hold()
  await page.mouse.move(to.x + 30, to.y + 12, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await boxOf(mine)).x - to.x)).toBeLessThan(3)
  await isSaved(page)
  const { at } = parse((await filesOf(page, org, project)).files.get('notes/mine.yaml')!)
  expect(at).toEqual({ workflow: 'refund', x: expect.any(Number), y: expect.any(Number) })
  // A press that hardly moves is a press
  const box = await boxOf(mine)
  await page.mouse.move(box.x + 30, box.y + 12)
  await page.mouse.down()
  await page.mouse.move(box.x + 32, box.y + 13)
  await page.mouse.up()
  await expect(notePage(page, 'mine')).toBeVisible()
  await page.reload()
  await expect(notePage(page, 'mine')).toBeVisible()
  // The same place after the page was loaded again
  await page.keyboard.press('Escape')
  await expect(notePage(page)).toHaveCount(0)
  await expect.poll(async () => Math.abs((await boxOf(mine)).x - to.x)).toBeLessThan(3)
})

test('everything with the keyboard alone', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(note('first', { step: 'read-letter' }), note('second', { step: 'invoice' })))
  await page.goto(projectPath(org, project))
  await expect(cards(page)).toHaveCount(2)
  const key = (name: string) => page.keyboard.press(name)
  await page.locator('[data-new-note-open]').focus()
  await key('Enter')
  await expect(words(newNote(page), 'studio.notes.text')).toBeFocused()
  await page.keyboard.type('Written without a mouse')
  await key('ControlOrMeta+Enter')
  await expect(newNote(page)).toHaveCount(0)
  await expect(cards(page)).toHaveCount(3)
  const id = (await page.evaluate(() => document.activeElement?.getAttribute('data-note-card')))!
  expect(id).toMatch(/^note-/)
  // One stop for Tab, and the arrows go from note to note
  expect(await cards(page).evaluateAll((all) => all.filter((one) => (one as HTMLElement).tabIndex === 0).length)).toBe(1)
  await key('Home')
  await expect(card(page, 'first')).toBeFocused()
  await key('ArrowDown')
  await expect(card(page, 'second')).toBeFocused()
  await key('End')
  await expect(card(page, id)).toBeFocused()
  const before = await boxOf(card(page, id))
  await key('Alt+ArrowDown')
  await expect.poll(async () => (await boxOf(card(page, id))).y - before.y).toBeCloseTo(16, 0)
  await key('Alt+Shift+ArrowDown')
  await expect.poll(async () => (await boxOf(card(page, id))).y - before.y).toBeCloseTo(80, 0)
  await expect(card(page, id)).toBeFocused()
  expect(page.url()).toContain(project.id)
  await key('Enter')
  await expect(notePage(page, id).getByRole('heading', { level: 3 })).toBeFocused()
  await page.locator('[data-note-place]').focus()
  await page.locator('[data-note-place]').selectOption('step decide')
  await isSaved(page)
  expect(parse((await filesOf(page, org, project)).files.get(`notes/${id}.yaml`)!).at).toEqual({ workflow: 'refund', step: 'decide' })
  await page.locator('[data-note-colour-choice="yellow"]').focus()
  await key('ArrowRight')
  await expect(card(page, id)).toHaveAttribute('data-note-colour', 'green')
  await key('Escape')
  await expect(notePage(page)).toHaveCount(0)
  await expect(card(page, id)).toBeFocused()
  await key('Delete')
  await expect(cards(page)).toHaveCount(2)
  await expect(page.locator('[data-note-card]:focus')).toHaveCount(1)
  // The list of all notes, and back from a note to it
  await page.locator('[data-notes-open]').focus()
  await key('Enter')
  await expect(list(page).getByRole('heading', { level: 3 })).toBeFocused()
  await row(page, 'second').focus()
  await key('Enter')
  await expect(notePage(page, 'second')).toBeVisible()
  await notePage(page).getByRole('button', { name: en('studio.notes.all') }).press('Enter')
  await expect(list(page)).toBeVisible()
  await key('Escape')
  await expect(list(page)).toHaveCount(0)
  await expect(page.locator('[data-notes-open]')).toBeFocused()
})

test('a colleague who is named gets a message whose link opens the note, answers it, and both see the same', async ({ page, org, addMember, browser }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(note('old', { step: 'invoice' })))
  await page.goto(projectPath(org, project))
  await page.locator('[data-new-note-open]').click()
  const field = words(newNote(page), 'studio.notes.text')
  await field.pressSequentially('@Edd')
  await expect(newNote(page).locator('[data-mention-option]')).toHaveText(['Eddie Editor'])
  await shot(page, 'mention')
  await page.keyboard.press('Enter')
  await page.keyboard.type('is this right?')
  await expect(field).toHaveValue(/^@Eddie Editor +is this right\?$/)
  await press(newNote(page), 'studio.notes.write')
  await expect(newNote(page)).toHaveCount(0)
  await isSaved(page)
  await expect(cards(page).filter({ hasText: '@Eddie Editor' })).toHaveCount(1)

  await asPerson(browser, 'editor@acme.test', `/o/${org.slug}/studio`, async (theirs) => {
    await theirs.locator('[data-notification-bell]').click()
    await theirs.locator('[data-notification-item]').filter({ hasText: en('web.notifications.types.studio.note.named.title') }).click()
    await expect(notePage(theirs)).toContainText('is this right?')
    await expect(notePage(theirs).locator('[data-comment-mention]')).toHaveText('@Eddie Editor')
    // Both answer the old note at the same moment, and both answers are kept
    await theirs.goto(projectPath(org, project, { note: 'old' }))
    await page.goto(projectPath(org, project, { note: 'old' }))
    for (const [who, text] of [[theirs, 'From Eddie'], [page, 'From Olivia']] as const) await words(notePage(who), 'studio.notes.answerTo').fill(text)
    await Promise.all([theirs, page].map((who) => press(notePage(who), 'studio.notes.answer')))
    for (const who of [theirs, page]) await isSaved(who)
    await expect.poll(async () => (parse((await filesOf(page, org, project)).files.get('notes/old.yaml')!).answers ?? []).map(({ text }: { text: string }) => text).sort(), { timeout: 20_000 }).toEqual(['From Eddie', 'From Olivia'])
    for (const who of [theirs, page]) {
      await who.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(notePage(who).locator('[data-note-answer]')).toHaveCount(2, { timeout: 20_000 })
    }
    // Somebody deletes the note that the other one reads
    await page.locator('[data-note-delete]').click()
    await isSaved(page)
    await theirs.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(theirs.locator('[data-note-not-there]')).toBeVisible({ timeout: 20_000 })
  })
})

test('200 notes on one picture, 100 closed ones, one whose step is gone and one whose workflow is gone: quick, found, and no step is covered @speed', async ({ page, org }) => {
  const STEPS = ['read-letter', 'invoice', 'decide', 'allowed', 'book']
  const notes = [
    ...Array.from({ length: 198 }, (_, n) => note(`open-${n}`, n % 4 === 0 ? { x: (n * 97) % 1100, y: (n * 61) % 1500 } : { step: STEPS[n % 5] }, { text: n === 77 ? 'Where is the needle?' : `Question ${n} about this step. `.repeat(1 + (n % 5)) })),
    note('step-gone', { step: 'was-here-once' }), note('flow-gone', { workflow: 'was-here-too', step: 'a' }),
    ...Array.from({ length: 100 }, (_, n) => note(`closed-${n}`, { step: 'invoice' }, { closed: { by: 'Olivia Owner', on: '2026-12-20' } })),
  ]
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(...notes))
  await page.goto(projectPath(org, project))
  await expect(cards(page)).toHaveCount(199)
  await openCount(page, 200)
  const boxes = (selector: string) => page.locator(selector).evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }))
  const [ofNotes, ofSteps] = [await boxes('[data-note-card]'), await boxes('[data-step]')]
  expect(ofNotes.flatMap((a, n) => [...ofSteps, ...ofNotes.slice(n + 1)].filter((b) => covers(a, b)))).toEqual([])
  await expect(card(page, 'step-gone')).toHaveAttribute('data-note-gone', 'true')
  await shot(page, 'many')
  // The project page takes its time without a note too, and a slow computer more of it: what the notes add to it is judged.
  const middleOf = async (path: string, isThere: () => Promise<void>) => {
    const times: number[] = []
    for (let n = 0; n < 5; n++) {
      await page.goto(path)
      await page.reload()
      await isThere()
      times.push(await page.evaluate(() => performance.now()))
    }
    return times.sort((a, b) => a - b)[2]!
  }
  const plain = await makeProject(page.request, org, 'Refund without notes', REFUND)
  const without = await middleOf(projectPath(org, plain), () => expect(page.locator('[data-step]').first()).toBeVisible())
  const withThem = await middleOf(projectPath(org, project), () => expect(cards(page)).toHaveCount(199))
  console.log(`[notes] the page is there after ${Math.round(without)} ms, and with 200 notes after ${Math.round(withThem)} ms`)
  if (await budgetCounts(page)) expect(withThem - without).toBeLessThan(1_000)

  await page.locator('[data-notes-open]').click()
  await expect(page.locator('[data-note-row]:visible')).toHaveCount(200)
  await page.locator('[data-find-note]').fill('NEEDLE')
  await expect(page.locator('[data-notes-found="1"]')).toBeVisible()
  await expect(page.locator('[data-note-row]:visible')).toHaveCount(1)
  await shot(page, 'found')
  await page.locator('[data-find-note]').fill('closed-7')
  await expect(page.locator('[data-note-row-closed]:visible')).toHaveCount(11)
  await page.locator('[data-find-note]').fill('')
  await row(page, 'flow-gone').click()
  await expect(notePage(page, 'flow-gone').locator('[data-note-place]')).toHaveValue('gone')
  await page.locator('[data-note-place]').selectOption('step book')
  await isSaved(page)
  await expect(card(page, 'flow-gone')).toBeVisible()
  await openCount(page, 200)
})

test('a step is deleted, and its note stays and says so', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(note('about', { step: 'invoice' })))
  await page.goto(projectPath(org, project, { step: 'invoice' }))
  await step(page, 'invoice').focus()
  await page.keyboard.press('Delete')
  // Another step reads what it found
  await page.getByRole('button', { name: en('studio.edit.remove.anyway') }).click()
  await expect(step(page, 'invoice')).toHaveCount(0)
  await isSaved(page)
  await expect(card(page, 'about')).toHaveAttribute('data-note-gone', 'true')
  await card(page, 'about').click()
  await expect(notePage(page).locator('[data-note-place]')).toHaveValue('gone')
  await expect(notePage(page)).toContainText('invoice')
  await shot(page, 'step-gone')
  await page.locator('[data-note-place]').selectOption('free')
  await expect(card(page, 'about')).not.toHaveAttribute('data-note-gone', 'true')
  await isSaved(page)
})

const LONG = `${'Nordstern Handelsgesellschaft für Größen und Maße '.repeat(3)}🧾`
const ODD = [
  note('long', { step: 'read-letter' }, { text: `${'Wort'.repeat(300)}\n\n<img src=x onerror=alert(1)> [link](javascript:alert(1))`, by: LONG }),
  note('right', { step: 'invoice' }, { text: 'هل هذا المبلغ صحيح؟ 🧾', by: 'ليلى الحداد', colour: 'blue', answers: Array.from({ length: 12 }, (_, n) => ({ text: `نعم ${n}`, by: 'ليلى الحداد', on: '2026-12-02' })) }),
  note('red', { step: 'decide' }, { colour: 'red' }), note('green', { step: 'allowed' }, { colour: 'green' }), note('grey', { x: 20, y: 700 }, { colour: 'grey', closed: { by: LONG, on: '2026-12-03' } }),
]

test('long, Arabic and HTML texts, in the light and in the dark, on a phone and at 200 %', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(...ODD))
  for (const [width, height, name] of [[1440, 900, 'wide'], [640, 360, 'zoomed'], [390, 844, 'phone'], [320, 640, 'small-phone']] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(projectPath(org, project, { note: 'long' }))
    await expect(notePage(page, 'long')).toContainText('<img src=x onerror=alert(1)>')
    await expect(notePage(page).locator('a[href^="javascript"], img')).toHaveCount(0)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await expectNoSidewaysScroll(page, `a note at ${width} px`)
      await shot(page, `${name}-${colorScheme}`)
    }
    await page.locator('[data-notes-open]').click()
    await expect(row(page, 'right')).toBeVisible()
    await expectNoSeriousViolations(page)
    await expectNoSidewaysScroll(page, `all notes at ${width} px`)
    await shot(page, `${name}-list`)
    if (width >= 400) continue
    // The whole normal way with a thumb: every button is at least 24 px, and those of the page 28
    await row(page, 'right').click()
    await words(notePage(page), 'studio.notes.answerTo').fill('With a thumb')
    await press(notePage(page), 'studio.notes.answer')
    await expect(notePage(page).locator('[data-note-answer]').last()).toContainText('With a thumb')
    await isSaved(page)
    const small = await notePage(page).locator('button, select, label:has(input)').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).filter(({ height: tall }) => tall < 24).length)
    expect(small).toBe(0)
  }
})

test('a link to a note that is gone, and to one whose file has a mistake in it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(note('one', { step: 'invoice' }), { ...note('odd', { step: 'invoice' }), by: 'N'.repeat(201) }))
  await page.goto(projectPath(org, project, { note: 'never-there' }))
  await expect(page.locator('[data-note-not-there="gone"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.goto(projectPath(org, project, { note: 'odd' }))
  await expect(page.locator('[data-note-not-there="broken"]')).toContainText('notes/odd.yaml')
  await expect(page.locator('[data-package-findings]')).toBeVisible()
  await expect(cards(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/note=/)
})

test('a viewer reads the notes and changes none, and with the switch off nobody sees any', async ({ page, org, addMember, browser }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const files = withNotes(note('one', { step: 'invoice' }), note('two', { x: 10, y: 400 }))
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('[data-project-notes="2"]')).toBeVisible()
  await asPerson(browser, 'viewer@acme.test', projectPath(org, project), async (theirs) => {
    await expect(cards(theirs)).toHaveCount(2)
    await expect(theirs.locator('[data-new-note-open], [data-take-in-open]')).toHaveCount(0)
    await expect(theirs.locator('[data-save-as-file-open]')).toBeVisible()
    await card(theirs, 'one').click()
    await expect(notePage(theirs, 'one')).toContainText('The text of one')
    await expect(notePage(theirs).locator('textarea, select, input, [data-note-close], [data-note-delete], [data-note-rewrite]')).toHaveCount(0)
    await expectNoSeriousViolations(theirs)
    await shot(theirs, 'viewer')
    await theirs.keyboard.press('Escape')
    await expect(card(theirs, 'one')).toBeFocused()
    await theirs.keyboard.press('Delete')
    await theirs.keyboard.press('Alt+ArrowDown')
    await expect(cards(theirs)).toHaveCount(2)
  })
  expect((await filesOf(page, org, project)).version).toBe(1)

  await setGaps(page.request, org, 'flw', false)
  await page.goto(projectPath(org, project, { note: 'one' }))
  await expect(step(page, 'invoice')).toBeVisible()
  await expect(page.locator('[data-note-card], [data-notes-open], [data-canvas-bar], [data-note-page]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.getByText('Refund a customer').first()).toBeVisible()
  await expect(page.locator('[data-project-notes]')).toHaveCount(0)
})

test('while a change is saved, nothing of the picture moves, also with all that the bar above it can have', async ({ page, org }) => {
  await setGaps(page.request, org, 'opn', true)
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(note('first', { step: 'read-letter' }), note('second', { step: 'invoice' })))
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(projectPath(org, project))
  await expect(cards(page)).toHaveCount(2)
  await page.route((url) => url.pathname.endsWith(`/projects/${project.id}/versions`), async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 1_000))
    await route.continue()
  })
  // each frame: where the note is that nobody touches, and what the bar says
  await card(page, 'first').evaluate((first) => {
    const seen = ((window as unknown as { seen: Array<[string, number]> }).seen = [])
    const look = () => {
      seen.push([document.querySelector('[data-save-state]')!.getAttribute('data-save-state')!, Math.round(first.getBoundingClientRect().y)] as never)
      requestAnimationFrame(look)
    }
    look()
  })
  await card(page, 'second').focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.locator('[data-save-state="saving"]')).toBeVisible({ timeout: 20_000 })
  await isSaved(page)
  const seen = await page.evaluate(() => (window as unknown as { seen: Array<[string, number]> }).seen)
  expect([...new Set(seen.map(([state]) => state))]).toEqual(expect.arrayContaining(['saved', 'saving']))
  expect([...new Set(seen.map(([, y]) => y))]).toHaveLength(1)
})

test('what was typed is still there after the page was closed, loaded again, and when nothing can be saved for a moment', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  const project = await makeProject(page.request, org, 'Refund a customer', withNotes(note('one', { step: 'invoice' })))
  await page.goto(projectPath(org, project))
  await page.locator('[data-new-note-open]').click()
  await words(newNote(page), 'studio.notes.text').fill('Half a thought')
  await page.keyboard.press('Escape')
  await expect(newNote(page)).toHaveCount(0)
  await expect(cards(page)).toHaveCount(1)
  await page.reload()
  await page.locator('[data-new-note-open]').click()
  await expect(words(newNote(page), 'studio.notes.text')).toHaveValue('Half a thought')
  let isDown = true
  await page.route((url) => url.pathname.endsWith(`/projects/${project.id}/versions`), (route) => (isDown && route.request().method() === 'POST' ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"no","requestId":"r-1"}}' }) : route.fallback()))
  await press(newNote(page), 'studio.notes.write')
  await expect(cards(page)).toHaveCount(2)
  await expect(page.locator('[data-save-state]')).not.toHaveAttribute('data-save-state', /^(saved|saving)$/)
  await shot(page, 'not-saved')
  isDown = false
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved', { timeout: 45_000 })
  expect([...(await filesOf(page, org, project)).files.keys()].filter((path) => path.startsWith('notes/'))).toHaveLength(2)
  // Pressed twice: one note
  await page.locator('[data-new-note-open]').click()
  await words(newNote(page), 'studio.notes.text').fill('Once')
  await newNote(page).getByRole('button', { name: en('studio.notes.write') }).dblclick()
  await expect(cards(page).filter({ hasText: 'Once' })).toHaveCount(1)
  await isSaved(page)
})
