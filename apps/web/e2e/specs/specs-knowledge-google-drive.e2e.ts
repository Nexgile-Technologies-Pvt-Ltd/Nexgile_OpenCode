/**
 * SRC-12 (#915): Google Drive from the key file to a file that is found, on the local stack with its made-up Google
 * (`infra/dev/fake-documents.ts`) and the real worker:
 *
 * - **Connecting**, at 320 px too: the form asks for a name and the key file, which is chosen or pasted; another file is
 *   named before anything is sent. A Manager of a drive is a question first: no role above Contributor is needed. The card has the account, its drives, the closed one, and in which ones it is told who may
 *   open a file; the key is nowhere afterwards. Another key takes the place of one that Google refuses.
 * - **Choosing**, by keyboard: the shared drives and their folders, a drive that keeps its viewers from downloading, a folder
 *   of limited access, folders left out, the numbers with their reasons, and the copies: a Doc, a Sheet and Slides are found by
 *   what is in their tables and hidden sheets, and lead to Google.
 * - **What changes there** comes with the next sync: a new file, a renamed one, one in the bin.
 * - **The same people as in Google Drive**: a file with two readers is found by these two only, one that a group reads by the
 *   people in it, and who is taken away there finds it here no more.
 * axe on each step. What it shares with SharePoint is tested by specs-knowledge-sharepoint.e2e.ts. Each test has its own
 * account and drives on the shared fake.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const MEMBER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)
const c = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.choose.${key}`, values)
const p = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.places.${key}`, values)
const r = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.readers.${key}`, values)
const JOBS_MS = 60_000

async function order<T = unknown>(command: 'google' | 'drive' | 'drivefile', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A service account of this test alone, with one drive it reads. */
async function ownGoogle() {
  const tag = randomUUID().slice(0, 8)
  const account = `reader-${tag}`
  const key = () => order<{ email: string; keyFile: string }>('google', { account })
  const drive = (name: string, more: Record<string, unknown> = {}) => order<{ address: string }>('drive', { drive: `${name} ${tag}`, account, ...more })
  const { email, keyFile } = await key()
  /** A group of this test alone; answers its name. */
  const group = async (name: string, members: readonly string[]) => (await order('google', { group: `${name} ${tag}`, members }), `${name} ${tag}`)
  return { group, tag, account, email, keyFile, key, drive, handbook: `Handbook ${tag}`, file: (path: string, more: Record<string, unknown>) => order<{ id: string }>('drivefile', { drive: `Handbook ${tag}`, path, ...more }) }
}

async function switchOn(team: SpecsTeam): Promise<void> {
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
}

const dialog = (page: Page, name = 'choose-place') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const add = (page: Page) => page.locator('[data-knowledge-connect]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-connected]').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) })
const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const filesOf = async (team: SpecsTeam, projectId: string) => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId } })).items

async function fits320(page: Page) {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize(before)
}

