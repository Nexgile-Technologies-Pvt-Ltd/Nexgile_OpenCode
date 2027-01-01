/**
 * "Take in a service" (CNX-12) on the local stack: a file, an address or a pasted command becomes drafts of the business map.
 *
 * - The whole way with Ledgerly: choose, draft, approve, and later a newer file, whose changes are taken over one by one. The entries are
 *   those of `draft-map --openapi`, byte for byte.
 * - No key of a pasted command leaves the page, in twelve forms, and none is kept in the browser or stands in the service's log.
 * - The WSDL file of a SOAP service, from a file and from its address, becomes the same drafts as with the command.
 * - Every address that cannot be read is said in one sentence, with the way by file.
 * - Calls with files (FIL-8): left out without the switch `studio.gaps.fil`, and with it the entries of `draft-map --files`.
 * - 1,200 operations, a map with 1,000 entries, a file of 40 MB, names of every kind.
 * - Who may do what, the switch off and on, two people, two tabs, lost and slow answers, the keyboard, a phone, both themes.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Page, Request } from '@playwright/test'
import type { StudioMapDrafts, StudioProject } from '@nexgile/platform-client'
import { YARDLY_SERVICES, yardlyWsdl } from '../../../../infra/dev/fake-business/yardly.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { REPO_ROOT, STAGING_DIR } from '../support/people.ts'
import { budgetCounts, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { loseAnswers, serverAway, slowAnswer } from './support/lost-answers.ts'
import { mapPath, objectDraft, sendDrafts } from './support/map.ts'
import { makeProject, type TextFile } from './support/projects.ts'
import { asFile, choose, closeServices, expectService, largeFile, ledgerlyFile, openServices, operation, type OpenApiFile } from './support/service.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await openServices(page.request, org)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
  await closeServices(page.request, org)
})

const PICTURES = process.env.SERVICE_PICTURES
const picture = async (page: Page, name: string) => { if (PICTURES) await page.screenshot({ path: join(PICTURES, `${name}.png`) }) }

/** A project with a head and nothing else. */
const EMPTY: TextFile[] = [{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refunds\nversion: 0.1.0\ntitle: Refunds\n' }]
const emptyProject = (page: Page, org: TestOrg, title = 'Refunds') => makeProject(page.request, org, title, EMPTY)
const servicePath = (org: TestOrg, project: { id: string }) => mapPath(org, project, { page: 'service' })
async function openPage(page: Page, org: TestOrg, project: { id: string }): Promise<void> {
  await page.goto(servicePath(org, project))
  await expectService(page)
}
const giveFile = (page: Page, file: ReturnType<typeof asFile>) => page.locator('[data-service-file]').setInputFiles(file)
const THREE = ['GET /customers/{customerId}', 'GET /invoices', 'POST /refunds'] as const
/** An archive whose calls put a file by a form, put its bytes, fetch it, and one that needs no file. */
const bytes = { type: 'string', format: 'binary' }
const inPath = (...names: string[]) => names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } }))
const ARCHIVE = JSON.stringify({
  openapi: '3.1.0', info: { title: 'The archive', version: '1' }, servers: [{ url: 'https://archive.acme.test' }], paths: {
    '/files': { post: { operationId: 'fileLetter', summary: 'Files a letter', requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['folder', 'letter'], properties: { folder: { type: 'string', description: 'Where it goes.' }, letter: { ...bytes, description: 'The scanned letter.' } } }, encoding: { letter: { contentType: 'application/pdf, image/png' } } } } }, responses: { 201: { description: 'Filed.' } } } },
    '/folders/{folder}/{name}': { put: { operationId: 'putFile', summary: 'Puts a file', parameters: inPath('folder', 'name'), requestBody: { required: true, content: { 'application/pdf': { schema: bytes } } }, responses: { 204: { description: 'There.' } } } },
    '/files/{fileId}': { get: { operationId: 'getFile', summary: 'Says what a file is', parameters: inPath('fileId'), responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } } } } } } },
    '/files/{fileId}/content': { get: { operationId: 'getContent', summary: 'Gives a file back', parameters: inPath('fileId'), responses: { 200: { description: 'ok', content: { 'application/pdf': { schema: bytes } } } } } },
  },
})
const WITH_FILES = ['POST /files', 'PUT /folders/{folder}/{name}', 'GET /files/{fileId}/content'] as const
/** The WSDL files of a made-up freight company. */
const [DELIVERIES, PLANNING] = YARDLY_SERVICES.map((service) => yardlyWsdl(service, 'https://api.yardly.test')) as [string, string]
/** Everything that the three operations need: 3 objects, 3 links, 3 reads and the action. */
const draftButton = (page: Page, count?: number) => page.locator(count === undefined ? '[data-service-draft]' : `[data-service-draft="${count}"]`)
const report = (page: Page) => page.locator('[data-service-report]')
const compared = (page: Page) => page.locator('[data-service-compared]')
const refused = (page: Page, code: string) => page.locator(`[data-service-refused="${code}"]`)
async function takeInLedgerly(page: Page, file: OpenApiFile = ledgerlyFile()): Promise<void> {
  await giveFile(page, asFile('ledgerly.json', file))
  await choose(page, ...THREE)
  await draftButton(page, 10).click()
  await expect(report(page)).toBeVisible()
}
const mapOf = async (page: Page, org: TestOrg, project: { id: string }) => (await platformClient(page.request).call('studio.map.list', { params: { orgId: org.id, projectId: project.id }, query: { state: 'all', limit: 100 } })).entries

