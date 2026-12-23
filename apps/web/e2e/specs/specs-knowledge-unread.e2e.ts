/**
 * SRC-7 (#910): groups in groups, links and everybody of the company, from a made-up SharePoint and Confluence to a person, and the
 * settings page "Files nobody can read", on the local stack with the real worker copying:
 *
 * - A library with a file for a group in a group in a group, one that is shared with the whole company, one that only a link for
 *   anyone opens, and one with a kind of permission that we do not know. The person in the innermost group finds
 *   the first and nothing else. The Admin finds the three others on the page with the reason and what opens them, and their
 *   names when they ask. The missing right is given: after "Check now" the company finds its file. The person leaves the group, and has
 *   lost theirs at the next reading.
 * - A space of Confluence that opens without an account: everybody in the project reads its pages here.
 * - An Editor and a Viewer have no such page. Nothing to list, a request that fails and one that waits are said in words.
 * - By keyboard alone at 320 px: a source with a long name; nothing is cut off.
 * axe on each step. Every test makes a site or a space of its own on the shared fake, so tests can run beside each other.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const READING = ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All']
const page_ = (key: string, values?: Record<string, string | number>) => en(`web.settings.unreadFiles.${key}`, values)
const why = (reason: string, values?: Record<string, string>) => en(`specs.knowledge.readers.closed.${reason}`, values)

async function order(command: 'app' | 'site' | 'library' | 'file' | 'group' | 'space' | 'page', body: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
}

async function switchOn(team: SpecsTeam): Promise<void> {
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
}

const unread = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/unread-files`
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: page_('title') })
const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const source = (page: Page) => page.locator('[data-knowledge-connected]')
const reasons = (page: Page) => page.locator('[data-unread-reason]').evaluateAll((all) => all.map((el) => el.getAttribute('data-unread-reason')))
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

/** The names of the files a person finds with a search for the word, in the order of this list. */
async function finds(page: Page, team: SpecsTeam, word: string): Promise<string[]> {
  await reloadShown(page, team, source(page))
  await page.locator('[data-knowledge-search]').fill(word)
  await page.locator('[data-knowledge-search-submit]').click()
  const hits = page.locator('[data-knowledge-hits]')
  await expect(hits.or(page.locator('[data-knowledge-no-hits]')).first()).toBeVisible({ timeout: 15_000 })
  const text = (await hits.isVisible()) ? await hits.innerText() : ''
  return ['deep', 'company', 'linked', 'odd', 'orders'].filter((name) => text.includes(`rule of ${name}`))
}

/** As if the permissions had been read 19 hours ago: the daily reading, which looks every minute, has them now. */
async function readAgain(team: SpecsTeam): Promise<void> {
  await platformScript(['-e', [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    `const org = ${JSON.stringify(team.orgId)}`,
    `await sql\`update knowledge_files set access_checked_at = access_checked_at - interval '19 hours' where org_id = ${'$'}{org} and access_state <> 'open'\``,
    `await sql\`update knowledge_principals set members_read_at = members_read_at - interval '19 hours' where org_id = ${'$'}{org}\``,
    `await sql\`update knowledge_sources set readers_next_at = now() where org_id = ${'$'}{org}\``,
    'await sql.end()',
  ].join('\n')])
}

/** An app and a site of this test alone, with the library Documents. */
async function site(permissions: readonly string[] = READING) {
  const tag = randomUUID().slice(0, 8)
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  const path = `/sites/hand-${tag}`
  await order('app', { ...app, permissions })
  await order('site', { site: path, name: `Handbook ${tag}`, app: app.clientId, role: 'fullcontrol' })
  const word = `quagga${tag}`
  return {
    tag, app, word,
    address: `https://fabrikam.sharepoint.com${path}`,
    rights: (more: readonly string[]) => order('app', { ...app, permissions: [...permissions, ...more] }),
    file: (name: string, grants: unknown[]) => order('file', { site: path, library: 'Documents', path: `${name}.md`, content: `# ${name}\n\nThe ${word} rule of ${name.toLowerCase()}.\n`, grants }),
  }
}

/** Connects the library with the answer "as in SharePoint", as a person does it. */
async function connect(page: Page, team: SpecsTeam, key: string, sp: { tag: string; app: { clientId: string; secret: string }; address: string }, name?: string) {
  await switchOn(team)
  await clientOf(team).call(
    'specs.knowledgeConnections.create',
    { params: { orgId: team.orgId }, body: { kind: 'sharepoint', name: 'Contoso', tenant: 'fabrikam.onmicrosoft.test', clientId: sp.app.clientId, credential: { secret: sp.app.secret }, places: [sp.address] } },
    { idempotencyKey: randomUUID() },
  )
  await openShown(page, team, knowledge(team, key), page.locator('[data-knowledge-connect]'))
  await page.locator('[data-knowledge-connect]').click()
  const place = page.locator('dialog[data-settings-dialog="choose-place"]')
  await place.getByRole('button', { name: `Handbook ${sp.tag}`, exact: true }).click()
  await place.getByRole('button', { name: en('specs.knowledge.places.chooseOf', { name: 'Documents' }) }).click()
  await place.locator('[data-choose-count]').click()
  await expect(place.locator('[data-counted-total]')).toBeVisible({ timeout: 60_000 })
  await expect(place.locator('[data-choice="readers:source"]')).toBeChecked()
  if (name) await place.locator('[data-choose-name]').fill(name)
  await place.locator('[data-choose-start]').click()
  await expect(source(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })
}

