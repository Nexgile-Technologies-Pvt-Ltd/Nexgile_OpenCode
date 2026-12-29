/** The tables of a package that came as files (docs/agents/questions.md, "Tables from files"): whether each is there, whole, and as its business object describes it. */
import type { PackageFiles, PackageMemory } from '../files/index.ts'
import { type TableFileProblem, readTable } from '../own-tables/index.ts'
import { type BusinessObject, filePath, MOST_PARTS, nameOfPart, partOfTable, type ProblemPath } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'
import { VALUE_WORDS } from './made-up-rows.ts'
import { hint } from './names.ts'

const OWN = 'tables'

export function checkOwnTables(known: Known, files: PackageFiles, add: Add, memory?: PackageMemory): void {
  const { pkg } = known
  const connections = Object.entries(pkg.connections?.connections ?? {}).filter(([, { kind }]) => kind === OWN)
  for (const [name, { access }] of connections) {
    if (access === 'itself') continue
    add({
      code: 'WRONG_CONNECTION', file: filePath('connections'), path: ['connections', name, 'access'],
      message: `The connection "${name}" leads to the tables of this package. There is no account of a person for them: which rows a person sees stands in "questions" of each table.`,
      fix: `Write "access: itself" ${HERE}.`,
    })
  }
  const ownNames = new Set(connections.map(([name]) => name))
  const parts = new Map<string, Map<number, string>>()
  for (const [id, text] of Object.entries(pkg.tables)) {
    const place = partOfTable(id)
    if (!place) continue
    const all = parts.get(place.table) ?? new Map<number, string>()
    parts.set(place.table, all.set(place.part, text))
  }
  const used = new Set<string>()
  for (const object of Object.values(pkg.objects)) {
    if (object.questions === undefined || !ownNames.has(object.questions.connection)) continue
    const table = object.table!
    used.add(table)
    const file = filePath('objects', object.id)
    // what is wrong in one of its files is said there
    const isBroken = Array.from({ length: MOST_PARTS }, (_, at) => filePath('tables', nameOfPart(table, at + 1))).some((path) => known.broken.has(path))
    if (isBroken) continue
    const own = parts.get(table)
    if (!own) {
      add({
        code: 'UNKNOWN_NAME', file, path: ['table'],
        message: `There is no table "${table}" in this package.${hint(table, [...parts.keys()])}`,
        fix: `Write the name of a table that is there ${HERE}, or add the file ${filePath('tables', table)}.`,
      })
      continue
    }
    for (const problem of problemsOf(object, table, own, files, memory)) add(found(object, table, problem))
  }
  for (const table of parts.keys()) {
    if (used.has(table)) continue
    add({
      code: 'TABLE_FILE_NOT_USED', file: filePath('tables', table), path: [],
      message: `No business object describes the table "${table}", so nobody can ask about it.`,
      fix: `Write a file in ontology/objects/ with "table: ${table}" and with "questions" whose connection has the kind "${OWN}". Or delete the table.`,
    })
  }
}

/** 200,000 rows take half a second, and an editor asks after each key. */
function problemsOf({ fields, key }: BusinessObject, table: string, parts: ReadonlyMap<number, string>, files: PackageFiles, memory: PackageMemory | undefined): TableFileProblem[] {
  const bytes = [...parts.keys()].map((part) => files.get(filePath('tables', nameOfPart(table, part))))
  const [first] = bytes
  const known = first && memory?.tables.get(first)
  const same = known?.find((one) => one.fields === fields && one.key === key && one.files.length === bytes.length && one.files.every((file, at) => file === bytes[at]))
  if (same) return same.problems
  const { problems } = readTable({ parts, fields, key })
  // two objects can describe one table
  if (first && memory && bytes.every((one) => one !== undefined)) memory.tables.set(first, [...(known ?? []).slice(-3), { fields, key, files: bytes, problems }])
  return problems
}