test.describe('the normal way', () => {
  test('Ledgerly: choose three operations, draft them, approve, and take over a newer file one by one', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    await test.step('from the rules to the page, and what the file says', async () => {
      await page.goto(mapPath(org, project))
      await page.locator('[data-open-page="service"]').click()
      await expectService(page)
      await expect(page).toHaveTitle(new RegExp(en('studio.map.service.title')))
      await picture(page, '1-empty')
      await giveFile(page, asFile('ledgerly.json', ledgerlyFile()))
      await expect(page.locator('[data-service-taken]')).toHaveText('ledgerly.json · OpenAPI 3.1 · 18 operations')
      await expect(page.locator('[data-service-about]')).toContainText('https://api.ledgerly.test')
      await expect(page.locator('[data-service-about]')).toContainText('X-Api-Key')
      // the person goes on at the list
      await expect(page.getByRole('heading', { name: en('studio.map.service.choose.title') })).toBeFocused()
    })
    await test.step('what could hurt stands beside each operation, and what no agent needs cannot be chosen', async () => {
      const looks = (place: string) => operation(page, place).locator('[data-look]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.look))
      expect(await looks('GET /customers/{customerId}')).toEqual(['only_reads'])
      expect(await looks('GET /invoices')).toEqual(['only_reads', 'pages'])
      expect(await looks('POST /refunds')).toEqual(['same_key', 'way_back', 'no_highest_amount'])
      expect(await looks('POST /invoices/{invoiceId}/refund')).toEqual(['no_key', 'way_back', 'no_highest_amount'])
      expect(await looks('POST /refunds/{refundId}/cancel')).toEqual(['no_key', 'final'])
      expect(await looks('POST /suppliers')).toEqual(['no_key', 'no_way_back', 'bank_account'])
      await expect(operation(page, 'POST /oauth/token').getByRole('checkbox')).toBeDisabled()
      await expect(operation(page, 'POST /oauth/token')).toContainText(en('studio.map.service.cannot.sign_in'))
    })
    await test.step('three operations become ten drafts, and the connection is in the project', async () => {
      await choose(page, ...THREE)
      await expect(page.locator('[data-service-chosen="3"]')).toHaveText('3 of 18 chosen')
      await expect(draftButton(page, 10)).toHaveText('Draft 10 entries')
      await expect(page.locator('[data-service-needed]')).toHaveText('With what the operations need: 3 objects, 3 links, 1 read to check an action.')
      await expect(page.locator('[data-service-connection-name]')).toHaveValue('ledgerly')
      // a key and a password are among its ways to sign in, and those belong to no person
      await expect(page.locator('[data-connection-access]')).toHaveValue('itself')
      await picture(page, '2-chosen')
      await draftButton(page).click()
      await expect(report(page)).toBeFocused()
      await expect(report(page).locator('[data-file-count="added"]')).toHaveText('10 new entries')
      await picture(page, '3-report')
      const { files } = await platformClient(page.request).call('studio.versions.package', { params: { orgId: org.id, projectId: project.id, version: 2 } })
      expect(files.find(({ path }) => path === 'connections.yaml')?.content).toContain('ledgerly: { kind: http, title: Ledgerly, access: itself }')
      expect((await mapOf(page, org, project)).every(({ state }) => state === 'draft')).toBe(true)
    })
    await test.step('they stand in the rules under the name of the service, and a person approves one', async () => {
      await page.locator('[data-service-look]').click()
      await expect(page).toHaveURL(/source=service\+ledgerly|source=service%20ledgerly/)
      await expect(page.locator('[data-map-row]')).toHaveCount(10)
      await page.locator('[data-map-row="object/customer"]').getByRole('link').click()
      await expect(page.locator('[data-map-entry="object/customer"]')).toBeVisible()
    })
    const newer = ledgerlyFile()
    newer.components.schemas.Refund!.properties.note = { type: 'string', maxLength: 200 }
    delete newer.paths['/invoices']!.get
    await test.step('a newer file: the operations of before are chosen, and nothing changes before the comparison', async () => {
      await openPage(page, org, project)
      await giveFile(page, asFile('ledgerly.json', newer))
      await expect(page.locator('[data-service-known="10"]')).toBeVisible()
      await expect(page.locator('[data-service-chosen="3"]')).toBeVisible()
      for (const place of ['GET /customers/{customerId}', 'GET /refunds', 'POST /refunds']) await expect(operation(page, place).getByRole('checkbox')).toBeChecked()
      await expect(draftButton(page)).toHaveCount(0)
      await choose(page, 'GET /suppliers')
      await page.locator('[data-service-compare]').click()
      await expect(compared(page).getByRole('heading', { name: en('studio.map.service.compared.title') })).toBeFocused()
      await picture(page, '4-compared')
      await expect(compared(page).locator('[data-gone]')).toHaveText([/list-invoices|Lists invoices/])
      await expect(compared(page).locator('[data-compared="object/refund"]')).toContainText('note')
      await expect(compared(page).locator('[data-compared-list="new"] [data-compared]')).toHaveCount(2)
    })
    await test.step('one is taken over, then all others, and then the rules say the same', async () => {
      const before = Number(await compared(page).getAttribute('data-service-compared'))
      await compared(page).locator('[data-compared="object/refund"] [data-take-over]').click()
      await expect(compared(page).locator('[data-compared="object/refund"]')).toHaveCount(0)
      await expect(compared(page)).toHaveAttribute('data-service-compared', String(before - 1))
      await expect(compared(page).getByRole('heading', { name: en('studio.map.service.compared.title') })).toBeFocused()
      await expect(report(page).locator('[data-file-count="updated"]')).toBeVisible()
      await compared(page).locator('[data-take-all]').click()
      await expect(compared(page)).toHaveAttribute('data-service-compared', '0')
      await expect(compared(page).locator('[data-gone]')).toHaveCount(1)
      expect(await mapOf(page, org, project)).toHaveLength(12)
    })
  })

  test('the entries are those of the command, byte for byte', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    const folder = await mkdtemp(join(tmpdir(), 'take-in-service-'))
    try {
      for (const [name, content, places, form] of [
        ['ledgerly.json', JSON.stringify(ledgerlyFile()), [...THREE], 'openapi'],
        ['refund.txt', `curl -X POST https://ledger.acme.test/refunds -H 'X-Api-Key: ${['Winter', '2027', 'abc'].join('-')}' -d '{"invoiceId":"inv-1001","amount":"12.50"}'`, ['POST /refunds'], 'openapi'],
        ['ledger.postman.json', JSON.stringify({ info: { name: 'Ledger', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [{ name: 'One invoice', request: { method: 'GET', url: '{{baseUrl}}/invoices/:id' } }, { name: 'Give money back', request: { method: 'POST', url: '{{baseUrl}}/refunds', body: { mode: 'raw', raw: '{"invoiceId":"inv-1001"}' } } }] }), ['GET /invoices/{id}', 'POST /refunds'], 'postman'],
        ['Delivery.wsdl', DELIVERIES, ['POST /services/delivery#GetDelivery'], 'wsdl'],
        ['Planning.wsdl', PLANNING, ['POST /services/planning#MoveDelivery', 'POST /services/planning#CancelMove'], 'wsdl'],
      ] as const) {
        const [file, out] = [join(folder, name), join(folder, `${name}.map.json`)]
        await writeFile(file, content)
        await promisify(execFile)('bun', ['--no-env-file', 'apps/agent-runtime/src/main.ts', 'draft-map', '--openapi', file, ...places.flatMap((place) => ['--operations', place]), '--connection', 'ledger', '--name', `the ledger of ${name}`, '--out', out], { cwd: REPO_ROOT })
        const { entries } = JSON.parse(await readFile(out, 'utf8')) as { entries: { kind: string; content: Record<string, unknown>; open?: unknown[] }[] }

        await openPage(page, org, project)
        if (form !== 'openapi') await page.locator(`[data-service-form="${form}"]`).check()
        await giveFile(page, asFile(name, content))
        await page.locator('[data-service-ref]').fill(`the ledger of ${name}`)
        // after the first one the project has this connection
        if (await page.locator('[data-service-connection]').count() > 0) await page.locator('[data-service-connection]').selectOption('ledger')
        else await page.locator('[data-service-connection-name]').fill('ledger')
        for (const place of places) await operation(page, place).getByRole('checkbox').check()
        await expect(draftButton(page, entries.length)).toBeEnabled()
        const [request] = await Promise.all([page.waitForRequest(/\/map\/drafts$/), draftButton(page).click()])
        const sent = request.postDataJSON() as StudioMapDrafts
        await expect(report(page).locator('[data-file-count="added"]')).toBeVisible()
        /** When the file was read is the only difference: two readings are two moments. */
        const plain = (all: readonly { kind: string; content: Record<string, unknown>; open?: unknown }[]) => JSON.stringify(all.map(({ kind, content, open = [] }) => ({ kind, content, open })), null, 1).replaceAll(/"read_at": "[^"]+"/g, '"read_at": "…"')
        expect(plain(sent.entries), name).toBe(plain(entries))
        expect(sent.from).toBe('draft-map')
      }
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})

test.describe('calls with files', () => {
  test.afterEach(async ({ page, org }) => { await setGaps(page.request, org, 'fil', false) })

  test('without the switch they say why not, and with it they are the entries of the command', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    const folder = await mkdtemp(join(tmpdir(), 'take-in-files-'))
    try {
      const [file, out] = [join(folder, 'archive.json'), join(folder, 'map.json')]
      await writeFile(file, ARCHIVE)
      const ofCommand = async (...more: string[]) => {
        await rm(out, { force: true })
        await promisify(execFile)('bun', ['--no-env-file', 'apps/agent-runtime/src/main.ts', 'draft-map', '--openapi', file, '--operations', '*', '--connection', 'archive', '--name', 'archive', '--out', out, ...more], { cwd: REPO_ROOT })
        return (JSON.parse(await readFile(out, 'utf8')) as { entries: StudioMapDrafts['entries'] }).entries
      }
      const plain = (all: StudioMapDrafts['entries']) => JSON.stringify(all.map(({ kind, content, open = [] }) => ({ kind, content, open })), null, 1).replaceAll(/"read_at": "[^"]+"/g, '"read_at": ""')
      const take = async () => {
        await openPage(page, org, project)
        await giveFile(page, asFile('archive.json', ARCHIVE))
        await expect(page.locator('[data-service-operations="4"]')).toBeVisible()
      }

      await setGaps(page.request, org, 'fil', false)
      await take()
      for (const place of WITH_FILES) await expect(operation(page, place).getByRole('checkbox')).toBeDisabled()
      await expect(operation(page, 'POST /files')).toContainText(en('studio.map.service.cannot.body_not_json'))
      await expect(operation(page, 'GET /files/{fileId}/content')).toContainText(en('studio.map.service.cannot.answer_not_json'))
      await choose(page, 'GET /files/{fileId}')
      await expect(draftButton(page, (await ofCommand()).length)).toBeEnabled()

      await setGaps(page.request, org, 'fil', true)
      await take()
      await expect(page.locator('[data-cannot]')).toHaveCount(0)
      await page.locator('[data-choose-all]').check()
      const entries = await ofCommand('--files')
      await expect(draftButton(page, entries.length)).toBeEnabled()
      await expectNoSeriousViolations(page)
      await picture(page, '6-files')
      const [request] = await Promise.all([page.waitForRequest(/\/map\/drafts$/), draftButton(page).click()])
      expect(plain((request.postDataJSON() as StudioMapDrafts).entries)).toBe(plain(entries))
      await expect(report(page)).toBeVisible()

      // Studio reads each of them: its page shows what the draft says
      const drafted = await mapOf(page, org, project)
      expect(drafted.map(({ kind, id }) => `${kind}/${id}`).toSorted()).toEqual(['action/file-letter', 'action/put-file', 'object/file', 'read/get-content', 'read/get-file'])
      await page.goto(mapPath(org, project, { entry: { kind: 'action', id: 'file-letter' } }))
      await expect(page.getByRole('heading', { name: 'Files a letter' })).toBeVisible()
      await picture(page, '7-file-letter')
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})

test.describe('a SOAP service', () => {
  test('its WSDL file at an address: a read, an action, and who calls', async ({ page, org, consoleGuard }) => {
    test.slow()
    consoleGuard.allow(/status of 409/)
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    await page.locator('[data-service-form="wsdl"]').check()
    await expect(page.getByText(en('studio.map.service.address.hintWsdl'))).toBeVisible()
    await picture(page, '9-wsdl-empty')
    // the address without "?wsdl" shows a page for people
    const address = page.locator('[data-service-address]')
    await address.fill('https://files.ledgerly.test/planning.svc')
    await address.press('Enter')
    await expect(refused(page, 'web_page')).toBeVisible()
    await address.fill('https://files.ledgerly.test/planning.svc?wsdl')
    await address.press('Enter')
    await expect(page.locator('[data-service-taken="wsdl"]')).toHaveText('planning.svc · WSDL · 2 operations')
    await expect(page.locator('[data-service-about]')).toContainText('https://api.yardly.test')
    await expect(page.locator('[data-service-ref]')).toHaveValue('planning')
    await expect(operation(page, 'POST /services/planning#MoveDelivery')).toContainText('Action “Move delivery”')
    await choose(page, 'POST /services/planning#MoveDelivery')
    await draftButton(page, 1).click()
    await expect(report(page).locator('[data-file-count="added"]')).toHaveText('1 new entry')
    expect(await mapOf(page, org, project)).toMatchObject([{ kind: 'action', id: 'move-delivery', state: 'draft' }])
    await page.goto(mapPath(org, project, { entry: { kind: 'action', id: 'move-delivery' } }))
    await expect(page.locator('[data-map-entry="action/move-delivery"]')).toContainText('MessageID')
    await picture(page, '9-wsdl-entry')
  })

  test('its WSDL file: what only reads by its name says so, and a sign-in in the message is told', async ({ page, org }) => {
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    await page.locator('[data-service-form="wsdl"]').check()
    const policy = '<p:Policy u:Id="sign-in" xmlns:p="http://schemas.xmlsoap.org/ws/2004/09/policy" xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" xmlns:s="http://docs.oasis-open.org/ws-sx/ws-securitypolicy/200702"><s:UsernameToken/><s:HttpsToken><p:Policy><s:RequireClientCertificate/></p:Policy></s:HttpsToken></p:Policy>'
    await giveFile(page, asFile('Delivery.wsdl', DELIVERIES.replace('  <wsdl:types>', `${policy}\n  <wsdl:types>`).replace('<soap:binding ', '<p:PolicyReference URI="#sign-in" xmlns:p="http://schemas.xmlsoap.org/ws/2004/09/policy"/><soap:binding '), 'text/xml'))
    await expect(page.locator('[data-service-taken="wsdl"]')).toHaveText('Delivery.wsdl · WSDL · 1 operation')
    await expect(page.locator('[data-service-about]')).toContainText(`${en('studio.map.service.taken.inMessage')}, ${en('studio.map.service.taken.certificate')}`)
    // the only operation is chosen, and what tells the read from an action is its name alone
    const row = operation(page, 'POST /services/delivery#GetDelivery')
    await expect(row.getByRole('checkbox')).toBeChecked()
    await expect(row.locator('[data-look]')).toHaveText([en('studio.map.service.look.reads_by_name')])
    await expect(draftButton(page, 2)).toBeEnabled()
    await picture(page, '9-wsdl-chosen')
  })
})

test.describe('commands and collections', () => {
  /** Made up, and written in pieces, so that no search for real keys finds them here. */
  const KEY = ['Wq7', 'tR4', 'mZ9', 'kP2', 'xV6', 'bN3', 'cL8'].join('')
  const FORMS: readonly string[] = [
    `-H 'Authorization: Bearer ${KEY}01'`, `-H "X-Api-Key: ${KEY}02"`, `-u 'mia:${KEY}03'`, `--user mia:${KEY}04`, `-b 'session=${KEY}05'`, `--oauth2-bearer ${KEY}06`,
    `-H 'Cookie: sid=${KEY}07; theme=dark'`, `--data-urlencode 'client_secret=${KEY}08'`, `-d '{"password":"${KEY}09","invoiceId":"inv-1"}'`, `-H 'Authorization: Basic ${KEY}10=='`,
  ]
  const TWELVE = [...FORMS.map((form, index) => `curl https://ledger.acme.test/things${index} ${form}`), `curl 'https://ledger.acme.test/things10?api_key=${KEY}11&limit=5'`, `curl https://mia:${KEY}12@ledger.acme.test/things11`].join('\n')

  test('no key of twelve forms leaves the page or is kept', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    const said: string[] = []
    const listen = (request: Request) => said.push(`${request.url()}\n${JSON.stringify(request.headers())}\n${request.postData() ?? ''}`)
    page.context().on('request', listen)
    await openPage(page, org, project)
    await page.locator('[data-paste-command]').click()
    await expect(page.locator('[data-service-text]')).toBeFocused()
    await page.locator('[data-service-text]').fill(TWELVE)
    await page.locator('[data-read-text]').click()
    await expect(page.locator('[data-service-operations="12"]')).toBeVisible()
    await expect(page.locator('[data-service-ref]')).toHaveValue('ledger.acme.test')
    const clean = page.locator('[data-clean-command]')
    await expect(clean).toContainText('••••')
    await expect(clean).not.toContainText(KEY)
    await expect(page.locator('[data-service-commands] [data-service-keys]')).toContainText('X-Api-Key')
    await picture(page, '5-commands')
    await page.locator('[data-choose-all]').check()
    await draftButton(page).click()
    await expect(report(page)).toBeVisible()
    expect(await page.content()).not.toContain(KEY)
    const kept = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, (await indexedDB.databases()).map(({ name }) => name), location.href, history.state]))
    expect(kept).not.toContain(KEY)
    expect(said.length).toBeGreaterThan(5)
    expect(said.filter((one) => one.includes(KEY) || one.includes(encodeURIComponent(KEY)))).toEqual([])
    const entries = await Promise.all((await mapOf(page, org, project)).map(({ kind, id }) => platformClient(page.request).call('studio.map.get', { params: { orgId: org.id, projectId: project.id, kind, entryId: id } })))
    // the one with a form as its body cannot be called with JSON, which stands beside it
    await expect(operation(page, 'POST /things7')).toContainText(en('studio.map.service.cannot.body_not_json'))
    expect(entries).toHaveLength(11)
    expect(JSON.stringify(entries)).not.toContain(KEY)
    expect(await readFile(join(REPO_ROOT, 'infra/.data/logs/platform-api.log'), 'utf8')).not.toContain(KEY)
  })

  test('a command from Windows, from PowerShell and with a file as its body', async ({ page, org }) => {
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    for (const [text, place] of [
      ['curl.exe -X POST "https://ledger.acme.test/refunds" ^\r\n  -H "Content-Type: application/json" ^\r\n  -d "{\\"invoiceId\\":\\"inv-1001\\"}"', 'POST /refunds'],
      ['curl -X POST https://ledger.acme.test/refunds `\r\n  -H "Content-Type: application/json" `\r\n  -d \'{"invoiceId":"inv-1001"}\'', 'POST /refunds'],
      ['curl -X POST https://ledger.acme.test/refunds \\\r  -H "Content-Type: application/json" \\\r  -d \'{"invoiceId":"inv-1001"}\'', 'POST /refunds'],
      ['curl https://ledger.acme.test/refunds -H "Content-Type: application/json" --data-binary @refund.json', 'POST /refunds'],
      ['curl https://ledger.acme.test/invoices/1001', 'GET /invoices/{invoiceId}'],
    ] as const) {
      await page.locator('[data-service-form="curl"]').check()
      await page.locator('[data-service-text]').fill(text)
      await page.locator('[data-read-text]').click()
      await expect(page.locator('[data-service-taken="curl"]')).toHaveText('cURL · 1 operation')
      // of one operation there is nothing to choose
      await expect(operation(page, place).getByRole('checkbox')).toBeChecked()
      await page.locator('[data-service-again]').click()
      await expect(page.locator('[data-service-text]')).toBeFocused()
      await expect(page.locator('[data-service-text]')).toHaveValue('')
    }
  })

  test('what cannot be read is said in one sentence, and the next try works', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    for (const [content, code] of [
      ['', 'empty'], ['{"openapi": "3.1.0"', 'not_readable'], ['{"name":"shop"}', 'not_openapi'], ['<html><body>Sign in</body></html>', 'not_readable'], ['{"swagger":"1.2"}', 'other_version'], ['{"openapi":"3.1.0","paths":{}}', 'nothing_there'], ['curl --help', 'no_address'], ['curl ftp://files.acme.test/x', 'other_address'],
      ['<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"/>', 'only_types'], [PLANNING.replace('?>', '?><!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]>'), 'not_readable'], [PLANNING.slice(0, 2_000), 'not_readable'], ['<description xmlns="http://www.w3.org/ns/wsdl"/>', 'other_version'],
    ] as const) {
      await giveFile(page, asFile('file.json', content))
      await expect(refused(page, code)).toBeVisible()
      await expect(refused(page, code).getByRole('alert')).toContainText(en(`studio.map.service.refused.${code}`))
    }
    await giveFile(page, { name: 'picture.json', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]) })
    await expect(refused(page, 'no_text')).toBeVisible()
    await page.locator('[data-service-paste] summary').click()
    await page.locator('[data-read-text]').click()
    await expect(page.locator('[data-service-paste]').getByRole('alert')).toHaveText(en('studio.map.service.paste.missing'))
    await expect(page.locator('[data-service-text]')).toBeFocused()
    await page.locator('[data-service-text]').fill(JSON.stringify(ledgerlyFile()))
    await page.locator('[data-read-text]').click()
    await expect(page.locator('[data-service-taken]')).toHaveText('OpenAPI 3.1 · 18 operations')
    await expect(page.locator('[data-service-ref]')).toHaveValue('')
    // a pasted text has no name, and nothing goes out before the person gives it one
    await choose(page, 'GET /invoices')
    await draftButton(page).click()
    await expect(page.locator('[data-service-ref]')).toBeFocused()
    await expect(page.getByText(en('studio.map.service.name.ref.missing'))).toBeVisible()
  })
})

