/**
 * PGE-5 (#1879): a feature, a design, a product page and a skill have the page of a spec.
 *
 * - The bar, the tree, the four tabs, the line above the text and the first heading stand at the same place for every kind, and the first
 *   line of the text under 160 pixels. One of each is opened after the other with the tree; Back and Forward lead through them.
 * - What there is to know of a page is one line under its name, which a press opens: the three releases of a feature, who looks after it and
 *   its code; when the agent reads a product page; what a skill is for, however long that is.
 * - A design with 60 places in the code: the section "Code" beside the text shows those that are gone first, and all on a press. A check
 *   that runs or that failed is a line there.
 * - Front matter is no part of the text: it stands beside it, as it was written.
 * - Rename, delete, move and publish are in the menu. A Viewer finds none of them, and reads the same facts.
 * - A feature without a word has the same page. Answers of three seconds: the line waits in its place, and nothing moves when they come.
 * - A phone: nothing is wider than 320 pixels, and what is pressed is 44 pixels high.
 * - axe finds nothing serious, light and dark.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openFacts } from './support/facts.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { caretAtEndOf, editorContent, seedDocuments, untilStored } from './support/spec-editor.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const KEY = 'ONE'
const DESK = { width: 1440, height: 900 }

const FEATURE = '# Saved basket\n\nThe shop keeps the basket of a customer for ninety days.\n\n## Who uses it\n\nEverybody who signs in.\n'
const DESIGN = `# Checkout service\n\nTakes a basket and makes an order of it.\n\n## Where it is\n\n${Array.from({ length: 60 }, (_, i) => `- [Part ${i + 1}](../../src/checkout/part-${i + 1}.ts#L${i + 1})`).join('\n')}\n\nIt is drawn [in our wiki](https://wiki.example.test/checkout).\n`
const PRODUCT = '---\ninclusion: fileMatch\nfileMatchPattern: ["src/**/*.ts"]\n---\n\n# Who buys here\n\nPeople who want one thing and know which.\n\n## What they say\n\nThey have no time.\n'
const DESCRIPTION = `Use when a page of the shop is tested in a browser. ${'It says how we click through it, and what we look at. '.repeat(15)}`.trim()
const SKILL = `---\nname: browser-tests\ndescription: ${JSON.stringify(DESCRIPTION)}\ncategory: tests\n---\n\n# Browser tests\n\nOpen the shop as a new customer.\n\n## Before you begin\n\nEmpty the basket.\n`

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const bar = (page: Page) => page.locator('.frame-page-bar')
const facts = (page: Page) => page.locator('[data-facts-line]')
const fact = (page: Page, id: string) => page.locator(`[data-fact="${id}"]`)
const details = (page: Page, id: string) => page.locator(`[data-fact-details="${id}"]`)
const placeLine = (page: Page) => page.locator('[data-place-line]')
const entry = (page: Page, marker: string) => page.locator('[data-page-bar-entries]').locator(marker)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const inTree = (page: Page, name: string) => page.locator('.document-tree a').filter({ hasText: name })
const row = (page: Page, name: string) => page.getByRole('treeitem', { name, exact: true })
const codeRows = (page: Page) => page.locator('[data-side-section="design-docs.links"] [data-link-row]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const openMenu = (page: Page) => page.locator('[data-page-bar-menu]').click()

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Storefront checkout', key: KEY })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const make = (body: Parameters<typeof client.call<'specs.projectDocs.create'>>[1]['body']) => client.call('specs.projectDocs.create', { params, body })
  const [feature, empty, design, product, skill] = [
    await make({ kind: 'feature', name: 'saved-basket', title: 'Saved basket' }),
    await make({ kind: 'feature', name: 'gift-cards', title: 'Gift cards' }),
    await make({ kind: 'system_design', name: 'checkout-service', title: 'Checkout service', scope: 'service' }),
    await make({ kind: 'product', name: 'who-buys-here', title: 'Who buys here' }),
    await make({ kind: 'skill', name: 'browser-tests', title: 'Browser tests' }),
  ]
  const spec = await createSpec(team, project.id, { name: 'Basket on every device', type: 'feature' })
  const requirements = spec.documents.find(({ kind }) => kind === 'requirements')!
  await seedDocuments(team, [{ document: feature.id, markdown: FEATURE }, { document: design.id, markdown: DESIGN }, { document: product.id, markdown: PRODUCT }, { document: skill.id, markdown: SKILL }, { document: requirements.id, markdown: '# Requirements Document\n\n## Introduction\n\nCustomers find their basket again.\n' }], { links: true })
  const at = specsPaths.project(team.orgSlug, KEY)
  return {
    client, params, project, spec, documents: { feature, empty, design, product, skill },
    paths: { spec: specsPaths.spec(team.orgSlug, KEY, spec.slug, 'requirements'), feature: `${at}/features/saved-basket`, empty: `${at}/features/gift-cards`, design: `${at}/design/checkout-service`, product: `${at}/product/who-buys-here`, skill: `${at}/skills/browser-tests` },
  }
}