function found({ id, title }: BusinessObject, table: string, problem: TableFileProblem): Parameters<Add>[0] {
  const object = filePath('objects', id)
  const fileOf = (part: number) => filePath('tables', nameOfPart(table, part))
  const inFile = (code: 'TABLE_FILE_BROKEN' | 'TABLE_VALUE', part: number, line: number, message: string, fix: string) => ({ code, file: fileOf(part), path: [], spot: { line, column: 1 }, message, fix })
  const inObject = (path: ProblemPath, message: string, fix: string) => ({ code: 'TABLE_COLUMN' as const, file: object, path, message, fix })
  switch (problem.why) {
    case 'no_part': {
      const { part } = problem
      return { code: 'TABLE_FILE_BROKEN', file: fileOf(part === 1 ? 2 : part - 1), path: [], message: `The table "${table}" goes on in a later file, and ${fileOf(part)} is not there.`, fix: `Add ${fileOf(part)}, or give the files that follow the next numbers without a gap.` }
    }
    case 'no_heading': return inFile('TABLE_FILE_BROKEN', problem.part, problem.line, `The first line has no name for column ${problem.place}.`, `Write the names of all columns into the first line of ${fileOf(problem.part)}.`)
    case 'same_heading': return inFile('TABLE_FILE_BROKEN', problem.part, problem.line, `Two columns have the name "${problem.heading}", and nobody knows which one is meant.`, `Give one of them another name in the first line of ${fileOf(problem.part)}.`)
    case 'other_headings': return inFile('TABLE_FILE_BROKEN', problem.part, 1, `The first line is not the same as in ${fileOf(1)}.`, `Write the first line of ${fileOf(1)} into the first line of ${fileOf(problem.part)}.`)
    case 'open_quote': return inFile('TABLE_FILE_BROKEN', problem.part, problem.line, 'A quotation mark begins a text here, and it ends nowhere, or something stands behind its end.', `End the text with a quotation mark. One inside the text is written twice: "".`)
    case 'cells': return inFile('TABLE_FILE_BROKEN', problem.part, problem.line, `This line has ${problem.cells} ${problem.cells === 1 ? 'value' : 'values'}, and the first line has ${problem.headings} names.`, `Write one value for each column, with a comma between two of them. A text with a comma stands in quotation marks.`)
    case 'too_many_rows': return inFile('TABLE_FILE_BROKEN', problem.part, problem.line, `The table "${table}" has more than 200,000 rows.`, 'Take out rows that nobody asks about, or put the table into a database and connect that.')
    case 'no_column': return inObject(['fields', problem.field], `The table "${table}" has no column "${problem.heading}".${hint(problem.heading, problem.headings)}`, `Write "column" with the name from the first line of ${fileOf(1)} ${HERE}. There are ${listed(problem.headings.map((one) => `"${one}"`))}.`)
    case 'no_type': return inObject(['fields', problem.field, 'type'], `The field "${problem.field}" of "${title}" is a list or an object, and a cell of a table holds one value.`, `Write "type: string", "integer" or "boolean" ${HERE}.`)
    case 'value': return inFile('TABLE_VALUE', problem.part, problem.line, `"${problem.shown}" stands in the column of the field "${problem.field}", which is ${VALUE_WORDS[problem.type]}.`, `Write ${VALUE_WORDS[problem.type]}, or nothing, into line ${problem.line} of ${fileOf(problem.part)}. Or give the field another type in ${object}.`)
    case 'empty_key': return inFile('TABLE_VALUE', problem.part, problem.line, `This row has no "${problem.field}", which is a part of the key of "${id}".`, `Write the value, or take "${problem.field}" out of "key" in ${object}.`)
    case 'same_key': {
      const { first, part, line, key } = problem
      return inFile('TABLE_VALUE', part, line, `This row has the same ${listed(key)} as line ${first.line}${first.part === part ? '' : ` of ${fileOf(first.part)}`}, and this is the key of "${id}". Whatever is joined to it would be counted twice.`, `Take one of the two rows out, or write into "key" in ${object} which fields make a row different from all others: [] when there are none.`)
    }
  }
}
