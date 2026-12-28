/**
 * JSY-5 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): the history a document had before
 * Nexgile, in the History tab and on the project's History page.
 *
 * - By hand: the owner writes an entry with a link and one with a file as its proof, after the form said what was
 *   missing and refused a day after the document was made here. A Viewer reads both, open in a second window without a
 *   reload, and has no button; the API refuses them. The file cannot be deleted while it proves something. An entry is
 *   removed again. All by keyboard, axe, and a phone's width.
 * - What waits: entries that were read (the list's answer is given by the test, since the agent needs runner containers)
 *   are corrected, taken over without their names, and discarded; somebody who decided meanwhile is said.
 * - A table for two documents: what each row becomes, the row that is wrong, and taking over the rest at once.
 * - The kill switch: what is there stays readable, and nothing offers more.
 * - With runner containers and the scripted model: the agent reads a Word file with three signatures, a person writes
 *   the day the file leaves open and confirms them, and the spec's phase stays as it was.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { PastVersion, PastVersionList } from '@nexgile/platform-client'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, openDocument, type EditorSpec } from './support/spec-editor.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const SIGNED = join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures/signatures.docx')
/** A file is read within this on the local stack. */
const STORED_MS = 60_000
const LINK = 'https://wiki.example.test/refunds?version=3'

const part = (page: Page) => page.locator('[data-past-versions]')
const entries = (page: Page) => part(page).locator('[data-past-version]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="past-versions"]')
const hand = (page: Page) => dialog(page).locator('[data-past-hand]')
const field = (page: Page, name: string) => hand(page).locator(`[data-past-field="${name}"]`)
const said = (page: Page) => dialog(page).locator('[data-past-versions-said]')
const proposal = (page: Page, id: string) => dialog(page).locator(`[data-past-proposal="${id}"]`)

async function openHistory(page: Page, team: SpecsTeam, target: EditorSpec): Promise<void> {
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'history')
  await expect(page.locator('[data-history-panel] [data-history-current]')).toBeVisible()
}

/** Uploads a file into the project's knowledge, on the page of before as on the new one, and waits until it was read. */
async function addFile(page: Page, team: SpecsTeam, { id: projectId, key }: Pick<EditorSpec['project'], 'id' | 'key'>, file: string | { name: string; mimeType: string; buffer: Buffer }, name: string): Promise<string> {
  await openShown(page, team, `${specsPaths.project(team.orgSlug, key)}/knowledge`, page.locator('[data-knowledge-panel], [data-knowledge-home]'))
  await page.locator('[data-knowledge-file-input]').setInputFiles(file)
  const added = async () => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId } })).items.find((one) => one.name === name)
  await expect.poll(async () => (await added())?.status, { timeout: STORED_MS }).toBe('ready')
  return (await added())!.id
}

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)

