/**
 * SRC-2 (#896): the organisation's Connections page on the local stack and its made-up document systems
 * (`infra/dev/fake-documents.ts`), in Chromium, Firefox and WebKit:
 *
 * - An Admin reads what each right is for, opens the guide without an account, and connects SharePoint; the card names
 *   the site it cannot read, and Check now finds it opened. The secret is nowhere afterwards: not in the page, its
 *   storage, a request address or an answer.
 * - An app that could write is named and asked about, and stored only after Connect anyway; its card keeps saying so.
 * - By keyboard alone at 320 px: connect Confluence, pause, resume, and remove it with the question about its copies.
 * - Files that came through a connection name it; removed with "Keep the copies" they say "No longer connected".
 * - SRC-9: a sign-in that ends soon is said on its card; whoever looks after a connection is named, and nobody once that person has
 *   left; a sign-in that is refused says since when, and a new one ends that.
 * - Editors and Viewers have no such page; another organisation's member does not find it.
 * axe on the page, each dialog and the guide.
 *
 * Each test makes its own organisation, app and sites on the shared fake, so tests can run beside each other.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { platformScript } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { platformClient } from './support/platform.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { filesHere, openFile } from './specs/support/knowledge-page.ts'

const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)
const connections = (org: TestOrg) => `/o/${org.slug}/settings/connections`
const card = (page: Page, name: string) => page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
const action = (page: Page, name: string, what: 'check' | 'edit' | 'lookAfter' | 'states' | 'credential' | 'pause' | 'resume' | 'remove') => card(page, name).locator(`[data-connection-action="${what}"]`)
const dialog = (page: Page, name: 'connect' | 'edit-connection' | 'connection-states' | 'replace-connection-credential' | 'remove-connection') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)

/** Orders something of the made-up document systems. */
async function order(command: 'app' | 'site' | 'library', body: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
}

/** An app of this test alone, and two sites of its own; the app may read the first. */
async function ownSharePoint(permissions: string[] = ['Sites.Selected']) {
  const tag = randomUUID().slice(0, 8)
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  await order('app', { ...app, permissions })
  const [open, closed] = [{ path: `/sites/open-${tag}`, name: `Handbook ${tag}` }, { path: `/sites/closed-${tag}`, name: `Finance ${tag}` }]
  await order('site', { site: open.path, name: open.name, app: app.clientId, role: 'read' })
  await order('site', { site: closed.path, name: closed.name })
  // where a write would go: the check asks for one there, which must be refused
  await order('library', { site: open.path, library: 'Documents', files: 1 })
  const address = (path: string) => `https://fabrikam.sharepoint.com${path}`
  return { ...app, open, closed, addresses: [address(open.path), address(closed.path)] as const, openClosed: () => order('site', { site: closed.path, app: app.clientId, role: 'read' }) }
}

async function openPage(page: Page, org: TestOrg): Promise<void> {
  await page.goto(connections(org))
  await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeFocused()
}

/** Fills the dialog for SharePoint. */
async function fillSharePoint(page: Page, name: string, app: { clientId: string; secret: string }, places: readonly string[]): Promise<void> {
  await field(page, 'name').fill(name)
  await field(page, 'tenant').fill('fabrikam.onmicrosoft.test')
  await field(page, 'clientId').fill(app.clientId)
  await field(page, 'secret').fill(app.secret)
  await field(page, 'places').fill(places.join('\n'))
}

const submit = (page: Page) => dialog(page, 'connect').getByRole('button', { name: words('connect'), exact: true })

