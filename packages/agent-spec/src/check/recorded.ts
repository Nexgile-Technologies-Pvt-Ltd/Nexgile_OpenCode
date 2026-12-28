/** Tests that hold what the business systems answered in a real case (docs/agents/tests.md#from-a-real-case): whether these answers still fit the package. */
import { checkData, type DataSchema, filePath, fitData, mayFindNothing, type ObjectData, type PackageTest, type Recorded } from '../schema/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

/** What a test holds itself, in `start` or in the package: such a system is asked as always, also in a test with recorded answers. */
const DOCUMENTS: ReadonlySet<string> = new Set(['documents', 'knowledge', 'sharepoint'])

export function checkRecorded(known: Known, add: Add): void {
  for (const test of Object.values(known.pkg.tests)) if (test.recorded) checkTest(known, test, test.recorded, add)
}

function checkTest(known: Known, { id, start = {} }: PackageTest, recorded: readonly Recorded[], add: Add): void {
  const file = filePath('tests', id)
  for (const connection of Object.keys(start)) {
    const kind = known.connection(connection)?.kind
    if (kind === undefined || DOCUMENTS.has(kind)) continue
    add({
      code: 'WRONG_CONNECTION', file, path: ['start', connection],
      message: `This test holds recorded answers, so it reaches no system, and "start" says what the system behind "${connection}" would hold.`,
      fix: `Take out "${connection}" ${HERE}, and write what a read of it gives into "recorded".`,
    })
  }
  for (const [index, one] of recorded.entries()) {
    const kind = one.read === undefined ? 'action' : 'read'
    const name = one[kind]
    const read = one.read === undefined ? undefined : known.read(one.read)
    const tool = read ?? (one.action === undefined ? undefined : known.action(one.action))
    // a function has no file in the package, and a name that is not there is said already
    if (name === undefined || !tool) continue
    const leadsTo = known.connection(tool.connection)?.kind
    if (leadsTo !== undefined && DOCUMENTS.has(leadsTo)) {
      add({
        code: 'WRONG_CONNECTION', file, path: ['recorded', index, kind],
        message: `The ${kind} "${name}" looks into documents, and a test searches in them as a run does. So nobody asks for this answer.`,
        fix: leadsTo === 'documents' ? 'Take this answer out.' : `Take this answer out, and write the documents under "${tool.connection}" in "start".`,
      })
      continue
    }
    const say = (path: (string | number)[], message: string, fix: string) => add({ code: 'RECORDED_DOES_NOT_FIT', file, path: ['recorded', index, ...path], message, fix })
    for (const [field, value] of Object.entries(one.with ?? {})) {
      const why = whyNever(tool.input, field, value)
      if (why !== null) say(['with', field], `The ${kind} "${name}" is never asked with this "${field}": ${why}`, `Correct "${field}" ${HERE}, or take it out: then this answer fits every value of it.`)
    }
    if (one.gave === undefined || !tool.output) continue
    const shape: DataSchema = tool.output
    const fits = fitData(read && mayFindNothing(read) ? { ...shape, nullable: true } : shape, one.gave)
    if (fits.ok) continue
    const [{ path, message }] = fits.problems as [(typeof fits.problems)[number]]
    say(['gave', ...path], `The ${kind} "${name}" gives something else today, so this answer is refused: ${message}`, `Correct "gave" ${HERE}, so that it fits the "output" of ${filePath(kind === 'read' ? 'reads' : 'actions', name)}.`)
  }
}

/** Why no call can have this value there. Null: one can. */
function whyNever(input: ObjectData, field: string, value: unknown): string | null {
  if (!Object.hasOwn(input.properties, field)) return 'its input has no such field.'
  return checkData(input.properties[field]!, value)[0]?.message ?? null
}