/** Presses Tab until `selector` has the focus, then Enter. */
async function enter(page: Page, selector: string, max = 60) {
  for (let i = 0; i < max; i += 1) {
    if (await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, selector)) return page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab did not reach ${selector}`)
}

test('an Owner connects Google Drive with a key file, reads which drive is closed, and replaces a key that Google refuses', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  // a refused key and the question about an account that could do more than it needs
  consoleGuard.allow(/status of (?:400|409)/)
  const team = await specsTeam(browser, [])
  const google = await ownGoogle()
  await google.drive('Handbook')
  await google.drive('Finance', { viewersDownload: false })
  await google.drive('Team', { role: 'organizer', members: [{ group: await google.group('Crew', [EDITOR]) }] })
  const secret = (JSON.parse(google.keyFile) as { private_key: string }).private_key.split('\n')[5]!
  const sent: string[] = []
  page.on('request', (request) => {
    if ((request.postData() ?? '').includes(secret)) sent.push(`${request.method()} ${new URL(request.url()).pathname.split('/').at(-1)}`)
  })
  const submit = dialog(page, 'connect').getByRole('button', { name: w('connect'), exact: true })
  const card = page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name: 'Our drives', exact: true }) })

  await page.goto(`/o/${team.orgSlug}/settings/connections`)
  await page.getByRole('button', { name: w('connectTitle') }).click()
  await page.locator('[data-choice="kind:google_drive"]').check()
  await expect(page.locator('[data-connection-rights="google_drive"] [data-right]')).toHaveCount(6)
  await expect(page.locator('[data-connection-rights="google_drive"] [data-connection-guide]')).toHaveAttribute('href', '/guides/connect-google-drive')
  // nobody types an address or a drive in
  for (const other of ['address', 'places', 'token', 'secret']) await expect(field(page, other)).toHaveCount(0)
  await fits320(page)
  await submit.click()
  await expect(dialog(page, 'connect').getByText(w('google.keyMissing')).last()).toBeVisible()

  await field(page, 'name').fill('Our drives')
  const file = page.locator('[data-connection-key-file]')
  await file.setInputFiles({ name: 'client_secret.json', mimeType: 'application/json', buffer: Buffer.from('{"installed":{"client_id":"x"}}') })
  await expect(dialog(page, 'connect').getByText(w('google.keyInvalid')).last()).toBeVisible()
  await file.setInputFiles({ name: 'holiday.json', mimeType: 'application/json', buffer: Buffer.alloc(20_000_000, 'x') })
  await expect(field(page, 'keyFile')).toHaveValue('holiday.json')
  await expectNoSeriousViolations(page)
  expect(sent).toEqual([])
  await file.setInputFiles({ name: 'fabrikam-docs.json', mimeType: 'application/json', buffer: Buffer.from(google.keyFile) })
  await expect(field(page, 'keyFile')).toHaveValue(google.keyFile)
  await expect(dialog(page, 'connect').getByText(w('google.keyInvalid'))).toHaveCount(0)
  await submit.click()

  const question = page.locator('[data-excess-question]')
  await expect(question).toContainText(w('google.writes', { places: `Team ${google.tag}` }))
  await expectNoSeriousViolations(page)
  await google.drive('Team', { role: 'writer' })
  await page.getByRole('button', { name: w('back'), exact: true }).click()
  await expect(field(page, 'keyFile')).toBeFocused()
  await submit.click()
  await expect(dialog(page, 'connect')).toHaveCount(0)

  await expect(card).toHaveAttribute('data-connection-state', 'ok')
  await expect(card).toContainText(google.email)
  await expect(card.locator('[data-place-access="read"]')).toHaveCount(2)
  await expect(card.locator('[data-place-access="none"]')).toContainText(w('google.noAccess', { name: `Finance ${google.tag}` }))
  // a Viewer is not told who may open a file, a Contributor is; who is in a group needs a role in the company
  const readers = card.locator('[data-connection-finding="readers"]')
  await expect(readers).toContainText(w('readers.missing', { rights: 'Groups Reader' }))
  await expect(readers).toContainText(w('readers.closedDrives', { places: `Handbook ${google.tag}` }))
  await expect(readers).toContainText(w('readers.groupsOfDrives', { places: `Team ${google.tag}` }))
  await expect(readers).toContainText(w('readers.writable', { places: `Team ${google.tag}` }))
  await fits320(page)
  // the key went out with the two tries of the form, and is nowhere else
  expect(sent).toEqual(['POST knowledge-connections', 'POST knowledge-connections'])
  expect(await page.content()).not.toContain(secret)
  expect(await browserStorageText(page)).not.toContain(secret)

  // Google refuses the key: the card says so, and takes another, pasted this time
  await order('google', { account: google.account, revoke: true })
  await card.locator('[data-connection-action="check"]').click()
  await expect(card).toHaveAttribute('data-connection-state', 'failing')
  await expect(card).toContainText(w('google.keyRefused'))
  const again = await google.key()
  for (const drive of ['Handbook', 'Team']) await google.drive(drive)
  await card.locator('[data-connection-action="credential"]').click()
  const replace = dialog(page, 'replace-connection-credential')
  const save = replace.getByRole('button', { name: w('credentialSave'), exact: true })
  await field(page, 'keyFile').fill(google.keyFile)
  await save.click()
  await expect(field(page, 'keyFile')).toHaveAttribute('aria-invalid', 'true')
  await expect(replace.getByText(w('google.keyRefused')).last()).toBeVisible()
  await field(page, 'keyFile').fill(again.keyFile)
  await fits320(page)
  await save.click()
  await expect(replace).toHaveCount(0)
  await expect(card).toHaveAttribute('data-connection-state', 'ok')
})

test('a shared drive is chosen by keyboard, its Docs, Sheets and Slides are found, and what changes there comes with the next sync', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Drive', key: 'DRV' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const google = await ownGoogle()
  await google.drive('Handbook')
  await google.drive('Finance', { viewersDownload: false })
  await google.file('Rules/Service levels', { google: 'document' })
  await google.file('Rules/Limits', { google: 'spreadsheet' })
  await google.file('Rules/Terms', { google: 'presentation' })
  await google.file('Rules/Refunds.md', { content: `# Refunds\n\nThe zebra${google.tag} rule: money is returned within 5 days.\n` })
  await google.file('Archive/Old.md', { content: '# Old\n\nNot true any more.\n' })
  await google.file('Film.mp4', { content: 'a film' })
  await google.file('Kept back.md', { content: 'nobody downloads this', block: true })
  await google.file('Salaries/Salaries.md', { content: 'only for some', limit: undefined })
  await google.file('Salaries', { limit: true })
  await switchOn(team)
  await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'google_drive', name: 'Our drives', credential: { serviceAccountKey: google.keyFile } } }, { idempotencyKey: randomUUID() })
  const mine = row(page, google.handbook)
  const total = dialog(page).locator('[data-counted-total]')

  await test.step('the drives, a closed one with what to do, and a folder that is closed', async () => {
    await openShown(page, team, knowledge(team, project.key), add(page))
    await enter(page, '[data-knowledge-connect]')
    await expect(dialog(page).locator('[data-place-here]')).toHaveText(p('drives.top'))
    const closed = dialog(page).locator('[data-place-closed]')
    await expect(closed).toContainText(p('drives.closed', { name: `Finance ${google.tag}` }))
    await expect(closed).toContainText(p('drives.closedDrive'))
    await expect(closed.locator('[data-place-guide]')).toHaveAttribute('href', '/guides/connect-google-drive')
    await expect(closed.locator('button')).toHaveCount(0)
    // there is no address to look up
    await expect(dialog(page).locator('[data-place-other]')).toHaveCount(0)
    await fits320(page)
    await enter(page, '[data-choose-count]')
    await expect(dialog(page).locator('[data-error-summary]')).toContainText(c('place.requiredDrive'))
    await expect(dialog(page).locator('[data-error-summary]')).toContainText('Place in Google Drive')
    await expect(dialog(page).locator('[data-place-here]')).toBeFocused()
    await enter(page, '[data-place-open]')
    await expect(dialog(page).locator('[data-place-here]')).toHaveText(google.handbook)
    await expect(dialog(page).locator('[data-place="folder"]')).toHaveCount(3)
    await expect(dialog(page).locator('[data-place-closed]')).toContainText(p('drives.closedFolder', { account: google.email }))
    await fits320(page)
  })

  await test.step('all of it but a folder, and its numbers before anything is copied', async () => {
    await expect(dialog(page).locator('[data-place-choose-here]')).toHaveText(p('drives.choose'))
    await enter(page, '[data-place-choose-here]')
    await expect(dialog(page).locator('[data-place-chosen]')).toHaveText(google.handbook)
    await enter(page, '[data-place-folders-toggle]')
    await dialog(page).getByRole('checkbox', { name: 'Archive' }).focus()
    await page.keyboard.press('Space')
    await expect(dialog(page).locator('[data-place-left-out]')).toContainText('Archive')
    await enter(page, '[data-choose-count]')
    await expect(total).toContainText('7 files', { timeout: JOBS_MS })
    await expect(total).toContainText('3 left out')
    const left = await dialog(page).locator('[data-left-out]').evaluateAll((all) => all.map((el) => el.getAttribute('data-left-out')))
    expect(left.sort()).toEqual(['blocked', 'filter_folder', 'unsupported_type'])
    // Google says no size of a Doc
    await expect(dialog(page)).toContainText(p('count.sizeUnknown_other', { number: 3 }))
    await expect(dialog(page)).toContainText('The same people as in Google Drive')
    expect(await filesOf(team, project.id)).toEqual([])
    await fits320(page)
  })

  await test.step('copied for everyone: the table of the Doc and the hidden sheet are found, and lead to Google', async () => {
    await dialog(page).locator('[data-choice="readers:everyone"]').check()
    await dialog(page).locator('[data-readers-sure]').check()
    await enter(page, '[data-choose-start]')
    await expect(dialog(page)).toHaveCount(0)
    await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
    await expect(async () => {
      expect((await filesOf(team, project.id)).map((f) => `${f.name} ${f.status}`).sort()).toEqual(['Limits.xlsx ready', 'Refunds.md ready', 'Service levels.docx ready', 'Terms.pptx ready'])
    }).toPass({ timeout: JOBS_MS })
    const viewer = team.people[VIEWER]!.page
    for (const who of [page, viewer]) {
      await openShown(who, team, knowledge(team, project.key), who.locator('[data-knowledge-search]'))
      const hits = who.locator('[data-knowledge-hits]')
      for (const [words, name] of [['Weekdays only', 'Service levels.docx'], ['Internal', 'Limits.xlsx'], ['Lyon asks', 'Terms.pptx'], [`zebra${google.tag}`, 'Refunds.md']] as const) {
        await who.locator('[data-knowledge-search]').fill(words)
        await who.keyboard.press('Enter')
        await expect(hits).toContainText(name)
      }
      await expect(hits.getByRole('link', { name: /original of Refunds\.md/ })).toHaveAttribute('href', /^https:\/\/drive\.google\.com\/file\/d\//)
      await expectNoSeriousViolations(who)
    }
    // who may only read or write files here chooses no place
    for (const email of [EDITOR, VIEWER]) await expect(add(team.people[email]!.page)).toHaveCount(0)
  })

  await test.step('a new file, a renamed one and one in the bin', async () => {
    await google.file('Rules/New.md', { content: '# New\n\nMade up.\n' })
    await google.file('Rules/Limits', { rename: 'Limits of 2027' })
    await google.file('Rules/Refunds.md', { trash: true })
    await openShown(page, team, knowledge(team, project.key), mine)
    // two syncs of a person are five minutes apart; the first came by itself. On a busy machine this one may take longer
    // than the wait below, and pressed again it is refused
    consoleGuard.allow(/\/knowledge-sources\/[0-9a-f-]+\/sync$/)
    await expect(async () => {
      await mine.locator('[data-knowledge-sync-now]').click({ timeout: 2000 })
      await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('1 no longer at the source', { timeout: 15_000 })
    }).toPass({ timeout: JOBS_MS })
    const files = await filesOf(team, project.id)
    expect(files.map((f) => `${f.name}${f.source?.state === 'withdrawn' ? ' withdrawn' : ''}`).sort()).toEqual(['Limits of 2027.xlsx', 'New.md', 'Refunds.md withdrawn', 'Service levels.docx', 'Terms.pptx'])
  })
})