test('an Admin sends the guide, connects SharePoint, sees which site is closed, and checks again; the secret is nowhere afterwards', async ({ page, org, addMember, signInAs, consoleGuard, browser }) => {
  // the first try is refused on purpose
  consoleGuard.allow(/status of 400/)
  await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', `/o/${org.slug}/settings/general`)
  const sharePoint = await ownSharePoint()
  const traffic: Array<{ what: string; text: string }> = []
  page.on('request', request => traffic.push({ what: `${request.method()} ${new URL(request.url()).pathname}`, text: `${request.url()} ${request.postData() ?? ''}` }))
  page.on('response', async (response) => {
    if (response.url().startsWith(stack.web)) traffic.push({ what: `answer ${response.status()}`, text: await response.text().catch(() => '') })
  })

  await openPage(page, org)
  await expect(page.getByText(words('empty'))).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.getByRole('button', { name: words('connectTitle') }).click()

  // each right in one sentence, and the guide, which opens without an account
  const rights = page.locator('[data-connection-rights="sharepoint"]')
  const forCopies = [`Sites.Selected${words('right.sitesSelected')}`, `read${words('right.siteRead')}`]
  // and, apart from these, what it takes to be told who may open a file there
  const forReaders = [`GroupMember.ReadBasic.All${words('readers.right.groups')}`, `User.ReadBasic.All${words('readers.right.people')}`, `fullcontrol${words('readers.right.fullControl')}`]
  // and last the one that tells who is in the company (SRC-7)
  const forCompany = [`User.Read.All${words('readers.right.company')}`]
  await expect(rights.locator('[data-right]')).toHaveText([...forCopies, ...forReaders, ...forCompany])
  await expect(rights.locator('[data-company-rights] [data-right]')).toHaveText(forCompany)
  await expect(rights.locator('[data-reader-rights] [data-right]')).toHaveText(forReaders)
  const guide = await rights.locator('[data-connection-guide]').getAttribute('href')
  const visitor = await browser.newContext()
  try {
    const it = await visitor.newPage()
    await it.goto(`${stack.web}${guide}`)
    await expect(it.getByRole('heading', { level: 1, name: 'Connect SharePoint to Nexgile Specs' })).toBeVisible()
    // the first table is what a connection may do; the guide has another one, for publishing (SRC-17)
    const rights = it.getByRole('table').first()
    await expect(rights.getByRole('cell', { name: 'Sites.Selected', exact: true }).or(rights.getByRole('rowheader', { name: 'Sites.Selected', exact: true }))).toBeVisible()
    await expectNoSeriousViolations(it)
  } finally {
    await visitor.close()
  }

  // an empty form names what is missing and sends nothing
  await submit(page).click()
  await expect(field(page, 'name')).toBeFocused()
  await expect(dialog(page, 'connect').getByText(words('form.placesMissing')).last()).toBeVisible()
  await expectNoSeriousViolations(page)
  expect(traffic.filter(t => t.what.startsWith('POST') && t.what.endsWith('/knowledge-connections'))).toEqual([])

  await fillSharePoint(page, 'Company handbook', { ...sharePoint, secret: 'made-up-wrong-secret' }, sharePoint.addresses)
  await submit(page).click()
  await expect(field(page, 'secret')).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'secret')).toBeFocused()
  await field(page, 'secret').fill(sharePoint.secret)
  await submit(page).click()
  await expect(dialog(page, 'connect')).toHaveCount(0)
  await expect(page.getByText(words('connected', { name: 'Company handbook' }))).toBeVisible()

  // what it reads, and by name what it does not
  const mine = card(page, 'Company handbook')
  await expect(mine).toHaveAttribute('data-connection-state', 'ok')
  await expect(mine.locator(`[data-place="${sharePoint.addresses[0]}"]`)).toContainText(sharePoint.open.name)
  await expect(mine.locator(`[data-place="${sharePoint.addresses[1]}"]`)).toContainText(words('noAccessSite', { name: sharePoint.closed.path.split('/').at(-1)! }))
  // it reads all that is needed; who may open a file there it is not told, which matters to some and is no warning
  await expect(mine.locator('[data-connection-finding]')).toHaveCount(1)
  await expect(mine.locator('[data-connection-finding="readers"]')).toContainText(words('readers.missing', { rights: 'GroupMember.ReadBasic.All, User.ReadBasic.All' }))
  await expectNoSeriousViolations(page)

  await sharePoint.openClosed()
  await action(page, 'Company handbook', 'check').click()
  await expect(mine.locator(`[data-place="${sharePoint.addresses[1]}"]`)).toHaveAttribute('data-place-access', 'read')
  await expect(mine.locator(`[data-place="${sharePoint.addresses[1]}"]`)).toContainText(sharePoint.closed.name)
  await expect(action(page, 'Company handbook', 'check')).toBeFocused()

  // the one request that made the connection carried the secret, and nothing else has it
  expect(traffic.filter(t => t.text.includes(sharePoint.secret)).map(t => t.what)).toEqual([`POST /api/v1/orgs/${org.id}/knowledge-connections`])
  expect(await page.content()).not.toContain(sharePoint.secret)
  expect(await browserStorageText(page)).not.toContain(sharePoint.secret)
  await page.reload()
  await expect(mine).toHaveAttribute('data-connection-state', 'ok')
})

