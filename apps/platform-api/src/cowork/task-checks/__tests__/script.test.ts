/** AUT-4: what goes to the script of a check and what is believed of its answer; and that both ends know the same words. */
import { describe, expect, test } from 'bun:test'
import { TASK_CHECK_LIMITS, TASK_CHECK_PROBLEMS, TASK_CHECK_SCRIPT_ENDS, TaskCheckScript } from '@nexgile/platform-client'
import { CHECK_RUNTIMES, CHECK_SCRIPT_MS, SCRIPT_CHECK_PROBLEMS } from '@nexgile/shared/automations/run-check'
import { checkedBy, eventJson, readAnswer, scriptRun, verdictOf } from '../script.ts'

describe('the message for a script', () => {
  test('has the names of the instructions, whatever kind of message it was', () => {
    expect(JSON.parse(eventJson({ kind: 'json', value: { title: 'A', labels: { severity: 3 } } }))).toEqual({ title: 'A', labels: { severity: 3 } })
    expect(JSON.parse(eventJson({ kind: 'text', value: 'Disk "full"\n' }))).toEqual({ text: 'Disk "full"\n' })
    expect(eventJson({ kind: 'empty', value: null })).toBe('{}')
    const run = scriptRun({ id: 'm1', taskId: 't1', number: 4, receivedAt: new Date('2026-12-31T19:00:00Z'), title: null, event: null }, { kind: 'empty', value: null }, { path: 'checks/a.ts', network: true })
    expect(run).toEqual({ id: 'm1', taskId: 't1', number: 4, kind: 'address', at: '2026-12-31T19:00:00.000Z', script: 'checks/a.ts', network: true, event: '{}' })
  })
})

describe('its answer', () => {
  test('an answer that nobody knows is no yes', () => {
    for (const answer of [undefined, null, true, 'YES', 'ok', '', 0]) expect(verdictOf({ answer })).toMatchObject({ answer: 'failed', problem: 'not_started' })
    expect(verdictOf({ answer: 'failed', problem: 'magic' })).toMatchObject({ problem: 'not_started' })
    expect(verdictOf({ answer: 'failed', problem: 'too_slow', result: { a: 'b' } })).toMatchObject({ answer: 'failed', problem: 'too_slow', result: null })
    for (const odd of [null, 'x', {}, { results: 'x' }, { results: [null, 1, { answer: 'yes' }] }]) expect(readAnswer(odd).size).toBe(0)
  })

  test('its reason and values are cut, whatever a workspace sends', () => {
    const said = verdictOf({ answer: 'yes', reason: `a\n\u202eb${'x'.repeat(900)}`, result: { ok: 'v', n: 3, '': 'x', nul: 'a\0b', ['k'.repeat(300)]: 'x', long: 'y'.repeat(5_000) } })
    expect(said.reason!.length).toBeLessThanOrEqual(TASK_CHECK_LIMITS.reason)
    expect(said.reason).not.toMatch(/[\n\u202e]/)
    expect(said.result).toMatchObject({ ok: 'v', nul: 'ab' })
    expect(Object.keys(said.result!)).toEqual(['ok', 'nul', 'long'])
    expect(said.result!.long!.length).toBeLessThanOrEqual(TASK_CHECK_LIMITS.resultChars)
    const many = verdictOf({ answer: 'yes', result: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`f${i}`, 'x'.repeat(900)])) })
    expect(JSON.stringify(many.result).length).toBeLessThan(10_000)
  })

  test('what a run hears of it', () => {
    const none = { checkAnswer: null, checkReason: null, checkResult: null, checkBy: null }
    expect(checkedBy(none)).toBeNull()
    expect(checkedBy({ ...none, checkAnswer: 'unsure', checkReason: 'who knows', checkBy: 'Olivia' })).toEqual({ answer: 'not sure', reason: 'who knows', by: 'Olivia', fields: [] })
    expect(checkedBy({ ...none, checkAnswer: 'yes', checkResult: { severity: '3' } })).toEqual({ answer: 'yes', fields: [{ name: 'severity', value: '3' }] })
    expect(checkedBy({ ...none, checkAnswer: 'magic' })).toBeNull()
  })
})

test('the page, the platform and the workspace agree', () => {
  for (const problem of SCRIPT_CHECK_PROBLEMS) expect(TASK_CHECK_PROBLEMS).toContain(problem)
  expect(TASK_CHECK_LIMITS.scriptSeconds * 1_000).toBe(CHECK_SCRIPT_MS)
  expect<readonly string[]>(TASK_CHECK_SCRIPT_ENDS).toEqual(Object.keys(CHECK_RUNTIMES))
  for (const end of TASK_CHECK_SCRIPT_ENDS) expect(TaskCheckScript.safeParse(`checks/a${end}`).success).toBe(true)
  for (const path of ['checks/a.rb', 'a', '.ts', 'checks/.py', '/a.ts', '../a.ts', 'a/../../b.ts', '~/a.ts', 'c:/a.ts', 'a\\b.ts']) expect([path, TaskCheckScript.safeParse(path).success]).toEqual([path, false])
})