/** Where the parts of the page stand, and the first line of its text. */
const placesOf = (page: Page) => page.evaluate(() => {
  const at = (selector: string) => {
    const box = [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()).find(({ height }) => height > 0)
    return box ? [box.left, box.top].map((value) => Math.round(value * 10) / 10) : null
  }
  const size = (selector: string) => {
    const box = document.querySelector(selector)?.getBoundingClientRect()
    return box ? [box.width, box.height].map(Math.round) : null
  }
  return { bar: at('.frame-page-bar'), barSize: size('.frame-page-bar'), tree: at('.frame-tree'), tabs: at('.frame-tabs'), tabsSize: size('.frame-tabs'), line: at('.frame-phases'), lineSize: size('.frame-phases'), heading: at('.document-name:not(.sr-only), .spec-editor-content > h1:first-of-type') }
})

test('every kind of document has the bar, the tree, the four tabs and its first heading at the same place', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { paths } = await shop(team)
  const hasDepth = await isInDepth(team)
  const landmarks = () => page.locator('main, nav, aside, [role="tablist"], [role="tree"], [role="region"]').filter({ visible: true }).evaluateAll((all) => [...new Set(all.map((one) => one.getAttribute('role') ?? one.tagName.toLowerCase()))].toSorted())
  for (const width of [1920, 1440, 1280]) {
    await page.setViewportSize({ ...DESK, width })
    const seen: Record<string, unknown> = {}
    const roles: Record<string, string[]> = {}
    for (const kind of ['spec', 'feature', 'empty', 'design', 'product', 'skill'] as const) {
      await openShown(page, team, paths[kind], ready(page))
      await expect(page.locator('[data-facts-line="reading"]')).toHaveCount(0)
      const places = await placesOf(page)
      expect(places.heading, `the heading of the ${kind} at ${width}`).not.toBeNull()
      expect(places.heading![1], `the first line of the ${kind} at ${width}`).toBeLessThan(160)
      // what has requirements also has the tab Depth, where Specs is in full depth
      await expect(page.locator('[data-frame-tab]')).toHaveCount(hasDepth && !['design', 'product', 'skill'].includes(kind) ? 5 : 4)
      // the list of pages is one of the landmarks and comes after the text on a slow machine. At 1280 it is folded away
      if (width > 1280) await expect(page.getByRole('tree').filter({ visible: true })).not.toHaveCount(0)
      seen[kind] = places
      roles[kind] = await landmarks()
    }
    for (const kind of ['feature', 'empty', 'design', 'product', 'skill']) {
      expect(seen[kind], `${kind} beside a spec at ${width}`).toEqual(seen.spec)
      expect(roles[kind], `the landmarks of ${kind} at ${width}`).toEqual(roles.spec)
    }
  }
})

