/**
 * OLD-7 (#1952) in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the demo system `policy-demo` on
 * the fake GitHub): **Publish** in the step of an old system.
 *
 * - **Choose, publish, download**: what a choice holds, by keyboard; all four files with the same rules; the message and where it leads; a
 *   second publishing with what is different; whether a file is the one that was published; the names of people; a Viewer, an organisation
 *   next door, a reload and a second tab; axe in light and dark, of the page and of the published pages; 1440 to 320 px.
 * - **When something is in the way**: an answer that takes three seconds and a second press, one that fails, two people at once, a rule with
 *   a password, the switch, a system that somebody deletes meanwhile.
 * - **The other file** (QAL-2), that of whole pages: made in the step, also in a project without a requirement page, and the way back from the
 *   dialog of Requirements; as an Editor and a Viewer, by keyboard.
 *
 * What stands in the files is tested in platform-api (`files.test.ts`), rights, restricted handbooks, a job that stops and 10,000 rules in
 * `old-system-files.integration.ts`.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import type { OldSystemForm } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { savedJson } from './support/document-files.ts'
import { refOf, sampledSystem, type SampledArea } from './support/rule-samples.ts'
import { seedDocument, untilStored } from './support/spec-editor.ts'
import { clientOf, createSpec, expect, openInbox, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'
const KEY = 'POL'
const TEAM = [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const
const ROLES = [[EDITOR, 'editor'], [VIEWER, 'viewer']] as const
const w = (key: string, values?: Record<string, string | number>) => en(`specs.oldSystemFiles.${key}`, values)

const POLICIES: SampledArea = { name: 'policies', title: 'Policies', prefix: 'POL', rules: ['A policy ends after 61 days without money.', '=SUM(A1:A9) is the premium of the year.', 'تنتهي الوثيقة بعد ستين يوما من دون دفع.', 'The clerk calls the customer first.'] }
const CLAIMS: SampledArea = { name: 'claims', title: 'Claims', prefix: 'CLM', rules: ['A claim opens a case.', 'The case is closed when the claim is paid.'] }
const TEXTS = [...CLAIMS.rules, ...POLICIES.rules]

const step = (page: Page) => page.locator('[data-publish-step]')
const holds = (page: Page, rules: number) => page.locator(`[data-publish-now="ready"] [data-publish-holds="${rules}"]`)
const choice = (page: Page, name: string) => page.locator(`[data-choice="${name}"]`)
const form = (page: Page, name: OldSystemForm) => page.locator(`[data-publish-form="${name}"]`)
const publish = (page: Page) => page.locator('[data-publish-save]')
const one = (page: Page, number: number, state = 'ready') => page.locator(`[data-publication="${number}"][data-state="${state}"]`)
const fits = (page: Page, what: string) => expect.poll(() => sideways(page), { message: `${what} fits` }).toEqual([])
async function fitsEverywhere(page: Page, what: string): Promise<void> {
  // 720 is a page of 1440 pixels that is enlarged to 200 %
  for (const width of [1440, 1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page, `${what} at ${width} px`)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}
async function isAccessible(page: Page, include = 'main'): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page, { include })
  }
}
const fileOf = (page: Page, number: number, which: OldSystemForm) => one(page, number).locator(`[data-publish-file="${which}"]`)
async function saved(page: Page, number: number, which: Exclude<OldSystemForm, 'json'>): Promise<{ name: string; path: string; bytes: Uint8Array }> {
  const download = page.waitForEvent('download')
  await fileOf(page, number, which).click()
  const done = await download
  const path = await savedAt(done)
  return { name: done.suggestedFilename(), path, bytes: new Uint8Array(readFileSync(path)) }
}
const inZip = (bytes: Uint8Array) => new Map(Object.entries(unzipSync(bytes)).map(([name, file]) => [name, strFromU8(file)]))
/** As the texts stand in HTML and XML. */
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

