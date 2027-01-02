/**
 * BRW-11 (issue #137): the page's dialogs, file choosers and native pickers become cards.
 *
 * The agent clicks a button whose handler calls `confirm()`: the click returns with what the page
 * asks and `browser_handle_dialog` answers it. A date field opens the date picker card (`pick`), a
 * file field the file chooser card (`upload <path>`). While the agent has the page, the card says
 * the agent answers it; Take over lets the user answer. The user picks a date in the calendar,
 * a file "From workspace…" (only the files the field takes) and one with Browse… (the OS dialog).
 * A print request saved as a PDF, by the agent or the user, is a step that opens the PDF (BRW-05).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { pickMode, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  llm = undefined
  site = undefined
})

/** Runs a script in the browser's page (as a user gesture), returning its value. */
async function inPage<T>(app: ElectronApplication, url: string, code: string): Promise<T> {
  return app.evaluate(async ({ webContents }, { pageUrl, js }) => {
    const wc = webContents.getAllWebContents().find(w => w.getType() === 'browserView' && w.getURL() === pageUrl)
    if (!wc) throw new Error(`No page at ${pageUrl}`)
    return wc.executeJavaScript(js, true)
  }, { pageUrl: url, js: code }) as Promise<T>
}

const result = (app: ElectronApplication, url: string) => inPage<string>(app, url, `document.getElementById('result').textContent`)

function card(window: Page, type: string) {
  return window.locator(`[data-browser-page-card="${type}"]`)
}

function sessionBar(window: Page) {
  return window.locator('[data-browser-session-bar]')
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(r => { resolve = r })
  return { promise, resolve }
}