/** As if the permissions of the organisation's copies had been read two hours ago. */
async function readBefore(team: SpecsTeam): Promise<void> {
  await platformScript(['-e', [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    `await sql\`update knowledge_files set access_checked_at = now() - interval '2 hours' where org_id = ${'$'}{${JSON.stringify(team.orgId)}} and access_checked_at is not null\``,
    'await sql.end()',
  ].join('\n')])
}

test('a file with two readers is found by these two only, one for a group by the people in it, and a lost right is lost here', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: ADMIN, orgRole: 'admin' },
    { email: EDITOR, orgRole: 'editor' },
    { email: MEMBER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Drive', key: 'DRV' })
  for (const email of [EDITOR, MEMBER, VIEWER]) await addProjectMember(team, project.id, email, 'viewer')
  const google = await ownGoogle()
  const word = `quokka${google.tag}`
  await order('google', { account: google.account, groups: true })
  await google.drive('Handbook', { role: 'writer', members: [{ group: await google.group('Crew', [EDITOR, MEMBER]) }] })
  await google.file('Rota.md', { content: `# Rota\n\nThe ${word} rule of the rota.\n` })
  await google.file('Board/Merger.md', { content: `# Merger\n\nThe ${word} rule of the merger.\n` })
  // only these two, and the account that copies it
  await google.file('Board', { limit: true, share: [EDITOR, VIEWER] })
  await google.file('Board', { share: [{ account: google.account }], role: 'writer' })
  await switchOn(team)
  await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'google_drive', name: 'Our drives', credential: { serviceAccountKey: google.keyFile } } }, { idempotencyKey: randomUUID() })
  const pages = Object.fromEntries([ADMIN, EDITOR, MEMBER, VIEWER].map((email) => [email, team.people[email]!.page])) as Record<string, Page>
  const admin = pages[ADMIN]!
  const connected = (page: Page) => row(page, google.handbook)

  await openShown(admin, team, knowledge(team, project.key), add(admin))
  await add(admin).click()
  await dialog(admin).locator('[data-place-open]').first().click()
  await dialog(admin).locator('[data-place-choose-here]').click()
  await dialog(admin).locator('[data-choose-count]').click()
  await expect(dialog(admin).locator('[data-counted-total]')).toContainText('2 files', { timeout: JOBS_MS })
  await expect(dialog(admin).locator('[data-choice="readers:source"]')).toBeChecked()
  await expect(dialog(admin)).toContainText('The same people as in Google Drive')
  await fits320(admin)
  await dialog(admin).locator('[data-choose-start]').click()
  await expect(connected(admin)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })

  /** The files that a person sees, and those that a search finds for them. */
  const finds = async (email: string) => {
    const page = pages[email]!
    await reloadShown(page, team, connected(page))
    await page.locator('[data-knowledge-search]').fill(word)
    await page.locator('[data-knowledge-search-submit]').click()
    const hits = page.locator('[data-knowledge-hits]')
    await expect(hits.or(page.locator('[data-knowledge-no-hits]')).first()).toBeVisible({ timeout: 15_000 })
    const text = (await hits.isVisible()) ? await hits.innerText() : ''
    return { files: await page.locator('[data-knowledge-file]').count(), hits: ['rota', 'merger'].filter((name) => text.includes(`rule of the ${name}`)) }
  }
  for (const email of [EDITOR, MEMBER, VIEWER]) await openShown(pages[email]!, team, knowledge(team, project.key), connected(pages[email]!))
  await expect(async () => expect(await finds(EDITOR)).toEqual({ files: 2, hits: ['rota', 'merger'] })).toPass({ timeout: 90_000 })
  expect(await finds(VIEWER)).toEqual({ files: 1, hits: ['merger'] })
  expect(await finds(MEMBER)).toEqual({ files: 1, hits: ['rota'] })
  // the Admin connected it, and is let in to no file there
  expect(await finds(ADMIN)).toEqual({ files: 0, hits: [] })
  await expect(connected(admin).locator('[data-knowledge-readers-you="no_match"]')).toHaveText(r('you.noMatch', { system: 'Google Drive' }))
  for (const email of [MEMBER, ADMIN]) await expect(pages[email]!.getByText('Merger')).toHaveCount(0)
  await pages[VIEWER]!.locator('[data-knowledge-file-readers-toggle]').click()
  await expect(pages[VIEWER]!.locator('[data-knowledge-file-readers-words]')).toHaveText(r('file.source_other', { number: 2, system: 'Google Drive' }))
  for (const email of [VIEWER, ADMIN]) await fits320(pages[email]!)

  // taken away there: the next search asks again once the answer is older than an hour
  await google.file('Board', { unshare: [VIEWER] })
  await readBefore(team)
  await expect(async () => expect(await finds(VIEWER)).toEqual({ files: 0, hits: [] })).toPass({ timeout: 60_000 })
  expect(await finds(EDITOR)).toEqual({ files: 2, hits: ['rota', 'merger'] })
})
