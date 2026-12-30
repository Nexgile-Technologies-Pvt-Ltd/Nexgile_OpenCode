/**
 * #1865, the files that a person brings: what a chosen table says before and after it is sent.
 *
 * - The same table as a German Excel, a Mac and an old system save it, and as a workbook, gives the same answer, without a question about
 *   characters: results of a test run, a parallel run, measurements and the values of a rehearsal.
 * - What is no table says what it is: a picture called `.csv`, a workbook with a password, one of an old Excel, an empty file, one that is
 *   too large. Nothing is recorded, and the next file can be chosen at once.
 * - A file that was deleted after it was chosen, and a connection that is lost while it is sent: each says which of the two it was, and
 *   what was typed stays. The first one is told in the same words where a file is read at once: an attachment, a file of Knowledge, a
 *   clickable design, an API contract, a template for Word.
 * - Names: 250 characters with an emoji at the cut, Arabic, a quote and a line break, two files of one name. Each is there and can be
 *   told from the others.
 */
import { rm, writeFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { MEASUREMENT_LIMITS, PARITY_RUN_LIMITS, RULE_TEST_LIMITS } from '@nexgile/platform-client'
import { LOCKED_EXCEL, OLD_EXCEL, PICTURE, savedTables } from '../../../../packages/file-readers/src/testing/saved-tables.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { chooseFiles } from './support/knowledge-page.ts'
import { toolOrMenu, tool } from './support/own-bar.ts'
import { showTab } from './support/side-panel.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, openSpec, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const KEY = 'NEU'
const REQUIREMENTS = [
  '# Requirements Document: Move the customers', '', '## Introduction', '', 'The records move.', '', '## Requirements', '',
  '### Requirement 1: Cleaning rules', '', '**User Story:** As a clerk, I want clean records, so that I can work.', '', '#### Acceptance Criteria', '',
  '1. IF a customer has no name THEN THE migration SHALL leave the record out and count it.', '',
  '## Checks that must hold', '',
  '| Check | Old count or sum | New count or sum | Allowed difference | Reason |', '| --- | --- | --- | --- | --- |',
  '| Größe der Kunden | rows of old_customer | rows of customer | | |', '| Aufträge | sum of old_order.amount | sum of orders.total | | |', '',
].join('\n')

interface Chosen {
  name: string
  mimeType: string
  buffer: Buffer
}
const file = (name: string, bytes: Uint8Array | string): Chosen => ({ name, mimeType: name.endsWith('.csv') ? 'text/csv' : '', buffer: Buffer.from(bytes as Uint8Array) })
const forms = (rows: string[][]): Array<[string, Chosen]> => Object.entries(savedTables(rows)).map(([form, bytes]) => [form, file(form.includes('workbook') ? 'tabelle.xlsx' : 'tabelle.csv', bytes)])
const dialog = (page: Page) => page.locator('dialog[open]')

/** A dialog that takes a table: what is filled in beside the file, and what sends it. */
interface Place {
  name: string
  table: string[][]
  open(page: Page): Promise<void>
  fill?(page: Page): Promise<void>
  input: string
  send: string
  /** The largest file that is taken. */
  bytes: number
  /** What is asked for goes there. */
  route: RegExp
}

async function world(team: SpecsTeam): Promise<{ places: Place[]; openRehearsal: (page: Page) => Promise<void>; count: () => Promise<{ runs: number; measured: number; recorded: number }> }> {
  const { orgId } = team
  const owner = clientOf(team)
  const old = await createProject(team, { name: 'Alter Laden', key: 'ALT', visibility: 'private' })
  const shop = await createProject(team, { name: 'Neuer Laden', key: KEY, visibility: 'private' })
  for (const { id } of [old, shop]) await addProjectMember(team, id, EDITOR, 'editor')
  const inShop = { orgId, projectId: shop.id }
  const plan = await owner.call('specs.parity.create', { params: inShop, body: { name: 'Alt nach neu', old: { projectId: old.id } } })
  const caseIds = []
  for (const title of ['Käufer mit Gutschein', 'Käufer ohne Gutschein']) caseIds.push((await owner.call('specs.testCases.create', { params: inShop, body: { title, status: 'active', steps: [{ action: 'Order', expected: 'Shipped' }] } })).testCase.id)
  const { run } = await owner.call('specs.testRuns.create', { params: inShop, body: { name: 'Nachtlauf', caseIds } })
  await owner.call('specs.testRuns.start', { params: { orgId, runId: run.id } })
  const spec = await owner.call('specs.specs.create', { params: inShop, body: { name: 'Move the customers', type: 'feature', template: 'data_migration' } })
  await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, REQUIREMENTS)
  const home = specsPaths.project(team.orgSlug, KEY)
  const places: Place[] = [
    {
      name: 'results of a run',
      table: [['case', 'result', 'comment'], ['TC-1', 'pass', ''], ['TC-2', 'fail', 'Zeigt 4,90 €; nicht „frei“']],
      open: async (page) => {
        await openShown(page, team, `${home}/tests/runs/${run.id}`, toolOrMenu(page, '[data-run-script]'))
        await (await tool(page, '[data-run-script]')).click()
      },
      input: '[data-script-file]',
      send: '[data-script-import]',
      bytes: RULE_TEST_LIMITS.importBytes,
      route: /\/test-runs\/[^/]+\/results/,
    },
    {
      name: 'a parallel run',
      table: [['case', 'field', 'old', 'new', 'group'], ['4711', 'Prämie', '1234.5', '1234.75', 'Österreich'], ['4712', 'Größe', '', '7', '']],
      open: async (page) => {
        await openShown(page, team, `${home}/parity?plan=${plan.id}&view=runs`, page.locator('[data-runs-import]').first())
        await page.locator('[data-runs-import]').first().click()
      },
      fill: async (page) => {
        await page.locator('[data-runs-day]').fill('2026-12-20')
        await page.locator('[data-runs-cases]').fill('100')
      },
      input: '[data-runs-file]',
      send: '[data-runs-save]',
      bytes: PARITY_RUN_LIMITS.bytes,
      route: /\/parity\/[^/]+\/runs/,
    },
    {
      name: 'measurements',
      table: [['name', 'value', 'unit', 'period', 'source'], ['Übergabe: Dauer', '1.5', 's', '2026-11-29', 'Büro'], ['Übergabe: Dauer', '2.5', 's', '2026-11-30', 'Büro']],
      open: async (page) => {
        await openShown(page, team, `${home}/measurements`, page.locator('[data-measurements-import]').first())
        await page.locator('[data-measurements-import]').first().click()
      },
      input: '[data-measured-file]',
      send: '[data-measured-look]',
      bytes: MEASUREMENT_LIMITS.bytes,
      route: /\/measurements/,
    },
  ]
  return {
    places,
    openRehearsal: async (page) => {
      await openSpec(page, team, KEY, spec.slug, 'requirements')
      await showTab(page, 'history')
      await page.locator('[data-rehearsal-enter]').click()
    },
    count: async () => ({
      runs: (await owner.call('specs.parityRuns.get', { params: { ...inShop, planId: plan.id } })).runsInAll,
      measured: (await owner.call('specs.measurements.list', { params: inShop })).importsInAll,
      recorded: (await owner.call('specs.testRuns.executions', { params: { orgId, runId: run.id }, query: { limit: 100, groupBy: 'none' } })).items.filter((e) => e.result !== 'untested').length,
    }),
  }
}