test('the text comes where its placeholder stood: on a wide screen nothing slides to its place', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, TEAM)
  const { paths } = await shop(team)
  await page.setViewportSize({ ...DESK, width: 1920 })
  // in each frame from the first one on: where the column of the text begins, and whether the placeholder is in it
  await page.addInitScript(() => {
    const seen = ((window as Window & { columnSeen?: { left: number; waits: boolean }[] }).columnSeen = [] as { left: number; waits: boolean }[])
    const look = () => {
      const column = document.querySelector('.frame-column')
      if (column) seen.push({ left: Math.round(column.getBoundingClientRect().left), waits: column.querySelector(':scope > [data-specs-skeleton]') !== null })
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
  await page.route('**/api/v1/**', async (route) => {
    // a spec is asked for ahead of its page; where the answer is faster than the page's own code, nothing waits and there is no placeholder
    if (route.request().url().includes('/specs/by-slug/')) await page.locator('.frame-column').first().waitFor({ state: 'attached', timeout: 15_000 }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 150))
    await route.fallback()
  })
  for (const kind of ['spec', 'feature', 'empty', 'design', 'product', 'skill'] as const) {
    await openShown(page, team, paths[kind], ready(page))
    const seen = await page.evaluate(async () => {
      // longer than the text takes to give way to a comment
      await new Promise((resolve) => setTimeout(resolve, 250))
      return (window as Window & { columnSeen?: { left: number; waits: boolean }[] }).columnSeen!
    })
    expect(seen.some(({ waits }) => waits), `the placeholder of the ${kind} was there`).toBe(true)
    expect([...new Set(seen.map(({ left }) => left))], `where the column of the ${kind} begins`).toHaveLength(1)
  }
})

test('one of each is opened with the tree, Back and Forward lead through them, and a second tab shows the same', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { paths } = await shop(team)
  await page.setViewportSize(DESK)
  await openShown(page, team, paths.feature, ready(page))
  await expect(bar(page).locator('[data-bar-part="title"]')).toHaveText('Saved basket')
  await expect(placeLine(page).getByRole('link')).toHaveText(en('specs.project.tabs.features'))
  await page.locator('[data-tree-filter-button]').click()
  const open = async (name: string, path: string) => {
    await page.locator('[data-tree-search]').fill(name)
    await inTree(page, name).first().click()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(bar(page).locator('[data-bar-part="title"]')).toHaveText(name)
    await expect(ready(page)).toBeVisible()
  }
  await open('Who buys here', paths.product)
  await open('Checkout service', paths.design)
  await expect(placeLine(page)).toContainText(en('specs.tree.designs'))
  await expect(placeLine(page)).toContainText(en('specs.designDocs.scope.service'))
  await page.goBack()
  await expect(bar(page).locator('[data-bar-part="title"]')).toHaveText('Who buys here')
  await page.goForward()
  await expect(bar(page).locator('[data-bar-part="title"]')).toHaveText('Checkout service')

  // beside a skill stand the skills
  await openShown(page, team, paths.skill, ready(page))
  await expect(row(page, 'Browser tests')).toHaveAttribute('aria-current', 'page')
  await expect(inTree(page, 'Saved basket')).toHaveCount(0)
  await placeLine(page).getByRole('link').click()
  await expect(page).toHaveURL(/\/skills$/)

  // the same address in another tab, and after a reload in the middle
  const other = await page.context().newPage()
  await other.setViewportSize(DESK)
  await openShown(other, team, paths.design, ready(other))
  await showTab(other, 'connections')
  await reloadShown(other, team, ready(other))
  await openShown(page, team, paths.design, ready(page))
  for (const one of [page, other]) {
    await expect(one.locator('[data-frame-tab="connections"]')).toHaveAttribute('aria-selected', 'true')
    await expect(fact(one, 'code')).toHaveText(en('specs.frame.facts.code_other', { formatted: '60' }))
  }
  await other.close()
})

