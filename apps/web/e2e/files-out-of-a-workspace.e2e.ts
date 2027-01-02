/**
 * LST (epic #2305 of #2293): an agent gives back files, and often a folder of them: the invoices of a month, a report with its pictures. Each file could be
 * downloaded, one by one; of a folder only the path could be copied. And only a path between words was a link: agents write paths as code or in bold, and
 * names with spaces, so most files that an answer named could not be opened from it.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import type { Page } from '@playwright/test'
import { offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { freshOwner } from './support/notifications.ts'
import { newChat } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const SWITCH = 'cloud.folder_download'
/** What the agent writes: a month of invoices, one with a name that Windows does not take, and what a package manager makes again. */
const MAKE = [
  'mkdir -p "invoices/March 2027" invoices/April invoices/node_modules/left-pad',
  'printf "%s" "Müller & Söhne: 12 €" > "invoices/March 2027/Müller & Söhne.txt"',
  'printf "%s" "a meeting" > "invoices/March 2027/10:30.md"',
  'head -c 9000000 /dev/zero | tr "\\0" "x" > invoices/scan.bin',
  'printf "%s" "x" > invoices/node_modules/left-pad/index.js',
  'printf "%s" "#!/bin/sh" > invoices/send.sh && chmod +x invoices/send.sh',
  'echo "in $(pwd)/invoices"',
].join('\n')

test.use({ orgOwner: freshOwner('files-out') })
test.afterEach(async ({ page, org }) => {
  await setFlag(SWITCH, '--remove-allow-org', org.slug)
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const explorer = (page: Page) => page.getByTestId('explorer-view')
const row = (page: Page, name: string) => explorer(page).getByRole('treeitem', { name: new RegExp(`^${name.replace(/[.()]/g, '\\$&')}`) })

test('a folder that the agent made is taken home as one .zip file, from the chat and from the Explorer @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }, testInfo) => {
  test.setTimeout(240_000)
  allowFakeGithubFavicon(consoleGuard)
  let folder = ''
  const model = await scriptedModel((body): FakeTurn => {
    const last = (body as { messages: { role: string; content: unknown }[] }).messages.at(-1)!
    if (!(body as { tools?: unknown[] }).tools?.length) return { content: 'Invoices' }
    if (last.role !== 'tool') return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command: MAKE } }] }
    folder = /in (\/\S+invoices)/.exec(JSON.stringify(last.content))?.[1] ?? ''
    return { content: `The invoices are in [invoices](${folder}).` }
  })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { name: 'files' })
  await newChat(page)
  const box = page.getByRole('textbox').last()
  await box.fill('Write the invoices')
  await box.press('Enter')
  const named = page.getByText('The invoices are in').last()
  await page.getByRole('button', { name: 'Yes', exact: true }).click({ timeout: 60_000 })
  await expect(named).toBeVisible({ timeout: 60_000 })

  const notice = page.locator('[data-sonner-toast]')
  const zip = async (press: () => Promise<void>) => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), press()])
    return { name: download.suggestedFilename(), files: unzipSync(readFileSync(await download.path())) }
  }

  await test.step('switched off, the notice has the path and nothing to download', async () => {
    await page.getByRole('link', { name: 'invoices', exact: true }).click()
    await page.getByRole('menuitem', { name: en('web.files.download') }).click()
    await expect(notice).toContainText(en('web.files.folderNotice'))
    await page.screenshot({ path: testInfo.outputPath('off.png') })
  })

  expect(folder).not.toBe('')
  await setFlag(SWITCH, '--enabled', 'true', '--allow-org', org.slug)
  await page.reload()

  await test.step('from the chat: the notice of the folder', async () => {
    await expect(named).toBeVisible({ timeout: 60_000 })
    await page.getByRole('link', { name: 'invoices', exact: true }).click()
    await page.getByRole('menuitem', { name: en('web.files.download') }).click()
    await expect(notice).toContainText(en('web.files.folder.here'))
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: testInfo.outputPath('notice.png') })
    const { name, files } = await zip(() => notice.getByRole('button', { name: en('web.files.folder.download') }).click())
    expect(name).toBe('invoices.zip')
    expect(Object.keys(files).sort()).toEqual(['invoices/April/', 'invoices/March 2027/10_30.md', 'invoices/March 2027/Müller & Söhne.txt', 'invoices/scan.bin', 'invoices/send.sh'])
    expect(Buffer.from(files['invoices/March 2027/Müller & Söhne.txt']!).toString()).toBe('Müller & Söhne: 12 €')
    expect(files['invoices/scan.bin']!.length).toBe(9_000_000)
    await expect(notice.filter({ hasText: en('web.files.folder.without').replace('{{name}}', 'invoices.zip') })).toContainText('node_modules')
  })

  await test.step('from the Explorer: a folder by the keyboard, and one file', async () => {
    await page.keyboard.press('Control+Shift+E')
    await expect(row(page, 'invoices')).toBeVisible({ timeout: 45_000 })
    await row(page, 'invoices').focus()
    await page.keyboard.press('ArrowRight')
    await row(page, 'March 2027').click({ button: 'right' })
    await page.screenshot({ path: testInfo.outputPath('menu.png') })
    const { name, files } = await zip(() => page.getByRole('menuitem', { name: en('web.files.folder.download') }).click())
    expect([name, Object.keys(files).sort()]).toEqual(['March 2027.zip', ['March 2027/10_30.md', 'March 2027/Müller & Söhne.txt']])
    await row(page, 'send.sh').click({ button: 'right' })
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: en('web.files.download'), exact: true }).click()])
    expect(download.suggestedFilename()).toBe('send.sh')
  })

  // Nothing of it was written to the disk of the workspace
  expect(execFileSync('docker', ['exec', containerOf(workspace.id), 'sh', '-c', 'find / -name "*.zip" -newer /proc/1/cmdline -path "*invoices*" 2>/dev/null | head']).toString()).toBe('')
})