test('by hand: what is missing, a day that is too new, a link and a file as proof; a Viewer reads it live; removed again', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const documentId = target.documents.requirements!
  const fileId = await addFile(page, team, target.project, SIGNED, 'signatures.docx')
  const viewer = team.people[VIEWER]!.page
  await openHistory(viewer, team, target)
  await expect(part(viewer)).toHaveCount(0)
  await openHistory(page, team, target)

  // with the keyboard, from the panel to the entry
  await part(page).locator('[data-past-versions-open]').press('Enter')
  await expect(dialog(page)).toContainText(en('specs.pastVersions.dialog.about'))
  await dialog(page).locator('[data-past-way="hand"]').focus()
  await page.keyboard.press('Space')
  await hand(page).locator('[data-past-hand-add]').press('Enter')
  await expect(field(page, 'datedOn')).toBeFocused()
  await expect(hand(page)).toContainText(en('specs.pastVersions.errors.dayMissing'))
  await field(page, 'version').fill('2.0')
  await field(page, 'approvedBy').fill('K. Weber')
  await field(page, 'datedOn').fill(tomorrow())
  await hand(page).locator('[data-past-hand-add]').press('Enter')
  await expect(field(page, 'datedOn')).toHaveAttribute('aria-invalid', 'true')
  await field(page, 'datedOn').fill('')
  await field(page, 'approvedOn').fill('2023-03-12')
  await hand(page).locator('[data-past-hand-add]').press('Enter')
  await expect(hand(page).locator('[data-past-hand-url]')).toBeFocused()
  await expect(hand(page)).toContainText(en('specs.pastVersions.errors.proofMissing'))
  await expectNoSeriousViolations(page)
  await hand(page).locator('[data-past-hand-url]').fill(LINK)
  // pressed twice it is there once
  await hand(page).locator('[data-past-hand-add]').dblclick()
  await expect(said(page)).toHaveText('1 entry taken over.')
  await expect(field(page, 'version')).toBeFocused()
  await expect(field(page, 'version')).toHaveValue('')

  // the next one is proven by the file
  await hand(page).locator('[data-past-hand-url]').fill('')
  await page.setViewportSize({ width: 320, height: 720 })
  await hand(page).locator(`[data-choice="${fileId}"]`).check()
  expect(await dialog(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await field(page, 'version').fill('1.0')
  await field(page, 'datedOn').fill('2022-11-02')
  await field(page, 'author').fill('山田太郎 😀')
  await hand(page).locator('[data-past-hand-add]').click()
  await expect(said(page)).toHaveText('1 entry taken over.')
  await dialog(page).locator('[data-past-versions-close]').click()
  await expect(dialog(page)).toHaveCount(0)

  // the latest first, for the Viewer too, without a reload and without a button
  await expect(entries(page)).toHaveCount(2)
  await expect(entries(viewer)).toHaveCount(2)
  await expect(entries(viewer).nth(0)).toContainText('Approved by K. Weber on Mar 12, 2023, as a person wrote it down.')
  await expect(entries(viewer).nth(1)).toContainText('Made by 山田太郎 😀 on Nov 2, 2022.')
  await expect(part(viewer)).toContainText(en('specs.pastVersions.about'))
  await expect(part(viewer).locator('button')).toHaveCount(0)
  await entries(viewer).nth(1).locator('summary').click()
  await expect(entries(viewer).nth(1).locator('[data-past-version-sum]')).toHaveText(/^[0-9a-f]{64}$/)
  const download = viewer.waitForEvent('download')
  await entries(viewer).nth(1).locator('[data-past-version-proof="file"]').click()
  expect((await download).suggestedFilename()).toBe('signatures.docx')
  await expectNoSeriousViolations(viewer, { include: SIDE_PANEL })
  const body = { version: '3', datedOn: '2022-01-01', author: null, approvedBy: null, approvedOn: null, meaning: null, fileId: null, url: LINK }
  for (const person of [team.people[VIEWER]!, team.people[EDITOR]!]) {
    await expect(clientOf(team, person).call('specs.pastVersions.add', { params: { orgId: team.orgId, documentId }, body })).rejects.toMatchObject({ status: 403 })
  }
  // the file proves something, so it stays
  await expect(clientOf(team).call('specs.knowledge.delete', { params: { orgId: team.orgId, fileId } })).rejects.toMatchObject({ code: 'file_is_proof' })

  // a request that fails is said, and the button works again
  consoleGuard.allow('status of 503')
  await page.route('**/past-versions', route => (route.request().method() === 'DELETE' ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: crypto.randomUUID() } } }) : route.fallback()))
  await entries(page).nth(1).locator('[data-past-version-remove]').click()
  const removing = page.locator('[data-settings-dialog="past-version-remove"]')
  await removing.locator('[data-past-version-remove-confirm]').click()
  await expect(removing).toContainText(en('specs.project.errors.unavailable'))
  await page.unroute('**/past-versions')
  await removing.locator('[data-past-version-remove-confirm]').click()
  await expect(removing).toHaveCount(0)
  await expect(entries(page)).toHaveCount(1)
  await expect(entries(viewer)).toHaveCount(1)
})

