/** Tables of a package that came as files. One mistake of each kind stands in ../examples; here are the others, and how long it takes. */
import { describe, expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { PackageMemory } from '../../files/index.ts'
import { writeTable } from '../../own-tables/index.ts'
import { checkPackage } from '../index.ts'

const base = example('v1/targets')
const bytes = (text: string) => new TextEncoder().encode(text)
const textOf = (file: string) => new TextDecoder().decode(base.get(file))
const TARGET = 'ontology/objects/target.yaml'
const OFFICE = 'ontology/objects/office.yaml'
const OFFICES = 'tables/offices.csv'
const withFiles = (changes: Readonly<Record<string, string | null>>) => {
  const files = new Map(base)
  for (const [file, text] of Object.entries(changes)) if (text === null) files.delete(file); else files.set(file, bytes(text))
  return files
}
const said = (changes: Readonly<Record<string, string | null>>) => checkPackage(withFiles(changes)).findings.map(({ code, file, line, message }) => `${code} ${file}${line === undefined ? '' : `:${line}`} ${message}`)

test('the example is right, and a table that goes on in a second file too', () => {
  const [head, ...lines] = textOf(OFFICES).split('\n')
  expect(said({})).toEqual([])
  expect(said({ [OFFICES]: `${head}\n${lines[0]}\n`, 'tables/offices.2.csv': `${head}\n${lines.slice(1).join('\n')}` })).toEqual([])
})

describe('what is said about a table', () => {
  test('that is not there', () => {
    expect(said({ [OFFICES]: null })).toEqual([`UNKNOWN_NAME ${OFFICE}:4 There is no table "offices" in this package. There is "targets-2026".`])
    expect(said({ [OFFICE]: textOf(OFFICE).replace('table: offices', 'table: office') })).toEqual([`UNKNOWN_NAME ${OFFICE}:4 There is no table "office" in this package. Did you mean "offices"?`, `TABLE_FILE_NOT_USED ${OFFICES}:1 No business object describes the table "offices", so nobody can ask about it.`])
  })
  test('whose files do not follow each other', () => {
    expect(said({ 'tables/offices.3.csv': 'country,city,people,head\nFR,Lyon,3,Dee Example\n' })[0]).toBe('TABLE_FILE_BROKEN tables/offices.csv:1 The table "offices" goes on in a later file, and tables/offices.2.csv is not there.')
    expect(said({ 'tables/offices.2.csv': 'country,town,people,head\nFR,Lyon,3,Dee Example\n' })).toEqual(['TABLE_FILE_BROKEN tables/offices.2.csv:1 The first line is not the same as in tables/offices.csv.'])
  })
  test('whose file has a name that no table has', () => {
    expect(said({ 'tables/Offices.csv': 'a\n1' }).join()).toContain('Offices')
    expect(said({ 'tables/offices.1.csv': textOf(OFFICES) })).toEqual(['wrong_value tables/offices.1.csv:1 A table goes on in files with a number from 2 to 99: "sales.csv", then "sales.2.csv".'])
    expect(said({ 'tables/offices.csv': ' ' })[0]).toContain('This file is empty. Its first line holds the names of the columns.')
  })
  test('with two rows for one key: whatever is joined to it would be counted twice', () => {
    expect(said({ [OFFICES]: `${textOf(OFFICES)}DE,Bremen,3,Dee Example\n` })).toEqual([`TABLE_VALUE ${OFFICES}:5 This row has the same "country" as line 2, and this is the key of "office". Whatever is joined to it would be counted twice.`])
    expect(said({ [OFFICES]: `${textOf(OFFICES)},Bremen,3,Dee Example\n` })).toEqual([`TABLE_VALUE ${OFFICES}:5 This row has no "country", which is a part of the key of "office".`])
  })
  test('that a person would have to sign in for', () => {
    expect(said({ 'connections.yaml': textOf('connections.yaml').replace('access: itself', 'access: person') })[0]).toBe('WRONG_CONNECTION connections.yaml:5 The connection "our-files" leads to the tables of this package. There is no account of a person for them: which rows a person sees stands in "questions" of each table.')
  })
  test('that a read wants to ask in another way than with a question', () => {
    const read = 'ontology/reads/ask-targets.yaml'
    const text = textOf(read).replace(/call:\n {2}question: .*\n {2}given_tables: true\n {2}limit: 1000/, 'call:\n  query: SELECT 1 AS one\n  limit: 10').replace(/input:[\s\S]*?output:/, 'input: { type: object, properties: {}, required: [] }\noutput:')
    expect(said({ [read]: text })[0]).toBe(`WRONG_CONNECTION ${read}:5 The connection "our-files" is of the kind "tables", and this call is written for "sql".`)
  })
})

test('a table with 200,000 rows is read in seconds, and only once while nobody changes it', () => {
  const rows = Array.from({ length: 199_999 }, (_, index) => [`C${index}`, `City ${index % 300}`, String(index % 90), 'Ada Example'])
  const texts = writeTable(['country', 'city', 'people', 'head'], rows, 1_000_000)
  const files = withFiles(Object.fromEntries(texts.map((text, index) => [index === 0 ? OFFICES : `tables/offices.${index + 1}.csv`, text])))
  const memory = new PackageMemory()
  const took = (all: typeof files) => { const from = performance.now(); const { ok, findings } = checkPackage(all, { memory }); expect([ok, findings]).toEqual([true, []]); return performance.now() - from }
  expect(took(files)).toBeLessThan(8_000)
  expect(took(new Map(files))).toBeLessThan(500)
  // another file of the same table is read again
  const last = [...files.keys()].filter((file) => file.startsWith('tables/offices')).at(-1)!
  const changed = new Map(files).set(last, bytes(`${new TextDecoder().decode(files.get(last))}C0,Again,1,Ada Example\n`))
  expect(checkPackage(changed, { memory }).findings.map(({ code }) => code)).toEqual(['TABLE_VALUE'])
})
