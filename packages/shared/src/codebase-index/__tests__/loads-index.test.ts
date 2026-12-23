/**
 * CIX-10: a made-up freight company's loads, reports, programs of SAS and notebooks in the index
 * (`infra/dev/fixtures/figures-demo`): the package, the report and the program are found by the table they share, each is
 * shown with what it reads, computes and writes, and neither a password nor what a notebook printed is anywhere in it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, searchKeptIndex, type CodebaseSearchHit } from '../codebase-index.ts'
import { contentFactsOf, RepositoryRules } from '../repository-rules.ts'
import { AWKWARD_SAS, ENCRYPTED_PACKAGE, MANY_STEPS } from './made-up-loads.ts'

const DEMO = join(import.meta.dir, '../../../../../infra/dev/fixtures/figures-demo')

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

function write(rel: string, content: string | Uint8Array) {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')
function open(options: ConstructorParameters<typeof CodebaseIndex>[1] = {}): CodebaseIndex {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, ...options })
  indexes.push(index)
  return index
}
const tracked = () =>
  (readdirSync(root, { recursive: true, withFileTypes: true }))
    .filter(e => e.isFile())
    .map(e => ({ path: join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/'), size: statSync(join(e.parentPath, e.name)).size }))
const best = (hits: readonly CodebaseSearchHit[]): CodebaseSearchHit => hits.reduce((a, b) => (b.score > a.score ? b : a))
const lineOf = (text: string, needle: string): number => text.slice(0, text.indexOf(needle)).split('\n').length
/** Everything that a search for these words shows. */
const shown = async (index: CodebaseIndex, words: string) => JSON.stringify((await index.search(words, { maxHits: 50 })).hits)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'loads-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'loads-index-cache-'))
  cpSync(DEMO, root, { recursive: true })
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  for (const dir of [root, cacheDir]) rmSync(dir, { recursive: true, force: true })
})