test('OLD-7: a choice, four files with the same rules, the message, what is different the second time, a file that is checked, names, a reader, a stranger', async ({ browser, specsTeam, fakeGithub, page: owner }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [POLICIES, CLAIMS])
  const [eddie, victor] = [team.people[EDITOR]!, team.people[VIEWER]!]
  const [editor, viewer] = [eddie.page, victor.page]
  const client = clientOf(team, eddie)
  const url = s.url.replace('step=experts', 'step=publish')
  const published = async () => (await client.call('specs.oldSystemFiles.list', { params: { ...s.params, systemId: s.systemId } })).publications

  // the button at the top leads to the step, from wherever the page is
  await openShown(editor, team, s.url, editor.locator('[data-old-publish]'))
  await editor.locator('[data-old-publish]').click()
  await expect(step(editor)).toHaveAttribute('data-publish-step', 'on')
  await expect(editor).toHaveURL(/&step=publish$/)
  await expect(editor.locator('[data-old-step="publish"]')).toHaveAttribute('data-state', 'not_begun')
  await expect(editor.locator('[data-publications]')).toContainText(w('list.none'))
  await expect(editor.locator('[data-publish-verify]')).toHaveCount(0)

  // everything is chosen; nobody has confirmed a rule, and that is allowed
  await expect(holds(editor, 6)).toContainText(w('now.rules_other', { number: 6, areas: w('now.areas_other', { number: 2 }) }))
  await expect(editor.locator('[data-publish-confirmed]')).toHaveText(w('now.confirmed', { number: 0, all: 6 }))
  // no rule of a choice: it says so, and the button does nothing
  await choice(editor, 'publish-rules:confirmed').check({ force: true })
  await expect(holds(editor, 0)).toHaveText(w('now.none'))
  await expect(publish(editor)).toHaveAttribute('aria-disabled', 'true')
  await expect(publish(editor)).toHaveAccessibleDescription(w('now.none'))
  await publish(editor).click({ force: true })
  await choice(editor, 'publish-rules:all').check({ force: true })
  await expect(holds(editor, 6)).toBeVisible()
  // some areas: at least one, and the count follows
  await choice(editor, 'publish-areas:some').check({ force: true })
  await expect(editor.locator('[data-publish-now]')).toContainText(w('form.areasEmpty'))
  await publish(editor).click()
  await expect(editor.locator('[data-publish-area]').first()).toBeFocused()
  await expect(editor.locator('[data-publish-chosen="0"]')).toHaveRole('alert')
  await editor.keyboard.press('Space')
  await expect(holds(editor, 2)).toBeVisible()
  await isAccessible(editor)
  await fitsEverywhere(editor, 'the form')
  await choice(editor, 'publish-areas:all').check({ force: true })
  // at least one form
  for (const name of ['pages', 'excel', 'pdf', 'json'] as const) await form(editor, name).uncheck()
  await publish(editor).click()
  await expect(form(editor, 'pages')).toBeFocused()
  expect(await published()).toEqual([])
  for (const name of ['pages', 'excel', 'pdf', 'json'] as const) await form(editor, name).check()

  // published by keyboard: it is made, and there
  await expect(holds(editor, 6)).toBeVisible()
  await publish(editor).focus()
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-publication="1"]')).toBeVisible()
  // a second tab and a reload say the same
  const tab = await eddie.context.newPage()
  await openShown(tab, team, url, tab.locator('[data-publication="1"]'))
  await reloadShown(editor, team, editor.locator('[data-publication="1"]'))
  await expect(one(editor, 1)).toBeVisible({ timeout: 90_000 })
  await expect(one(tab, 1)).toBeVisible({ timeout: 90_000 })
  await tab.close()
  await expect(one(editor, 1).locator('[data-publish-numbers]')).toHaveText([w('list.rules_other', { number: 6 }), w('list.confirmed', { number: 0 })].join(' · '))
  await expect(editor.locator('[data-old-step="publish"]')).toHaveAttribute('data-state', 'done')
  await expect(editor.locator('[data-old-step="publish"] [data-old-step-main]')).toHaveText('6')

  // four files, the same rules in each
  const json = await savedJson(editor, fileOf(editor, 1, 'json'))
  expect(json.name).toMatch(/^policy-administration-\d{4}-\d\d-\d\d\.json$/)
  const data = JSON.parse(strFromU8(json.bytes)) as { version: number; check: string; rules: { text: string; code: unknown[] }[] }
  expect([data.version, data.rules.map((r) => r.text), data.rules.every((r) => r.code.length > 0)]).toEqual([1, TEXTS, true])
  const excel = await saved(editor, 1, 'excel')
  const sheet = inZip(excel.bytes).get('xl/worksheets/sheet2.xml')!
  for (const text of TEXTS) expect(sheet).toContain(escaped(text))
  expect(sheet).toContain(`>'${POLICIES.rules[1]}`)
  expect(strFromU8((await saved(editor, 1, 'pdf')).bytes.slice(0, 5))).toBe('%PDF-')
  const site = inZip((await saved(editor, 1, 'pages')).bytes)
  const whole = [...site.values()].join('\n')
  for (const text of TEXTS) expect(whole).toContain(escaped(text))
  // the published pages are for everybody too
  const reading = await eddie.context.newPage()
  for (const name of ['index.html', 'areas/2-policies.html']) {
    await reading.setContent(site.get(name)!)
    await isAccessible(reading, 'body')
    for (const width of [1280, 390, 320]) {
      await reading.setViewportSize({ width, height: 800 })
      await fits(reading, `${name} at ${width} px`)
    }
  }
  await reading.close()

  // a message, and it leads here
  await openInbox(editor, team)
  await editor.locator('[data-inbox-item] a, a[data-inbox-link]').first().click()
  await expect(editor).toHaveURL(new RegExp(`old-system\\?system=${s.systemId}&step=publish$`))
  await expect(one(editor, 1)).toBeVisible({ timeout: 30_000 })

  // is it the file? the browser says so, and one more sign makes it another
  const check = editor.locator('[data-publish-verify-file]')
  await check.setInputFiles(excel.path)
  await expect(editor.locator('[data-publish-checked="same"]')).toContainText('Excel')
  await check.setInputFiles({ name: 'rules.json', mimeType: 'application/json', buffer: Buffer.from(`${strFromU8(json.bytes)} `) })
  await expect(editor.locator('[data-publish-checked="other"]')).toContainText('rules.json')

  // one rule is confirmed, one has other words, one is new: the second time says so
  const documentId = s.documents.policies!
  const { items } = await client.call('specs.featureRules.list', { params: { orgId: team.orgId, documentId } })
  const confirmed = items.find((r) => r.ref === refOf(POLICIES, 0))!
  await client.call('specs.featureRules.confirm', { params: { orgId: team.orgId, documentId, ruleId: confirmed.id }, body: { text: confirmed.text } })
  const suggestion = await client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: 'calls the customer first' } }, text: 'writes to the customer first' } })
  await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  const letters = await client.call('specs.projectDocs.create', { params: s.params, body: { kind: 'feature', name: 'letters', title: 'Letters' } })
  await seedDocument(team, letters.id, '# Letters\n\n## Requirements\n\n- REQ-LET-001: A letter goes to each customer.\n')
  await untilStored(team, documentId, (text) => text.includes('writes to the customer'), 'the edit')
  await reloadShown(editor, team, editor.locator('[data-publish-confirmed="1"]'))
  await publish(editor).click()
  await expect(one(editor, 2)).toBeVisible({ timeout: 90_000 })
  const since = one(editor, 2).locator('[data-publish-since]')
  await expect(since).toContainText('Since number 1 of ')
  await expect(since).toContainText(w('changes.new', { number: 1 }))
  await expect(since).toContainText(w('changes.words', { number: 1 }))
  await expect(since).toContainText(w('changes.state', { number: 1 }))
  await since.locator('[data-publish-show]').click()
  await expect(since.locator('[data-publish-change="new"]')).toContainText('REQ-LET-001 · Letters')
  await expect(since.locator('[data-publish-change="state"]')).toContainText(confirmed.text)
  await expect(since.locator('[data-publish-change="words"]')).toContainText('writes to the customer')
  await since.locator('[data-publish-show]').click()
  await expect(since.locator('[data-publish-changed]')).toBeHidden()
  await since.locator('[data-publish-show]').click()
  await isAccessible(editor)
  await fitsEverywhere(editor, 'what was published')

  // who manages the project says whether files name people; the others read what holds
  await expect(editor.locator('[data-publish-names="false"]')).toHaveText(w('form.namesOff'))
  expect(strFromU8((await savedJson(editor, fileOf(editor, 2, 'json'))).bytes)).toContain('"Expert 1"')
  await openShown(owner, team, url, owner.locator('[data-publish-names] input'))
  await owner.locator('[data-publish-names] input').check()
  await expect(owner.locator('[data-publish-names="true"]')).toBeVisible()
  await reloadShown(editor, team, editor.locator('[data-publish-names="true"]'))
  await expect(editor.locator('[data-publish-names="true"]')).toHaveText(w('form.namesOn'))
  await publish(editor).click()
  await expect(one(editor, 3)).toBeVisible({ timeout: 90_000 })
  const named = strFromU8((await savedJson(editor, fileOf(editor, 3, 'json'))).bytes)
  expect(named).not.toContain('"Expert 1"')
  expect(named).toContain('Eddie Editor')

  // a reader publishes for themselves, and gets the files of the others
  await openShown(viewer, team, url, one(viewer, 3))
  expect((await savedJson(viewer, fileOf(viewer, 3, 'json'))).bytes).toEqual((await savedJson(editor, fileOf(editor, 3, 'json'))).bytes)
  await form(viewer, 'pdf').uncheck()
  await expect(holds(viewer, 7)).toBeVisible()
  await publish(viewer).click()
  await expect(one(viewer, 4)).toBeVisible({ timeout: 90_000 })
  await expect(one(viewer, 4).locator('[data-publish-file]')).toHaveCount(3)
  await expect(one(viewer, 4).locator('[data-publish-since="0"]')).toBeVisible()

  // an organisation next door finds nothing
  const theirs = await browser.newContext()
  try {
    const stranger = await theirs.newPage()
    await signInAs(stranger, OUTSIDER)
    const base = `/api/v1/orgs/${team.orgId}/spec-projects/${s.params.projectId}/old-systems/${s.systemId}/publications`
    const [newest] = await published()
    for (const path of [base, `${base}/${newest!.id}`, `${base}/${newest!.id}/files/json`]) expect((await theirs.request.get(path, { maxRedirects: 0 })).status()).toBe(404)
    await stranger.goto(url)
    await expect(stranger.locator('main')).toBeVisible()
    await expect(step(stranger)).toHaveCount(0)
  } finally {
    await theirs.close()
  }
})

