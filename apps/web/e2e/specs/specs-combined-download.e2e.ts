/**
 * EDT-6's **Download as one file** on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - The Design page (AC1): the owner's file holds every system design document the page lists, in its order, each
 *   under its `##` heading with its own headings one level down; the file rendered in the browser has a table of
 *   contents whose every link, clicked, lands on its document's heading. A Viewer of the project gets the same file.
 *   Pending suggestions an Editor made (an insertion and a replacement) are not in it (AC2). Axe finds no serious issue.
 * - The Specs page: the requirements of every spec, then with the type filter on "the 1 spec shown" and all its
 *   documents; a filter that shows none turns both buttons off. The Product page: product, then steering documents.
 *   Someone of another organisation and a signed-out caller are refused by the route.
 * - Corner cases: a slow answer shows "Preparing the file…" with the button off, and a double click sends one
 *   request; Enter on the focused button downloads; a refusal (50 MB, the hourly limit, offline) is a sentence and
 *   the button works again; a project archived meanwhile says it is gone; at 320 px the button fits.
 */
import { readFileSync } from 'node:fs'
import type { Download, Page } from '@playwright/test'
import { marked } from 'marked'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { newRequestContext, platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'
import { openFilters } from './support/own-bar.ts'

const VIEWER = 'viewer@cd.test'
const EDITOR = 'editor@cd.test'

const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`
const productPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/product`
const button = (page: Page, module: string) => page.locator(`[data-combined-download="${module}"]`)
const combinedRoute = /\/download\/combined\?/

const DESIGNS = [
  { name: 'payments', title: 'Payments service', scope: 'service', text: '# Payments service\n\n## API\n\nThe ledger keeps every entry. Refunds go back to the card.\n\n## Failure modes\n\nRetries back off.\n' },
  { name: 'architecture', title: 'Architecture', scope: 'overview', text: '# Architecture\n\n## Overview\n\nThree services talk over REST.\n\n## API\n\nOne gateway.\n' },
  { name: 'recherche', title: 'Recherche & indexation 🔎', scope: 'module', text: '# Recherche & indexation 🔎\n\nL’index est reconstruit chaque nuit.\n' },
  { name: 'ledger', title: 'Ledger store', scope: 'module', text: '# Ledger store\n\n```sql\n# not a heading\nselect 1;\n```\n' },
] as const

async function designDocs(team: SpecsTeam, projectId: string): Promise<Record<string, string>> {
  const ids: Record<string, string> = {}
  for (const d of DESIGNS) {
    const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name: d.name, title: d.title, scope: d.scope } })
    await seedDocument(team, doc.id, d.text)
    ids[d.name] = doc.id
  }
  return ids
}

async function saved(page: Page, click: () => Promise<void>): Promise<{ name: string; text: string; download: Download }> {
  const download = page.waitForEvent('download')
  await click()
  const done = await download
  return { name: done.suggestedFilename(), text: readFileSync(await savedAt(done), 'utf8'), download: done }
}

