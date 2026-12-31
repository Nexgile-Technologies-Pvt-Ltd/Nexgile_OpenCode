/**
 * LNK-4 (#1908): what is connected as a file to give away, from the lower end of the map, on the
 * local stack.
 *
 * - The sentence beside the button is the first one of the file. The file of a criterion holds the words, the source, the item, the test
 *   and what is missing; that of the page a part for each criterion. By pointer, by keyboard, and for somebody who only reads.
 * - The text changes afterwards: a new file names the new version, and the old one is still known by **Check a file**. A file in which one
 *   byte changed is not.
 * - A4 or Letter, kept after a reload and in a second tab.
 * - An answer of three seconds, pressed twice; too many requirements; a part that cannot be read; offline; a restricted source asks first.
 * - 1280 px, twice as large, 390 and 320 px: nothing goes beyond the window, and what has the focus is never under the card.
 * - axe finds nothing serious, light and dark. A work item, and the page of a box, have no button.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { aFile, anItem, aSource, aTest, EDDIE, results, SAID, shop, TEAM, VICTOR, type Shop } from './support/connections-shop.ts'
import { caretAtEndOf, editorContent, seedDocument, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

const TEAM_OF_THREE = [...TEAM, { email: 'admin@acme.test', orgRole: 'admin' as const }]
const e = (key: string, values?: Record<string, string | number>) => en(`specs.connections.evidence.${key}`, values)
const card = (page: Page) => page.locator('[data-connections-evidence]')
const button = (page: Page) => page.locator('[data-evidence-download]')
const said = (page: Page) => page.locator('[data-evidence-said]')
const more = (page: Page) => page.locator('[data-evidence-more]')
const paper = (page: Page, which: 'a4' | 'letter') => page.locator(`[data-evidence-paper="${which}"]`)
const list = (page: Page) => page.locator('[data-connections-list]')
const found = (page: Page) => page.locator('[data-evidence-found]')
const map = (page: Page) => page.locator('[data-connections-map]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const tight = (words: string) => words.replace(/\s+/g, '')

interface File {
  name: string
  bytes: Buffer
  text: string
  size: [number, number]
  headings: string[]
}
/** The file that comes when this is done. */
async function fileOf(page: Page, act: () => Promise<unknown>): Promise<File> {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), act()])
  const bytes = await readFile(await savedAt(download))
  const pdf = await pdfFile(new Uint8Array(bytes))
  return { name: download.suggestedFilename(), bytes, text: tight(pdf.pages.map((one) => one.tree.map((el) => el.text).join('\n')).join('\n')), size: [Math.round(pdf.pages[0]!.width), Math.round(pdf.pages[0]!.height)], headings: pdf.all('H1').map((h) => h.text) }
}
async function check(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.locator('[data-evidence-file]').setInputFiles({ name, mimeType: 'application/pdf', buffer })
}
const address = (s: Shop, of: string) => `${specsPaths.spec(s.team.orgSlug, s.target.project.key, s.target.spec.slug)}?sheet=links:${encodeURIComponent(of)}`