test('a group in a group in a group reads its file, and the Admin finds the files nobody can read with the reason, and opens one', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  for (const email of [EDITOR, VIEWER]) await addProjectMember(team, project.id, email, 'viewer')
  const sp = await site()
  const [inner, middle, outer] = ['inner', 'middle', 'outer'].map((name) => `${name}-${sp.tag}`)
  await order('group', { name: inner, members: [{ person: EDITOR }] })
  await order('group', { name: middle, members: [{ group: inner }] })
  await order('group', { name: outer, members: [{ group: middle }] })
  await sp.file('Deep', [{ group: outer }])
  await sp.file('Company', [{ link: 'organization' }])
  await sp.file('Linked', [{ link: 'anonymous' }])
  await sp.file('Odd', [{ person: EDITOR }, { unknown: { grantedToV2: { robot: { id: '1', displayName: 'Robot' } } } }])
  const admin = team.people[ADMIN]!.page
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  await connect(admin, team, 'SHP', sp)

  // Who is in the innermost group finds its file, and not one more
  await openShown(editor, team, knowledge(team, 'SHP'), source(editor))
  await expect(async () => expect(await finds(editor, team, sp.word)).toEqual(['deep'])).toPass({ timeout: 90_000 })
  await openShown(viewer, team, knowledge(team, 'SHP'), source(viewer))
  expect(await finds(viewer, team, sp.word)).toEqual([])

  // The Admin comes from the connections to the page. It says why, and what opens each file
  const link = admin.locator('[data-connection-unread]').getByRole('link', { name: page_('title') })
  await openShown(admin, team, `/o/${team.orgSlug}/settings/connections`, link)
  await expectNoSeriousViolations(admin)
  await link.click()
  await expect(heading(admin)).toBeVisible()
  await expect(admin.locator('[data-unread-files]')).toHaveText(page_('total', { files: page_('files_other', { number: 3 }), sources: page_('sources_one', { number: 1 }) }))
  expect((await reasons(admin)).sort()).toEqual(['company_unread', 'only_anyone_link', 'unknown_kind'])
  const reason = (id: string) => admin.locator(`[data-unread-reason="${id}"]`)
  await expect(reason('company_unread')).toContainText('User.Read.All')
  await expect(reason('only_anyone_link')).toContainText(why('onlyAnyoneLink'))
  await expect(admin.getByText('Linked.md')).toHaveCount(0)
  await reason('only_anyone_link').locator('[data-knowledge-closed-toggle]').click()
  await expect(reason('only_anyone_link').locator('[data-knowledge-closed-list] li')).toHaveText(['Linked.md'])
  await reason('unknown_kind').locator('[data-knowledge-closed-toggle]').click()
  await expect(reason('unknown_kind').locator('[data-knowledge-closed-list] li')).toHaveText(['Odd.md'])
  await expectNoSeriousViolations(admin)
  await reason('unknown_kind').locator('[data-knowledge-closed-toggle]').click()
  await expect(admin.getByText('Odd.md')).toHaveCount(0)

  // Its link leads to where the readers of the source are changed, and the same files are listed there with the reason
  await admin.getByRole('link', { name: page_('changeOf', { source: `Handbook ${sp.tag} - Documents` }) }).click()
  await expect(source(admin).locator('[data-knowledge-readers-change]')).toBeVisible()
  await source(admin).locator('[data-knowledge-closed-toggle]').click()
  await expect(source(admin).locator('[data-knowledge-closed-list] li')).toHaveCount(3)
  await expect(source(admin).locator('[data-knowledge-closed-reason="only_anyone_link"]')).toContainText(why('onlyAnyoneLink'))
  await expectNoSeriousViolations(admin)

  // The right is given: after Check now the members of the company find the file
  await sp.rights(['User.Read.All'])
  const check = admin.locator('[data-connection-action="check"]')
  await openShown(admin, team, `/o/${team.orgSlug}/settings/connections`, check)
  await check.click()
  await expect(async () => expect(await finds(viewer, team, sp.word)).toEqual(['company'])).toPass({ timeout: 90_000 })
  expect(await finds(editor, team, sp.word)).toEqual(['deep', 'company'])

  // The person leaves the innermost group: gone at the next reading, and now nobody here is in it
  await order('group', { name: inner, members: [] })
  await readAgain(team)
  await expect(async () => expect(await finds(editor, team, sp.word)).toEqual(['company'])).toPass({ timeout: 90_000 })
  await openShown(admin, team, unread(team), admin.locator('[data-unread-files]'))
  expect((await reasons(admin)).sort()).toEqual(['nobody_named', 'only_anyone_link', 'unknown_kind'])
})

