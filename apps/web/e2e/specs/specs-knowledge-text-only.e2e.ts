/**
 * SRC-11 (#914): a library too large to copy, of which only the text and a link are kept, on the local stack with its made-up
 * Microsoft (`infra/dev/fake-documents.ts`), the real worker and the real converter:
 *
 * - An Owner counts 21 GB by keyboard. Copies do not fit and cannot be started; only the text does, and is chosen already.
 * - Of a smaller library they choose the text only. Its files are found, are read here as text, and have no preview and no
 *   download: each leads to its original, also from its own page, and the API answers with the address. Nothing is stored.
 * - The source says both sizes, and so does Settings, Usage. A Viewer finds and opens the same and can change nothing.
 * - The files are copied again after a question, then have a preview and a download, and are deleted again after another.
 * - With the kill switch on, a source that keeps the text only goes on, and a new one cannot choose it.
 * axe on each step, and nothing scrolls sideways at 320 px. Each test makes its own app and site on the shared fake.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { connectPath, openFile, openSource, searchFor, showPreview } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'
const MB = 1024 * 1024
const p = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.places.${key}`, values)
const o = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.originals.${key}`, values)
/** A count, a sync and a conversion run in the stack's jobs; the page reads them every few seconds. */
const JOBS_MS = 90_000

test.use({ actionTimeout: 30_000 })

async function order(command: 'app' | 'site' | 'library' | 'file', body: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
}
const flagIs = (team: SpecsTeam, flag: string, on: boolean) =>
  expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[flag as 'specs.knowledge'], { timeout: 30_000 }).toBe(on)

/** An app of this test alone, a site it may read, and the connection made with it. */
async function connected(team: SpecsTeam) {
  const tag = randomUUID().slice(0, 8)
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  const site = { path: `/sites/plant-${tag}`, name: `Plant ${tag}` }
  await order('app', { ...app, permissions: ['Sites.Selected'] })
  await order('site', { site: site.path, name: site.name, app: app.clientId, role: 'read' })
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await flagIs(team, 'specs.knowledge_connected_sources', true)
  await clientOf(team).call(
    'specs.knowledgeConnections.create',
    { params: { orgId: team.orgId }, body: { kind: 'sharepoint', name: 'Contoso', tenant: 'fabrikam.onmicrosoft.test', clientId: app.clientId, credential: { secret: app.secret }, places: [`https://fabrikam.sharepoint.com${site.path}`] } },
    { idempotencyKey: randomUUID() },
  )
  return { tag, site, library: (library: string, more: Record<string, unknown> = {}) => order('library', { site: site.path, library, ...more }), file: (library: string, path: string, content: string) => order('file', { site: site.path, library, path, content }) }
}

const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const add = (page: Page) => page.locator('[data-knowledge-connect]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="choose-place"]')
const total = (page: Page) => dialog(page).locator('[data-counted-total]')
const start = (page: Page) => dialog(page).locator('[data-choose-start]')
const kept = (page: Page, value: 'copied' | 'at_source') => dialog(page).locator(`[data-choice="originals:${value}"]`)
const row = (page: Page, name: string) => page.locator('[data-knowledge-connected]').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) })
const filesOf = async (team: SpecsTeam, projectId: string) => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId } })).items
const usageOf = (team: SpecsTeam) => clientOf(team).call('storage.usage', { params: { orgId: team.orgId } })