test('the facts of a feature are one line, and a press opens them: three releases, who looks after it, what is not decided', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { client, params, documents, paths, spec } = await shop(team)
  await client.call('specs.features.setForSpec', { params: { orgId: team.orgId, specId: spec.id }, body: { documentIds: [documents.feature.id] } })
  await client.call('specs.releases.create', { params, body: { name: 'Autumn', kind: 'release', freeze: true } }, { idempotencyKey: crypto.randomUUID() })
  for (const name of ['Winter', 'Spring']) await client.call('specs.releases.create', { params, body: { name, kind: 'release', date: '2027-03-01', scope: { type: 'features', featureIds: [documents.feature.id] } } }, { idempotencyKey: crypto.randomUUID() })
  await client.call('specs.places.add', { params, body: { names: ['Austria', 'Belgium'], word: 'countries' } })
  await page.setViewportSize(DESK)
  await openShown(page, team, paths.feature, ready(page))
  // in full depth the page begins with its text, and the same facts stand open beside it (EAS-1)
  const isBeside = await isInDepth(team)

  if (isBeside) await openFacts(page)
  else {
    await expect(facts(page)).toHaveAttribute('data-facts-line', 'closed')
    await expect(fact(page, 'releases')).toHaveText(en('specs.frame.facts.release.inMore_other', { name: 'Autumn', formatted: '2' }))
    await expect(fact(page, 'specs')).toHaveText(en('specs.frame.facts.specs_one', { formatted: '1' }))
    await expect(fact(page, 'person')).toHaveText(en('specs.frame.facts.person.you'))
    await expect(facts(page).locator('button')).toHaveCount(1)
  }
  // nothing of it is written into the text
  await expect(editorContent(page).locator('input, select, textarea')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  if (isBeside) await expect(facts(page)).toHaveCount(0)
  else {
    await facts(page).locator('[data-facts-open]').press('Enter')
    await expect(facts(page)).toHaveAttribute('data-facts-line', 'open')
  }
  await expect(details(page, 'releases').locator('[data-fact-release]')).toHaveCount(3)
  expect(await details(page, 'releases').locator('[data-fact-release]').evaluateAll((all) => all.map((one) => one.getAttribute('data-fact-release')))).toEqual(['planned', 'planned', 'frozen'])
  await expect(details(page, 'specs').getByRole('link')).toHaveText('Basket on every device')
  await expectNoSeriousViolations(page)
  // the Owner chooses who looks after it, where the fact stands
  await details(page, 'person').locator('[data-looks-after-change]').click()
  await expect(details(page, 'person').locator('[data-looks-after-form]')).toBeVisible()
  await details(page, 'person').locator('[data-looks-after-form]').getByRole('button', { name: en('specs.project.cancel') }).click()
  await expect(details(page, 'person').locator('[data-looks-after-form]')).toHaveCount(0)
  if (!isBeside) {
    await facts(page).locator('[data-facts-open]').press('Enter')
    await expect(page.locator('[data-facts]')).toHaveCount(0)
    await expect(facts(page).locator('[data-facts-open]')).toBeFocused()
  }

  // a Viewer reads the same with the name of the person, and is not asked to choose another
  const { page: viewer } = team.people[VICTOR]!
  await viewer.setViewportSize(DESK)
  await openShown(viewer, team, paths.feature, ready(viewer))
  if (!isBeside) {
    await expect(fact(viewer, 'releases')).toBeVisible()
    await expect(fact(viewer, 'person')).toHaveText(en('specs.frame.facts.person.other', { name: 'Olivia Owner' }))
  }
  await openFacts(viewer)
  await expect(details(viewer, 'releases')).toBeVisible()
  await expect(details(viewer, 'person')).toContainText('Olivia Owner')
  await expect(details(viewer, 'person').locator('button')).toHaveCount(0)
})

