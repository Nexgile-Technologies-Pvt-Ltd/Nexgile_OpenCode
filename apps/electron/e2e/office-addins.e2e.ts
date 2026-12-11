/**
 * Office add-ins for Excel and PowerPoint linked to the desktop app, with context shared across
 * the apps (CW-18, issue #71).
 *
 * The app's Office bridge runs for real (HTTPS with the app's own certificate authority, trusted
 * through Settings). The add-in task pane is loaded from the bridge in Chromium, with office.js
 * replaced by an in-memory Excel workbook / PowerPoint presentation (support/office-mock.ts),
 * since Office itself cannot run here.
 */
import { createServer } from 'node:net'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { openSettingsPage, closeSettings } from './support/settings-dialog'
import { newChat, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'
import { officeMockScript } from './support/office-mock'

let llm: ToolCallLlmServer
let browser: Browser | undefined

test.beforeEach(async () => {
  llm = await startToolCallLlmServer({
    // Auto, the default permission level, has its reviewer check each action: allow the ones asked for
    autoModeReview: 'allow',
    rules: [
      { match: 'put the total under the revenue', tool: 'office_excel', arguments: { action: 'write_range', address: 'A4', values: [['Total', 200]] } },
      { match: 'what is selected in my documents', tool: 'office_get_context', arguments: {} },
      { match: 'documents are open right now', tool: 'office_list_documents', arguments: {} },
    ],
    fallbackReply: 'Hello from the fake model.',
  })
})

test.afterEach(async () => {
  await browser?.close().catch(() => {})
  browser = undefined
  await llm.close()
})

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

async function openTaskPane(context: BrowserContext, url: string, host: 'excel' | 'powerpoint', documentUrl: string): Promise<Page> {
  const page = await context.newPage()
  await page.route('https://appsforoffice.microsoft.com/**', route => route.fulfill({
    contentType: 'text/javascript',
    body: officeMockScript({ host, url: documentUrl }),
  }))
  await page.goto(`${url}/taskpane.html?host=${host}`)
  return page
}

async function pair(page: Page, code: string): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Connect to Nexgile Code' })).toBeVisible()
  await page.getByLabel('Pairing code').fill(code)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.locator('#status')).toHaveText('Connected')
}

