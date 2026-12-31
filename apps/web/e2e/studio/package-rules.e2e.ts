/**
 * The rules of a package for the texts of its own runs (SAF-1), on the local stack: a person writes one of every kind with the form of the head, the file
 * says what they chose, the comparison of the two versions says it in words, and without the switch nobody is offered them.
 */
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { ByHand } from './support/by-hand.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, noGaps, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

const HEAD = 'agent-package.yaml'
const RULES = `content_rules:
  data:
    - { kinds: [name, birth_date], places: [from_outside, to_model], then: hide }
    - { kinds: [iban], then: refuse }
  own:
    - { name: Price list, words: [price list 2027], pattern: "K-[0-9]{6}", places: [to_system], then: ask }
  topics:
    - { name: Legal advice, about: Whether somebody has a right or how a lawsuit would end., then: approval }
  harm:
    - { kinds: [hate, threats], level: medium, places: [input], then: refuse }
  orders_wait: true
`
const withRules = (files: TextFile[]): TextFile[] => files.map((file) => (file.path === HEAD ? { ...file, content: `${file.content.trimEnd()}\n${RULES}` } : file))
const bytesOf = (files: readonly TextFile[]): PackageFiles => new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))
const rulesIn = (content: string | undefined): unknown => (lookAt(bytesOf([{ path: HEAD, content: content ?? '' }]), HEAD)?.value as { content_rules?: unknown } | undefined)?.content_rules
const panel = (page: Page) => page.locator('[data-thing="manifest/"]')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
async function open(page: Page, org: StudioOrg, files: TextFile[]) {
  const project = await makeProject(page.request, org, 'Refunds', files)
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  return project
}

test('a person writes a rule of every kind with the form, and the comparison says each of them in words', async ({ page, org }) => {
  test.setTimeout(180_000)
  await setGaps(page.request, org, 'saf', true)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const wanted = withRules(example('refund'))
  const project = await open(page, org, example('refund'))
  const hand = new ByHand(page, bytesOf(wanted))
  await hand.open('manifest')
  await hand.fillThing('manifest', '', { only: ['content_rules'] })
  await isSaved(page)
  await expect.poll(async () => rulesIn((await filesOf(page, org, project)).files.get(HEAD))).toEqual(rulesIn(wanted.find(({ path }) => path === HEAD)!.content))
  await expect(panel(page)).toContainText('Rules for texts')
  await expect(panel(page)).toContainText('Personal data and passwords')
  await shot(page, 'form')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }

  await page.setViewportSize({ width: 1280, height: 900 })
  const { version } = await filesOf(page, org, project)
  await page.goto(`/o/${org.slug}/studio/projects/${project.id}/versions?from=1&to=${version}`)
  const said = page.locator('[data-sentence]')
  await expect(said.filter({ hasText: 'The package has rules of its own for the texts of its runs.' })).toHaveCount(1)
  // and below it what they are, for whoever reviews the version
  for (const word of ['price list 2027', 'Legal advice', 'orders_wait']) await expect(page.getByRole('main')).toContainText(word)
  await shot(page, 'words')
  await expectNoSeriousViolations(page)
})

test('without the switch nobody is offered them, and a package that has them keeps them and shows them', async ({ page, org }) => {
  await noGaps(page.request, org)
  await open(page, org, example('refund'))
  const hand = new ByHand(page, bytesOf(example('refund')))
  await hand.open('manifest')
  await expect(panel(page).locator('[data-field="title"]')).toBeVisible()
  await expect(panel(page)).not.toContainText('Rules for texts')

  const files = withRules(example('refund'))
  const project = await open(page, org, files)
  await hand.open('manifest')
  await expect(panel(page)).toContainText('Rules for texts')
  // another field of the head is changed, and the rules stay as they are
  await panel(page).locator('[data-field="title"] input').fill('Refunds of the shop')
  await panel(page).locator('[data-field="title"] input').press('Tab')
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(HEAD)).toContain('title: Refunds of the shop')
  expect(rulesIn((await filesOf(page, org, project)).files.get(HEAD))).toEqual(rulesIn(files.find(({ path }) => path === HEAD)!.content))
})