test('a space of Confluence that opens without an account: everybody in the project reads its pages here', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const tag = randomUUID().slice(0, 8)
  const [key, name, word] = [`O${tag.toUpperCase()}`, `Open ${tag}`, `quokka${tag}`]
  await order('space', { product: 'cloud', space: key, name, readers: ['nexgile-reader@fabrikam.test', { anonymous: true }] })
  await order('page', { product: 'cloud', space: key, title: 'Orders', body: `<p>The ${word} rule of orders.</p>` })
  await switchOn(team)
  await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name: 'Wiki', address: 'https://fabrikam.atlassian.net/wiki', credential: { token: 'made-up-confluence-cloud-token' }, places: [key] } }, { idempotencyKey: randomUUID() })
  await openShown(page, team, knowledge(team, 'SHP'), page.locator('[data-knowledge-connect]'))
  await page.locator('[data-knowledge-connect]').click()
  const spaces = page.locator('[data-place-picker="space"]')
  await spaces.getByRole('searchbox').fill(key)
  await spaces.getByLabel(name).check()
  await page.locator('[data-choose-count]').click()
  await expect(page.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
  await page.locator('[data-choose-start]').click()
  await expect(source(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, knowledge(team, 'SHP'), source(viewer))
  await expect(async () => expect(await finds(viewer, team, word)).toEqual(['orders'])).toPass({ timeout: 60_000 })
  // the Owner has no account in Confluence, and reads it all the same
  expect(await finds(page, team, word)).toEqual(['orders'])
  await openShown(page, team, unread(team), page.getByText(page_('empty')))
})

test('who has the page; nothing to list, an answer that waits, one that fails, and more than one source', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const nav = (of: Page) => of.getByRole('navigation').getByRole('link', { name: page_('title'), exact: true })
  for (const email of [EDITOR, VIEWER]) {
    const of = team.people[email]!.page
    await openShown(of, team, unread(team), of.getByText(en('web.settings.notAllowed')))
    await expect(nav(of)).toHaveCount(0)
    await expect(of.locator('[data-unread-files]')).toHaveCount(0)
  }
  const admin = team.people[ADMIN]!.page
  await openShown(admin, team, unread(team), admin.getByText(page_('empty')))
  await expect(admin.getByText(page_('emptyHint'))).toBeVisible()
  await expect(nav(admin)).toBeVisible()
  await expectNoSeriousViolations(admin)

  // The answer waits, then it fails, then it comes
  const path = `/api/v1/orgs/${team.orgId}/knowledge-unread-files`
  let state: 'wait' | 'fail' | 'answer' = 'wait'
  let go = () => undefined as void
  const held = new Promise<void>((resolve) => { go = resolve })
  const listed = (n: number, project: { id: string; key: string; name: string } | null) => ({ id: randomUUID(), name: `Source ${n}`, kind: 'sharepoint', project, files: n, reasons: [{ reason: 'no_right', files: n }] })
  await page.route((url) => url.pathname === path, async (route) => {
    if (state === 'wait') await held
    if (state !== 'answer') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"not": "an answer"}' })
    return route.fulfill({ json: { files: 1_204, sourceCount: 120, sources: [listed(1_200, null), listed(4, { id: randomUUID(), key: 'SHP', name: 'Shop' })] } })
  })
  await openShown(page, team, unread(team), page.getByRole('status').first())
  await expect(page.locator('[data-unread-files]')).toHaveCount(0)
  state = 'fail'
  go()
  const again = page.getByRole('button', { name: en('cloud.common.retry') })
  await expect(again).toBeVisible()
  await expectNoSeriousViolations(page)
  state = 'answer'
  await again.click()
  await expect(page.locator('[data-unread-files]')).toHaveText(`1,204 files in 120 sources ${page_('more', { number: 2 })}`)
  await expect(page.locator('[data-unread-source]')).toHaveCount(2)
  await expect(page.getByRole('link', { name: page_('changeOf', { source: 'Source 1200' }) })).toHaveAttribute('href', `/o/${team.orgSlug}/settings/knowledge#sources`)
  await expect(page.getByRole('link', { name: page_('changeOf', { source: 'Source 4' }) })).toHaveAttribute('href', `${knowledge(team, 'SHP')}#sources`)
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: which files, and back; a name without a space breaks and nothing is cut off', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [])
    await createProject(team, { name: 'Shop', key: 'SHP' })
    const sp = await site()
    const long = 'Verantwortlichkeitsabgrenzungsübersicht'.repeat(3)
    await sp.file(long, [{ link: 'anonymous' }])
    await connect(page, team, 'SHP', sp, long)
    await openShown(page, team, unread(team), page.locator('[data-unread-files]'))
    await fits(page)
    await expectNoSeriousViolations(page)
    const toggle = page.locator('[data-knowledge-closed-toggle]')
    for (let i = 0; i < 60 && !(await toggle.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(toggle).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-knowledge-closed-list] li')).toHaveText([`${long}.md`])
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toBeFocused()
    await fits(page)
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Space')
    await expect(page.locator('[data-knowledge-closed-list]')).toHaveCount(0)
  })
})