test('confirm(), a date field and a file field become cards the agent and the user answer (BRW-11)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const form = `${site.allowedOrigin}/form`
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'docs'), { recursive: true })
  writeFileSync(join(project, 'invoice.txt'), 'Invoice 1\n')
  writeFileSync(join(project, 'docs', 'receipt.txt'), 'Receipt\n')
  writeFileSync(join(project, 'notes.md'), '# Not a .txt\n')
  writeFileSync(join(profile.home, 'picked.txt'), 'From the OS dialog\n')

  const atLastCall = deferred()
  const goOn = deferred()
  const read = (expression: string) => ({ toolPattern: /browser_tool$/, arguments: { command: ['evaluate', expression] } })
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', form] } },
      // 2: the Delete button's handler asks confirm()
      { toolPattern: /browser_tool$/, arguments: { command: 'click-at 120 115' } },
      { toolPattern: /browser_handle_dialog$/, arguments: { accept: true } },
      read(`document.getElementById('result').textContent`),
      // 5: the date field
      { toolPattern: /browser_tool$/, arguments: { command: 'click-at 120 195' } },
      { toolPattern: /browser_tool$/, arguments: { command: 'pick 2026-11-10' } },
      read(`document.getElementById('result').textContent`),
      // 8: the file field
      { toolPattern: /browser_tool$/, arguments: { command: 'click-at 120 275' } },
      { toolPattern: /browser_tool$/, arguments: { command: ['upload', join(project, 'invoice.txt')] } },
      read(`document.getElementById('result').textContent`),
      // 11: the page asks while the agent has it; the user takes over and answers
      {
        toolPattern: /browser_tool$/,
        arguments: { command: ['snapshot'] },
        before: async () => { atLastCall.resolve(); await goOn.promise },
      },
    ],
    finalReply: 'The form is filled in.',
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  // The session's folder: "From workspace…" lists its files
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  const { app, window, pageErrors } = await launch()
  await pickMode(window, 'tester')
  await sendMessage(window, 'Fill in the form')
  await expect.poll(() => llm!.toolResult(10), { timeout: 120_000 }).toBeDefined()

  // The click returns with the dialog; the answer lets the page go on
  const clicked = llm.toolResult(2)!
  expect(clicked).toContain('The page opened a dialog while running "click-at 120 115"')
  expect(clicked).toContain('"Delete the draft?"')
  expect(clicked).toContain('browser_handle_dialog')
  const answered = llm.toolResult(3)!
  expect(answered).toContain('Accepted the confirm dialog (OK).')
  expect(llm.toolResult(4)).toContain('deleted:true')

  // The date picker card: the agent picks in the field's format
  expect(llm.toolResult(5)).toContain('A date picker is open for "Start date", from 2026-01-01')
  expect(llm.toolResult(6)).not.toContain('Error')
  expect(llm.toolResult(7)).toContain('date:2026-11-10')

  // The file chooser card: the agent uploads a project file
  expect(llm.toolResult(8)).toContain('The page asks for a file for "Invoice"')
  expect(llm.toolResult(8)).toContain('It takes: .txt')
  expect(llm.toolResult(9)).toContain('Set invoice.txt on the page\'s file field.')
  expect(llm.toolResult(10)).toContain('file:invoice.txt')

  // While the agent has the page, the card says it answers; Take over lets the user answer
  await atLastCall.promise
  const panelCard = card(window, 'dialog')
  if (!(await sessionBar(window).isVisible())) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await inPage(app, form, `setTimeout(() => document.getElementById('delete').click(), 0); true`)
  await expect(panelCard).toBeVisible({ timeout: 30_000 })
  await expect(panelCard.locator('[data-page-dialog-message]')).toHaveText('Delete the draft?')
  await expect(panelCard.getByText('The agent answers this. Take over to answer it yourself.')).toBeVisible()
  await expect(panelCard.getByRole('button', { name: 'OK' })).toBeDisabled()
  await panelCard.getByRole('button', { name: 'Take over' }).click()
  await expect(panelCard.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  await panelCard.getByRole('button', { name: 'Cancel' }).click()
  await expect(panelCard).toHaveCount(0)
  await expect.poll(() => result(app, form)).toBe('deleted:false')

  // The user picks a day in the calendar card
  await inPage(app, form, `document.getElementById('when').showPicker(); true`)
  const dateCard = card(window, 'field')
  await expect(dateCard).toBeVisible()
  await expect(dateCard.locator('[data-calendar]')).toBeVisible()
  await expect(dateCard.getByRole('grid')).toHaveAccessibleName(/^[A-Z][a-z]+ \d{4}$/)
  await dateCard.getByRole('gridcell', { name: '2026-11-20' }).click()
  await expect(dateCard).toHaveCount(0)
  await expect.poll(() => result(app, form)).toBe('date:2026-11-20')

  // A month: three rows of four under the name of the year, with the keys of a calendar
  await inPage(app, form, `document.getElementById('month').showPicker(); true`)
  const year = dateCard.getByRole('grid', { name: '2026', exact: true })
  await expect(year.getByRole('row')).toHaveCount(3)
  await expect(year.getByRole('row').last().getByRole('gridcell')).toHaveCount(4)
  await year.getByRole('gridcell', { name: 'Nov' }).focus()
  await window.keyboard.press('ArrowUp')
  await expect(year.getByRole('gridcell', { name: 'Jul' })).toBeFocused()
  await window.keyboard.press('Enter')
  await expect(dateCard).toHaveCount(0)
  await expect.poll(() => result(app, form)).toBe('month:2026-07')

  // "From workspace…" lists the project's files the field takes
  await inPage(app, form, `document.getElementById('doc').showPicker(); true`)
  const fileCard = card(window, 'file')
  await expect(fileCard).toBeVisible()
  await fileCard.getByRole('button', { name: 'From workspace…' }).click()
  const files = fileCard.locator('[data-workspace-files]')
  await expect(files.getByRole('option', { name: 'invoice.txt' })).toBeVisible()
  await expect(files.getByRole('option', { name: /receipt\.txt/ })).toBeVisible()
  await expect(files.getByRole('option', { name: /notes\.md/ })).toHaveCount(0)
  await files.getByRole('option', { name: /receipt\.txt/ }).click()
  await expect(fileCard).toHaveCount(0)
  await expect.poll(() => result(app, form)).toBe('file:receipt.txt')

  // Browse… opens the OS file dialog (stood in for here), filtered to what the field takes
  await app.evaluate(({ dialog }, picked) => {
    const g = globalThis as { __openDialogOptions?: unknown }
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      g.__openDialogOptions = args.at(-1)
      return { canceled: false, filePaths: [picked] }
    }) as typeof dialog.showOpenDialog
  }, join(profile.home, 'picked.txt'))
  await inPage(app, form, `document.getElementById('doc').showPicker(); true`)
  await expect(fileCard).toBeVisible()
  await fileCard.getByRole('button', { name: 'Browse…' }).click()
  await expect(fileCard).toHaveCount(0)
  await expect.poll(() => result(app, form)).toBe('file:picked.txt')
  const options = await app.evaluate(() => (globalThis as { __openDialogOptions?: { properties?: string[]; filters?: Array<{ extensions: string[] }>; defaultPath?: string } }).__openDialogOptions)
  expect(options?.properties).toContain('openFile')
  expect(options?.filters?.[0]?.extensions).toEqual(['txt'])
  expect(options?.defaultPath).toBe(project)

  // Cancel on a file chooser tells the page, as Chrome does
  await inPage(app, form, `document.getElementById('doc').showPicker(); true`)
  await expect(fileCard).toBeVisible()
  await fileCard.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => result(app, form)).toBe('file:cancelled')

  // Give the page back: the agent's call runs
  await sessionBar(window).getByRole('button', { name: 'Give back' }).click()
  goOn.resolve()
  await expect.poll(() => llm!.toolResult(11), { timeout: 30_000 }).toBeDefined()
  await expect(window.getByText('The form is filled in.').first()).toBeVisible({ timeout: 60_000 })
  expect(pageErrors).toEqual([])
})