test.describe('the file at an address', () => {
  const HOST = 'https://files.ledgerly.test'
  const readAt = async (page: Page, address: string) => {
    await page.locator('[data-service-address]').fill(address)
    await page.locator('[data-read-address]').click()
  }

  test('is read, also as YAML and from another place; what cannot be read is said with the way by file', async ({ page, org, consoleGuard }) => {
    test.slow()
    consoleGuard.allow(/status of 409/)
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    await page.locator('[data-read-address]').click()
    await expect(page.getByText(en('studio.map.service.address.missing'))).toBeVisible()
    await expect(page.locator('[data-service-address]')).toBeFocused()
    const asked: string[] = []
    page.on('request', (request) => { if (request.url().endsWith('/map/service-file')) asked.push(request.postData() ?? '') })
    for (const [address, reason] of [
      ['ledgerly', 'no_address'], ['http://files.ledgerly.test/ledgerly.json', 'not_https'], [`${HOST}/to-http.json`, 'not_https'], ['https://10.0.0.7/openapi.json', 'inside'], ['https://localhost/openapi.json', 'inside'], [`${HOST}/to-inside.json`, 'inside'],
      [`${HOST}/sign-in.html`, 'web_page'], [`${HOST}/sign-in-first.json`, 'web_page'], [`${HOST}/private.json`, 'wants_sign_in'], [`${HOST}/forbidden.json`, 'wants_sign_in'], [`${HOST}/nowhere.json`, 'not_there'], [`${HOST}/broken.json`, 'other_answer'], [`${HOST}/round.json`, 'too_many_hops'], [`${HOST}/picture.png`, 'not_text'], [`${HOST}/large.json`, 'too_large'],
    ] as const) {
      await readAt(page, address)
      await expect(refused(page, reason), address).toBeVisible()
      await expect(refused(page, reason).getByRole('alert')).toHaveText(en(`studio.map.service.address.refused.${reason}`).replace('{{status}}', '500'))
      // what was typed is still there
      await expect(page.locator('[data-service-address]')).toHaveValue(address)
    }
    const before = asked.length
    for (const address of [`${HOST}/ledgerly.json?api_key=abc`, `https://mia:abc@files.ledgerly.test/ledgerly.json`]) {
      await readAt(page, address)
      await expect(refused(page, 'key_in_address')).toBeVisible()
    }
    expect(asked, 'an address with a key goes nowhere').toHaveLength(before)
    await readAt(page, `${HOST}/empty.json`)
    await expect(refused(page, 'empty')).toBeVisible()
    for (const [file, name] of [['ledgerly.yaml', 'ledgerly.yaml'], ['moved.json', 'ledgerly.json'], ['utf16.json', 'utf16.json'], ['shown-as-page.json', 'shown-as-page.json']] as const) {
      await readAt(page, `${HOST}/${file}`)
      await expect(page.locator('[data-service-taken]')).toContainText(' · OpenAPI 3.1 · 18 operations')
      await expect(page.locator('[data-service-taken]')).toContainText(new RegExp(`^(?:${file}|${name})`.replaceAll('.', '\\.')))
      await page.locator('[data-service-again]').click()
    }
  })

  test('slow, away, and given up for a file', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 502|ERR_FAILED/)
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    const slow = await slowAnswer(page, /\/map\/service-file$/)
    await readAt(page, `${HOST}/ledgerly.json`)
    await expect(page.getByText(en('studio.map.service.reading.address'))).toBeVisible()
    await expect(page.locator('[data-read-address]')).toBeDisabled()
    await slow.reached
    await slow.arrive()
    await expect(page.locator('[data-service-operations="18"]')).toBeVisible()
    await page.locator('[data-service-again]').click()
    const away = await serverAway(page, /\/map\/service-file$/)
    await readAt(page, `${HOST}/ledgerly.json`)
    await expect(page.locator('[data-read-address]')).toBeEnabled()
    await expect(page.locator('[data-service-address]')).toHaveValue(`${HOST}/ledgerly.json`)
    await away.back()
    await page.locator('[data-read-address]').click()
    await expect(page.locator('[data-service-operations="18"]')).toBeVisible()
  })
})