test('one table in every form that Excel, a Mac and an old system save it gives one answer: results, a parallel run, measurements, a rehearsal', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { places, openRehearsal, count } = await world(team)
  const { page } = team.people[EDITOR]!
  const [results, night, measured] = places as [Place, Place, Place]

  await test.step('results: the first records two, every other form changes nothing', async () => {
    await results.open(page)
    for (const [i, [form, chosen]] of forms(results.table).entries()) {
      await page.locator(results.input).setInputFiles(chosen)
      const answered = page.waitForResponse(results.route)
      await page.locator(results.send).click()
      expect([form, await (await answered).json()]).toMatchObject([form, i === 0 ? { recorded: 2, unchanged: 0, refusedRows: 0 } : { recorded: 0, unchanged: 2, refusedRows: 0 }])
    }
    await expect(dialog(page).locator('[data-script-imported]')).toBeVisible()
  })
  await test.step('a parallel run: each form is the same run', async () => {
    await night.open(page)
    for (const [form, chosen] of forms(night.table)) {
      if (!(await dialog(page).isVisible())) await page.locator('[data-runs-import]').first().click()
      await night.fill!(page)
      await page.locator(night.input).setInputFiles(chosen)
      await page.locator(night.send).click()
      await expect(dialog(page), form).toHaveCount(0)
    }
    await expect(page.locator('[data-runs-group]').filter({ hasText: 'Prämie' })).toBeVisible()
    await expect(page.locator('[data-runs-group]').filter({ hasText: 'Größe' })).toBeVisible()
  })
  await test.step('measurements: each form shows the same before it is imported', async () => {
    await measured.open(page)
    const seen: Array<[string, string]> = []
    for (const [form, chosen] of forms(measured.table)) {
      if (seen.length > 0) await page.locator('[data-measured-again]').click()
      await page.locator(measured.input).setInputFiles(chosen)
      const answered = page.waitForResponse(measured.route)
      await page.locator(measured.send).click()
      const { items } = (await (await answered).json()) as { items: unknown[] }
      seen.push([form, JSON.stringify(items)])
    }
    expect(seen[0]![1]).toContain('Übergabe: Dauer')
    expect(seen).toEqual(seen.map(([form]) => [form, seen[0]![1]]))
  })
  await test.step('a rehearsal: each form fills in the same four values, and nothing is sent', async () => {
    const sent: string[] = []
    page.on('request', (request) => void (request.method() === 'POST' && /rehearsals/.test(request.url()) && sent.push(request.url())))
    await openRehearsal(page)
    const rows = [['check', 'old', 'new'], ['Größe der Kunden', '12000', '11998'], ['Aufträge', '1048576.25', '1048576.5']]
    for (const [form, chosen] of forms(rows)) {
      const values = dialog(page).locator('[data-rehearsal-value]')
      for (const value of await values.all()) await value.fill('')
      await page.locator('[data-rehearsal-file]').setInputFiles(chosen)
      await expect(dialog(page).locator('[data-rehearsal-csv="filled"]'), form).toHaveText(en('specs.migration.csv.filledChecks_other', { count: 2 }))
      await expect.poll(() => values.evaluateAll((all) => all.map((v) => (v as HTMLInputElement).value)), form).toEqual(['12000', '11998', '1048576.25', '1048576.5'])
    }
    expect(sent).toEqual([])
  })
  expect(await count()).toEqual({ runs: 1, measured: 0, recorded: 2 })
})