test('a design with 60 places in the code: what is gone stands first, and a check that runs or failed is a line under "Code"', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { paths, documents } = await shop(team)
  await page.setViewportSize(DESK)
  // what a check of the repository found, which this project does not have
  let check: Record<string, unknown> = {}
  const asked = new Set<string | undefined>()
  await page.route(`**/documents/${documents.design.id}/links/check`, async (route) => {
    asked.add(route.request().headers()['idempotency-key'])
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.fulfill({ status: 503, json: { error: { code: 'temporarily_unavailable', message: 'later' } } })
  })
  await page.route(`**/documents/${documents.design.id}/links`, async (route) => {
    const response = await route.fetch()
    const list = await response.json()
    const commit = 'a'.repeat(40)
    for (const [i, link] of list.items.entries()) if (link.kind === 'code') Object.assign(link, { status: i === 40 || i === 50 ? 'missing' : 'ok', checkedCommitSha: commit, checkedAt: new Date().toISOString() })
    await route.fulfill({ response, json: { ...list, repositoryId: documents.design.id, check: { ...list.check, repositoryId: documents.design.id, checkedAt: '2026-12-01T08:00:00.000Z', commitSha: commit, attemptedAt: '2026-12-01T08:00:00.000Z', ...check } } })
  })
  await openShown(page, team, paths.design, ready(page))
  await expect(fact(page, 'code')).toHaveText(en('specs.frame.facts.codeMissing_other', { formatted: '60', missing: '2' }))
  await facts(page).locator('[data-facts-open]').click()
  await expect(details(page, 'code').locator('li')).toHaveCount(5)
  await expect(details(page, 'code').locator('li').first()).toHaveText('src/checkout/part-41.ts:41')
  await details(page, 'code').locator('[data-fact-all]').click()

  const section = page.locator('[data-side-section="design-docs.links"]')
  await expect(section.getByRole('heading', { level: 2 })).toContainText(en('specs.frame.code'))
  await expect(codeRows(page).nth(1)).toHaveAttribute('data-link-row', 'missing')
  expect(await codeRows(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-link-row')).slice(0, 3))).toEqual(['missing', 'missing', 'ok'])
  // ten, and the address of the wiki below them
  await expect(codeRows(page)).toHaveCount(11)
  const all = section.locator('[data-links-all]')
  await expect(all).toHaveText(en('specs.designDocs.links.all_other', { formatted: '60' }))
  await all.press('Enter')
  await expect(codeRows(page)).toHaveCount(61)
  await expect(all).toHaveAttribute('aria-expanded', 'true')
  await expectNoSeriousViolations(page)
  await all.press('Enter')
  await expect(codeRows(page)).toHaveCount(11)

  // a check that runs is said at its button, and pressing twice asks once
  const before = await placesOf(page)
  const again = section.locator('[data-link-check-again]')
  consoleGuard.allow(/status of 503/)
  await again.dblclick()
  await expect(again).toHaveText(en('specs.designDocs.check.checking'))
  await expect(again).toBeDisabled()
  expect(await placesOf(page), 'while a check runs').toEqual(before)
  await expect(section.getByRole('alert')).toBeVisible({ timeout: 15_000 })
  expect(asked.size, 'the presses that reached the server').toBe(1)
  // one that failed, one that never ran, and checks that are paused: a line there, and nothing above the text
  for (const [state, more] of [['github_unavailable', { error: 'github_unavailable' }], ['never', { checkedAt: null, commitSha: null, attemptedAt: null }], ['paused', { paused: true }]] as const) {
    check = more
    await reloadShown(page, team, ready(page))
    await openPanel(page, 'design-docs.links')
    await expect(section.locator(`[data-link-check="${state}"]`)).toBeVisible()
    await expect(page.locator('[data-document-alert]')).toHaveCount(0)
    await expect(page.locator('[data-facts-line="reading"]')).toHaveCount(0)
    expect(await placesOf(page), state).toEqual(before)
  }
})

test('a product page: the line says when the agent reads it, and the front matter stands beside the text and not above it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, TEAM)
  const { paths } = await shop(team)
  await page.setViewportSize(DESK)
  await openShown(page, team, paths.product, ready(page))
  await expect(fact(page, 'read')).toHaveText(en('specs.frame.facts.read.fileMatch'))
  await expect(editorContent(page).locator('.spec-front-matter')).toBeHidden()
  await facts(page).locator('[data-facts-open]').click()
  await expect(details(page, 'read')).toContainText('src/**/*.ts')
  await details(page, 'read').locator('[data-fact-all]').click()
  await expect(page.locator('[data-side-section="front-matter"]')).toBeVisible()
  // what only a program reads is not lost
  await openPanel(page, 'front-matter-text')
  await expect(page.locator('[data-front-matter-text]')).toContainText('fileMatchPattern: ["src/**/*.ts"]')
  await expectNoSeriousViolations(page)
  // who only reads it is not told what the agent does with it (QAL-1)
  const reads = team.people[VICTOR]!.page
  await openShown(reads, team, paths.product, editorContent(reads))
  await holds(() => fact(reads, 'read').count(), 0, 2_000, 'when the agent reads it, for a Viewer')
})