test.describe('everything connected, as evidence', () => {
  test('from the map to a file: of a criterion and of the page, its number, its versions, its paper; by keyboard, light and dark, for a viewer too', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const s = await shop(await specsTeam(browser, TEAM_OF_THREE), 'EVI')
    const { team } = s
    await aSource(s, '1.1', await aFile(s, 'Weekly.md', `# Weekly\n\n${SAID}\n`), SAID)
    const item = await anItem(s, 'Accept returns', ['1.1'])
    const passed = await aTest(s, 'A return on day 14', '1.1')
    await aTest(s, 'A return on day 15', '1.1')
    await results(s, [{ id: passed.id, result: 'pass' }])
    const one = `criterion:${s.requirements}/1.1`
    const { page } = team.people[EDDIE]!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, address(s, one), map(page))

    let first!: File
    await test.step('one press: the file holds what the map shows, and begins with the sentence beside the button', async () => {
      await expect(card(page)).toBeInViewport({ ratio: 1 })
      const sentence = (await card(page).locator('[data-evidence-summary]').textContent())!.replace(e('asked'), '').trim()
      expect(sentence).toBe(`Decided in “Weekly.md”, ${item.key} not done yet, one test passed, one test still to run.`)
      first = await fileOf(page, () => button(page).click())
      expect(first.name).toMatch(/^evi-.*-1\.1-evidence-\d{4}-\d\d-\d\d\.pdf$/)
      await expect(said(page)).toHaveText(e('saved', { name: first.name }))
      await expect(button(page)).toBeFocused()
      for (const words of [sentence, 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the return.', SAID, `${item.key} Accept returns`, `${passed.key} A return on day 14`, 'Never run', `${item.key} is not done yet.`]) expect([words, first.text.includes(tight(words))]).toEqual([words, true])
      expect(first.headings).toEqual([en('specs.connections.evidence.file.inShort'), 'Criterion 1.1', en('specs.connections.evidence.file.about')])
      await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
    })
    await test.step('Letter, by keyboard alone; kept after a reload and in a second tab', async () => {
      await more(page).focus()
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-evidence-menu]')).toBeVisible()
      await expectNoSeriousViolations(page, { include: '[data-evidence-menu]' })
      await expect(paper(page, 'letter')).toHaveAttribute('aria-checked', 'true')
      await paper(page, 'a4').press('Enter')
      await expect(more(page)).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      expect((await fileOf(page, () => page.keyboard.press('Enter'))).size).toEqual([595, 842])
      expect(first.size).toEqual([612, 792])
      await reloadShown(page, team, map(page))
      const second = await page.context().newPage()
      await openShown(second, team, address(s, one), map(second))
      for (const tab of [page, second]) {
        await more(tab).click()
        await expect(paper(tab, 'a4')).toHaveAttribute('aria-checked', 'true')
        await tab.keyboard.press('Escape')
      }
      await second.close()
    })
    await test.step('the text changes: the new file says so, and both are known; one byte more or less is not', async () => {
      await caretAtEndOf(page, 'THE SYSTEM SHALL accept the return.')
      await page.keyboard.type(' It pays the parcel.')
      await untilStored(team, s.requirements, (text) => text.includes('It pays the parcel.'), 'the new words')
      const next = await fileOf(page, () => button(page).click())
      expect([first, next].map((file) => file.text.includes(tight('SHALL accept the return. It pays the parcel.')))).toEqual([false, true])
      const revision = (file: File) => /“,?revision(\d+)|”,revision(\d+)/.exec(file.text)?.slice(1).find(Boolean)
      expect(Number(revision(next))).toBeGreaterThan(Number(revision(first)))

      await more(page).click()
      await page.locator('[data-evidence-check]').click()
      const dialog = page.locator('[data-settings-dialog="evidence-check"]')
      await expect(dialog).toBeVisible()
      for (const [name, file] of [['the first.pdf', first], ['renamed.pdf', next]] as const) {
        await check(page, name, file.bytes)
        await expect(found(page)).toHaveAttribute('data-evidence-found', 'same')
        await expect(found(page)).toContainText(name)
        const number = (await found(page).textContent())!.match(/[0-9A-F]{4}(?: [0-9A-F]{4}){7}/)![0]
        expect(file.text).toContain(tight(number))
      }
      await expectNoSeriousViolations(page, { include: '[data-settings-dialog="evidence-check"]' })
      const changed = Buffer.from(first.bytes)
      const at = changed.indexOf('Evidence')
      changed[at] = 'e'.charCodeAt(0)
      await check(page, 'changed.pdf', changed)
      await expect(found(page)).toHaveAttribute('data-evidence-found', 'other')
      await expect(found(page)).toContainText(e('check.other', { name: 'changed.pdf' }))
      await expectNoSeriousViolations(page, { include: '[data-settings-dialog="evidence-check"]' })
      await check(page, 'empty.pdf', Buffer.alloc(0))
      await expect(found(page)).toContainText('empty.pdf')
      await expect(found(page)).toHaveAttribute('data-evidence-found', 'other')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(more(page)).toBeFocused()
    })
    await test.step('the whole page: a part for each criterion; for somebody who only reads, in the list too', async () => {
      const viewer = team.people[VICTOR]!.page
      await viewer.setViewportSize({ width: 1280, height: 800 })
      await openShown(viewer, team, address(s, one).replace('sheet=links:', 'sheet=links-list:'), list(viewer))
      await viewer.locator('[data-connections-of="page"]').click()
      await expect(viewer.locator(`[data-connections="document:${s.requirements}"]`)).toBeVisible()
      const all = await fileOf(viewer, () => button(viewer).click())
      expect(all.headings.filter((h) => h.startsWith('Criterion'))).toEqual(['Criterion 1.1', 'Criterion 1.2', 'Criterion 1.3'])
      expect(all.text).toContain(tight('No test checks it.'))
      expect(await sideways(viewer)).toBeLessThanOrEqual(0)
    })
    await test.step('dark; the page of a box and a work item have no button', async () => {
      await page.emulateMedia({ colorScheme: 'dark' })
      await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
      await more(page).click()
      await expectNoSeriousViolations(page, { include: '[data-evidence-menu]' })
      await page.keyboard.press('Escape')
      await page.emulateMedia({ colorScheme: 'light' })
      await map(page).locator('[data-map-kind="work_item"]').click()
      await expect(page.locator('[data-connections-detail]')).toBeVisible()
      await expect(card(page)).toHaveCount(0)
      await page.locator('[data-detail-center]').click()
      await expect(page.locator('[data-connections^="work_item:"]')).toBeVisible()
      await expect(map(page).or(list(page)).first()).toBeVisible()
      await expect(card(page)).toHaveCount(0)
    })
  })

  test('it waits, fails and asks: three seconds and two presses, too many, a part that cannot be read, offline, a restricted source; twice as large and on a phone', async ({ browser, specsTeam }) => {
    test.setTimeout(300_000)
    const s = await shop(await specsTeam(browser, TEAM), 'EVW')
    const { team } = s
    const client = clientOf(team)
    await anItem(s, 'Accept returns', ['1.1'])
    const one = `criterion:${s.requirements}/1.1`
    const { page, consoleGuard } = team.people[EDDIE]!
    const problem = () => card(page).getByRole('alert')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, address(s, one), map(page))

    await test.step('three seconds: it says that it works, and pressed again it is asked once', async () => {
      let asked = 0
      await page.route('**/connections/evidence?*', async (route) => {
        asked++
        await new Promise((resolve) => setTimeout(resolve, 3_000))
        await route.continue()
      })
      await fileOf(page, async () => {
        await button(page).dblclick()
        await expect(button(page)).toHaveText(e('making'))
        await expect(button(page)).toHaveAttribute('aria-busy', 'true')
        await button(page).focus()
        await page.keyboard.press('Enter')
      })
      await expect(button(page)).toHaveText(e('download'))
      expect(asked).toBe(1)
      await page.unroute('**/connections/evidence?*')
    })
    await test.step('a part that cannot be read, a page that is being changed, words like a key, no network: one sentence each, and the next try works', async () => {
      consoleGuard.allow(/status of (409|422|429|503)|Failed to load resource|ERR_/)
      const answers: [number, string, object, string][] = [
        [503, 'unavailable', {}, e('errors.unavailable')],
        [409, 'conflict', { reason: 'page_changing' }, e('errors.changing')],
        [422, 'secret_in_export', { path: 'x', line: null }, e('errors.secret')],
      ]
      for (const [status, code, details, words] of answers) {
        await page.route('**/connections/evidence?*', (route) => route.fulfill({ status, json: { error: { code, message: 'words of the server', details, requestId: randomUUID() } } }))
        await button(page).click()
        await expect(problem()).toContainText(words)
        await expect(card(page)).not.toContainText('words of the server')
        await page.unroute('**/connections/evidence?*')
      }
      await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
      await page.route('**/connections/evidence?*', (route) => route.abort('internetdisconnected'))
      await button(page).click()
      await expect(page.locator('.web-request-error')).toContainText(en('specs.project.errors.offline'))
      await page.unroute('**/connections/evidence?*')
      await fileOf(page, () => button(page).click())
      await expect(problem()).toHaveCount(0)
    })
    await test.step('a source that only one person may read: the question first, and no file after No', async () => {
      const contract = await aFile(s, 'Contract.md', 'A buyer has 14 days, says the contract.\n')
      await client.call('specs.demandLists.create', { params: s.at, body: { name: 'Contract', kind: 'contract', fileIds: [contract], people: [] } }, { idempotencyKey: randomUUID() })
      await aSource(s, '1.1', contract, 'A buyer has 14 days, says the contract')
      const viewer = team.people[VICTOR]!.page
      await viewer.setViewportSize({ width: 1440, height: 900 })
      await openShown(viewer, team, address(s, one), map(viewer))
      await expect(card(viewer)).toContainText(en('specs.connections.summary.hidden').slice(1))
      let files = 0
      viewer.on('download', () => files++)
      team.people[VICTOR]!.consoleGuard.allow(/status of 409/)
      await button(viewer).click()
      await viewer.locator('[data-restricted-cancel]').click()
      await expect(button(viewer)).toHaveText(e('download'))
      await expect(card(viewer).getByRole('alert')).toHaveCount(0)
      expect(files).toBe(0)
      const file = await fileOf(viewer, async () => {
        await button(viewer).click()
        await viewer.locator('[data-restricted-send]').click()
      })
      expect(file.text).toContain(tight('a source that the person who made this file may not open'))
      expect([file.text.includes('Contract.md'), file.text.includes(tight('says the contract'))]).toEqual([false, false])
    })
    await test.step('more requirements than one file holds: how many are possible', async () => {
      const large = await client.call('specs.projectDocs.create', { params: s.at, body: { kind: 'feature', name: 'rules', title: 'Rules' } })
      await seedDocument(team, large.id, `# Rules\n\n## Requirements\n\n${Array.from({ length: 31 }, (_, n) => `- REQ-RUL-${String(n + 1).padStart(3, '0')}: The system shall answer rule ${n + 1}.`).join('\n')}\n`)
      await openShown(page, team, `${specsPaths.project(team.orgSlug, s.target.project.key)}/features/rules?sheet=links:document:${large.id}`, card(page))
      await button(page).click()
      await expect(problem()).toContainText(e('errors.tooMany', { number: 31, max: 30 }))
      await expect(editorContent(page)).toBeVisible()
    })

    await test.step('1280 px, twice as large, 390 and 320 px: nothing beyond the window, and what has the focus is not under the card', async () => {
      const covered = (on: Page) =>
        on.evaluate(() => {
          const card = document.querySelector('[data-connections-evidence]')!.getBoundingClientRect()
          return [...document.querySelectorAll<HTMLElement>('[data-map-box], [data-list-row] a, [data-list-row] button, button[data-list-row]')].flatMap((one) => {
            one.focus()
            const at = one.getBoundingClientRect()
            return document.activeElement === one && at.top < card.bottom && at.bottom > card.top + 1 ? [`${one.textContent?.slice(0, 40)} ${Math.round(at.top)}-${Math.round(at.bottom)} under ${Math.round(card.top)}-${Math.round(card.bottom)}`] : []
          })
        })
      for (const [width, height] of [[1280, 720], [720, 450], [390, 844], [320, 640]] as const) {
        await page.setViewportSize({ width, height })
        await openShown(page, team, address(s, one), card(page))
        await expect(card(page)).toBeVisible()
        expect([width, await sideways(page)]).toEqual([width, 0])
        expect([width, await covered(page)]).toEqual([width, []])
        // on a phone the card stands below the list, which can still grow
        await expect(async () => {
          await page.locator('[data-connections-evidence]').scrollIntoViewIfNeeded()
          for (const one of [button(page), more(page)]) await expect(one).toBeInViewport({ ratio: 1, timeout: 1_000 })
        }).toPass({ timeout: 15_000 })
        await fileOf(page, () => button(page).click().then(() => page.locator('[data-restricted-send]').click()))
      }
      await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
    })
  })
})
