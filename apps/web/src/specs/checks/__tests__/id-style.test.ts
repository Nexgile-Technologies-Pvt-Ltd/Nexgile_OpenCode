/** The project's writing standard, as the checks and the editor know it: what was just stored stands, whatever answer is still on its way (#2493). */
import { afterEach, expect, test } from 'bun:test'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { forgetStandards, knownStandard, loadStandard, rememberStandard } from '../id-style'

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
