/**
 * DRD-14 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`), with the made-up meeting of two people
 * of the unit tests (30 seconds):
 *
 * - While recordings are off for the organisation, an MP3 is refused as any other type is, and nothing on the page speaks of
 *   recordings. With them on, picking one opens the question whether everyone in it agreed: without the tick nothing can be
 *   uploaded, Cancel and Escape upload nothing, and the server refuses a request without the word too.
 * - Without the speech models the upload says that recordings cannot be written down here, and which file to use instead.
 * - With them (`bun run models:fetch-speech`, 700 MB; skipped otherwise): the row says that it is written down, then the text
 *   is there with a time and a speaker for each turn, the recording is gone, and a search hit names the time. An Editor names
 *   the speakers with the keyboard on a phone's width, and who had the same question open is told; a Viewer sees who said that
 *   everyone agreed, and changes nothing.
 * - "Keep recordings" on the organisation's Knowledge settings page: a kept recording is downloaded by a Viewer, and an
 *   Editor deletes it, whose text stays.
 * - The transcript that Teams writes (.vtt) needs none of this: it is read at once, and its hit names the time.
 * axe on each step.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { en } from '../support/session-checks.ts'
import { isStorage } from '../support/storage.ts'
import { expectStatus, listed, openFile, panel, searchFor, showFacts } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const REPOSITORY = join(import.meta.dirname, '../../../..')
const HAS_MODELS = existsSync(join(REPOSITORY, 'infra/.data/models/parakeet-tdt-0.6b-v3'))
const MEETING = readFileSync(join(REPOSITORY, 'apps/platform-api/src/knowledge/recordings/__tests__/fixtures/meeting.mp3'))
const TEAMS = readFileSync(join(REPOSITORY, 'packages/file-readers/src/__tests__/fixtures/teams.vtt'))
/** Half a minute is written down within this: the models start first. */
const WRITTEN_MS = 180_000
const FLAG = 'specs.knowledge_recordings'