/** The file's `#` lines (fenced code is not a heading). */
function headingsOf(markdown: string): string[] {
  const out: string[] = []
  let fenced = false
  for (const line of markdown.split('\n')) {
    if (/^(```|~~~)/.test(line)) fenced = !fenced
    else if (!fenced && /^#{1,6} /.test(line)) out.push(line)
  }
  return out
}

/**
 * Renders the file as a Markdown reader does (marked, with the anchors GitHub gives headings), clicks every link of
 * the contents and answers, for each, its text and the heading it landed on.
 */
async function followContents(page: Page, markdown: string): Promise<Array<{ link: string; landed: string }>> {
  const html = await marked.parse(markdown)
  await page.setContent(`<!doctype html><meta charset="utf-8"><body>${html}<div style="height:4000px"></div></body>`)
  await page.evaluate(() => {
    // github-slugger, as GitHub's renderer applies it: lower case, punctuation out, spaces to dashes, -1 -2 for repeats
    const seen = new Map<string, number>()
    for (const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      const base = (h.textContent ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-')
      let slug = base
      let n = seen.get(base)
      if (n !== undefined) {
        do slug = `${base}-${++n}`
        while (seen.has(slug))
        seen.set(base, n)
      }
      seen.set(slug, 0)
      h.id = slug
    }
  })
  const links = page.locator('h2:text-is("Contents") + ul a')
  const out: Array<{ link: string; landed: string }> = []
  for (let i = 0; i < (await links.count()); i++) {
    const link = links.nth(i)
    await link.click()
    const landed = await page.evaluate(() => document.querySelector(':target')?.textContent ?? '(nothing)')
    out.push({ link: (await link.textContent()) ?? '', landed })
  }
  return out
}

test('the Design page: one file with every system design document and a working contents; pending suggestions are not in it (AC1, AC2)', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [
    { email: VIEWER, orgRole: 'viewer' },
    { email: EDITOR, orgRole: 'editor' },
  ])
  const project = await createProject(team, { name: 'Ledger', key: 'CD', visibility: 'private' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const ids = await designDocs(team, project.id)
  // an Editor's pending suggestions on the payments design
  const asEditor = clientOf(team, team.people[EDITOR]!)
  const params = { orgId: team.orgId, documentId: ids.payments! }
  await asEditor.call('specs.suggestions.create', { params, body: { kind: 'insert', anchor: { quote: { exact: 'every entry' } }, text: ' PENDING-INSERT' } })
  await asEditor.call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: 'Refunds' } }, text: 'PENDING-REPLACE' } })
  // a spec's design is not a system design document
  await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })

  await page.goto(`${designPage(team, 'CD')}?view=text`)
  await expect(page.locator('[data-design-doc]')).toHaveCount(4)
  const listed = await page.locator('[data-design-doc]').evaluateAll(rows => rows.map(r => r.getAttribute('data-design-doc')))
  expect(listed).toEqual(['architecture', 'payments', 'ledger', 'recherche'])
  await expectNoSeriousViolations(page)

  const file = await saved(page, () => button(page, 'design').click())
  expect(file.name).toBe('cd-design.md')
  const title = (name: string) => DESIGNS.find(d => d.name === name)!.title
  // every document the page lists, in its order, each with its own headings one level down
  expect(headingsOf(file.text)).toEqual([
    '# Ledger: System design',
    '## Contents',
    '## Architecture',
    '### Overview',
    '### API',
    '## Payments service',
    '### API',
    '### Failure modes',
    '## Ledger store',
    '## Recherche & indexation 🔎',
  ])
  expect(file.text).toMatch(/_Downloaded on \d{4}-\d{2}-\d{2}: 4 documents\._/)
  for (const text of ['Three services talk over REST.', 'One gateway.', 'Retries back off.', 'L’index est reconstruit chaque nuit.']) expect(file.text).toContain(text)
  expect(file.text).toContain('```sql\n# not a heading\nselect 1;\n```')
  // AC2: the accepted text only
  expect(file.text).toContain('The ledger keeps every entry. Refunds go back to the card.')
  expect(file.text).not.toContain('PENDING')
  expect(file.text).not.toContain('Checkout')

  // a working contents: each link lands on its document's heading
  const reader = await page.context().newPage()
  expect(await followContents(reader, file.text)).toEqual(listed.map(name => ({ link: title(name!), landed: title(name!) })))
  await reader.close()

  // a Viewer of the project gets the same file
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(`${designPage(team, 'CD')}?view=text`)
  await expect(viewer.locator('[data-design-doc]')).toHaveCount(4)
  await expect(viewer.locator('[data-new-design-doc]')).toHaveCount(0)
  const theirs = await saved(viewer, () => button(viewer, 'design').click())
  expect([theirs.name, theirs.text]).toEqual([file.name, file.text])
})

test('the Specs page with its filter and the Product page, as an Editor and a Viewer; another organisation and signed out are refused', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'CS', visibility: 'organisation' })
  const feature = await createSpec(team, project.id, { name: 'Sign in', type: 'feature' })
  await seedDocument(team, feature.documents.find(d => d.kind === 'requirements')!.id, '# Requirements Document\n\n## Introduction\n\nMembers sign in with a link.\n')
  const bug = await createSpec(team, project.id, { name: 'Crash on save', type: 'bugfix' })
  await seedDocument(team, bug.documents.find(d => d.kind === 'bugfix')!.id, '# Bugfix Requirements Document\n\n## Introduction\n\nSaving a draft crashes.\n')

  const viewer = team.people[VIEWER]!.page
  await viewer.goto(`${specsPaths.project(team.orgSlug, 'CS')}/requirements`)
  await expect(viewer.locator('[data-spec-list][data-ready]')).toBeVisible()
  const group = viewer.locator('[data-combined-download-group="specs"]')
  await expect(group).toContainText(en('specs.repo.combined.specsAll'))
  const requirements = await saved(viewer, () => button(viewer, 'requirements').click())
  expect(requirements.name).toBe('cs-requirements.md')
  expect(headingsOf(requirements.text)).toEqual(['# Shop: Requirements', '## Contents', '## Crash on save', '### Bugfix Requirements Document', '#### Introduction', '## Sign in', '### Requirements Document', '#### Introduction'])
  expect(requirements.text).toContain('Members sign in with a link.')

  // the type filter: only the bug, and all of its documents
  await openFilters(viewer)
  await viewer.locator('[data-filter="type"]').selectOption('bugfix')
  await expect(group).toContainText(en('specs.repo.combined.specsShown_one', { count: 1 }))
  const onlyBug = await saved(viewer, () => button(viewer, 'specs').click())
  expect(onlyBug.name).toBe('cs-specs.md')
  const bugHeadings = headingsOf(onlyBug.text)
  expect(bugHeadings.slice(0, 4)).toEqual(['# Shop: Specs', '## Contents', '## Crash on save', '### Bugfix Requirements Document'])
  expect(bugHeadings.filter(h => h.startsWith('## '))).toEqual(['## Contents', '## Crash on save'])
  expect(onlyBug.text).toContain(': 3 documents._')
  expect(onlyBug.text).not.toContain('Members sign in')
  // a filter that shows no spec: both off
  await viewer.locator('[data-filter="type"]').selectOption('feature')
  await viewer.locator('[data-filter="phase"]').selectOption('bugfix')
  await expect(viewer.locator('[data-spec-row]')).toHaveCount(0)
  await expect(button(viewer, 'requirements')).toBeDisabled()
  await expect(button(viewer, 'specs')).toBeDisabled()
  await expectNoSeriousViolations(viewer)

  // the Product page: product documents, then steering
  for (const [kind, name, text] of [
    ['steering', 'tech', '---\ninclusion: always\n---\n\n# Tech\n\nBun and PostgreSQL.\n'],
    ['product', 'vision', '# Vision\n\nPay anyone.\n'],
  ] as const) {
    const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind, name, title: name } })
    await seedDocument(team, doc.id, text)
  }
  await page.goto(productPage(team, 'CS'))
  await expect(page.locator('[data-product-doc]')).toHaveCount(2)
  const product = await saved(page, () => button(page, 'product').click())
  expect(product.name).toBe('cs-product.md')
  expect(headingsOf(product.text)).toEqual(['# Shop: Product documents', '## Contents', '## Vision', '## Tech'])
  expect(product.text).not.toContain('inclusion')
  await expectNoSeriousViolations(page)

  // another organisation's person, and nobody signed in
  const path = `/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/download/combined?module=design`
  const { request: outsider } = await signedInRequestContext(`outsider-${Date.now().toString(36)}@cd.test`)
  const signedOut = await newRequestContext()
  try {
    expect((await outsider.get(path)).status()).toBe(404)
    expect((await signedOut.get(path)).status()).toBe(401)
    await expect(platformClient(outsider).call('specs.projects.get', { params: { orgId: team.orgId, projectId: project.id } })).rejects.toMatchObject({ status: 404 })
  } finally {
    await outsider.dispose()
    await signedOut.dispose()
  }
})