describe('loads, reports, programs of SAS and notebooks in the index', () => {
  it('a table finds the package that writes it, and the report, the program and the notebook that read it', async () => {
    const index = open()
    for (const query of ['MonthlyFigure', 'dwh.MonthlyFigure', 'which code uses the table monthly figure']) {
      const { hits } = await index.search(query, { maxHits: 12 })
      for (const path of ['etl/LoadMonthlyFigures.dtsx', 'reports/MonthlyFigures.rdl', 'notebooks/monthly_forecast.ipynb']) expect(hits.map(h => h.path)).toContain(path)
    }
    // SAS writes its names with underscores
    expect((await index.search('monthly_figure', { maxHits: 12 })).hits.map(h => h.path)).toContain('sas/monthly_figures.sas')
    const places = (await index.searchSymbols('MonthlyFigure')).filter(s => s.name === 'MonthlyFigure').map(s => `${s.kind} ${s.path}:${s.line}`)
    expect(places).toEqual(expect.arrayContaining([
      `target etl/LoadMonthlyFigures.dtsx:${lineOf(read('etl/LoadMonthlyFigures.dtsx'), 'SqlStatementSource="delete')}`,
      `source reports/MonthlyFigures.rdl:${lineOf(read('reports/MonthlyFigures.rdl'), 'from dwh.MonthlyFigure')}`,
      `source notebooks/monthly_forecast.ipynb:${lineOf(read('notebooks/monthly_forecast.ipynb'), 'from dwh.MonthlyFigure')}`,
    ]))
    expect((await index.searchSymbols('monthly_figure')).map(s => `${s.kind} ${s.path}`)).toContain('source sas/monthly_figures.sas')
  })

  it('a package is shown in words, at its own lines, with what is computed', async () => {
    const index = open()
    const text = read('etl/LoadMonthlyFigures.dtsx')
    for (const query of ['AmountEur', 'exchange rate left join payments', 'status booked amount > 0']) {
      const hit = best((await index.search(query)).hits)
      expect(hit).toMatchObject({ path: 'etl/LoadMonthlyFigures.dtsx', inWords: 'SSIS' })
      expect(hit.text).toContain('AmountEur = ROUND(Amount * (ISNULL(Rate) ? 1 : Rate), 2)')
      expect(hit.text).not.toMatch(/<component|refId=/)
      expect(hit.startLine).toBeLessThanOrEqual(lineOf(text, 'ROUND(Amount'))
      expect(hit.endLine).toBeGreaterThanOrEqual(lineOf(text, 'ROUND(Amount'))
      expect(hit.symbols).toContain('AmountEur (Load payments): ROUND(Amount * (ISNULL(Rate) ? 1 : Rate), 2)')
    }
    expect(best((await index.search('NetFigure 1.19')).hits)).toMatchObject({ path: 'reports/MonthlyFigures.rdl', inWords: 'SSRS' })
  })

  it('a program of SAS is shown as it is written, a notebook as its texts and its code', async () => {
    const index = open()
    const step = best((await index.search('refunded amount_eur unknown region')).hits)
    expect(step.path).toBe('sas/monthly_figures.sas')
    expect(step).not.toHaveProperty('inWords')
    expect(step.text).toContain('  if refunded = 1 then amount_eur = 0;')
    const cell = best((await index.search('last three months counts twice')).hits)
    expect(cell).toMatchObject({ path: 'notebooks/monthly_forecast.ipynb', inWords: 'Jupyter' })
    expect(cell.text).toContain('## How a forecast is computed\nThe average of the last three months counts twice.')
    expect(cell.text).not.toMatch(/"cell_type"|\\n/)
    expect(await index.searchSymbols('forecast')).toContainEqual(expect.objectContaining({ kind: 'function', name: 'forecast', path: 'notebooks/monthly_forecast.ipynb' }))
  })

  it('no hit, no symbol and no kept copy has a password or what a notebook printed', async () => {
    write('etl/Refunds.dtsx', MANY_STEPS)
    write('sas/awkward.sas', AWKWARD_SAS)
    const text = read('etl/LoadMonthlyFigures.dtsx')
    // damaged ones are plain text, and theirs are masked as well
    write('etl/cut.dtsx', text.slice(0, text.length - 40))
    write('reports/cut.rdl', read('reports/MonthlyFigures.rdl').replace('</DataSets>', ''))
    const notebook = read('notebooks/monthly_forecast.ipynb')
    write('notebooks/cut.ipynb', notebook.slice(0, -20))
    write('notebooks/conflict.ipynb', `<<<<<<< HEAD\n${notebook}`)
    const secret = /Sommer.Regen.7|Winter.Sonne.9|Herbst.Laub.3|Nebel|Tau-4|tok-en-4711|geheim|tiger|Hanna|Beispielfrau|Orhan|Mustermann|Kaufhaus/i
    const index = open({ cacheDir, tracked: true })
    for (const words of ['Sommer Regen', 'Winter Sonne', 'Herbst Laub', 'Nebel Tau', 'password', 'pwd', 'orapw tiger', 'geheim', 'Hanna Beispielfrau', 'Orhan Mustermann Kaufhaus', 'customer', 'connection server shop loader', 'UploadPassword secret']) {
      expect(await shown(index, words)).not.toMatch(secret)
    }
    for (const word of ['Hanna', 'Mustermann', 'Kaufhaus', 'tiger']) expect((await index.search(word)).hits).toEqual([])
    expect((await index.search('exchange_rates', { maxHits: 50 })).hits.map(h => h.path)).toContain('etl/cut.dtsx')
    await index.save()
    expect(readFileSync(join(cacheDir, readdirSync(cacheDir)[0]!), 'utf8')).not.toMatch(secret)
    expect(JSON.stringify(await searchKeptIndex(cacheDir, root, 'password connection server', { maxHits: 50 }))).not.toMatch(secret)

    // platform-api, which has the list of the files and the report, counts them the same way
    const files = tracked()
    const left = await index.leftOut(files)
    expect(left.asText).toEqual([{ label: 'SSIS', files: 1 }, { label: 'SSRS', files: 1 }])
    expect(left.groups).toEqual([{ reason: 'unknown_type', label: '.ipynb', files: 2 }])
    expect(left.files + index.status().fileCount).toBe(files.length)
    const { report } = index.contentReport(files, 100)
    const rules = new RepositoryRules({ files: files.map(f => f.path), content: contentFactsOf(report) })
    expect(files.filter(f => rules.verdict(f.path, f.size).verdict !== 'indexed').map(f => f.path).sort()).toEqual(['notebooks/conflict.ipynb', 'notebooks/cut.ipynb'])
  })

  it('a notebook that is mended is read, and one that is damaged later is gone', async () => {
    const index = open()
    const notebook = read('notebooks/monthly_forecast.ipynb')
    const found = async () => (await index.search('recent average FigureEur', { maxHits: 50 })).hits.filter(h => h.path.endsWith('.ipynb')).length
    const whole = await found()
    expect(whole).toBeGreaterThan(0)
    write('notebooks/monthly_forecast.ipynb', notebook.slice(0, -20))
    await index.refresh()
    expect(await found()).toBe(0)
    write('notebooks/monthly_forecast.ipynb', notebook)
    await index.refresh()
    expect(await found()).toBe(whole)
  })

  it('a package of 3 MB is in the index like any other, and an encrypted one says that it is', async () => {
    const text = read('etl/LoadMonthlyFigures.dtsx')
    // what makes packages large: the layout of the editor, and the code of scripts kept a second time as a binary
    const layout = `<![CDATA[${`<NodeLayout Size="162,42" Id="Package\\Load payments" TopLeft="5.5,97.9" />\n`.repeat(40_000)}]]>`
    write('etl/Large.dtsx', text.replaceAll('AmountEur', 'BigAmountEur').replace('</DTS:DesignTimeProperties>', `${layout}</DTS:DesignTimeProperties>`))
    write('etl/Encrypted.dtsx', ENCRYPTED_PACKAGE)
    expect(statSync(join(root, 'etl/Large.dtsx')).size).toBeGreaterThan(3_000_000)
    const index = open({ tracked: true })
    const hit = best((await index.search('BigAmountEur')).hits)
    expect(hit).toMatchObject({ path: 'etl/Large.dtsx', inWords: 'SSIS' })
    expect(hit.text).toContain('BigAmountEur = ROUND(')
    expect((await index.search('NodeLayout')).hits).toEqual([])
    const encrypted = best((await index.search('whole package is encrypted')).hits)
    expect(encrypted.path).toBe('etl/Encrypted.dtsx')
    expect((await index.leftOut(tracked())).files).toBe(0)
  })
})