test.describe('large', () => {
  test('1,200 operations: the list in under 2 seconds, the search at once, and all of them drafted after a choice', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    // the program of the worker is loaded with the first question; the numbers are those of the file
    await giveFile(page, asFile('warm.json', '{}'))
    await expect(refused(page, 'not_openapi')).toBeVisible()
    const file = asFile('things.json', largeFile(1_200))
    const { value: { list, search } } = await alone(async () => {
      const start = Date.now()
      await giveFile(page, file)
      await expect(page.locator('[data-service-operations="1200"]')).toBeVisible()
      const list = Date.now() - start
      await expect(page.locator('[data-operation]')).toHaveCount(100)
      const found = Date.now()
      await page.locator('[data-find-operation]').fill('thing 299')
      await expect(page.locator('[data-operation]')).toHaveCount(4)
      return { list, search: Date.now() - found }
    })
    test.info().annotations.push({ type: 'measured', description: `1,200 operations: list ${list} ms, search ${search} ms` })
    console.log(`1,200 operations: list ${list} ms, search ${search} ms`)
    expect(list).toBeLessThan(2_000)
    expect(search).toBeLessThan(500)
    await page.locator('[data-choose-all="4"]').check()
    await expect(page.locator('[data-service-chosen="4"]')).toHaveText('4 of 1,200 chosen')
    await page.locator('[data-find-operation]').fill('no such words')
    await expect(page.locator('[data-service-none]')).toHaveText(en('studio.map.service.choose.none'))
    await page.locator('[data-find-operation]').fill('')
    await page.locator('[data-only-chosen]').check()
    await expect(page.locator('[data-operation]')).toHaveCount(4)
    await page.locator('[data-only-chosen]').uncheck()
    await page.locator('[data-more-operations]').click()
    await expect(page.locator('[data-operation]')).toHaveCount(200)
    // the keyboard goes on at the first new one
    await expect(page.locator('[data-operation]').nth(100).getByRole('checkbox')).toBeFocused()
    await page.locator('[data-choose-all]').check()
    await expect(page.locator('[data-service-chosen="1200"]')).toBeVisible()
    await expect(draftButton(page, 1_500)).toBeVisible({ timeout: 30_000 })
    const sent = Date.now()
    await draftButton(page).click()
    await expect(report(page).locator('[data-file-count="added"]')).toHaveText('1,500 new entries', { timeout: 60_000 })
    // at once, and not when all of them are read again
    await expect(report(page)).toBeFocused({ timeout: 500 })
    console.log(`1,500 entries drafted in ${Date.now() - sent} ms`)

    // more than a package can hold: said, and nothing can be sent
    await page.locator('[data-service-next]').click()
    await giveFile(page, asFile('too-many.json', largeFile(2_400)))
    await expect(page.locator('[data-service-operations="2400"]')).toBeVisible()
    await page.locator('[data-choose-all]').check()
    await expect(page.getByText(en('studio.map.service.refused.too_many_chosen'))).toBeVisible({ timeout: 30_000 })
    await expect(draftButton(page, 0)).toBeVisible()
  })

  test('@speed a map with 1,000 entries: the page opens in under a second, and a file of 40 MB is read or refused in words', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    await sendDrafts(page.request, org, project, Array.from({ length: 1_000 }, (_, index) => objectDraft(`thing-${index}`, `Thing number ${index}`)))
    await page.goto(mapPath(org, project))
    await expect(page.locator('[data-map-row]').first()).toBeVisible()
    const { value: times } = await alone(async () => {
      const each: number[] = []
      for (let turn = 0; turn < 8; turn++) {
        each.push(await pressToShown(page, '[data-open-page="service"]', '[data-service-from]'))
        await page.locator('[data-map-back]').first().click()
        await expect(page.locator('[data-map-row]').first()).toBeVisible()
      }
      return each
    })
    console.log(`the page with 1,000 entries: ${times.join(', ')} ms`)
    if (await budgetCounts(page)) expect(times.toSorted((a, b) => a - b).at(-1)).toBeLessThan(1_000)

    await page.locator('[data-open-page="service"]').click()
    const folder = await mkdtemp(join(tmpdir(), 'large-service-'))
    try {
      const file = largeFile(200)
      const path = join(folder, 'large.json')
      await writeFile(path, JSON.stringify({ ...file, 'x-notes': Array.from({ length: 380 }, (_, index) => `${index} ${'words '.repeat(17_000)}`) }))
      const start = Date.now()
      await page.locator('[data-service-file]').setInputFiles(path)
      await expect(page.locator('[data-service-operations="200"]')).toBeVisible({ timeout: 60_000 })
      console.log(`a file of ${Math.round((await readFile(path)).length / 1e6)} MB: ${Date.now() - start} ms`)
      await page.locator('[data-service-again]').click()
      await writeFile(path, `${JSON.stringify(file)}${' '.repeat(41_000_000)}`)
      await page.locator('[data-service-file]').setInputFiles(path)
      await expect(refused(page, 'too_large')).toBeVisible({ timeout: 60_000 })
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})

test.describe('who may, and the switch', () => {
  const statusOf = (client: ReturnType<typeof platformClient>, params: { orgId: string; projectId: string }, body: StudioMapDrafts) => Promise.all([
    client.call('studio.map.compare', { params, body }), client.call('studio.map.source', { params, query: { ref: 'shop' } }), client.call('studio.map.serviceFile', { params, body: { address: 'https://files.ledgerly.test/ledgerly.json' } }),
  ].map((call) => call.then(() => 200, (error: { status: number }) => error.status)))

  test('Adam and Eddie take in a service, Victor is told that he may not, and Grace gets 404', async ({ page, org, addMember, browser }) => {
    test.slow()
    const project = await emptyProject(page, org)
    const body = { from: 'draft-map', entries: [objectDraft('order', 'Order')] }
    for (const [email, role] of [['admin@acme.test', 'admin'], ['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
      await addMember(org, email, role)
      const context = await browser.newContext()
      try {
        const theirs = await context.newPage()
        await signInAs(theirs, email, mapPath(org, project))
        const client = platformClient(theirs.request)
        client.setCsrfToken((await client.call('me.get', {})).csrfToken)
        const params = { orgId: org.id, projectId: project.id }
        const calls = () => statusOf(client, params, body)
        if (role === 'viewer') {
          await expect(theirs.locator('[data-open-page="people"]')).toBeVisible()
          await expect(theirs.locator('[data-open-page="service"]')).toHaveCount(0)
          await theirs.goto(servicePath(org, project))
          await expect(theirs.getByText(en('studio.map.service.notAllowed'))).toBeVisible()
          await expect(theirs.locator('input, textarea, [data-service-from]')).toHaveCount(0)
          // which entries come from a service is no secret for somebody who reads the map
          expect(await calls()).toEqual([403, 200, 403])
        } else {
          await theirs.locator('[data-open-page="service"]').click()
          await expectService(theirs)
          expect(await calls()).toEqual([200, 200, 200])
        }
      } finally {
        await context.close()
      }
    }
    const { request: grace } = await signedInRequestContext('owner@globex.test')
    try {
      const client = platformClient(grace)
      client.setCsrfToken((await client.call('me.get', {})).csrfToken)
      const params = { orgId: org.id, projectId: project.id }
      expect(await statusOf(client, params, body)).toEqual([404, 404, 404])
    } finally {
      await grace.dispose()
    }
  })

  test('off: no way to the page, its address says so, and an open page notices', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 403/)
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    await closeServices(page.request, org)
    await giveFile(page, asFile('ledgerly.json', ledgerlyFile()))
    await expect(page.locator('[data-feature-flag="studio.gaps.cnx"], [data-studio-service] [role="alert"]').first()).toContainText(en('web.flags.disabled'))
    await page.reload()
    await expect(page.locator('[data-feature-flag="studio.gaps.cnx"]')).toBeVisible()
    await expect(page.locator('[data-studio-service]')).toHaveCount(0)
    await page.goto(mapPath(org, project))
    await expect(page.locator('[data-open-page="drafts"]')).toBeVisible()
    await expect(page.locator('[data-open-page="service"]')).toHaveCount(0)
  })
})

test.describe('when something fails, and with others', () => {
  test('pressed twice, a lost answer and a service that is away: the drafts come in once', async ({ page, org, consoleGuard }) => {
    test.slow()
    consoleGuard.allow(/status of 502|ERR_FAILED/)
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    await giveFile(page, asFile('ledgerly.json', ledgerlyFile()))
    await choose(page, ...THREE)
    await expect(draftButton(page, 10)).toBeVisible()
    await test.step('away: one sentence, and the choice is still there', async () => {
      const away = await serverAway(page, /\/map\/drafts$/)
      await draftButton(page).click()
      await expect(page.getByText(en('cloud.errors.unavailable'))).toBeVisible({ timeout: 30_000 })
      await expect(draftButton(page, 10)).toBeEnabled()
      await expect(page.locator('[data-service-chosen="3"]')).toBeVisible()
      expect(await mapOf(page, org, project)).toHaveLength(0)
      await away.back()
    })
    await test.step('every answer is lost: one sentence, and the next press finds what is there', async () => {
      // the client asks again by itself, twice
      const lost = await loseAnswers(page, /\/map\/drafts$/, 3)
      await draftButton(page).dblclick()
      await expect.poll(() => lost.lost(), { timeout: 30_000 }).toBe(3)
      await expect(page.getByText(en('cloud.common.offline'))).toBeVisible()
      expect(await mapOf(page, org, project)).toHaveLength(10)
      await draftButton(page, 10).click()
      await expect(report(page).locator('[data-file-count="added"]')).toHaveText('10 new entries')
      expect(lost.lost(), 'pressed twice, sent once').toBe(3)
      await lost.arrive()
    })
    expect(await mapOf(page, org, project)).toHaveLength(10)
    const { version } = await platformClient(page.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })
    expect(version, 'one version for the connection').toBe(2)
  })

  test('two people take in the same service at the same moment, and an answer that comes late changes nothing that is newer', async ({ page, org, addMember, browser }) => {
    test.slow()
    await addMember(org, 'editor@acme.test', 'editor')
    const project = await emptyProject(page, org)
    const context = await browser.newContext()
    try {
      const theirs = await context.newPage()
      await signInAs(theirs, 'editor@acme.test', servicePath(org, project))
      await openPage(page, org, project)
      for (const one of [page, theirs]) {
        await giveFile(one, asFile('ledgerly.json', ledgerlyFile()))
        await choose(one, ...THREE)
        await expect(draftButton(one, 10)).toBeVisible()
      }
      await Promise.all([page, theirs].map((one) => draftButton(one).click()))
      for (const one of [page, theirs]) await expect(report(one)).toBeVisible({ timeout: 30_000 })
      expect(await mapOf(page, org, project)).toHaveLength(10)
      const { version } = await platformClient(page.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })
      const { files } = await platformClient(page.request).call('studio.versions.package', { params: { orgId: org.id, projectId: project.id, version } })
      expect(files.find(({ path }) => path === 'connections.yaml')?.content.match(/ledgerly:/g)).toHaveLength(1)
    } finally {
      await context.close()
    }
    const slow = await slowAnswer(page, /\/map\/source$/, { method: 'GET' })
    await page.locator('[data-service-next]').click()
    await giveFile(page, asFile('ledgerly.json', ledgerlyFile()))
    await slow.reached
    await page.locator('[data-service-ref]').fill('another service')
    await slow.arrive()
    await expect(draftButton(page)).toBeVisible()
    await expect(page.locator('[data-service-known]')).toHaveCount(0)
    await expect(page.locator('[data-service-chosen="0"]')).toBeVisible()
  })

  test('the session ends: the page had said that the file has to be given again, and nothing of it is kept', async ({ org, browser, page: ofTheRun }) => {
    const project = await emptyProject(ofTheRun, org)
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await signInAs(page, org.owner.email, servicePath(org, project), { fresh: true })
      await expect(page.getByText(en('studio.map.service.notKept'))).toBeVisible()
      await giveFile(page, asFile('ledgerly.json', ledgerlyFile()))
      await choose(page, ...THREE)
      await expect(draftButton(page, 10)).toBeVisible()
      await signInEnds(page, draftButton(page))
      await signInAs(page, org.owner.email, servicePath(org, project), { fresh: true })
      await expectService(page)
      await expect(page.locator('[data-service-taken]')).toHaveCount(0)
    } finally {
      await context.close()
    }
  })

  test('names of every kind, a connection that is wrong, and one that is there', async ({ page, org }) => {
    test.slow()
    const project = await makeProject(page.request, org, 'Refunds', [...EMPTY, { path: 'connections.yaml', content: 'connections:\n  shop: { kind: http, title: The shop, access: itself }\n' }])
    await openPage(page, org, project)
    const file = ledgerlyFile()
    const long = `Größe 🙂 استرداد <b>bold</b> ${'Donaudampfschifffahrt '.repeat(12)}`.slice(0, 200)
    file.paths['/invoices']!.get!.summary = long
    file.info.title = '<b>Ledgerly</b> 🙂'
    await giveFile(page, asFile('Größe <b> 🙂 استرداد.json', file))
    await expect(page.locator('[data-service-taken]')).toContainText('Größe <b> 🙂 استرداد.json')
    await expect(page.locator('[data-service-ref]')).toHaveValue('Größe <b> 🙂 استرداد')
    await expect(operation(page, 'GET /invoices')).toContainText('<b>bold</b>')
    // the page has bold words of its own; none of them comes from the file
    await expect(page.locator('main b', { hasText: /bold|Ledgerly/ })).toHaveCount(0)
    await choose(page, 'GET /invoices')
    const [select, name] = [page.locator('[data-service-connection]'), page.locator('[data-service-connection-name]')]
    await expect(select.locator('option')).toHaveText(['The shop (shop)', en('studio.map.service.name.connection.new')])
    await select.selectOption('shop')
    await expect(name).toHaveCount(0)
    await select.selectOption({ label: en('studio.map.service.name.connection.new') })
    await expect(name).toHaveValue('')
    await draftButton(page).click()
    await expect(page.getByText(en('studio.map.service.name.connection.missing'))).toBeVisible()
    await expect(name).toBeFocused()
    await name.fill('My Ledger')
    await draftButton(page).click()
    await expect(page.getByText(en('studio.map.service.name.connection.wrong'))).toBeVisible()
    await select.selectOption('shop')
    await expectNoSidewaysScroll(page, 'long names')
    await draftButton(page, 2).click()
    await expect(report(page)).toBeVisible()
    expect((await platformClient(page.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })).version, 'no connection was added').toBe(1)
  })
})