test('an app that could write is named before it is stored; Back keeps the form, and Connect anyway keeps the warning on the card', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const wide = await ownSharePoint(['Sites.Selected', 'Sites.ReadWrite.All'])
  await openPage(page, org)
  await page.getByRole('button', { name: words('connectTitle') }).click()
  await fillSharePoint(page, 'Wide', wide, [wide.addresses[0]])
  await submit(page).click()

  const question = page.locator('[data-excess-question]')
  await expect(question).toContainText('Sites.ReadWrite.All')
  await expect(question).toContainText(words('excess.appWrites', { places: wide.open.name }))
  await expect(page.getByRole('dialog', { name: words('excess.title') })).toBeVisible()
  await expectNoSeriousViolations(page)
  const client = platformClient(page.request)
  const stored = async () => (await client.call('specs.knowledgeConnections.list', { params: { orgId: org.id } })).connections.map(c => c.name)
  expect(await stored()).toEqual([])

  await page.getByRole('button', { name: words('back'), exact: true }).click()
  await expect(field(page, 'secret')).toBeFocused()
  await expect(field(page, 'secret')).toHaveValue(wide.secret)
  await expect(field(page, 'name')).toHaveValue('Wide')
  await submit(page).click()
  await page.getByRole('button', { name: words('excess.connect') }).click()
  await expect(dialog(page, 'connect')).toHaveCount(0)
  expect(await stored()).toEqual(['Wide'])

  const finding = card(page, 'Wide').locator('[data-connection-finding="excess"]')
  await expect(finding).toContainText(words('excess.title'))
  await expect(finding).toContainText('Sites.ReadWrite.All')
  await expectNoSeriousViolations(page)

  // the administrator takes the permission away: the next check says so
  await order('app', { clientId: wide.clientId, secret: wide.secret, permissions: ['Sites.Selected'] })
  await action(page, 'Wide', 'check').click()
  await expect(finding).toHaveCount(0)
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: connect Confluence, pause, resume and remove; nothing is cut off', async ({ page, org }) => {
    const press = async (key: string, times = 1) => {
      for (let i = 0; i < times; i++) await page.keyboard.press(key)
    }
    /** Tab until this has the focus, as a person does. */
    const tabTo = async (target: ReturnType<Page['locator']>) => {
      for (let i = 0; i < 40; i++) {
        if (await target.evaluate(el => el === document.activeElement).catch(() => false)) return
        await press('Tab')
      }
      await expect(target).toBeFocused()
    }
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

    await openPage(page, org)
    await fits()
    await tabTo(page.locator('[data-connection-action="connect"]'))
    await press('Enter')
    await expect(dialog(page, 'connect')).toBeVisible()
    await tabTo(page.locator('[data-choice="kind:sharepoint"]'))
    await press('ArrowDown')
    await press('ArrowDown')
    await expect(page.locator('[data-connection-rights="confluence_cloud"] [data-right]')).toHaveCount(10)
    await expect(page.locator('[data-connection-rights="confluence_cloud"] [data-reader-rights] [data-right]')).toHaveCount(3)
    await expect(page.locator('[data-connection-rights="confluence_cloud"] [data-company-rights] [data-right]')).toHaveCount(1)
    for (const [name, value] of [['name', 'Wiki'], ['address', 'https://fabrikam.atlassian.net'], ['token', 'made-up-confluence-cloud-token'], ['places', 'SHOP']] as const) {
      await tabTo(field(page, name))
      await page.keyboard.insertText(value)
    }
    await fits()
    await expectNoSeriousViolations(page)
    await tabTo(submit(page))
    await press('Enter')
    await expect(dialog(page, 'connect')).toHaveCount(0)
    await expect(card(page, 'Wiki')).toHaveAttribute('data-connection-state', 'ok')
    await expect(page.locator('[data-connection-action="connect"]')).toBeFocused()
    await fits()
    await expectNoSeriousViolations(page)

    await tabTo(action(page, 'Wiki', 'pause'))
    await press('Enter')
    await expect(card(page, 'Wiki')).toHaveAttribute('data-connection-state', 'paused')
    // Pause is gone; the focus is on what took its place
    await expect(action(page, 'Wiki', 'resume')).toBeFocused()
    await press('Enter')
    await expect(card(page, 'Wiki')).toHaveAttribute('data-connection-state', 'ok')

    // REG-3: a page status that no page has yet, and what it means here
    await tabTo(action(page, 'Wiki', 'states'))
    await press('Enter')
    const states = dialog(page, 'connection-states')
    await expect(states).toContainText(words('states.empty'))
    // the words were loading as it opened; the first field has the focus, not Cancel under it
    await expect(states.locator('[data-state-word-new]')).toBeFocused()
    await page.keyboard.insertText('Waiting for the works council')
    await press('Enter')
    const meaning = states.locator('[data-state-word="Waiting for the works council"] select')
    await expect(meaning).toBeFocused()
    await meaning.selectOption('draft')
    await fits()
    await expectNoSeriousViolations(page)
    await tabTo(states.getByRole('button', { name: words('save') }))
    await press('Enter')
    await expect(states).toHaveCount(0)
    await expect(page.getByText(words('states.saved', { name: 'Wiki' }))).toBeVisible()
    await tabTo(action(page, 'Wiki', 'states'))
    await press('Enter')
    await expect(meaning).toHaveValue('draft')
    await press('Escape')
    await expect(states).toHaveCount(0)

    await tabTo(action(page, 'Wiki', 'remove'))
    await press('Enter')
    await expect(dialog(page, 'remove-connection')).toContainText(words('removeNoFiles'))
    await fits()
    await press('Escape')
    await expect(dialog(page, 'remove-connection')).toHaveCount(0)
    await expect(action(page, 'Wiki', 'remove')).toBeFocused()
    await press('Enter')
    await tabTo(page.locator('[data-connection-remove]'))
    await press('Enter')
    await expect(page.getByText(words('removed', { name: 'Wiki' }))).toBeVisible()
    await expect(page.getByText(words('empty'))).toBeVisible()
  })
})