test('OLD-7: a slow and a failing answer, two people at once, a password in a rule, the switch, a system that is deleted meanwhile', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [CLAIMS])
  const [eddie, victor] = [team.people[EDITOR]!, team.people[VIEWER]!]
  const [editor, viewer] = [eddie.page, victor.page]
  for (const person of [eddie, victor]) {
    person.consoleGuard.allow(/old-systems|old-system/)
    person.consoleGuard.allow(/Failed to load resource|Failed to fetch|ERR_FAILED/)
  }
  const client = clientOf(team, eddie)
  const at = { ...s.params, systemId: s.systemId }
  const url = s.url.replace('step=experts', 'step=publish')
  const published = async () => (await client.call('specs.oldSystemFiles.list', { params: at })).publications
  await openShown(editor, team, url, holds(editor, 2))
  // with one area there is nothing to choose
  await expect(choice(editor, 'publish-areas:all')).toHaveCount(0)

  // an answer that fails says so, and the choice stays
  const posts = /\/publications$/
  await editor.route(posts, (route) => (route.request().method() === 'POST' ? route.abort('failed') : route.fallback()))
  await form(editor, 'pdf').uncheck()
  await form(editor, 'pages').uncheck()
  await publish(editor).click()
  await expect(editor.locator('.web-request-error').first()).toBeVisible()
  await expect(form(editor, 'pdf')).not.toBeChecked()
  await expect(publish(editor)).toBeEnabled()
  await editor.unroute(posts)

  // three seconds: it says that it works, and a second press does nothing
  let sent = 0
  await editor.route(posts, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent += 1
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  await publish(editor).dblclick()
  await expect(publish(editor)).toHaveText(w('form.saving'))
  await expect(publish(editor)).toBeDisabled()
  await expect(one(editor, 1)).toBeVisible({ timeout: 60_000 })
  expect(sent).toBe(1)
  await editor.unroute(posts)
  await expect(one(editor, 1).locator('[data-publish-file]')).toHaveCount(2)

  // two people at the same moment with the same choice: each sees their files, and nobody an error
  await openShown(viewer, team, url, holds(viewer, 2))
  for (const page of [editor, viewer]) for (const name of ['pages', 'pdf'] as const) await form(page, name).check()
  await Promise.all([publish(editor).click(), publish(viewer).click()])
  for (const page of [editor, viewer]) await expect(page.locator('[data-publication="2"]')).toBeVisible()
  await expect.poll(async () => (await published()).filter((p) => p.state !== 'ready').length, { timeout: 90_000 }).toBe(0)
  const [newest, ...others] = await published()
  expect(others.length).toBeLessThanOrEqual(2)
  expect(others.every((p) => p.check === newest!.check)).toBe(true)

  // the count that cannot be read says so and is asked for again
  const counts = /\/publications\/now$/
  await editor.route(counts, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
  await choice(editor, 'publish-rules:confirmed').check({ force: true })
  await expect(editor.locator('[data-publish-now="failed"]')).toBeVisible()
  await editor.unroute(counts)
  await editor.locator('[data-publish-now="failed"] button').click()
  await expect(holds(editor, 0)).toBeVisible()

  // a rule that looks like it holds a password: nothing leaves, and the page leads to it
  const documentId = s.documents.claims!
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`
  const suggestion = await client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: 'A claim opens a case.' } }, text: `A claim opens a case with ${secret}.` } })
  await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  await untilStored(team, documentId, (text) => text.includes(secret), 'the edit')
  await reloadShown(editor, team, holds(editor, 2))
  await publish(editor).click()
  const failed = editor.locator('[data-publish-failed="secret"]')
  await expect(failed).toBeVisible({ timeout: 60_000 })
  await expect(failed.locator('[data-publish-rule]')).toHaveText(w('failed.secretRuleRef', { ref: refOf(CLAIMS, 0) }))
  await expect(failed).not.toContainText(secret)
  await isAccessible(editor)
  await failed.locator('[data-publish-rule]').click()
  await expect(editor).toHaveURL(/claims/)

  // switched off: what there is can be downloaded, and nothing new begins
  await setFlag('specs.old_system_files', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, url, editor.locator('[data-publish-off]'))
    await expect(editor.locator('[data-publish-off]')).toHaveText(w('form.off'))
    await expect(editor.locator('[data-publish-save]')).toHaveCount(0)
    expect((await savedJson(editor, fileOf(editor, 1, 'json'))).bytes.byteLength).toBeGreaterThan(1_000)
  } finally {
    await setFlag('specs.old_system_files', '--remove-deny-org', team.orgSlug)
  }

  // somebody deletes the system while another one looks at it
  await openShown(viewer, team, url, holds(viewer, 2))
  await client.call('specs.oldSystem.delete', { params: at })
  await expect(viewer.locator('[data-old-system-gone]')).toBeVisible({ timeout: 90_000 })
  await expect(viewer.locator('[data-old-system-gone]')).toContainText(en('specs.oldSystem.error.gone'))
})

test('QAL-2: the step makes the file of whole pages too, also in a project without a requirement page, and the dialog of Requirements leads back to it', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [POLICIES, CLAIMS])
  const url = s.url.replace('step=experts', 'step=publish')
  const other = (page: Page) => page.locator('[data-publish-other]')
  const rules = (page: Page) => page.getByRole('dialog').locator('[data-document-file-rules]')
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]
  for (const page of [editor, viewer]) {
    await openShown(page, team, url, other(page))
    const button = other(page).getByRole('button', { name: en('specs.contents.download'), exact: true })
    await expect(button).toHaveAccessibleDescription(w('other.text'))
    // by keyboard: every rule stands in the one file, with the pages they are on
    await button.focus()
    await page.keyboard.press('Enter')
    const saved = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: en('specs.repo.combined.button'), exact: true }).press('Enter')
    const text = readFileSync(await savedAt(await saved), 'utf8')
    for (const words of [...CLAIMS.rules, '## Claims', '## Policies']) expect(text).toContain(words)
    // Word and PDF: the dialog does not lead to the page that it stands on
    await button.click()
    await page.getByRole('menuitem', { name: en('specs.docFiles.action'), exact: true }).click()
    await expect(page.locator('[data-document-file-module="requirements"]')).toBeVisible()
    await page.locator('[data-document-file-format="pdf"]').check()
    await expect(rules(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await isAccessible(editor)
  await fitsEverywhere(editor, 'the step with the other file')

  // with a requirement page the downloads are there as well, and lead to the rules alone
  await createSpec(team, s.params.projectId, { name: 'Claims by phone', type: 'feature' })
  for (const page of [editor, viewer]) {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/requirements`, page.locator('[data-document-file-button="page"]'))
    await page.locator('[data-document-file-button="page"]').click()
    await expect(rules(page)).toBeVisible()
    if (page === editor) await isAccessible(page)
    await rules(page).locator('a').click()
    await expect(step(page)).toHaveAttribute('data-publish-step', 'on')
    await expect(page).toHaveURL(new RegExp(`old-system\\?system=${s.systemId}&step=publish$`))
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
})
