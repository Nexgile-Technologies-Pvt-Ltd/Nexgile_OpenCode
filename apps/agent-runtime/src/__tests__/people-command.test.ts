/** The arguments of `people addresses` (#2215). What it does stands in `other-addresses.integration.ts`. */
import { expect, test } from 'bun:test'
import { readPeopleCommand } from '../people-command.ts'

test('the command names a list, and says by whom', () => {
  expect(readPeopleCommand(['addresses', 'list.csv', '--by', ' Ada '])).toEqual({ list: 'list.csv', isSure: false, by: 'Ada' })
  expect(readPeopleCommand(['addresses', '-', '--sure', '--by', 'Ada', '--settings', 'a.yaml'])).toEqual({ list: '-', isSure: true, by: 'Ada', settings: 'a.yaml' })
  for (const args of [[], ['addresses'], ['list', 'a.csv'], ['addresses', ''], ['addresses', 'a.csv', 'b.csv'], ['addresses', 'a.csv', '--settings', ''], ['addresses', 'a.csv', '--by', ' '], ['addresses', 'a.csv', '--force']]) {
    expect(readPeopleCommand(args)).toBe(null)
  }
})