test('a skill: its long description is one line, its tree lists the skills, and rename, publish and delete are in the menu', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { client, params, paths } = await shop(team)
  await page.setViewportSize(DESK)
  await openShown(page, team, paths.skill, ready(page))
  await expect(fact(page, 'description')).toContainText('Use when a page of the shop is tested')
  expect((await facts(page).boundingBox())!.height).toBeLessThan(40)
  await facts(page).locator('[data-facts-open]').click()
  await expect(details(page, 'description')).toContainText(DESCRIPTION)
  expect(await sideways(page)).toBe(0)
  await expectNoSeriousViolations(page)

  await openMenu(page)
  await expect(entry(page, '[data-skill-publish]')).toBeVisible()
  await expect(entry(page, '[data-item-delete="skill"]')).toBeVisible()
  await entry(page, '[data-item-rename="skill"]').click()
  await dialog(page, 'rename-skill').locator('[data-rename-skill-title]').fill('Tests of the shop')
  await dialog(page, 'rename-skill').locator('[data-rename-skill-name]').fill('shop-tests')
  await dialog(page, 'rename-skill').locator('[data-rename-skill-save]').dblclick()
  await expect(page).toHaveURL(/\/skills\/shop-tests$/)
  await expect(row(page, 'Tests of the shop')).toHaveAttribute('aria-current', 'page')

  // the tree: an area is closed and open again with the keys, the search finds by what a skill is for
  await page.locator('[data-tree-filter-button]').click()
  await page.locator('[data-tree-search]').fill('page of the shop')
  await expect(page.locator('.document-tree a')).toHaveCount(1)
  await page.locator('[data-tree-search]').fill('zanzibar')
  await expect(page.locator('.document-tree a')).toHaveCount(0)
  await expect(page.getByText(en('specs.tree.nothingFound'))).toBeVisible()
  await page.locator('[data-tree-filter-button]').click()

  // one of the three that say how to write is renamed, and never deleted
  const rules = (await client.call('specs.skills.list', { params })).items.find((one) => one.protected)!
  await openShown(page, team, paths.skill.replace('browser-tests', rules.name), ready(page))
  await openMenu(page)
  await expect(entry(page, '[data-item-rename="skill"]')).toBeVisible()
  await expect(entry(page, '[data-item-delete]')).toHaveCount(0)

  // who only reads finds none of it
  const { page: viewer } = team.people[VICTOR]!
  await viewer.setViewportSize(DESK)
  for (const path of [paths.skill.replace('browser-tests', 'shop-tests'), paths.design, paths.feature]) {
    await openShown(viewer, team, path, ready(viewer))
    await openMenu(viewer)
    await expect(entry(viewer, '[data-copy-link]')).toBeVisible()
    await expect(entry(viewer, '[data-item-rename], [data-item-delete], [data-skill-publish], [data-retirement-start]')).toHaveCount(0)
    await viewer.keyboard.press('Escape')
    await expect(editorContent(viewer)).toHaveAttribute('contenteditable', 'false')
  }
})