test('what waits: corrected, taken over without its names, discarded; somebody who decided first is said', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  const read = (over: Partial<PastVersion>): PastVersion => ({
    id: crypto.randomUUID(), documentId, state: 'proposed', origin: 'file', version: '2.0', datedOn: null, author: null, approvedBy: 'K. Weber', approvedOn: '2023-03-12', meaning: 'Released for production', datedAt: null,
    quote: 'Released for production | K. Weber | 12 March 2023 | signed', sourceName: null, proof: { fileId: null, fileVersion: null, fileName: null, sha256: null, removedAt: null, url: LINK }, namesLeftOut: false, takenOverBy: null, takenOverByName: null, takenOverAt: null, ...over,
  })
  const [weber, moreau, wrong] = [read({}), read({ approvedBy: 'J. Moreau', approvedOn: null, meaning: 'Works council', quote: 'Works council | J. Moreau | 03/04/2023 | signed' }), read({ version: '0.1', approvedBy: null, approvedOn: '2020-01-01', meaning: null, quote: null })]
  // the agent's proposals are the test's; what is sent back is kept
  let waiting = [weber, moreau, wrong]
  const sent: unknown[] = []
  let decided = false
  await page.route('**/api/v1/**/past-versions**', async route => {
    const request = route.request()
    if (request.method() === 'GET') {
      const answer = (await (await route.fetch()).json()) as PastVersionList
      return route.fulfill({ json: { ...answer, proposed: waiting } })
    }
    const body = request.postDataJSON() as { entries?: Array<{ id: string }>; ids?: string[] }
    if (decided) return route.fulfill({ status: 422, json: { error: { code: 'past_version_refused', message: 'x', requestId: crypto.randomUUID(), details: { problem: 'decided' } } } })
    sent.push(body)
    const ids = body.ids ?? body.entries!.map(e => e.id)
    waiting = waiting.filter(e => !ids.includes(e.id))
    return route.fulfill({ json: body.ids ? { removed: ids.length } : { taken: ids.length } })
  })
  await openHistory(page, team, target)
  await expect(part(page)).toContainText('3 entries wait for you to check them.')
  await part(page).locator('[data-past-versions-open]').click()
  await expect(proposal(page, weber.id)).toContainText('Approved by K. Weber on Mar 12, 2023, as written in the document.')
  await expect(proposal(page, weber.id)).toContainText(weber.quote!)
  await expect(dialog(page).locator('[data-past-take-all]')).toHaveText('Take over 2 entries')
  await expectNoSeriousViolations(page)

  // the day that can be read in two ways: only the person knows it
  await expect(proposal(page, moreau.id)).toContainText(en('specs.pastVersions.errors.dayMissing'))
  await expect(proposal(page, moreau.id).locator('[data-past-proposal-take]')).toHaveCount(0)
  await proposal(page, moreau.id).locator('[data-past-proposal-correct]').press('Enter')
  await expect(proposal(page, moreau.id).locator('[data-past-field="version"]')).toBeFocused()
  await proposal(page, moreau.id).locator('[data-past-proposal-take]').click()
  await expect(proposal(page, moreau.id).locator('[data-past-field="approvedOn"]')).toBeFocused()
  await proposal(page, moreau.id).locator('[data-past-field="approvedOn"]').fill('2023-04-03')
  await expectNoSeriousViolations(page)

  // somebody else was first: said beside the entry, which stays as it was corrected
  consoleGuard.allow('status of 422')
  decided = true
  await proposal(page, moreau.id).locator('[data-past-proposal-take]').click()
  await expect(proposal(page, moreau.id)).toContainText(en('specs.pastVersions.errors.decided'))
  await expect(proposal(page, moreau.id).locator('[data-past-field="approvedOn"]')).toHaveValue('2023-04-03')
  decided = false

  await dialog(page).locator('[data-past-without-names]').check()
  await proposal(page, moreau.id).locator('[data-past-proposal-take]').click()
  await expect(said(page)).toHaveText('1 entry taken over.')
  await expect(proposal(page, moreau.id)).toHaveCount(0)
  // the focus goes on to the next entry
  await expect(proposal(page, weber.id).locator('button').first()).toBeFocused()
  await proposal(page, wrong.id).locator('[data-past-proposal-discard]').click()
  await expect(said(page)).toHaveText(en('specs.pastVersions.discarded'))
  const facts = { version: '2.0', datedOn: null, author: null, approvedBy: 'J. Moreau', approvedOn: '2023-04-03', meaning: 'Works council' }
  expect(sent).toEqual([{ entries: [{ id: moreau.id, ...facts }], withoutNames: true }, { ids: [wrong.id], onlyProposed: true }])

  // the last one was decided by somebody else, or went with its file: it leaves the list, and the words stay above it
  waiting = []
  decided = true
  await proposal(page, weber.id).locator('[data-past-proposal-take]').click()
  await expect(proposal(page, weber.id)).toHaveCount(0)
  await expect(dialog(page)).toContainText(en('specs.pastVersions.errors.decided'))
})

test('a table for many documents: each row, the one that is wrong, and the rest taken over at once; the kill switch', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const history = `${specsPaths.project(team.orgSlug, target.project.key)}/history`
  const slug = target.spec.slug
  const csv = `Document;Version;Date;Approved by;Approved on;Cost centre\n${slug}/requirements;1.0;12.03.2023;K. Weber;13.03.2023;17\n${slug}/design.md;0.9;2022-01-02;;;17\nnobody/design;1.0;2022-01-02;;;17\n`
  await addFile(page, team, target.project, { name: 'history.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }, 'history.csv')

  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, history, editor.locator('[data-project-history]'))
  await expect(editor.locator('[data-past-table-open]')).toHaveCount(0)

  await openShown(page, team, history, page.locator('[data-past-table-open]'))
  await page.locator('[data-past-table-open]').click()
  const table = page.locator('[data-settings-dialog="past-versions-table"]')
  await table.locator('[data-choice]').first().check()
  await table.locator('[data-past-table-read]').click()
  await expect(table.locator('[data-past-table-said]')).toHaveText('New entries: 2. Documents: 2.')
  await expect(table).toContainText('This column is not used: Cost centre.')
  await expect(table.locator('[data-past-table-problem="document_unknown"]')).toContainText('Row 4, nobody/design: this project has no such document.')
  await expect(table.locator('[data-past-table-new="2"]')).toContainText('Version 1.0 · Made on Mar 12, 2023. · Approved by K. Weber on Mar 13, 2023, as written in the table.')
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await table.locator('[data-past-table-take]').click()
  await expect(table.locator('[data-past-table-said]')).toHaveText('2 entries taken over.')
  // read again, there is nothing left to take
  await table.locator('[data-past-table-read]').click()
  await expect(table.locator('[data-past-table-already]')).toHaveText('2 rows are in the earlier history already.')
  await expect(table.locator('[data-past-table-take]')).toHaveCount(0)
  await table.locator('[data-past-table-close]').click()

  await openHistory(page, team, target)
  await expect(entries(page)).toHaveCount(1)
  await expect(entries(page)).toContainText('Taken over from the table history.csv on')

  // the kill switch: read and removed, nothing more
  await setFlag('specs.past_versions', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await openHistory(page, team, target)
      await expect(entries(page)).toHaveCount(1)
      await expect(part(page).locator('[data-past-versions-open]')).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await expect(entries(page).locator('[data-past-version-remove]')).toBeVisible()
  } finally {
    await setFlag('specs.past_versions', '--remove-deny-org', team.orgSlug)
  }
})