test('what is no table says what it is, nothing is recorded, and what was typed stays', async ({ browser, specsTeam }, testInfo) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { places, openRehearsal, count } = await world(team)
  const person = team.people[EDITOR]!
  const { page } = person
  // a file that is refused answers 400, which the browser logs, and so does a connection that is cut
  person.consoleGuard.allow(/\/(results|runs|measurements\/imports)(\?|$)/)
  // WebKit reads a chosen file through an address of its own and logs that the deleted one can no longer be read
  person.consoleGuard.allow(/^blob:/)
  const bad: Array<[Chosen, string]> = [
    [file('foto.csv', PICTURE), en('specs.tableFile.unreadable')],
    [file('geheim.xlsx', LOCKED_EXCEL), en('specs.tableFile.locked')],
    [file('alt.xls', OLD_EXCEL), en('specs.tableFile.oldExcel')],
  ]

  for (const place of places) {
    await test.step(place.name, async () => {
      await place.open(page)
      await place.fill?.(page)
      const shown = dialog(page)
      for (const [chosen, says] of bad) {
        await page.locator(place.input).setInputFiles(chosen)
        await page.locator(place.send).click()
        await expect(shown.getByText(says), `${place.name}: ${chosen.name}`).toBeVisible()
      }
      // one byte too many, and an empty one, are refused without being sent
      let sent = 0
      const counting = (request: { method(): string; url(): string }) => void (request.method() === 'POST' && place.route.test(request.url()) && (sent += 1))
      page.on('request', counting)
      for (const chosen of [file('zu-gross.csv', new Uint8Array(place.bytes + 1).fill(0x61)), file('leer.csv', '')]) {
        const path = testInfo.outputPath(chosen.name)
        await writeFile(path, chosen.buffer)
        await page.locator(place.input).setInputFiles(path)
        await page.locator(place.send).click()
        await expect(shown.getByText(chosen.name === 'leer.csv' ? en('specs.tableFile.empty') : /MB/).filter({ visible: true }).last(), `${place.name}: ${chosen.name}`).toBeVisible()
      }
      expect([place.name, sent]).toEqual([place.name, 0])
      page.off('request', counting)
      await expectNoSeriousViolations(page, { include: 'dialog[open]' })

      // the file was deleted after it was chosen
      const path = testInfo.outputPath('weg.csv')
      await writeFile(path, savedTables(place.table)['CSV UTF-8']!)
      await page.locator(place.input).setInputFiles(path)
      await rm(path)
      await page.locator(place.send).click()
      await expect(shown.getByText(en('specs.project.errors.fileGone')), `${place.name}: deleted`).toBeVisible()

      // the connection is cut, and there again
      await page.locator(place.input).setInputFiles(file('gut.csv', savedTables(place.table)['CSV of a German Windows']!))
      await page.route(place.route, (route) => (route.request().method() === 'POST' ? route.abort('connectionreset') : route.fallback()))
      await page.locator(place.send).click()
      await expect(shown.getByText(en('specs.project.errors.offline')), `${place.name}: connection`).toBeVisible()
      await page.unroute(place.route)
      if (place.fill) await expect(page.locator('[data-runs-cases]')).toHaveValue('100')
      const answered = page.waitForResponse((response) => place.route.test(response.url()) && response.request().method() === 'POST')
      await page.locator(place.send).click()
      expect([place.name, (await answered).ok()]).toEqual([place.name, true])
    })
  }
  await test.step('a rehearsal', async () => {
    await openRehearsal(page)
    const typed = dialog(page).locator('[data-rehearsal-value]').first()
    await typed.fill('77')
    const said = dialog(page).locator('[data-rehearsal-csv="error"]')
    for (const [chosen, says] of [...bad, [file('leer.csv', ''), en('specs.migration.csv.empty')] as [Chosen, string]]) {
      await page.locator('[data-rehearsal-file]').setInputFiles(chosen)
      await expect(said, chosen.name).toHaveText(says)
    }
    await expect(typed).toHaveValue('77')
    await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  })
  expect(await count()).toEqual({ runs: 1, measured: 0, recorded: 2 })
})

