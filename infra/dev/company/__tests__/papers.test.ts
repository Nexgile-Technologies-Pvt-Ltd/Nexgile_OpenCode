/** The handbook, the glossary, the old papers and the models of Lumina Lamps say what the lists beside them claim (PRV-1, #2476). */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { draftFromModel, readModel } from '../../../../packages/agent-ontology/src/from-models/index.ts'
import { powerBiFiles } from '../models/power-bi.ts'
import { filesOfModel, PAPERS, readMeanings, readNumbersOfModels } from '../papers.ts'
import { ERP_VIEWS, erpTables } from '../erp.ts'
import { makeCompany } from '../truth.ts'

const paper = (name: string): string => readFileSync(join(PAPERS, name), 'utf8')

describe('the papers', () => {
  const meanings = readMeanings()
  test('hold 30 meanings, each with its sentence, once and word by word', () => {
    expect(meanings).toHaveLength(30)
    for (const { paper: name, sentence, old } of meanings) {
      expect(name).not.toStartWith('old/')
      expect({ sentence, times: paper(name).split(sentence).length - 1 }).toEqual({ sentence, times: 1 })
      if (old) { expect(old.paper).toStartWith('old/'); expect(paper(old.paper)).toContain(old.sentence) }
    }
  })
  test('are two that are valid and two old ones, and each old one says something else', () => {
    const files = (readdirSync(PAPERS, { recursive: true }) as string[]).map((file) => file.replaceAll('\\', '/')).filter((file) => file.endsWith('.md'))
    expect(files.sort()).toEqual(['glossary-of-finance.md', 'old/returns-2022.md', 'old/sales-handbook-2023.md', 'sales-handbook.md'])
    expect([...new Set(meanings.flatMap(({ old }) => (old ? [old.paper] : [])))].sort()).toEqual(files.filter((file) => file.startsWith('old/')))
    for (const file of files) expect(paper(file)).toMatch(/valid from \d{1,2} [A-Z][a-z]+ 20\d\d/)
  })
  test('name tables of the ERP that are there', () => {
    const tables = new Set([...erpTables(makeCompany({ size: 'small' })).map(({ name }) => name), ...ERP_VIEWS])
    const named = paper('glossary-of-finance.md').match(/\b(?:[A-Z]{3,}\d?(?:_[A-Z]+)?|v_[a-z_]+)\b/g)!.filter((word) => !['ERP', 'CRM', 'KONZS'].includes(word))
    expect(named.length).toBeGreaterThan(8)
    expect(named.filter((name) => !tables.has(name))).toEqual([])
  })
})

describe('the models', () => {
  const numbers = readNumbersOfModels()
  test('the one of Power BI says the same in both forms, and its files are those that the program writes', () => {
    expect(Object.fromEntries(filesOfModel('power-bi').map(({ path, text }) => [path, text.replaceAll('\r\n', '\n')]))).toEqual(powerBiFiles())
    const bim = JSON.parse(powerBiFiles()['model.bim']!) as { model: { tables: { name: string; measures?: { name: string; expression: string | string[] }[]; columns: { sourceColumn?: string }[] }[] } }
    const measures = bim.model.tables.flatMap(({ measures = [] }) => measures.map(({ name }) => name))
    expect(measures).toEqual(numbers.filter((one) => one.in === 'power-bi').map(({ name }) => name).sort((a, b) => measures.indexOf(a) - measures.indexOf(b)))
    const tmdl = Object.entries(powerBiFiles()).filter(([path]) => path.includes('/tables/')).map(([, text]) => text).join('\n')
    for (const name of measures) expect(tmdl.split(new RegExp(`\\tmeasure '?${name}'? =`)).length - 1).toBe(1)
  })
  test('the one of Power BI names columns that the ERP has', () => {
    const tables = new Map(erpTables(makeCompany({ size: 'small' })).map(({ name, columns }) => [name, columns.map(({ name }) => name)]))
    for (const [path, text] of Object.entries(powerBiFiles())) {
      const from = /Item="([^"]+)"/.exec(text)?.[1]
      if (!path.includes('/tables/') || from === undefined) continue
      expect({ path, missing: [...text.matchAll(/sourceColumn: (\S+)/g)].map(([, column]) => column!).filter((column) => !tables.get(from)?.includes(column)) }).toEqual({ path, missing: [] })
    }
  })
  // the folder and the one file are two ways to hand in the same model
  test.each([['dbt', filesOfModel('dbt')], ['power-bi', filesOfModel('power-bi').filter(({ path }) => path !== 'model.bim')], ['power-bi', filesOfModel('power-bi').filter(({ path }) => path === 'model.bim')]] as const)('the one of %s is read by the product: what can be said becomes a number, and the rest is listed', (which, files) => {
    const read = readModel(files.map(({ path, text }) => ({ path, text: text.replaceAll('\r\n', '\n') })))
    if (!read.ok) throw new Error(JSON.stringify(read))
    const { numbers: drafted, left } = draftFromModel({ model: read.model, ref: 'lumina', readAt: '2027-01-01', tables: [] })
    const mine = numbers.filter((one) => one.in === which)
    expect(drafted.map(({ name }) => name).sort()).toEqual(mine.filter(({ cannot }) => !cannot).map(({ name }) => name).sort())
    expect(left.filter(({ kind }) => kind === 'number').map(({ name }) => name).sort()).toEqual(mine.filter(({ cannot }) => cannot).map(({ name }) => name).sort())
  })
})
