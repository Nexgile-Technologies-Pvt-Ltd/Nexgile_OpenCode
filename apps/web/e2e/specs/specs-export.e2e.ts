/**
 * QAL-4 (#2107) on the local stack: what people write while they test is in the zips of "Export data" and of "Download my data".
 *
 * - An Editor writes a test, a comment, a result, a bug and a work item, an Owner adds made-up and real test data; the Owner
 *   presses Export data, and each word is in the file of its table.
 * - The rows of real test data are in no file of the zip, and the manifest says so.
 * - The Editor's own zip has the Editor's words and none of the Owner's.
 *
 * Every table with every column: `apps/platform-api/src/privacy/__tests__/export-test-tables.integration.ts`.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { localStack, NEEDS_LOCAL_STACK } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const KEY = 'ZIP'

test.skip(!localStack(), NEEDS_LOCAL_STACK)

type Row = Record<string, unknown>
interface Archive {
  json: <T>(name: string) => T
  rows: (table: string) => Row[]
  /** The files that hold `word`, whatever kind of file they are. */
  having: (word: string) => string[]
}

const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)

/** Presses the button of `section`, waits for the archive and opens it. */
async function exported(page: Page, section: Locator): Promise<Archive> {
  // the list may have the copies of earlier runs, so the row is the one that this press made
  const asked = page.waitForResponse((r) => r.request().method() === 'POST' && /\/exports?$/.test(new URL(r.url()).pathname))
  await section.locator('[data-export-start]').click()
  const { exportId } = (await (await asked).json()) as { exportId: string }
  const row = section.locator(`[data-export-row="${exportId}"]`)
  await expect(row).toHaveAttribute('data-export-status', 'ready', { timeout: 180_000 })
  const saved = page.waitForEvent('download')
  await row.locator('[data-export-download]').click()
  const files = Object.entries(unzipSync(readFileSync(await savedAt(await saved)))).map(([name, bytes]) => [name, strFromU8(bytes)] as const)
  const text = (name: string) => {
    const found = files.find(([n]) => n === name)
    if (!found) throw new Error(`${name} is not in the archive: ${files.map(([n]) => n).join(', ')}`)
    return found[1]
  }
  return {
    json: (name) => JSON.parse(text(name)),
    rows: (table) => text(`tables/${table}.jsonl`).split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row),
    having: (word) => files.filter(([, all]) => all.includes(word)).map(([name]) => name),
  }
}

