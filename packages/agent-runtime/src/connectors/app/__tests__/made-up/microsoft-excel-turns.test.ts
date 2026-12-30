/** Excel takes no condition with a change, so changes of one workbook go one after the other (ACT-1): every action that changes something in a workbook waits for its turn, whatever name it gives the workbook. */
import { expect, test } from 'bun:test'
import { readExamples } from '@nexgile/agent-connectors/files'
import type { CallMemory, JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const { actions } = readExamples('microsoft-365')
/** Everything for Excel that changes a workbook that is there. The other two make a new file. */
const changes = Object.entries(w.app.actions).filter(([id, { part, changes: isChange }]) => ['cells', 'tables', 'charts'].includes(part ?? '') && isChange && !['make-workbook', 'copy-workbook'].includes(id)).map(([id]) => id)
/** Whose turn it is asked for. `isFree`: whether it comes. */
async function turnsOf(action: string, input: JsonObject, isFree: boolean) {
  const names: string[] = []
  const turn: CallMemory['turn'] = async ({ name, isOfAccount }) => (names.push(`${isOfAccount ? 'account' : 'all'}: ${name}`), isFree ? { isOurs: () => true, end: async () => {} } : null)
  const { call } = w.callOf(action, input)
  w.asked.length = 0
  const outcome = await w.connector.write({ ...call, memory: { ...call.memory!, turn }, ...(w.app.actions[action]!.shows !== undefined && { agreed: { parts: [], facts: [] } }) })
  return { names, outcome, changed: w.changes() }
}

test('there are actions to look at', () => expect(changes.length).toBeGreaterThan(25))
test.each(changes)('%s changes nothing while another change of the workbook is at work', async (action) => {
  const { names, outcome, changed } = await turnsOf(action, actions[action]![0]!.input as JsonObject, false)
  expect({ names: names.length, changed, outcome }).toMatchObject({ names: 1, changed: [], outcome: { kind: 'not_sent', code: 'too_many_calls' } })
})
test('it is the same turn for a path in other letters and for the number of the workbook', async () => {
  const sheets = { April: { rows: [['Item'], ['Rent']] } }
  await w.tell('workbook', { in: 'mia', path: 'Büro/Budget.xlsx', sheets })
  await w.book(sheets)
  const [{ file: number }] = await w.out('find-files', { folder: 'Büro' })
  const of = async (file: string, kind = 'done') => {
    const { names, outcome } = await turnsOf('change-cells', { file, sheet: 'April', cells: [{ cell: 'A2', text: 'x' }] }, true)
    expect({ file, kind: outcome.kind }).toEqual({ file, kind: kind as 'done' })
    return names
  }
  // a mark that is written as a sign of its own is another name at Microsoft, and the turn is the same all the same
  const same = [await of('Büro/Budget.xlsx'), await of('büro/BUDGET.xlsx'), await of(number), await of('Büro/Budget.xlsx'.normalize('NFD'), 'refused')]
  expect(new Set(same.map(String)).size).toBe(1)
  // another folder is another workbook
  expect(await of('Budget.xlsx')).not.toEqual(same[0]!)
})