async function fits320(page: Page) {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize(before)
}
/** Presses Tab until `selector` has the focus: it can be reached by keyboard. */
async function tabTo(page: Page, selector: string, max = 60) {
  for (let i = 0; i < max; i += 1) {
    if (await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab did not reach ${selector}`)
}
async function countLibrary(page: Page, site: string, library: string) {
  await add(page).click()
  await dialog(page).getByRole('button', { name: site, exact: true }).click()
  await dialog(page).getByRole('button', { name: p('chooseOf', { name: library }) }).click()
  await dialog(page).locator('[data-choose-count]').click()
}
const settled = (page: Page, name: string) => expect(row(page, name)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
const ready = (team: SpecsTeam, projectId: string, names: string[]) =>
  expect.poll(async () => (await filesOf(team, projectId)).map((f) => `${f.name} ${f.status}`).sort(), { timeout: JOBS_MS }).toEqual(names.map((n) => `${n} ready`))

test('a library over the limit fits as text and links; its files lead to their originals, are copied again, and let go once more', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Plant', key: 'PLT' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const sp = await connected(team)
  const word = `quagga${sp.tag}`
  await sp.library('Scans', { files: 440, size: 48 * MB })
  await sp.library('Manuals')
  await sp.file('Manuals', 'Pumps/Pump.md', `# Pump\n\nThe ${word} valve opens at 4 bar.\n`)
  await sp.file('Manuals', 'Fan.md', '# Fan\n\nIt turns left.\n')
  const manuals = `${sp.site.name} - Manuals`
  const mine = row(page, manuals)
  const address = (path: string) => `https://fabrikam.sharepoint.com${sp.site.path}/Manuals/${path}`

  await test.step('21 GB: only the text fits, and is chosen; copies cannot be started and say why', async () => {
    await openShown(page, team, connectPath(knowledge(team, project.key)), add(page))
    await countLibrary(page, sp.site.name, 'Scans')
    await expect(total(page)).toContainText('440 files', { timeout: JOBS_MS })
    await expect(kept(page, 'at_source')).toBeChecked()
    await expect(dialog(page).locator('[data-counted-files="440"]')).toContainText(o('willRead_other', { number: 440 }))
    await expect(start(page)).toHaveText(o('start'))
    await expect(dialog(page).getByRole('heading', { name: o('countedTitle', { source: `${sp.site.name} - Scans` }) })).toBeVisible()
    await expect(start(page)).toBeEnabled()
    await fits320(page)
    // the two answers by keyboard
    await tabTo(page, '[data-choice="originals:at_source"]')
    await page.keyboard.press('ArrowUp')
    await expect(kept(page, 'copied')).toBeChecked()
    await expect(kept(page, 'copied')).toBeFocused()
    await expect(dialog(page).locator('[data-counted-over="bytes"]')).toContainText(o('fits'))
    await expect(start(page)).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.keyboard.press('ArrowDown')
    await expect(kept(page, 'at_source')).toBeChecked()
    await expect(start(page)).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  })

  await test.step('a library that fits either way starts with copies; the text only is chosen, and read', async () => {
    await countLibrary(page, sp.site.name, 'Manuals')
    await expect(total(page)).toContainText('2 files', { timeout: JOBS_MS })
    await expect(kept(page, 'copied')).toBeChecked()
    await kept(page, 'at_source').check()
    await dialog(page).locator('[data-choice="readers:everyone"]').check()
    await dialog(page).locator('[data-readers-sure]').check()
    await start(page).click()
    await settled(page, manuals)
    await ready(team, project.id, ['Fan.md', 'Pump.md'])
    await expect(mine.locator('[data-knowledge-originals="at_source"]')).toContainText(o('row.textOnly', { system: 'SharePoint' }))
    await expect(mine.locator('[data-knowledge-originals-size]')).toBeVisible()
  })

  await test.step('found, read as text, and opened there: no preview, no download, and nothing is stored', async () => {
    await searchFor(page, `"${word}"`)
    await expect(page.locator('[data-knowledge-hits]')).toContainText('Pump.md')
    const pump = await openFile(page, 'Pump.md')
    const link = pump.locator('a[data-knowledge-at-source]')
    await expect(link).toHaveAttribute('href', address('Pumps/Pump.md'))
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(pump.locator('[data-knowledge-text-only]')).toBeVisible()
    await expect(pump.locator('[data-knowledge-preview-toggle], [data-knowledge-download]')).toHaveCount(0)
    await fits320(page)
    const [one] = (await filesOf(team, project.id)).filter((f) => f.name === 'Pump.md')
    const answer = await page.request.get(`/api/v1/orgs/${team.orgId}/knowledge/${one!.id}/versions/1/download`, { maxRedirects: 0 })
    expect([answer.status(), (await answer.json()).error.details]).toEqual([409, { reason: 'at_source', url: address('Pumps/Pump.md') }])
    const usage = await usageOf(team)
    expect(usage.atSource.files).toBe(2)
    expect(usage.byClass.find((c) => c.class === 'knowledge')?.bytes ?? 0).toBe(0)
    // its own page has the text and the same way to the file
    await openShown(page, team, `${knowledge(team, project.key)}/${one!.id}`, page.locator('[data-knowledge-at-source]').first())
    await expect(page.getByText(`The ${word} valve opens at 4 bar.`)).toBeVisible()
    await expect(page.locator('a[data-knowledge-at-source]')).toHaveAttribute('href', address('Pumps/Pump.md'))
    await expectNoSeriousViolations(page)
  })

  await test.step('a Viewer finds and opens the same, and can change nothing', async () => {
    const theirs = team.people[VIEWER]!.page
    await openSource(theirs, team, knowledge(team, project.key), manuals)
    await expect(row(theirs, manuals).locator('[data-knowledge-originals="at_source"]')).toBeVisible()
    await expect(row(theirs, manuals).locator('[data-knowledge-originals-change]')).toHaveCount(0)
    await expect((await openFile(theirs, 'Pump.md')).locator('a[data-knowledge-at-source]')).toHaveAttribute('href', address('Pumps/Pump.md'))
  })

  await test.step('both numbers stand in Settings, Usage', async () => {
    await page.goto(`/o/${team.orgSlug}/settings/usage`)
    await expect(page.locator('[data-usage-at-source="2"]')).toContainText('2 knowledge files stay at their source')
    await fits320(page)
  })

  await test.step('copied again after a question, asked by keyboard: the safe answer has the focus', async () => {
    await openSource(page, team, knowledge(team, project.key), manuals)
    const change = mine.locator('[data-knowledge-originals-change="copied"]')
    await change.focus()
    await page.keyboard.press('Enter')
    const ask = mine.locator('[data-knowledge-originals-ask="copied"]')
    await expect(ask).toContainText(o('ask.copy', { source: manuals, system: 'SharePoint' }))
    await expect(ask.getByRole('button', { name: en('specs.knowledge.cancel') })).toBeFocused()
    await fits320(page)
    await page.keyboard.press('Enter')
    await expect(change).toBeFocused()
    await page.keyboard.press('Enter')
    await tabTo(page, '[data-knowledge-originals-yes]')
    await page.keyboard.press('Enter')
    await expect(mine.locator('[data-knowledge-originals="copied"]')).toBeVisible()
    const pump = await openFile(page, 'Pump.md')
    await expect(pump.locator('[data-knowledge-preview-toggle], [data-knowledge-look-toggle]')).toBeVisible({ timeout: JOBS_MS })
    await expect(pump.locator('[data-knowledge-at-source]')).toHaveCount(0)
    await showPreview(page, 'Pump.md')
    await expect(pump).toContainText(`The ${word} valve opens at 4 bar.`)
    // the same file, not a new version of it
    expect((await filesOf(team, project.id)).map((f) => f.currentVersion)).toEqual([1, 1])
    expect((await usageOf(team)).byClass.find((c) => c.class === 'knowledge')?.bytes).toBeGreaterThan(0)
  })

  await test.step('and let go: the copies are deleted, the text stays', async () => {
    await openSource(page, team, knowledge(team, project.key), manuals)
    await mine.locator('[data-knowledge-originals-change="at_source"]').click()
    await expect(mine.locator('[data-knowledge-originals-ask="at_source"]')).toContainText('All copies of files')
    await expectNoSeriousViolations(page)
    await mine.locator('[data-knowledge-originals-yes]').click()
    await expect(mine.locator('[data-knowledge-originals="at_source"]')).toBeVisible()
    await expect((await openFile(page, 'Pump.md')).locator('a[data-knowledge-at-source]')).toBeVisible({ timeout: JOBS_MS })
    await expect.poll(async () => (await usageOf(team)).byClass.find((c) => c.class === 'knowledge')?.bytes ?? 0, { timeout: JOBS_MS }).toBe(0)
    await searchFor(page, `"${word}"`)
    await expect(page.locator('[data-knowledge-hits]')).toContainText('Pump.md')
  })

  await test.step('switched off: the source goes on and can go back to copies, and a new one has no choice', async () => {
    await setFlag('specs.knowledge_text_only', '--deny-org', team.orgSlug)
    await flagIs(team, 'specs.knowledge_text_only', false)
    await openSource(page, team, knowledge(team, project.key), manuals)
    await expect(mine.locator('[data-knowledge-originals-change="copied"]')).toBeVisible()
    await expect((await openFile(page, 'Pump.md')).locator('a[data-knowledge-at-source]')).toBeVisible()
    // the numbers of the first step still wait for somebody to start it
    await openSource(page, team, knowledge(team, project.key), `${sp.site.name} - Scans`)
    await row(page, `${sp.site.name} - Scans`).locator('[data-knowledge-review]').click()
    await expect(dialog(page).locator('[data-counted-over="bytes"]')).not.toContainText(o('fits'))
    await expect(kept(page, 'at_source')).toHaveCount(0)
    await expect(start(page)).toHaveCount(0)
  })
})
