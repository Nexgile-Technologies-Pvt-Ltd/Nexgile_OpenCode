/** AUT-4: what stands in **Only when …** is what is saved, a mistake is named at its field, and what was typed waits for the same person. */
import { expect, test } from 'bun:test'
import { TaskCheckSettings } from '@nexgile/platform-client'
import { KEPT_TYPING_PREFIX } from '../../../../security/clear-browser-data'
import { PLACE } from '../../__tests__/fixtures'
import { asksSame, formOf, isSame, keepCheck, readCheck, refusedFields, settingsOf, type CheckForm, type KeptCheck } from '../check-form'

const SENTENCE: TaskCheckSettings = { kind: 'sentence', sentence: 'Only when customers cannot buy.', model: null, monthUsd: null, notSure: 'run', failed: 'ask' }
const SCRIPT: TaskCheckSettings = { kind: 'script', script: 'checks/severity.ts', network: true, notSure: 'skip', failed: 'skip' }

const memory = () => {
  const held = new Map<string, string>()
  return { held, getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key) }
}

test('what is saved comes into the form and out of it as it was', () => {
  for (const settings of [SENTENCE, { ...SENTENCE, model: 'small', monthUsd: 0.5 }, { ...SENTENCE, monthUsd: 0 }, SCRIPT, { ...SCRIPT, network: false }, null] as const) {
    expect(settingsOf(formOf(settings))).toEqual({ check: settings })
  }
  // a new one asks a person, and never starts anything by itself
  expect(formOf(null)).toMatchObject({ kind: 'always', notSure: 'ask', failed: 'ask', network: false, model: null, month: '' })
})

test('a mistake is named at its field, and nothing is sent', () => {
  const wrong = (settings: TaskCheckSettings, to: Partial<CheckForm>) => Object.keys(settingsOf({ ...formOf(settings), ...to }).problems ?? {})
  expect(wrong(SENTENCE, { sentence: '  ' })).toEqual(['sentence'])
  expect(wrong(SENTENCE, { sentence: 'when \u202eevil' })).toEqual(['sentence'])
  for (const month of ['five', '-1', '5,5,0', '1.500', '10001', 'NaN', '1e9']) expect([month, wrong(SENTENCE, { month })]).toEqual([month, ['month']])
  expect(wrong(SENTENCE, { sentence: '', month: 'x' }).sort()).toEqual(['month', 'sentence'])
  for (const script of ['', '../x.ts', '/etc/x.sh', 'C:\\x.ts', 'a/b', 'x.exe', '.ts', 'a/.ts']) expect([script, wrong(SCRIPT, { script })]).toEqual([script, ['script']])
  // what stands in the fields of another kind says nothing
  expect(settingsOf({ ...formOf(SCRIPT), sentence: '', month: 'x' })).toEqual({ check: SCRIPT })
  expect(settingsOf({ ...formOf(null), sentence: '', month: 'x', script: '..' })).toEqual({ check: null })
  expect(settingsOf({ ...formOf(SENTENCE), month: ' $1,000 ' }).check).toMatchObject({ monthUsd: 1000 })
  expect(settingsOf({ ...formOf(SENTENCE), month: '5,50' }).check).toMatchObject({ monthUsd: 5.5 })
})

test('what the platform refused stands at the field of the form', () => {
  const refused = (path: string) => refusedFields(Object.assign(new Error('x'), { status: 400, code: 'validation_failed', details: [{ path, message: 'no' }] }))
  expect(Object.keys(refused('body.check.model') ?? {})).toEqual(['model'])
  expect(Object.keys(refused('body.check.monthUsd') ?? {})).toEqual(['month'])
  expect(Object.keys(refused('body.check.sentence') ?? {})).toEqual(['sentence'])
  expect(refused('body.check')).toBeNull()
  expect(refusedFields(new Error('gone'))).toBeNull()
})

test('only what would be saved makes a difference, and only what is asked makes another answer', () => {
  const saved = formOf(SENTENCE)
  expect(isSame(saved, { ...saved, script: 'x.ts', network: true })).toBe(true)
  expect([{ sentence: 'x' }, { model: 'm' }, { month: '1' }, { notSure: 'ask' }, { failed: 'skip' }, { kind: 'script' }, { kind: 'always' }].map((to) => isSame(saved, { ...saved, ...(to as Partial<CheckForm>) }))).toEqual(Array(7).fill(false))
  expect([{ month: '1' }, { notSure: 'ask' }, { failed: 'skip' }].map((to) => asksSame(saved, { ...saved, ...(to as Partial<CheckForm>) }))).toEqual([true, true, true])
  expect([{ sentence: 'x' }, { model: 'm' }, { kind: 'script' }].map((to) => asksSame(saved, { ...saved, ...(to as Partial<CheckForm>) }))).toEqual([false, false, false])
  expect(asksSame(formOf(SCRIPT), { ...formOf(SCRIPT), network: false })).toBe(false)
})

test('what was typed waits for the same person and the same task, under the name that a sign-out takes away', () => {
  const storage = memory()
  const kept: KeptCheck = { from: 3, form: { ...formOf(SENTENCE), sentence: 'half a s', month: 'fi', script: 'ß😀.ts' } }
  keepCheck('u1', PLACE, kept, storage)
  expect(readCheck('u1', PLACE, storage)).toEqual(kept)
  expect([...storage.held.keys()]).toEqual([`${KEPT_TYPING_PREFIX}u1.check.${PLACE.workspaceId}.${PLACE.taskId}`])
  expect(readCheck('u2', PLACE, storage)).toBeNull()
  expect(readCheck('u1', { ...PLACE, taskId: 'other' }, storage)).toBeNull()
  keepCheck('u1', PLACE, null, storage)
  expect(storage.held.size).toBe(0)
  const read = (value: unknown) => readCheck('u1', PLACE, { ...memory(), getItem: () => (typeof value === 'string' ? value : JSON.stringify(value)) })
  expect(read({ ...kept, from: null })).toEqual({ ...kept, from: null })
  for (const bad of ['{', 'null', '1', [], {}, { from: 'x', form: kept.form }, { from: 1 }, { from: 1, form: null }, ...Object.entries({ kind: 'dream', notSure: 'x', failed: 'run', network: 1, sentence: 1, script: null, month: 'x'.repeat(21), model: 4 }).map(([name, value]) => ({ from: 1, form: { ...kept.form, [name]: value } }))]) {
    expect([bad, read(bad)]).toEqual([bad, null])
  }
})