/** Files of this name can be chosen, and are gone when the page reads them, as when somebody deletes or renames one in between. */
const LOST = 'weg'
const losesFiles = (page: Page) =>
  page.addInitScript((lost) => {
    const isLost = new WeakSet<Blob>()
    const [slice, read, NativeWorker] = [Blob.prototype.slice, Blob.prototype.arrayBuffer, window.Worker]
    Blob.prototype.slice = function (...range) {
      const part = slice.apply(this, range)
      if (isLost.has(this) || (this instanceof File && this.name.startsWith(lost))) isLost.add(part)
      return part
    }
    Blob.prototype.arrayBuffer = function () {
      return isLost.has(this) || (this instanceof File && this.name.startsWith(lost)) ? Promise.reject(new DOMException('gone', 'NotReadableError')) : read.call(this)
    }
    // the page reads the file itself where it has no worker for it
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (options?.name === 'file-hash') throw new Error('no worker')
        super(url, options)
      }
    }
  }, LOST)

test('a file that is gone says so wherever it is read; long, Arabic and equal names stay apart', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { orgId, owner } = team
  const { page } = owner
  await losesFiles(page)
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Neuer Laden', key: KEY, visibility: 'private' })
  const item = await client.call('specs.workItems.create', { params: { orgId, projectId: project.id }, body: { title: 'Die Quittung fehlt' } })
  const spec = await client.call('specs.specs.create', { params: { orgId, projectId: project.id }, body: { name: 'Move the customers', type: 'feature' } })
  const home = specsPaths.project(team.orgSlug, KEY)
  const gone = en('specs.project.errors.fileGone')
  const lost = (ending: string): Chosen => ({ name: `${LOST}.${ending}`, mimeType: '', buffer: Buffer.from('content') })

  const places: Array<{ name: string; open(): Promise<unknown>; input: string; file: Chosen; send?: string }> = [
    { name: 'an attachment', open: () => openShown(page, team, `${home}/items/${item.key}`, page.locator('[data-work-item]')), input: '[data-item-attach-input]', file: lost('txt') },
    { name: 'Knowledge', open: () => openShown(page, team, `${home}/knowledge`, chooseFiles(page)), input: '[data-knowledge-file-input]', file: lost('md') },
    {
      name: 'a clickable design',
      open: async () => {
        await openShown(page, team, `${home}/knowledge/drawings`, page.locator('[data-drawings-page="0"]'))
        await page.getByRole('button', { name: en('specs.drawings.upload.open') }).click()
      },
      input: '[data-drawing-file]',
      file: lost('html'),
      send: en('specs.drawings.upload.button'),
    },
    {
      name: 'an API contract',
      open: async () => {
        await openSpec(page, team, KEY, spec.slug)
        await (await inDocumentMenu(page, '[data-add-contract]')).click()
      },
      input: '[data-contract-file]',
      file: lost('yaml'),
    },
    { name: 'a template for Word', open: () => openShown(page, team, `${home}/settings/templates`, page.locator('[data-word-template-settings="ready"]')), input: '[data-word-template-settings] input[type="file"]', file: lost('docx') },
  ]
  for (const place of places) {
    await test.step(place.name, async () => {
      await place.open()
      await page.locator(place.input).first().setInputFiles(place.file)
      if (place.send) await dialog(page).getByRole('button', { name: place.send }).click()
      await expect(page.getByText(gone).first(), place.name).toBeVisible()
    })
  }

  await test.step('names', async () => {
    const list: Locator = page.locator('[data-item-attachment]')
    await openShown(page, team, `${home}/items/${item.key}`, page.locator('[data-work-item]'))
    const text = (name: string, content: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })
    const long = `${'Quittung '.repeat(27)}xx😀😀😀.txt`
    expect(long.length).toBeGreaterThan(250)
    await page.locator('[data-item-attach-input]').setInputFiles([text(long, 'long'), text('إيصال الدفع.txt', 'arabic'), text('a"b\'c&<i>.txt', 'signs'), text('gleich.txt', 'one'), text('gleich.txt', 'two')])
    await expect(list).toHaveCount(5, { timeout: 60_000 })
    const stored = (await client.call('specs.attachments.listForItem', { params: { orgId, key: item.key } })).items.map((a) => a.name)
    expect(stored.filter((name) => !name.startsWith('Quittung ')).sort()).toEqual(['a"b\'c&<i>.txt', 'gleich.txt', 'gleich.txt', 'إيصال الدفع.txt'].sort())
    expect(stored.find((name) => name.startsWith('Quittung '))).toMatch(/^Quittung .{150,190}\.txt$/u)
    for (const name of stored) expect(name.isWellFormed()).toBe(true)
    await page.setViewportSize({ width: 320, height: 800 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  })
})