const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.recordings.${key}`, values)
const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const settingsPath = (orgSlug: string) => `/o/${encodeURIComponent(orgSlug)}/settings/knowledge`
const question = (page: Page) => page.locator('dialog[data-settings-dialog="recordings-agreed"]')
const speakers = (page: Page) => page.locator('dialog[data-settings-dialog="speakers"]')
const noWiderThanScreen = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

const recording = (name: string) => ({ name, mimeType: 'audio/mpeg', buffer: MEETING })
const pick = (page: Page, ...files: Array<{ name: string; mimeType: string; buffer: Buffer }>) => page.locator('[data-knowledge-file-input]').setInputFiles(files)

/** The feature is behind a rollout flag; the service reads it again every 10 seconds. */
async function switchOn(team: SpecsTeam): Promise<void> {
  await setFlag(FLAG, '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[FLAG], { timeout: 30_000 }).toBe(true)
}

async function teamOf(browser: Parameters<Parameters<typeof test>[2]>[0]['browser'], specsTeam: Parameters<Parameters<typeof test>[2]>[0]['specsTeam']) {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  return { team, project, editor: team.people[EDITOR]!.page, viewer: team.people[VIEWER]!.page, path: knowledgePath(team.orgSlug, project.key) }
}

async function hits(page: Page, query: string) {
  return searchFor(page, query)
}

async function agree(page: Page) {
  await question(page).locator('[data-recordings-agree]').check()
  await question(page).locator('[data-recordings-upload]').click()
  await expect(question(page)).toHaveCount(0)
}

test('no recording is uploaded while recordings are off, nor without the word that everyone in it agreed', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const { team, project, editor, path } = await teamOf(browser, specsTeam)
  const uploads: string[] = []
  editor.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/knowledge/files')) uploads.push(r.postData() ?? '')
  })
  await openShown(editor, team, path, panel(editor))
  await expect(panel(editor)).not.toContainText(words('add'))
  await expect(editor.locator('[data-knowledge-file-input]')).not.toHaveAttribute('accept', /audio|\.mp4/)
  await pick(editor, recording('kickoff.mp3'))
  await expect(panel(editor).getByText(en('specs.knowledge.pick.type', { name: 'kickoff.mp3' }))).toBeVisible()
  await expect(question(editor)).toHaveCount(0)

  await switchOn(team)
  await reloadShown(editor, team, panel(editor))
  await expect(panel(editor)).toContainText(words('add'))
  await expect(editor.locator('[data-knowledge-file-input]')).toHaveAttribute('accept', /audio\/mpeg.*\.mp4/)
  await pick(editor, recording('kickoff.mp3'), { name: 'agenda.md', mimeType: 'text/markdown', buffer: Buffer.from('# Agenda') })
  await expect(question(editor)).toContainText(words('agree.title'))
  await expect(question(editor).locator('[data-recordings-picked="1"]')).toContainText('kickoff.mp3')
  await expect(question(editor).locator('[data-recordings-others]')).toHaveText(words('agree.others_one', { count: 1 }))
  await expect(question(editor).locator('[data-recordings-keeps="false"]')).toHaveText(words('agree.deletes'))
  await expect(question(editor).locator('[data-recordings-upload]')).toBeDisabled()
  await expectNoSeriousViolations(editor)
  await editor.setViewportSize({ width: 320, height: 720 })
  await noWiderThanScreen(editor)
  await expectNoSeriousViolations(editor)
  await editor.setViewportSize({ width: 1280, height: 800 })
  await question(editor).locator('[data-recordings-cancel]').click()
  await expect(question(editor)).toHaveCount(0)

  // the same file can be picked again; Enter without the tick sends nothing, and Escape closes
  await pick(editor, recording('kickoff.mp3'))
  await expect(question(editor)).toBeVisible()
  await question(editor).locator('[data-recordings-agree]').focus()
  await editor.keyboard.press('Enter')
  await expect(question(editor)).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(question(editor)).toHaveCount(0)
  expect(uploads).toEqual([])
  await expect(listed(editor, 'kickoff.mp3')).toHaveCount(0)
  await expect(listed(editor, 'agenda.md')).toHaveCount(0)

  // the server asks for the word itself, where it could write a recording down
  const without = clientOf(team, team.people[EDITOR]!).call('specs.knowledge.project.upload', {
    params: { orgId: team.orgId, projectId: project.id },
    body: { files: [{ name: 'kickoff.mp3', contentType: 'audio/mpeg', sizeBytes: MEETING.length, sha256: '0'.repeat(64) }] },
  })
  await expect(without).rejects.toMatchObject({ code: HAS_MODELS ? 'recording_not_agreed' : 'unsupported_media_type' })
  if (HAS_MODELS) return

  await pick(editor, recording('kickoff.mp3'))
  team.people[EDITOR]!.consoleGuard.allow(/415/)
  await agree(editor)
  await expect(panel(editor).getByText(words('errors.notHere'))).toBeVisible()
  await expect(listed(editor, 'kickoff.mp3')).toHaveCount(0)
})

test('a recording is written down with who speaks and when, then it is deleted; its speakers get their names', async ({ browser, specsTeam }) => {
  test.skip(!HAS_MODELS, 'needs the speech models: bun run models:fetch-speech')
  test.setTimeout(360_000)
  const { team, project, editor, viewer, path } = await teamOf(browser, specsTeam)
  await switchOn(team)
  await openShown(editor, team, path, panel(editor))
  await pick(editor, recording('kickoff.mp3'))
  await agree(editor)
  const file = await openFile(editor, 'kickoff.mp3')
  await expect(file.locator('[data-bar-part="state"]')).toContainText(/Waiting to be written down|Written down: 0 of 1 min/)
  await expect(file.locator('[data-knowledge-file-reading]')).toContainText(en('specs.knowledge.page.readingLong'))
  await expect(file.locator('[data-knowledge-recording="waiting"]')).toContainText('Eddie Editor said that everyone in the recording agreed')
  await expect(file.locator('[data-knowledge-recording]')).toContainText(words('closed_other', { count: 7 }))
  await expectNoSeriousViolations(editor)
  // nobody opens it before its text is there
  const orgFile = async () => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items[0]!
  const waiting = await orgFile()
  if (waiting.status === 'processing') expect((await viewer.request.get(`/api/v1/orgs/${team.orgId}/knowledge/${waiting.id}/recording`)).status()).toBe(404)

  await expectStatus(editor, 'kickoff.mp3', 'ready', WRITTEN_MS)
  await expect(file.locator('[data-knowledge-recording="written"]')).toContainText(words('deleted'))
  await expect(file.locator('[data-knowledge-reading-note]')).toContainText(en('specs.knowledge.reading.transcribed'))
  await expect(file.locator('[data-knowledge-recording-download]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)
  const found = await hits(editor, 'parcel delivered')
  await expect(found.first()).toContainText('00:00:0')
  await expect(found.first()).toContainText('Speaker 2')

  await openFile(editor, 'kickoff.mp3')

  // named with the keyboard, on a phone's width; two speakers may be one person, and nothing typed changes nothing
  await editor.setViewportSize({ width: 320, height: 720 })
  await showFacts(editor)
  await file.locator('[data-knowledge-speakers]').focus()
  await editor.keyboard.press('Enter')
  await expect(speakers(editor).locator('[data-speaker]')).toHaveCount(2)
  await expect(speakers(editor).locator('[data-speaker="Speaker 1"]')).toContainText(words('speakers.turns_other', { count: 2, at: '00:00:00' }))
  await noWiderThanScreen(editor)
  await expectNoSeriousViolations(editor)
  await speakers(editor).locator('[data-speaker="Speaker 1"] input').focus()
  await editor.keyboard.type('—')
  await editor.keyboard.press('Enter')
  await expect(speakers(editor).locator('[data-speaker="Speaker 1"]')).toContainText(words('speakers.invalid'))
  await expect(speakers(editor).locator('[data-speaker="Speaker 1"] input')).toBeFocused()
  await expectNoSeriousViolations(editor)
  const second = await editor.context().newPage()
  await openShown(second, team, path, panel(second))
  await (await openFile(second, 'kickoff.mp3')).locator('[data-knowledge-speakers]').click()
  await speakers(second).locator('[data-speaker="Speaker 1"] input').fill('Berta')
  await speakers(editor).locator('[data-speaker="Speaker 1"] input').fill('Zoë Šimková')
  await speakers(editor).locator('[data-speaker="Speaker 2"] input').fill('田中 花子')
  await editor.keyboard.press('Enter')
  await expect(speakers(editor)).toHaveCount(0)
  // who had the same question open is told, and sees the names once the text was read again
  team.people[EDITOR]!.consoleGuard.allow(/409/)
  await speakers(second).locator('[data-speakers-save]').click()
  await expect(speakers(second)).toContainText(words('speakers.changed'), { timeout: 30_000 })
  await expect(speakers(second).locator('[data-speaker]').first()).toHaveAttribute('data-speaker', 'Zoë Šimková')
  await second.close()
  await expectStatus(editor, 'kickoff.mp3', 'ready')
  await noWiderThanScreen(editor)
  await editor.setViewportSize({ width: 1280, height: 800 })
  await expect(async () => {
    const named = await hits(editor, 'parcel delivered')
    await expect(named.first()).toContainText('田中 花子', { timeout: 2_000 })
  }).toPass({ timeout: 60_000 })
  await expect(await hits(editor, 'Šimková')).not.toHaveCount(0)

  // a Viewer reads the same, and changes nothing
  await openShown(viewer, team, path, panel(viewer))
  const theirs = await openFile(viewer, 'kickoff.mp3')
  await expect(theirs.locator('[data-knowledge-recording="written"]')).toContainText('Eddie Editor said that everyone in the recording agreed')
  await expect(theirs.locator('[data-knowledge-speakers], [data-knowledge-recording-delete]')).toHaveCount(0)
  await expectNoSeriousViolations(viewer)
})

test('the connection goes away while a recording goes up: it goes on by itself, once, with the word that everyone in it agreed', async ({ browser, specsTeam }) => {
  test.skip(!HAS_MODELS, 'needs the speech models: bun run models:fetch-speech')
  test.setTimeout(180_000)
  const { team, project, editor, path } = await teamOf(browser, specsTeam)
  team.people[EDITOR]!.consoleGuard.allow(/ERR_CONNECTION_RESET|ERR_NETWORK/)
  team.people[EDITOR]!.consoleGuard.allow(OFFLINE_ERRORS)
  await switchOn(team)
  await openShown(editor, team, path, panel(editor))
  let tries = 0
  await editor.route(isStorage, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    if (++tries > 1) return route.continue()
    // in the middle of the first try
    await editor.context().setOffline(true)
    await route.abort('connectionreset')
  })
  await pick(editor, recording('kickoff.mp3'))
  await agree(editor)
  await expect(panel(editor)).toContainText(en('specs.knowledge.adding.away'), { timeout: 20_000 })
  await expect(question(editor)).toHaveCount(0)
  await editor.context().setOffline(false)

  const file = await openFile(editor, 'kickoff.mp3')
  await expect(file.locator('[data-knowledge-recording]')).toContainText('Eddie Editor said that everyone in the recording agreed')
  await expect(question(editor)).toHaveCount(0)
  const { items } = await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  expect(items.map((f) => [f.name, f.currentVersion])).toEqual([['kickoff.mp3', 1]])
  expect(tries).toBe(2)
})

test('the organisation keeps its recordings: a Viewer downloads one, an Editor deletes it, and its text stays', async ({ page, browser, specsTeam }) => {
  test.skip(!HAS_MODELS, 'needs the speech models: bun run models:fetch-speech')
  test.setTimeout(360_000)
  const { team, editor, viewer, path } = await teamOf(browser, specsTeam)
  // off for the organisation: no card
  await openShown(page, team, settingsPath(team.orgSlug), panel(page))
  await expect(page.locator('[data-keep-recordings]')).toHaveCount(0)
  await switchOn(team)
  await reloadShown(page, team, page.locator('[data-keep-recordings-switch]'))
  await page.locator('[data-keep-recordings-switch]').focus()
  await page.keyboard.press('Space')
  await expect(page.locator('[data-keep-recordings="on"]')).toContainText(words('keep.savedOn'))
  await expectNoSeriousViolations(page)
  await openShown(editor, team, settingsPath(team.orgSlug), editor.locator('[data-keep-recordings]'))
  await expect(editor.locator('[data-keep-recordings-read-only]')).toHaveText(words('keep.onReadOnly'))
  await expect(editor.locator('[data-keep-recordings-switch]')).toHaveCount(0)

  await openShown(editor, team, path, panel(editor))
  await pick(editor, recording('kickoff.mp3'))
  await expect(question(editor).locator('[data-recordings-keeps="true"]')).toHaveText(words('agree.keeps'))
  await agree(editor)
  const file = await openFile(editor, 'kickoff.mp3')
  await expectStatus(editor, 'kickoff.mp3', 'ready', WRITTEN_MS)
  await expect(file.locator('[data-knowledge-recording]')).toContainText(words('kept'))

  await openShown(viewer, team, path, panel(viewer))
  const theirs = await openFile(viewer, 'kickoff.mp3')
  await expect(theirs.locator('[data-knowledge-recording-delete]')).toHaveCount(0)
  const started = viewer.waitForEvent('download')
  await theirs.locator('[data-knowledge-recording-download]').click()
  const download = await started
  expect(download.suggestedFilename()).toBe('kickoff.mp3')
  expect(readFileSync(await savedAt(download)).equals(MEETING)).toBe(true)
  const link = (await theirs.locator('[data-knowledge-recording-download]').getAttribute('href'))!

  await file.locator('[data-knowledge-recording-delete]').click()
  await expect(file).toContainText(words('deleteAsk'))
  await expectNoSeriousViolations(editor)
  await file.locator('[data-knowledge-recording-delete-confirm]').click()
  await expect(file.locator('[data-knowledge-recording]')).toContainText(words('deleted'))
  await expectStatus(editor, 'kickoff.mp3', 'ready')
  await expect(file.locator('[data-knowledge-recording-delete]')).toHaveCount(0)
  await expect((await hits(editor, 'parcel delivered')).first()).toContainText('Speaker 2')
  // an address from before says that the recording is gone, and the open page of the Viewer takes its link away
  expect((await viewer.request.get(link)).status()).toBe(404)
  await expect(theirs.locator('[data-knowledge-recording-download]')).toHaveCount(0)
})

test("a transcript that Teams wrote is read at once, with recordings off, and its hit names the time", async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await pick(page, { name: 'kickoff.vtt', mimeType: '', buffer: TEAMS })
  await expect(question(page)).toHaveCount(0)
  const file = await expectStatus(page, 'kickoff.vtt', 'ready')
  await expect(file.locator('[data-knowledge-recording]')).toHaveCount(0)
  const found = await hits(page, 'deposit scaffold')
  await expect(found.first()).toContainText('00:12:3')
  await expectNoSeriousViolations(page)
})