/** The organisation's shared AI connection to the scripted model, its agent's default. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  await client.call('ai.connections.create', {
    params,
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params })
  const { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', { params, body: { expectedVersion: policy.version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the agent reads three signatures in a Word file; a person writes the day it leaves open and confirms them; the phase stays as it was', async ({ page, browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    // runner containers coming and going change Docker's networks under the pages
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    let prompt = ''
    const signature = (row: string, approvedBy: string, written: string, day: string | null, meaning: string) => ({ row, version: '2.0', date: null, author: null, approvedBy, approvedOn: { written, day }, meaning })
    const model = await scriptedModel(body => {
      const asked = lastUserText(body)
      if (!asked.includes('<untrusted_file ')) return undefined
      prompt = asked
      const found = [
        signature('Released for production | K. Weber | 12 March 2023 | signed', 'K. Weber', '12 March 2023', '2023-03-12', 'Released for production'),
        signature('Product owner | Amélie O’Brien-Şahin | 14.03.2023 | signed', 'Amélie O’Brien-Şahin', '14.03.2023', '2023-03-14', 'Product owner'),
        signature('Works council | J. Moreau | 03/04/2023 | signed', 'J. Moreau', '03/04/2023', null, 'Works council'),
        signature('CEO | M. Invented | 1 May 2023', 'M. Invented', '1 May 2023', '2023-05-01', 'CEO'),
      ]
      return { content: `I read the table.\n\n\`\`\`json\n${JSON.stringify({ entries: found })}\n\`\`\`\n` }
    })
    const team = await specsTeam(browser, [])
    await shareConnection(team, model)
    const target = await editorSpec(team, {})
    const approvals = () => clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
    const before = await approvals()
    const fileId = await addFile(page, team, target.project, SIGNED, 'signatures.docx')
    await openHistory(page, team, target)
    await part(page).locator('[data-past-versions-open]').click()
    await dialog(page).locator(`[data-choice="${fileId}"]`).check()
    await dialog(page).locator('[data-past-agent-read]').click()
    await expect(dialog(page).locator('[data-past-agent]')).toContainText(en('specs.pastVersions.agent.reading'))
    const waiting = dialog(page).locator('[data-past-proposal]')
    await expect(waiting).toHaveCount(3, { timeout: 300_000 })
    await expect(dialog(page)).not.toContainText('M. Invented')
    expect(prompt).toContain('| Released for production | K. Weber | 12 March 2023 | signed |')
    await expect(entries(page)).toHaveCount(0)

    await dialog(page).locator('[data-past-take-all="2"]').click()
    await expect(said(page)).toHaveText('2 entries taken over.')
    await expect(waiting).toHaveCount(1)
    await waiting.locator('[data-past-proposal-correct]').click()
    await waiting.locator('[data-past-field="approvedOn"]').fill('2023-04-03')
    await waiting.locator('[data-past-proposal-take]').click()
    await expect(waiting).toHaveCount(0)
    await dialog(page).locator('[data-past-versions-close]').click()
    await expect(entries(page)).toHaveCount(3)
    // the day is the person's word and not the document's, and the entry says so
    await expect(entries(page).first()).toContainText('Approved by J. Moreau on Apr 3, 2023, as a person wrote it down. It stands for: Works council.')
    await expect(entries(page).first()).toContainText('Not as in the original, corrected by the person who took it over: Day of the approval.')
    await expect(entries(page).nth(1)).toContainText('on Mar 14, 2023, as written in the document. It stands for: Product owner.')
    expect(await approvals()).toEqual(before)
  })
})