/** Files of a source that reads through the connection, as the connectors make them. */
async function filesThrough(connectionId: string, projectId: string, orgId: string, count: number, name = 'Chapter'): Promise<void> {
  const values = JSON.stringify({ connectionId, projectId, orgId, count, name, source: randomUUID() })
  await platformScript(['-e', `
    const v = ${values}
    const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })
    await sql.begin(async (tx) => {
      await tx\`select set_config('app.current_org_id', \${v.orgId}, true)\`
      await tx\`insert into knowledge_sources (id, org_id, project_id, kind, name, connection_id, readers_rule) values (\${v.source}, \${v.orgId}, \${v.projectId}, 'sharepoint', \${'Documents ' + v.name}, \${v.connectionId}, 'everyone')\`
      for (let i = 1; i <= v.count; i++) {
        const file = crypto.randomUUID()
        const object = crypto.randomUUID()
        await tx\`insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, ready_at) values (\${object}, \${v.orgId}, 'knowledge', 'objects', \${'orgs/' + v.orgId + '/knowledge/' + object}, \${'knowledge:' + file}, 'm.md', 'text/markdown', 1, decode(repeat('00', 32), 'hex'), 'ready', now())\`
        await tx\`insert into knowledge_files (id, org_id, project_id, name, kind, status, source_id, external_id) values (\${file}, \${v.orgId}, \${v.projectId}, \${v.name + ' ' + i + '.md'}, 'file', 'ready', \${v.source}, \${'x-' + i})\`
        await tx\`insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256) values (\${v.orgId}, \${file}, 1, \${object}, 'text/markdown', 1, \${'0'.repeat(64)})\`
      }
    })
    await sql.end()
  `])
}

