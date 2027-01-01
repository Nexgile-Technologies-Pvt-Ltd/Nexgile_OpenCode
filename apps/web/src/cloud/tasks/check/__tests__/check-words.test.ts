/** AUT-4: every answer of a check, every problem and every decision has words, and what the check said is not said twice. */
import { expect, test } from 'bun:test'
import { TASK_CHECK_ANSWERS, TASK_CHECK_FAILED, TASK_CHECK_PROBLEMS, TASK_CHECK_UNSURE, type TaskCheckAnswer, type TaskMessage } from '@nexgile/platform-client'
import { en as t } from '../../../../specs/__tests__/fixtures'
import { message, PLACE, AT } from '../../__tests__/fixtures'
import { ANSWERS, checkedWords, countedWords, EXAMPLE_SCRIPT, FAILED, isSaid, NOT_SURE, PROBLEMS, saidWords, triedWords } from '../check-words'

const checked = (more: Partial<TaskMessage>, check: Partial<NonNullable<TaskMessage['check']>> = {}): TaskMessage => message(1, { ...more, check: { answer: 'no', reason: 'customers can buy', problem: null, decidedBy: null, decidedAt: null, ...check } })
const olivia = { decidedBy: { id: PLACE.orgId, name: 'Olivia Owner' }, decidedAt: AT }

test('every answer and every problem has a text of its own', () => {
  const said = TASK_CHECK_ANSWERS.flatMap((answer) => [saidWords({ answer, reason: 'because', problem: null }, t), saidWords({ answer, reason: null, problem: null }, t), t(ANSWERS[answer].key)])
  const failed = TASK_CHECK_PROBLEMS.map((problem) => saidWords({ answer: 'failed', reason: null, problem }, t))
  const follows = [...TASK_CHECK_UNSURE.map((one) => t(NOT_SURE[one].says)), ...TASK_CHECK_FAILED.map((one) => t(FAILED[one].says))]
  // `not_started` is what a failure without a name is called
  expect(new Set([...said, ...failed, ...follows]).size).toBe(said.length + failed.length - 1 + follows.length)
  expect([...said, ...failed, ...follows].filter((text) => text.includes('cloud.') || text.includes('{{'))).toEqual([])
  expect(Object.keys(PROBLEMS)).toHaveLength(TASK_CHECK_PROBLEMS.length)
  expect(saidWords({ answer: 'failed', reason: 'TypeError: x', problem: 'script_error' }, t)).toBe('the check failed: it ended with an error (TypeError: x)')
})

test('the line of a message says what the check said, and who decided otherwise', () => {
  expect(checkedWords(message(1), t)).toEqual([])
  expect(checkedWords(checked({ state: 'skipped', reason: 'check_no' }), t)).toEqual(['no: customers can buy'])
  expect(checkedWords(checked({ state: 'skipped', reason: 'check_no' }, olivia), t)).toEqual(['no: customers can buy', 'Olivia Owner ran it anyway'])
  expect(checkedWords(checked({ state: 'skipped', reason: 'check_failed' }, { answer: 'failed', reason: null, problem: 'no_script', ...olivia }), t)).toEqual(['the check failed: its file is not in the workspace', 'Olivia Owner ran it anyway'])
  expect(checkedWords(checked({ state: 'working', reason: null }, { answer: 'unsure', reason: null, ...olivia }), t)).toEqual(['the check was not sure', 'Olivia Owner let it run'])
  expect(checkedWords(checked({ state: 'skipped', reason: 'person_no' }, { answer: 'unsure', ...olivia }), t)).toEqual(['not sure: customers can buy', 'Olivia Owner said no'])
  // let run by somebody whose account is gone, and then skipped by a limit
  expect(checkedWords(checked({ state: 'skipped', reason: 'limit_day' }, { answer: 'unsure', decidedAt: AT }), t).at(-1)).toMatch(/let it run$/)
  expect(['check_no', 'check_unsure', 'check_failed', 'person_no'].map((reason) => isSaid(checked({ reason: reason as TaskMessage['reason'] })))).toEqual([true, true, true, true])
  expect(['limit_day', 'questions_full', 'nobody_answered'].map((reason) => isSaid(checked({ reason: reason as TaskMessage['reason'] })))).toEqual([false, false, false])
  expect(isSaid(message(1, { reason: 'check_no' }))).toBe(false)
})

test('the words of others stay as they are: no HTML, no placeholder is read in them', () => {
  expect(saidWords({ answer: 'no', reason: '<b>{{name}} $t(common.close) & "x"', problem: null }, t)).toBe('no: <b>{{name}} $t(common.close) & "x"')
})

test('what was tried is counted', () => {
  const results = (answers: readonly TaskCheckAnswer[]) => answers.map((answer) => ({ number: 1, title: 'x', at: AT, answer, reason: null, problem: null, result: [] }))
  const ten = results(['yes', 'no', 'no', 'no', 'unsure', 'no', 'no', 'yes', 'no', 'no'])
  expect(countedWords(ten, t)).toBe('2 yes, 7 no, and 1 not sure')
  expect(triedWords({ from: 'messages', results: ten, left: 0 }, t)).toBe('Tried with the last 10: 2 yes, 7 no, and 1 not sure.')
  expect(triedWords({ from: 'messages', results: results(['failed']), left: 0 }, t)).toBe('Tried with the last one: 1 failed.')
  expect(triedWords({ from: 'examples', results: results(['yes', 'yes']), left: 0 }, t)).toContain('2 made-up examples: 2 yes.')
  expect(triedWords({ from: 'examples', results: [], left: 0 }, t)).toContain('nothing to try it with')
  expect(triedWords({ from: 'messages', results: results(['failed', 'failed']), left: 1 }, t)).toBe('Tried with the last 2: 2 failed. The script takes long, so 1 more was left out.')
  expect(triedWords({ from: 'messages', results: results(['failed', 'failed']), left: 8 }, t)).toContain('8 more were left out.')
})

test('the example does what its text says', async () => {
  const run = async (event: unknown) => {
    const child = Bun.spawn(['bun', '-e', EXAMPLE_SCRIPT], { stdin: new Blob([JSON.stringify(event)]), stdout: 'pipe', stderr: 'pipe' })
    return [await child.exited, JSON.parse(await new Response(child.stdout).text())]
  }
  expect(await run({ severity: 2 })).toEqual([10, { reason: 'severity 2', severity: 2 }])
  expect(await run({ severity: '3' })).toEqual([0, { reason: 'severity 3', severity: 3 }])
  expect((await run({}))[0]).toBe(10)
})
