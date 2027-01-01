/** The project's writing standard, as the checks and the editor know it: what was just stored stands, whatever answer is still on its way (#2493). */
import { afterEach, expect, test } from 'bun:test'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { forgetStandards, knownStandard, loadStandard, rememberStandard, standardChanged, standardForInsert, standardOf } from '../id-style'

afterEach(() => forgetStandards())
const standard = (requirementIds: 'numbered' | 'stable') => ({ requirementIds, language: 'en', sourceRequired: false })

test('saved while the answer from before was on its way: the saved one stands, and who waited for the answer gets it too', async () => {
  const answers: ((value: unknown) => void)[] = []
  const client = { call: () => new Promise((resolve) => answers.push(resolve)) } as unknown as SpecsClient
  const opened = loadStandard('o1', 'p1', client)
  rememberStandard('p1', standard('stable') as never)
  answers[0]!(standard('numbered'))
  expect(await opened).toMatchObject(standard('stable'))
  expect(knownStandard('p1')).toMatchObject(standard('stable'))
  // and the next question is a new one
  const next = loadStandard('o1', 'p1', client)
  expect(answers).toHaveLength(2)
  answers[1]!(standard('numbered'))
  expect(await next).toMatchObject(standard('numbered'))
  expect(knownStandard('p1')).toMatchObject(standard('numbered'))
})

test('a colleague changes it while the first answer is on its way: who waits for that one gets the new standard, and the old answer never stands', async () => {
  const answers: ((value: unknown) => void)[] = []
  const client = { call: () => new Promise((resolve) => answers.push(resolve)) } as unknown as SpecsClient
  standardChanged('o1', 'p1', client)
  expect(answers, 'nobody asked for it on this page').toHaveLength(0)
  const opened = loadStandard('o1', 'p1', client)
  standardChanged('o1', 'p1', client)
  expect(answers).toHaveLength(2)
  answers[0]!(standard('numbered'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(knownStandard('p1')).toBeUndefined()
  answers[1]!(standard('stable'))
  expect(await opened).toMatchObject(standard('stable'))
  expect(standardForInsert('p1')).toMatchObject(standard('stable'))
})

test('the answers come in the other order, and while a change is being read an insert waits for it', async () => {
  const answers: ((value: unknown) => void)[] = []
  const client = { call: () => new Promise((resolve) => answers.push(resolve)) } as unknown as SpecsClient
  rememberStandard('p1', standard('numbered') as never)
  const older = loadStandard('o1', 'p1', client)
  standardChanged('o1', 'p1', client)
  expect([knownStandard('p1')?.requirementIds, standardForInsert('p1')]).toEqual(['numbered', undefined])
  const insert = standardOf('o1', 'p1', client)
  answers[1]!(standard('stable'))
  expect(await insert).toMatchObject(standard('stable'))
  answers[0]!(standard('numbered'))
  expect(await older).toMatchObject(standard('stable'))
  expect([knownStandard('p1')?.requirementIds, standardForInsert('p1')?.requirementIds]).toEqual(['stable', 'stable'])
})

test('a change that could not be read: what was known stands, and nothing waits any more', async () => {
  const client = { call: () => Promise.reject(new Error('away')) } as unknown as SpecsClient
  rememberStandard('p1', standard('numbered') as never)
  standardChanged('o1', 'p1', client)
  expect(await standardOf('o1', 'p1', client)).toMatchObject(standard('numbered'))
  expect(standardForInsert('p1')).toMatchObject(standard('numbered'))
})