test('files name the connection they came through; removing it asks what happens to them, with their number, and kept ones say that it is gone', async ({ page, org }) => {
  const client = platformClient(page.request)
  const sharePoint = await ownSharePoint()
  const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId: org.id }, body: { kind: 'sharepoint', name: 'Company SharePoint', tenant: 'fabrikam.onmicrosoft.test', clientId: sharePoint.clientId, credential: { secret: sharePoint.secret }, places: [sharePoint.addresses[0]] } }, { idempotencyKey: randomUUID() })
  const project = await client.call('specs.projects.create', { params: { orgId: org.id }, body: { name: 'Handbook', key: 'HAN', description: '', visibility: 'private' } })
  await filesThrough(connection.id, project.id, org.id, 3)

  // the first Specs page of a development server takes its time to load
  const openKnowledge = (files: number) => gotoReady(page, `/o/${org.slug}/specs/HAN/knowledge`, async () => expect(await filesHere(page)).toBe(files))
  const chapters = [1, 2, 3].map((n) => `Chapter ${n}.md`)
  await openKnowledge(3)
  // with its tenant, which tells two connections of one name apart (SRC-8)
  for (const name of chapters) {
    const file = await openFile(page, name)
    await expect(file.locator('[data-knowledge-source-connection]')).toHaveText(en('specs.knowledge.source.through', { connection: 'Company SharePoint (fabrikam.onmicrosoft.test)' }))
    await expect(file.locator('[data-knowledge-source-disconnected]')).toHaveCount(0)
  }

  await openPage(page, org)
  await expect(card(page, 'Company SharePoint')).toContainText(words('files_other', { count: 3 }))
  // more files came while the page was open: the question counts them too
  await filesThrough(connection.id, project.id, org.id, 2, 'Annex')
  await action(page, 'Company SharePoint', 'remove').click()
  const remove = dialog(page, 'remove-connection')
  await expect(remove).toContainText(words('removeQuestion_other', { count: 5 }))
  // nothing is picked for the person, and nothing can be removed before they did
  await expect(remove.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(remove.locator('[data-connection-remove]')).toBeDisabled()
  await expectNoSeriousViolations(page)
  await remove.getByRole('radio', { name: words('removeKeep') }).check()
  await remove.locator('[data-connection-remove]').click()
  await expect(page.getByText(words('removedKept_other', { name: 'Company SharePoint', count: 5 }))).toBeVisible()
  await expect(card(page, 'Company SharePoint')).toHaveCount(0)

  await openKnowledge(5)
  for (const name of [...chapters, 'Annex 1.md', 'Annex 2.md']) {
    const file = await openFile(page, name)
    await expect(file.locator('[data-knowledge-source-disconnected]')).toHaveText(en('specs.knowledge.source.disconnected'))
    await expect(file.locator('[data-knowledge-source-connection]')).toHaveCount(0)
  }
})