test('each file that an answer names comes home from there, however the agent writes it @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }, testInfo) => {
  test.setTimeout(240_000)
  allowFakeGithubFavicon(consoleGuard)
  const NAMES: Array<[written: string, name: string]> = [
    ['`made/Q1 numbers.xlsx`', 'Q1 numbers.xlsx'],
    ['**made/orders.ods**', 'orders.ods'],
    ['"made/memo.m4a"', 'memo.m4a'],
    ['[50 % done](made/50% of #4 & co.txt)', '50% of #4 & co.txt'],
    ['`made/Übersicht für März.txt`', 'Übersicht für März.txt'],
    ['[Dockerfile](made/Dockerfile)', 'Dockerfile'],
    ['[the log](made/10:30 run.log "of this morning")', '10:30 run.log'],
  ]
  const answer = `I made these:\n\n${NAMES.map(([written]) => `- ${written}`).join('\n')}\n\nAll are in \`made/\`. Run \`node made/index.js\` next:\n\n~~~sh\ncat made/orders.csv\n~~~`
  const model = await scriptedModel(() => ({ content: answer }))
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { name: 'files' })
  const inRunner = (command: string, input = '') => execFileSync('docker', ['exec', '-i', '-u', '10001:10001', containerOf(workspace.id), 'sh', '-c', command], { input }).toString().trim()
  const where = inRunner("dirname $(find /data/workspace -maxdepth 4 -name package.json -not -path '*/node_modules/*' | head -1)")
  for (const [, name] of NAMES) inRunner(`mkdir -p '${where}/made' && cat > '${where}/made/${name}'`, `this is ${name}`)

  await newChat(page)
  const box = page.getByRole('textbox').last()
  await box.fill('Make them')
  await box.press('Enter')
  const said = page.locator('main').getByText('I made these').last()
  await expect(said).toBeVisible({ timeout: 60_000 })
  // Nothing was put into the block of code, and a command is no link
  await expect(page.getByText('cat made/orders.csv', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: /index\.js|orders\.csv/ })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('answer.png') })
  await expectNoSeriousViolations(page)

  for (const [written, name] of NAMES) {
    const words = /^\[([^\]]*)/.exec(written)?.[1] ?? written.replace(/^\W+|\W+$/g, '')
    await page.getByRole('link', { name: words, exact: true }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: en('web.files.download') }).click()])
    expect(download.suggestedFilename()).toBe(name.replace(':', '_'))
    expect(readFileSync(await download.path(), 'utf8')).toBe(`this is ${name}`)
  }
  await page.getByRole('link', { name: 'made/', exact: true }).click()
  await page.getByRole('menuitem', { name: en('web.files.download') }).click()
  await expect(page.locator('[data-sonner-toast]')).toContainText(`${where}/made`)
})