async function realOrders(team: SpecsTeam, page: Page, customer: string): Promise<void> {
  await clientOf(team).call('orgs.realTestData.set', { params: { orgId: team.orgId }, body: { enabled: true } })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/tests/data?new=real`, page.locator('[data-settings-dialog="test-data-real"]'))
  await page.locator('[data-settings-dialog] input[type="file"]').setInputFiles([{ name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from(`order,customer\nB-50101,${customer}\nB-50104,${customer}\n`) }])
  const ask = page.locator('[data-settings-dialog="test-data-real"]')
  await ask.locator('[data-data-reason]').fill('The payment provider only takes orders that it knows.')
  await ask.locator('[data-until]').fill(day(20))
  await ask.locator('[data-upload-send]').click()
  await expect(page.locator('[data-test-data-set="ready"]')).toBeVisible({ timeout: 90_000 })
}

test('Export data has the tests, results, bugs and work items as they were written, and no row of real test data; the own export has the own words alone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Storefront checkout', key: KEY })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const editor = team.people[EDITOR]!
  const [owners, editors] = [clientOf(team), clientOf(team, editor)]
  const at = { orgId: team.orgId, projectId: project.id }
  const org = { orgId: team.orgId }
  const once = () => ({ idempotencyKey: randomUUID() })
  const customer = `Quentin Marrow${randomBytes(3).toString('hex')}`

  // what the Editor writes
  const { testCase } = await editors.call('specs.testCases.create', { params: at, body: { title: 'Pay with an old voucher', status: 'active', steps: [{ action: 'Type the voucher “Ährenfeld”', expected: 'It is refused 🧾' }] } }, once())
  await editors.call('specs.testCases.comment', { params: { ...org, caseId: testCase.id }, body: { body: 'Sign in first, then try.' } })
  const { run } = await editors.call('specs.testRuns.create', { params: at, body: { name: 'Before the summer sale', caseIds: [testCase.id] } })
  await editors.call('specs.testRuns.start', { params: { ...org, runId: run.id } })
  const [one] = (await editors.call('specs.testRuns.executions', { params: { ...org, runId: run.id }, query: { limit: 10, groupBy: 'none' } })).items
  const { execution } = await editors.call('specs.testExecutions.get', { params: { ...org, executionId: one!.id } })
  await editors.call('specs.testExecutions.update', { params: { ...org, executionId: one!.id }, body: { version: execution.version, result: 'fail', comment: 'The voucher was taken twice.' } })
  await editors.call('specs.testBugs.create', { params: at, body: { title: 'A voucher counts twice', description: 'Line one.\nLine two, "in quotes".', executionId: one!.id } })
  const item = await editors.call('specs.workItems.create', { params: at, body: { title: 'Refuse a voucher that was used' } })
  await editors.call('specs.workItems.comment', { params: { ...org, key: item.key }, body: { body: 'Ask the shops in “Köln” first.' } }, once())
  const { point } = await editors.call('specs.openPoints.create', { params: at, body: { kind: 'assumption', title: 'A voucher counts once', assumed: 'Once', howToCheck: 'Ask Sales', ifWrong: 'The check changes', links: [] } }, once())
  await editors.call('specs.openPoints.comment', { params: { ...at, number: point.number }, body: { body: 'Sales said so on Tuesday.' } }, once())
  // and the Owner
  await owners.call('specs.testCases.comment', { params: { ...org, caseId: testCase.id }, body: { body: 'The sale begins on Monday.' } })
  await owners.call('specs.workItems.comment', { params: { ...org, key: item.key }, body: { body: 'The shops know already.' } }, once())
  await realOrders(team, page, customer)

  await page.goto(`/o/${team.orgSlug}/settings/data`)
  // what is not in it is said before somebody relies on it
  await expect(page.locator('[data-export-left-out]')).toHaveText(en('web.privacy.org.leftOut'))
  const zip = await exported(page, page.locator('[data-exports="org"]'))
  const mine = { project_id: project.id }
  expect(zip.rows('test_cases')).toMatchObject([{ ...mine, title: 'Pay with an old voucher', steps: [{ action: 'Type the voucher “Ährenfeld”', expected: 'It is refused 🧾' }] }])
  expect(zip.rows('test_runs')).toMatchObject([{ ...mine, name: 'Before the summer sale' }])
  expect(zip.rows('test_executions')).toMatchObject([{ ...mine, result: 'fail', comment: 'The voucher was taken twice.' }])
  expect(zip.rows('test_bugs')).toMatchObject([{ ...mine, title: 'A voucher counts twice', description: 'Line one.\nLine two, "in quotes".' }])
  expect(zip.rows('work_items').map((w) => w.title)).toEqual(['Refuse a voucher that was used'])
  expect(zip.rows('work_item_comments').map((c) => String(c.body)).sort()).toEqual(['Ask the shops in “Köln” first.', 'The shops know already.'])
  const comments = zip.rows('test_comments').map((c) => String(c.body))
  expect(comments.sort()).toEqual(['Sign in first, then try.', 'The sale begins on Monday.'])
  // of the real test data: that it is there and why, and none of its rows
  expect(zip.rows('test_data_sets')).toMatchObject([{ ...mine, name: 'orders', reason: 'The payment provider only takes orders that it knows.' }])
  expect(zip.having(customer)).toEqual([])
  const { notes } = zip.json<{ notes: unknown }>('manifest.json')
  expect(JSON.stringify(notes)).toContain('tables of real test data not included: 1,')

  // the Editor's own
  const own = editor.page
  await own.goto('/account/privacy')
  await expect(own.getByRole('heading', { level: 2, name: en('web.privacy.export.title') })).toBeVisible()
  const personal = await exported(own, own.locator('[data-exports="personal"]'))
  expect(personal.json<Row[]>('test-results.json')).toMatchObject([{ result: 'fail', comment: 'The voucher was taken twice.' }])
  expect(personal.json<Row[]>('test-bugs.json')).toMatchObject([{ title: 'A voucher counts twice' }])
  expect(personal.json<Row[]>('test-comments.json')).toMatchObject([{ body: 'Sign in first, then try.' }])
  // the person is in other organisations too
  const words = personal.json<Array<{ orgId: string } & Record<string, Row[]>>>('project-words.json').find((o) => o.orgId === team.orgId)
  expect(words!.workItemComments).toMatchObject([{ projectId: project.id, body: 'Ask the shops in “Köln” first.' }])
  expect(words!.openPoints).toMatchObject([{ projectId: project.id, event: 'comment', body: 'Sales said so on Tuesday.' }])
  for (const word of ['The sale begins on Monday.', 'The shops know already.', 'The payment provider only takes', customer]) expect(personal.having(word), word).toEqual([])
})