test.describe('for everybody', () => {
  /** All that the page can show, one after the other. */
  async function eachState(page: Page, org: TestOrg, look: (what: string) => Promise<void>): Promise<void> {
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    await look('the beginning')
    await page.locator('[data-service-form="curl"]').check()
    await page.locator('[data-service-text]').fill('curl https://ledger.acme.test/invoices/1001 -H "X-Api-Key: abc"')
    await page.locator('[data-read-text]').click()
    await expect(page.locator('[data-clean-command]')).toBeVisible()
    await look('a command')
    await page.locator('[data-service-again]').click()
    await page.locator('[data-service-form="wsdl"]').check()
    await look('the way with a WSDL file')
    await page.locator('[data-service-form="openapi"]').check()
    await giveFile(page, asFile('ledgerly.json', '{'))
    await expect(refused(page, 'not_readable')).toBeVisible()
    await look('a file that cannot be read')
    await giveFile(page, asFile('ledgerly.json', ledgerlyFile()))
    await choose(page, ...THREE)
    await expect(draftButton(page, 10)).toBeVisible()
    await look('the operations')
    await draftButton(page).click()
    await expect(report(page)).toBeVisible()
    await look('the report')
    const newer = ledgerlyFile()
    newer.components.schemas.Refund!.properties.note = { type: 'string' }
    delete newer.paths['/invoices']!.get
    await page.locator('[data-service-next]').click()
    await giveFile(page, asFile('ledgerly.json', newer))
    await expect(page.locator('[data-service-known]')).toBeVisible()
    await choose(page, 'GET /suppliers')
    await page.locator('[data-service-compare]').click()
    await expect(compared(page)).toBeVisible()
    await look('the comparison')
  }

  test('no serious finding in either theme', async ({ page, org }) => {
    test.slow()
    await eachState(page, org, async (what) => {
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
        if (what === 'the comparison' || what === 'the operations') await picture(page, `6-${what.replaceAll(' ', '-')}-${colorScheme}`)
      }
    })
  })

  for (const [width, height, name] of [[390, 844, 'a phone'], [320, 640, 'a small phone'], [720, 450, 'at 200 percent'], [1440, 900, 'a large window']] as const) {
    test(`${name}, ${width} pixels wide: nothing scrolls sideways`, async ({ page, org }) => {
      test.slow()
      await page.setViewportSize({ width, height })
      await eachState(page, org, async (what) => {
        await expectNoSidewaysScroll(page, `${name}: ${what}`)
        if (PICTURES) await page.screenshot({ path: join(PICTURES, `7-${width}-${what.replaceAll(' ', '-')}.png`), fullPage: true })
        if (width > 400) return
        const small = await page.locator('[data-studio-service] button:visible, [data-studio-service] select:visible, [data-studio-service] input:not([type="checkbox"], [type="radio"]):visible').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 28).map((one) => one.outerHTML.slice(0, 120)))
        expect(small, `${what}: large enough for a thumb`).toEqual([])
      })
    })
  }

  test('the whole way with the keyboard only', async ({ page, org }) => {
    test.slow()
    const project = await emptyProject(page, org)
    await openPage(page, org, project)
    /** Tab until this has the focus; the ring is always somewhere. */
    const tabTo = async (selector: string) => {
      for (let presses = 0; presses < 80; presses++) {
        if (await page.locator(selector).first().evaluate((one) => one === document.activeElement).catch(() => false)) return
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => document.activeElement !== document.body), 'the focus is somewhere').toBe(true)
      }
      throw new Error(`Tab never reached ${selector}`)
    }
    await tabTo('[data-service-form="openapi"]')
    for (const form of ['wsdl', 'curl']) {
      await page.keyboard.press('ArrowRight')
      await expect(page.locator(`[data-service-form="${form}"]`)).toBeFocused()
    }
    await tabTo('[data-service-text]')
    await page.keyboard.insertText('curl -X POST https://ledger.acme.test/refunds -d \'{"invoiceId":"inv-1001"}\'\ncurl https://ledger.acme.test/refunds/77')
    await tabTo('[data-read-text]')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: en('studio.map.service.choose.title') })).toBeFocused()
    await tabTo('[data-operation] input')
    await page.keyboard.press('Space')
    await expect(page.locator('[data-service-chosen="1"]')).toBeVisible()
    await tabTo('[data-service-draft]')
    await page.keyboard.press('Enter')
    // again while it works: once
    await page.keyboard.press('Enter')
    await expect(report(page)).toBeFocused()
    await tabTo('[data-service-look]')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-map-row]').first()).toBeVisible()
    await page.goBack()
    await expectService(page)
  })
})
