/** Tests that hold what the business systems answered in a real case (docs/agents/tests.md#from-a-real-case): whether these answers still fit the package. */
import { checkData, connectionsOfRead, type DataSchema, filePath, fitAnswer, HELD_KINDS, mayFindNothing, NOTHING_EXPECTED, type ObjectData, type OtherAnswer, OWN_KINDS, type PackageTest, type Recorded } from '../schema/index.ts'
import { otherCalls } from '../others/index.ts'
import { madeUpRows } from '../own-tables/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'
import { hint } from './names.ts'

export function checkRecorded(known: Known, add: Add): void {
  for (const test of Object.values(known.pkg.tests)) {
    if (test.recorded) checkTest(known, test, test.recorded, add)
    if (test.others) checkOthersIn(known, test, test.others, add)
  }
}

function checkTest(known: Known, test: PackageTest, recorded: readonly Recorded[], add: Add): void {
  const { id, start = {} } = test
  const file = filePath('tests', id)
  const made = madeUpRows(known.pkg, test)
  for (const connection of Object.keys(start)) {
    const kind = known.connection(connection)?.kind
    if (kind === undefined || HELD_KINDS.has(kind) || made.has(connection)) continue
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
    const asksMadeUp = read !== undefined && 'question' in read.call && connectionsOfRead(read).some((name) => made.has(name))
    if (asksMadeUp) {
      add({
        code: 'WRONG_CONNECTION', file, path: ['recorded', index, kind],
        message: `The read "${name}" asks the rows below "start" of this test. So nobody asks for this answer.`,
        fix: `Take this answer out, or the rows of "${tool.connection}" out of "start".`,
      })
      continue
    }
    if (leadsTo !== undefined && HELD_KINDS.has(leadsTo)) {
      add({
        code: 'WRONG_CONNECTION', file, path: ['recorded', index, kind],
        message: `The ${kind} "${name}" ${leadsTo === 'tables' ? 'asks the tables of this package, and a test asks them' : 'looks into documents, and a test searches in them'} as a run does. So nobody asks for this answer.`,
        fix: OWN_KINDS.has(leadsTo) ? 'Take this answer out.' : `Take this answer out, and write the documents under "${tool.connection}" in "start".`,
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
    const fits = fitAnswer(read && mayFindNothing(read) ? { ...shape, nullable: true } : shape, one.gave)
    if (fits.ok) continue
    const [{ path, message }] = fits.problems as [(typeof fits.problems)[number]]
    say(['gave', ...path], `The ${kind} "${name}" gives something else today, so this answer is refused: ${message}`, `Correct "gave" ${HERE}, so that it fits the "output" of ${filePath(kind === 'read' ? 'reads' : 'actions', name)}.`)
  }
}

/** What flows and agents of other packages answer in a test: this package has to call them, and to expect what they give. */
function checkOthersIn(known: Known, { id }: PackageTest, others: readonly OtherAnswer[], add: Add): void {
  const file = filePath('tests', id)
  const calls = otherCalls(known.pkg)
  others.forEach((one, index) => {
    const kind = one.agent === undefined ? 'workflow' : 'agent'
    const name = one[kind]!
    const same = calls.filter((call) => call.package === one.package && call.kind === kind && call.id === name)
    if (same.length === 0) {
      const called = [...new Set(calls.filter((call) => call.kind === kind).map((call) => `${call.package}/${call.id}`))]
      add({
        code: 'UNKNOWN_NAME', file, path: ['others', index, kind],
        message: `Nothing in this package ${kind === 'agent' ? 'asks the agent' : 'calls the workflow'} "${name}" of "${one.package}".${hint(`${one.package}/${name}`, called)}`,
        fix: 'Correct the names, or take this answer out.',
      })
      return
    }
    const say = (path: (string | number)[], message: string, fix: string) => add({ code: 'RECORDED_DOES_NOT_FIT', file, path: ['others', index, ...path], message, fix })
    for (const [field, value] of Object.entries(one.with ?? {})) {
      const whys = same.map((call) => whyNever(call.expects.input, field, value))
      if (whys.every((why) => why !== null)) say(['with', field], `"${name}" of "${one.package}" is never asked with this "${field}": ${whys[0]}`, `Correct "${field}" ${HERE}, or take it out: then this answer fits every value of it.`)
    }
    if (one.gave === undefined && one.refused !== undefined) return
    const results = same.map((call) => fitAnswer(call.expects.output ?? NOTHING_EXPECTED, one.gave ?? {}))
    const wrong = results.find((fits) => !fits.ok)
    if (!wrong || wrong.ok || results.some((fits) => fits.ok)) return
    const [{ path, message }] = wrong.problems as [(typeof wrong.problems)[number]]
    say(one.gave === undefined ? [] : ['gave', ...path], `This package expects something else of "${name}" of "${one.package}", so this answer is refused: ${message}`, `Correct "gave" ${HERE}, so that it fits "output" under "expects".`)
  })
}

/** Why no call can have this value there. Null: one can. */
function whyNever(input: ObjectData, field: string, value: unknown): string | null {
  if (!Object.hasOwn(input.properties, field)) return 'its input has no such field.'
  return checkData(input.properties[field]!, value)[0]?.message ?? null
}