test('answers of three seconds: the line waits in its place, and the text does not move when they come', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { paths, documents } = await shop(team)
  await page.setViewportSize(DESK)
  await page.route(/\/(connected|releases\?|open-points\?|looked-after|links)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  })
  // in full depth they stand beside the text, under Connections (EAS-1), and say so there while they are read
  const isBeside = await isInDepth(team)
  await openShown(page, team, paths.feature, ready(page))
  if (isBeside) await showTab(page, 'connections')
  await expect(page.locator(isBeside ? '[data-facts-beside][aria-busy="true"]' : '[data-facts-line="reading"]')).toBeVisible()
  // beside the text the first of them stands there at once, and the words only while there is none
  if (!isBeside) await expect(page.getByText(en('specs.frame.facts.reading'))).toBeVisible()
  const text = editorContent(page).getByText('The shop keeps the basket')
  const before = (await text.boundingBox())!
  if (isBeside) await expect(page.locator('[data-facts-beside][aria-busy="false"] [data-fact-details]').first()).toBeVisible({ timeout: 15_000 })
  else await expect(facts(page)).toHaveAttribute('data-facts-line', 'closed', { timeout: 15_000 })
  expect((await text.boundingBox())!.y).toBe(before.y)
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // pressed twice while the server thinks, it is renamed once
  let renamed = 0
  await page.route(`**/documents/${documents.feature.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    renamed += 1
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  })
  await openMenu(page)
  await entry(page, '[data-item-rename="feature"]').click()
  const rename = dialog(page, 'rename-feature')
  await rename.getByRole('textbox').first().fill('Kept basket')
  await rename.locator('[data-rename-feature-save]').dblclick()
  await expect(rename).toHaveCount(0, { timeout: 15_000 })
  expect(renamed).toBe(1)
  await expect(bar(page).locator('[data-bar-part="title"]')).toHaveText('Kept basket')
})

for (const width of [390, 320]) {
  test(`a phone of ${width} pixels: nothing is wider, and what is pressed is high enough for a thumb`, async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, TEAM)
    const { paths, documents } = await shop(team)
    const context = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width, height: 844 }, hasTouch: true, isMobile: true, colorScheme: width === 320 ? 'dark' : 'light' })
    const page = await context.newPage()
    const hasDepth = await isInDepth(team)
    for (const kind of ['feature', 'design', 'product', 'skill'] as const) {
      await openShown(page, team, paths[kind], ready(page))
      // in full depth the facts of a feature stand under Connections (EAS-1)
      const isBeside = kind === 'feature' && hasDepth
      if (!isBeside) await expect(facts(page)).toHaveAttribute('data-facts-line', 'closed')
      expect(await sideways(page), kind).toBe(0)
      if (isBeside) await openFacts(page)
      else {
        expect((await facts(page).locator('[data-facts-open]').boundingBox())!.height, kind).toBeGreaterThanOrEqual(44)
        await facts(page).locator('[data-facts-open]').tap()
      }
      await expect(page.locator('[data-facts]')).toBeVisible()
      expect(await sideways(page), `${kind}, open`).toBe(0)
      const low = await page.locator('[data-facts]').locator('button, a').evaluateAll((all) => all.map((one) => [one.textContent, one.getBoundingClientRect().height] as const).filter(([, height]) => height > 0 && height < 24))
      expect(low, kind).toEqual([])
      await expectNoSeriousViolations(page)
      await showTab(page, 'connections')
      expect(await sideways(page), `${kind}, Connections`).toBe(0)
      await expectNoSeriousViolations(page)
      await page.locator('[data-frame-close-panel]').tap()
    }
    // a design is linked with the menu, and what is typed on the phone is kept
    await openShown(page, team, paths.design, ready(page))
    await openMenu(page)
    await entry(page, '[data-document-action="design-docs.link-design"]').tap()
    await expect(page.locator('[data-link-picker]')).toHaveAttribute('data-link-picker', 'design')
    expect(await sideways(page), 'with the picker').toBe(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-link-picker]')).toHaveCount(0)
    await caretAtEndOf(page, 'Checkout service')
    await page.keyboard.type(' two')
    await untilStored(team, documents.design.id, (markdown) => markdown.includes('# Checkout service two'), 'the title written on the phone')
    await context.close()
  })
}
