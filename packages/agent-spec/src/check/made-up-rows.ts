/** Rows in tests (docs/agents/tests.md, "The rows that have to come back"): whether those that a table begins with fit its business object, and whether an answer can have any. */
import { madeUpRows, type MadeUpProblem, problemsOfRows } from '../own-tables/index.ts'
import { type BusinessObject, type ColumnType, connectionsOfRead, filePath, type PackageTest, saidInTest } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'
import { hint } from './names.ts'

/** What one writes for such a value. */
export const VALUE_WORDS: Readonly<Record<ColumnType, string>> = {
  text: 'a text', whole: 'a whole number, such as 1200', decimal: 'a number, such as 1200.50', date: 'a day, such as 2026-03-14', time: 'a moment, such as 2026-03-14T09:30:00+01:00', boolean: 'true or false',
}
/** Many times the same mistake is one. */
const MOST_PROBLEMS = 20

export function checkMadeUpRows(known: Known, add: Add): void {
  for (const test of Object.values(known.pkg.tests)) {
    const file = filePath('tests', test.id)
    for (const [connection, rows] of madeUpRows(known.pkg, test)) for (const [id, own] of Object.entries(rows)) checkRows(known, { file, connection, id }, own, add)
    checkSources(known, test, file, add)
    checkFaults(known, test, file, add)
    checkAnswers(known, test, file, add)
  }
}

/** One question over several sources asks all of them, so a test that makes up the rows of one says what the others hold. */
function checkSources({ pkg }: Known, test: PackageTest, file: string, add: Add): void {
  const made = madeUpRows(pkg, test)
  const said = new Set<string>()
  for (const read of Object.values(pkg.reads)) {
    if (!('question' in read.call) || read.call.across === undefined) continue
    const sources = connectionsOfRead(read)
    const first = sources.find((name) => made.has(name))
    for (const name of first === undefined ? [] : sources) {
      if (made.has(name) || said.has(name) || !Object.hasOwn(pkg.connections?.connections ?? {}, name)) continue
      said.add(name)
      add({
        code: 'TEST_ROWS', file, path: ['start'],
        message: `"start" holds rows for "${first}" and none for "${name}", and the read "${read.id}" asks both in one question.`,
        fix: `Write rows for "${name}" ${HERE}, or "${name}: {}" when nothing is in its tables.`,
      })
    }
  }
}

type Place = { file: string; connection: string; id: string }

function checkRows(known: Known, { file, connection, id }: Place, rows: Parameters<typeof problemsOfRows>[1], add: Add): void {
  const { objects } = known.pkg
  const path = ['start', connection, id]
  const object = Object.hasOwn(objects, id) ? objects[id] : undefined
  if (object?.questions?.connection !== connection) {
    // a file with a mistake in it says so itself
    if (known.is('objects', id) === 'broken') return
    const asked = Object.values(objects).filter(({ questions }) => questions?.connection === connection).map((one) => one.id)
    add({
      code: 'TEST_ROWS', file, path,
      message: `Agents cannot ask about "${id}" through "${connection}"${object ? ': its "questions" do not name this connection' : ', because there is no such business object'}.${object ? '' : hint(id, asked)}`,
      fix: asked.length > 0 ? `Write one of ${listed(asked)} ${HERE}.` : `Take it out ${HERE}, or add "questions" with "connection: ${connection}" to the business object.`,
    })
    return
  }
  for (const problem of problemsOfRows(object, rows).slice(0, MOST_PROBLEMS)) add({ code: 'TEST_ROWS', file, ...said(object, path, problem) })
}

/** What does not fit of one row, as the page says it on which somebody types it. */
export const rowProblemWords = (object: BusinessObject, problem: MadeUpProblem): string => said(object, [], problem).message

function said({ id, title, fields }: BusinessObject, at: string[], problem: MadeUpProblem): { path: (string | number)[]; message: string; fix: string } {
  const path = [...at, problem.row]
  switch (problem.why) {
    case 'no_row': return { path, message: 'This is no row: a row is a group of fields, each with its value.', fix: `Write the fields of "${id}" ${HERE}, such as "{ ${Object.keys(fields)[0]}: … }", or take the row out.` }
    case 'no_field':
      return Object.hasOwn(fields, problem.field)
        ? { path: [...path, problem.field], message: `The field "${problem.field}" of "${title}" is a list or an object, and nobody can ask about it.`, fix: `Take it out ${HERE}.` }
        : { path: [...path, problem.field], message: `The business object "${id}" has no field "${problem.field}".${hint(problem.field, Object.keys(fields))}`, fix: `Write the name of a field ${HERE}, as it stands in ${filePath('objects', id)}.` }
    case 'value': return { path: [...path, problem.field], message: `"${problem.shown}" cannot stand in the field "${problem.field}", which is ${VALUE_WORDS[problem.type]}.`, fix: `Write ${VALUE_WORDS[problem.type]}, ${HERE}. Leave the field out when nothing stands there.` }
    case 'empty_key': return { path, message: `This row has no "${problem.field}", which is a part of the key of "${id}".`, fix: `Write "${problem.field}" ${HERE}.` }
    case 'same_key': return { path, message: `This row has the same ${listed(problem.key)} as row ${problem.first + 1}, and this is the key of "${id}".`, fix: `Give one of them another value ${HERE}.` }
  }
}

/** Nothing can go wrong on purpose where no system is asked. */
function checkFaults(known: Known, test: PackageTest, file: string, add: Add): void {
  const made = madeUpRows(known.pkg, test)
  for (const [index, { connection }] of (test.faults ?? []).entries()) {
    if (known.connection(connection)?.kind !== 'tables' && !made.has(connection)) continue
    add({
      code: 'WRONG_CONNECTION', file, path: ['faults', index, 'connection'],
      message: `The tables behind "${connection}" stand in ${made.has(connection) ? 'this test' : 'this package'}, so no system is asked, and nothing can go wrong there.`, fix: 'Take out this fault.',
    })
  }
}

/** Rows come back only from a question. */
function checkAnswers(known: Known, test: PackageTest, file: string, add: Add): void {
  const agent = test.talk && test.agent !== undefined ? known.agent(test.agent) : undefined
  if (!agent) return
  const asks = known.teamOf(agent).flatMap(({ tools }) => tools).some((tool) => {
    const read = tool.startsWith('read:') ? known.read(tool.slice('read:'.length)) : undefined
    return read !== undefined && 'question' in read.call
  })
  if (asks) return
  for (const [index, { answer }] of saidInTest(test).entries()) {
    if (answer?.rows === undefined) continue
    add({
      code: 'TEST_ROWS', file, path: ['talk', index, 'answer', 'rows'],
      message: `The agent "${agent.id}" has no read that answers questions about tables, so no rows can come back.`,
      fix: `Take "rows" out ${HERE}, or add a read with "question" to "tools" of ${filePath('agents', agent.id)}.`,
    })
  }
}