test('Excel and PowerPoint add-ins connect to the app and share context across the apps (CW-18)', async ({ launch, profile }, testInfo) => {
  // Trusting a certificate on Windows always shows Windows' Security Warning, which waits for a
  // person to choose Yes; unattended runs can't answer it (and Chromium then rejects the task pane).
  test.skip(process.platform === 'win32' && process.env.NEXGILE_E2E_OFFICE_TRUST !== '1',
    'Windows asks a person to confirm the certificate: run with NEXGILE_E2E_OFFICE_TRUST=1 and choose Yes in the Security Warning')
  // macOS trusts in the account's login keychain, which a test HOME does not have ("The specified keychain could
  // not be found" on the runner), asks for the account's password to change trust settings, and Chromium there
  // reads the account's keychains, not the test home's (DSK-12). Linux runs it all; on a Mac, by hand.
  test.skip(process.platform === 'darwin', 'macOS trusts the certificate in the account\'s login keychain, after its password: not in a test home')
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)

  // Settings → Office add-ins: turn the bridge on (on a free port), trust its certificate
  const port = await freePort()
  await openSettingsPage(window, 'Office add-ins')
  await expect(window.getByTestId('office-status')).toHaveText('Off')
  await window.getByRole('switch', { name: 'Turn on Office add-ins' }).click()
  await expect(window.getByTestId('office-status')).toHaveText('Running at https://localhost:47318')
  await window.getByPlaceholder('47318').fill(String(port))
  await window.getByRole('button', { name: 'Save' }).click()
  const url = `https://localhost:${port}`
  await expect(window.getByTestId('office-status')).toHaveText(`Running at ${url}`)
  await window.getByRole('button', { name: 'Trust certificate' }).click()
  await expect(window.getByTestId('office-trust-result')).toContainText('is now trusted')
  await expect(window.getByText('Desktop Office is not available here.')).toBeVisible()
  await window.screenshot({ path: testInfo.outputPath('office-settings.png') })

  // Chromium with the profile's HOME uses the certificate store the app just trusted: the task
  // pane loads over HTTPS with no certificate errors.
  browser = await chromium.launch({ env: { ...process.env, HOME: profile.home } as Record<string, string> })
  const excelContext = await browser.newContext({ ignoreHTTPSErrors: false })
  const excel = await openTaskPane(excelContext, url, 'excel', 'C:\\Users\\me\\Documents\\Budget.xlsx')
  const excelErrors: string[] = []
  excel.on('pageerror', e => excelErrors.push(e.message))

  // Pair Excel with the code from Settings (each code works once)
  const firstCode = (await window.getByTestId('office-pairing-code').textContent())!.trim()
  expect(firstCode).toMatch(/^\d{6}$/)
  await excel.getByLabel('Pairing code').fill('000000')
  await excel.getByRole('button', { name: 'Connect' }).click()
  await expect(excel.getByRole('alert')).toContainText('That code is not valid')
  await pair(excel, firstCode)
  await expect(excel.locator('#doc-name')).toHaveText('Excel · Budget.xlsx')
  await expect(excel.locator('#doc-selection')).toHaveText('Selected: Sheet1!A1:B3')

  // The app lists the connected workbook with its selection, and shows a fresh code
  await expect(window.getByText('Excel · Budget.xlsx')).toBeVisible()
  await expect(window.getByText('Connected · Selected: Sheet1!A1:B3')).toBeVisible()
  await expect(window.getByTestId('office-pairing-code')).not.toHaveText(firstCode)
  const secondCode = (await window.getByTestId('office-pairing-code').textContent())!.trim()

  // PowerPoint (its own Office app: separate storage) pairs with the second code
  const pptContext = await browser.newContext()
  const ppt = await openTaskPane(pptContext, url, 'powerpoint', 'https://contoso.sharepoint.com/Shared%20Documents/Review.pptx')
  await pair(ppt, secondCode)
  await expect(ppt.locator('#doc-name')).toHaveText('PowerPoint · Review.pptx')
  await expect(ppt.locator('#doc-selection')).toHaveText('Selected: Slide 2 of 2')

  // Context across apps: PowerPoint sees the Excel selection and inserts it as a table
  const sharedExcel = ppt.locator('#shared-list li').filter({ hasText: 'Excel · Budget.xlsx' })
  await expect(sharedExcel).toContainText('Selected: Sheet1!A1:B3')
  await expect(sharedExcel.locator('.preview')).toContainText('North\t120')
  await sharedExcel.getByRole('button', { name: 'Insert Budget.xlsx selection here' }).click()
  await expect(ppt.locator('#activity')).toContainText('Inserted a table from Budget.xlsx')
  const table = await ppt.evaluate(() => (window as any).__office.presentation.slides[1].shapeList.find((s: any) => s.type === 'Table'))
  expect(table.values).toEqual([['Region', 'Revenue'], ['North', '120'], ['South', '80']])
  // …and Excel sees the slide PowerPoint has selected
  await expect(excel.locator('#shared-list li').filter({ hasText: 'PowerPoint · Review.pptx' })).toContainText('Selected: Slide 2 of 2')
  await excel.screenshot({ path: testInfo.outputPath('excel-taskpane.png') })
  await ppt.screenshot({ path: testInfo.outputPath('powerpoint-taskpane.png') })

  // The agent changes the workbook from a chat in the app (office_excel → add-in → Office.js)
  await closeSettings(window)
  await newChat(window)
  await sendMessage(window, 'Please put the total under the revenue column')
  await expect(window.getByText(/TOOL RESULT: .*"address": "Sheet1!A4:B4"/).first()).toBeVisible({ timeout: 90_000 })
  const cells = await excel.evaluate(() => (window as any).__office.workbook.sheets[0].getRange('A4:B4').values)
  expect(cells).toEqual([['Total', 200]])
  await expect(excel.locator('#activity')).toContainText('write range · A4')

  // The agent reads the context of every connected document at once
  await newChat(window)
  await sendMessage(window, 'Tell me what is selected in my documents')
  // (the fake model echoes the first 400 characters of the tool result)
  await expect(window.getByText(/TOOL RESULT: \{ "documents": \[/).first()).toBeVisible({ timeout: 90_000 })
  const contextResult = llm.toolResults.find(r => r.includes('"documents"') && r.includes('Review.pptx') && r.includes('Budget.xlsx'))!
  expect(contextResult).toContain('Revenue by region')
  expect(contextResult).toContain('Sheet1!A1:B3')

  // Chat from the task pane: the message reaches a session for this workbook, with its context
  await excel.getByPlaceholder(/Ask about this document/).fill('Which documents are open right now?')
  await excel.getByRole('button', { name: 'Send' }).click()
  await expect(excel.locator('.msg.user')).toHaveText('Which documents are open right now?', { timeout: 60_000 })
  await expect(excel.locator('.msg.assistant').last()).toContainText('TOOL RESULT:', { timeout: 90_000 })
  await expect(excel.locator('.msg.assistant').last()).toContainText('"total": 2')
  expect(llm.toolResults.some(r => r.includes('"total": 2') && r.includes('Review.pptx') && r.includes('Budget.xlsx'))).toBe(true)
  const askRequest = llm.requests.find(r => JSON.stringify(r.messages ?? []).includes('Which documents are open right now?'))
  const sentText = JSON.stringify(askRequest.messages)
  expect(sentText).toContain('<office_context>')
  expect(sentText).toContain('document \\"Budget.xlsx\\"')
  expect(sentText).toContain('PowerPoint \\"Review.pptx\\"')
  // The chat is in the app too, named after the workbook
  await expect(window.getByText('Excel: Budget.xlsx').first()).toBeVisible({ timeout: 30_000 })
  await excel.screenshot({ path: testInfo.outputPath('excel-taskpane-chat.png') })

  // Disconnecting the workbook in Settings signs its add-in out
  await openSettingsPage(window, 'Office add-ins')
  const excelRow = window.getByText('Excel · Budget.xlsx')
  await expect(excelRow).toBeVisible()
  await window.getByRole('button', { name: 'Disconnect Budget.xlsx' }).click()
  await expect(excelRow).toBeHidden()
  await expect(excel.getByRole('heading', { name: 'Connect to Nexgile Code' })).toBeVisible({ timeout: 40_000 })

  // Turning the add-ins off stops the bridge
  await window.getByRole('switch', { name: 'Turn on Office add-ins' }).click()
  await expect(window.getByTestId('office-status')).toHaveText('Off')
  const reachable = await ppt.evaluate(u => fetch(`${u}/api/status`).then(() => true, () => false), url)
  expect(reachable).toBe(false)

  expect(excelErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