test('corner cases: slow, double click, keyboard, refusals, a project archived meanwhile and 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  // the refusals below are answers the page shows
  consoleGuard.allow(combinedRoute)
  // once the project is archived, the open Design page's own reads (the list, the event stream, whether to offer
  // the drift check, the numbers of the menu, the first steps, the map and what differs) get 404 too; the stream reconnects with
  // `?lastEventId=` once it has had an event (#814)
  consoleGuard.allow(/\/spec-projects\/[^/]+\/(design-documents|design-components|events|code-drift-offer|code-imports|new-code|menu-counts|first-steps|design-map(?:\/features)?|differences\/counts)(\?|$)|\/spec-projects\/by-key\/CE$/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Edge', key: 'CE', visibility: 'private' })
  await designDocs(team, project.id)
  await page.goto(`${designPage(team, 'CE')}?view=text`)
  const download = button(page, 'design')
  await expect(download).toHaveText(en('specs.repo.combined.button'))

  // slow: busy and off until the file is saved; a double click sends one request
  let requests = 0
  page.on('request', request => {
    if (combinedRoute.test(request.url())) requests++
  })
  await page.route(combinedRoute, async route => {
    await new Promise(resolve => setTimeout(resolve, 1500))
    await route.continue()
  })
  const slow = page.waitForEvent('download')
  await download.dblclick()
  await expect(download).toHaveText(en('specs.repo.combined.preparing'))
  await expect(download).toBeDisabled()
  expect((await slow).suggestedFilename()).toBe('ce-design.md')
  await expect(download).toHaveText(en('specs.repo.combined.button'))
  await expect(download).toBeEnabled()
  expect(requests).toBe(1)
  await page.unroute(combinedRoute)

  // keyboard only
  await download.focus()
  const typed = await saved(page, () => page.keyboard.press('Enter'))
  expect(typed.name).toBe('ce-design.md')

  // refusals are sentences; the button works again
  const refuse = (status: number, code: string, details?: unknown, headers: Record<string, string> = {}) =>
    page.route(combinedRoute, route => route.fulfill({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ error: { code, message: 'x', requestId: 'req_e2e', ...(details ? { details } : {}) } }) }), { times: 1 })
  const notice = page.locator('[data-combined-download-wrap="design"] [role="alert"]')
  // what passes by itself (a limit, no connection) is said in a toast; a notification of the owner's, such as a new
  // member in the test beside this one, is a toast too, but not an error
  const toast = page.locator('[data-sonner-toast][data-type="error"]')
  await refuse(422, 'limit_reached', { limit: 'download_bytes', max: 52_428_800 })
  await download.click()
  await expect(notice).toHaveText(en('specs.repo.combined.tooLarge'))
  await expect(download).toBeEnabled()
  await refuse(429, 'rate_limited', undefined, { 'retry-after': '120' })
  await download.click()
  await expect(toast.filter({ hasText: en('specs.project.errors.rateLimited', { seconds: 120 }) })).toBeVisible()
  await expect(notice).toHaveCount(0)
  await page.route(combinedRoute, route => route.abort('internetdisconnected'))
  await download.click()
  await expect(toast.filter({ hasText: en('specs.project.errors.offline') })).toBeVisible({ timeout: 20_000 })
  await page.unroute(combinedRoute)
  // a success clears the sentence
  await saved(page, () => download.click())
  await expect(notice).toHaveCount(0)
  await expect(toast).toHaveCount(0)

  // archived meanwhile: gone. The open page reads its list again on the project's events, and a 404 there puts the
  // page's own "not found" in the list's place, button and all; in Firefox that came before the click's answer (Cloud
  // CI, 21 Dec). The list's reads wait here until the download has answered.
  // So does the read of the project itself, which the page makes on the same events.
  const listRead = /\/spec-projects\/(?:[^/]+\/design-documents|by-key\/[^/]+)(\?|$)/
  let answerList!: () => void
  const listHeld = new Promise<void>(resolve => (answerList = resolve))
  await page.route(listRead, async route => {
    await listHeld
    // the page may have moved on and dropped the read meanwhile: nothing to answer then
    await route.continue().catch(() => undefined)
  })
  await clientOf(team).call('specs.projects.delete', { params: { orgId: team.orgId, projectId: project.id } })
  await download.click()
  await expect(notice).toHaveText(en('specs.project.errors.notFound'))
  answerList()
  await page.unroute(listRead)

  // 320 px: the button fits, nothing scrolls sideways
  await page.setViewportSize({ width: 320, height: 800 })
  const other = await createProject(team, { name: 'Narrow', key: 'CN', visibility: 'private' })
  await designDocs(team, other.id)
  await page.goto(`${designPage(team, 'CN')}?view=text`)
  await expect(button(page, 'design')).toBeVisible()
  const box = (await button(page, 'design').boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const narrow = await saved(page, () => button(page, 'design').click())
  expect(narrow.name).toBe('cn-design.md')
})