test('SRC-9: the end of the sign-in is said before it comes; when the person who looks after it leaves, an Owner takes it; a refused one says since when', async ({ page, org, addMember, signInAs }) => {
  const leaving = await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', `/o/${org.slug}/settings/general`)
  const sharePoint = await ownSharePoint()
  const day = (inDays: number) => new Date(Date.now() + inDays * 86_400_000)
  await openPage(page, org)
  await page.getByRole('button', { name: words('connectTitle') }).click()
  await fillSharePoint(page, 'Company handbook', sharePoint, [sharePoint.addresses[0]])
  await field(page, 'ends').fill(day(12).toISOString().slice(0, 10))
  await submit(page).click()
  const mine = card(page, 'Company handbook')
  const responsible = mine.locator('[data-connection-responsible]')
  await expect(mine.locator('[data-connection-finding="ends"]')).toContainText(String(day(12).getFullYear()))
  await expect(responsible).toHaveText(words('lookedAfterYou'))
  await expect(action(page, 'Company handbook', 'lookAfter')).toHaveCount(0)

  // the Owner sees who it is, and after that person left, that nobody is
  await signInAs(page, 'owner@acme.test', connections(org))
  await expect(responsible).toHaveAttribute('data-connection-responsible', leaving)
  await expect(responsible).not.toHaveText(words('lookedAfterYou'))
  await platformClient(page.request).call('orgs.members.remove', { params: { orgId: org.id, userId: leaving } })
  await page.setViewportSize({ width: 320, height: 720 })
  await gotoReady(page, connections(org), () => expect(mine).toBeVisible())
  await expect(mine.locator('[data-connection-finding="nobody"]')).toHaveText(words('nobodyLooksAfter'))
  await expect(responsible).toHaveText(words('lookedAfterNobody'))
  await expectNoSeriousViolations(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

  // by keyboard: the button goes, and the focus stays on the card
  await action(page, 'Company handbook', 'lookAfter').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText(words('lookAfterDone', { name: 'Company handbook' }))).toBeVisible()
  await expect(responsible).toHaveText(words('lookedAfterYou'))
  await expect(mine.locator('[data-connection-finding="nobody"]')).toHaveCount(0)
  await expect(action(page, 'Company handbook', 'check')).toBeFocused()

  // the secret is taken away at Microsoft: the card says since when, and the new one ends it
  const next = `made-up-${randomUUID()}`
  await order('app', { clientId: sharePoint.clientId, secret: next, permissions: ['Sites.Selected'] })
  await action(page, 'Company handbook', 'check').click()
  await expect(mine.locator('[data-connection-finding="problem"]')).toHaveText(words('problem.credentialRefused'))
  await expect(mine.locator('[data-connection-finding="ended"]')).toContainText(String(new Date().getFullYear()))
  await action(page, 'Company handbook', 'credential').click()
  await field(page, 'secret').fill(next)
  await dialog(page, 'replace-connection-credential').getByRole('button', { name: words('credentialSave'), exact: true }).click()
  await expect(mine.locator('[data-connection-finding="ended"]')).toHaveCount(0)
  await expect(mine).toHaveAttribute('data-connection-state', 'ok')
})

test('Editors and Viewers have no Connections page; another organisation’s member does not find it', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  for (const who of ['editor@acme.test', 'viewer@acme.test']) {
    await signInAs(page, who, `/o/${org.slug}/settings/general`)
    const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
    await expect(nav.getByRole('link', { name: en('specs.knowledge.org.title') })).toBeVisible()
    await expect(nav.getByRole('link', { name: words('title'), exact: true })).toHaveCount(0)
    await page.goto(connections(org))
    await expect(page.getByRole('heading', { level: 1, name: words('title') })).toHaveCount(0)
    await expect(page.locator('[data-connection-action]')).toHaveCount(0)
  }
  await signInAs(page, 'owner@globex.test', connections(org))
  await expect(page.locator('[data-connection-action]')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(words('title'))
})