test('a print request saved as a PDF is a step that opens the PDF, by the agent or the user (BRW-05, BRW-11)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const form = `${site.allowedOrigin}/form`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', form] } },
      // 2: the Print button calls window.print()
      { toolPattern: /browser_tool$/, arguments: { command: 'click-at 120 415' } },
      { toolPattern: /browser_handle_dialog$/, arguments: { accept: true } },
    ],
    finalReply: 'Saved it.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Save the form as a PDF')
  await expect.poll(() => llm!.toolResult(3), { timeout: 120_000 }).toBeDefined()

  // The agent's PDF is kept with the browser's step files, not in Downloads
  const saved = llm.toolResult(3)!
  expect(saved).toContain('Saved the page as a PDF, laid out as it would print:')
  const agentPdf = saved.slice(saved.indexOf(':') + 1).trim().split('\n')[0]!.trim()
  expect(agentPdf).toContain(join('browser', 'artifacts'))
  expect(agentPdf).toMatch(/\.pdf$/)
  expect(existsSync(agentPdf)).toBe(true)
  expect(readFileSync(agentPdf).subarray(0, 5).toString()).toBe('%PDF-')
  await expect(window.getByText('Saved it.').first()).toBeVisible({ timeout: 60_000 })

  // Its step opens the PDF
  const stepsButton = window.getByRole('button', { name: 'Steps: what the agent did in this session' })
  if (!(await stepsButton.isVisible().catch(() => false))) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(stepsButton).toBeVisible({ timeout: 30_000 })
  if ((await stepsButton.getAttribute('aria-pressed')) !== 'true') await stepsButton.click()
  const steps = window.locator('[data-browser-steps]')
  const pdfLinks = steps.getByRole('button', { name: 'Open the PDF' })
  await expect(pdfLinks).toHaveCount(1, { timeout: 30_000 })
  await expect(pdfLinks.first()).toHaveAttribute('title', agentPdf)
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __openedPaths?: string[] }).__openedPaths = opened
    shell.openPath = async (path: string) => { opened.push(path); return '' }
  })
  await pdfLinks.first().click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __openedPaths?: string[] }).__openedPaths ?? [])).toEqual([agentPdf])

  // The user saves one where they choose: a note of the session that opens it
  const userPdf = join(profile.home, 'chosen.pdf')
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as typeof dialog.showSaveDialog
  }, userPdf)
  await inPage(app, form, `setTimeout(() => document.getElementById('print').click(), 0); true`)
  const printCard = card(window, 'print')
  await expect(printCard).toBeVisible({ timeout: 30_000 })
  const takeOver = printCard.getByRole('button', { name: 'Take over' })
  if (await takeOver.isVisible().catch(() => false)) await takeOver.click()
  await printCard.getByRole('button', { name: 'Save as PDF' }).click()
  await expect(printCard).toHaveCount(0)
  await expect.poll(() => existsSync(userPdf)).toBe(true)
  const note = steps.locator('li', { hasText: 'You saved the page as a PDF' })
  await expect(note).toHaveAttribute('data-step-status', 'note')
  await expect(note.getByRole('button', { name: 'Open the PDF' })).toHaveAttribute('title', userPdf)
  expect(pageErrors).toEqual([])
})
