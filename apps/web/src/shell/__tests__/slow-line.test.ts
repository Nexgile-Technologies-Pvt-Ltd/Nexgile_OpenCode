import { expect, test } from 'bun:test'
import { isSlowLine, SLOW_SHELL_MS } from '../slow-line'

const atOnce = () => 0

test('what the browser says about the line, and where somebody saves data', () => {
  expect(['slow-2g', '2g', '3g', '4g'].map((effectiveType) => isSlowLine({ effectiveType }, atOnce))).toEqual([true, true, true, false])
  expect(isSlowLine({ effectiveType: '4g', saveData: true }, atOnce)).toBe(true)
  expect(isSlowLine({ effectiveType: '4g', saveData: false }, atOnce)).toBe(false)
})

test('the time that the files of the shell took, also where the browser says nothing or calls the line fast', () => {
  expect([{}, { effectiveType: '4g' }].map((line) => isSlowLine(line, () => SLOW_SHELL_MS))).toEqual([true, true])
  expect(isSlowLine({}, () => SLOW_SHELL_MS - 1)).toBe(false)
})
