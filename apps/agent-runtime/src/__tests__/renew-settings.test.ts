/** `renewBy` of the settings file: the day of a secret that only somebody else knows (docs/agents/change-secrets.md). */
import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { parseSettings, sayProblem, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const MORE = SOUND.replace('      finance-lead: { groups: [finance-leads] }\n', `$&    features: [connections]
    connections:
      ledger: { kind: http, settings: { url: https://ledger.example.com, sign_in: bearer }, secret: { env: LEDGER } }
      bank: { kind: http, settings: { url: https://bank.example.com, sign_in: bearer }, secret: stored }
`)
const env = { ...ENV, LEDGER: 'hidden-word' }
const read = (days: string) => parseSettings(`${MORE}\nrenewBy: ${days}\n`, { folder: tmpdir(), env }).renewBy
const problems = (days: string): string[] => {
  try {
    read(days)
    return []
  } catch (err) {
    if (!(err instanceof SettingsError)) throw err
    return err.problems.map(sayProblem)
  }
}

test('a day for a secret of all, and for one of an area', () => {
  expect(read('{ signIn.clientSecret: 2028-06-30, areas.finance.connections.ledger.secret: "2027-02-28" }')).toEqual([
    { setting: 'signIn.clientSecret', by: '2028-06-30', area: null },
    { setting: 'areas.finance.connections.ledger.secret', by: '2027-02-28', area: 'finance' },
  ])
  expect(read('{}')).toEqual([])
  expect(parseSettings(MORE, { folder: tmpdir(), env }).renewBy).toEqual([])
})

test('what is no secret of this file, or has its day elsewhere, is told with its field', () => {
  expect(problems('{ signIn.clientSecrets: 2028-06-30 }')).toEqual([expect.stringMatching(/^renewBy\.signIn\.clientSecrets \(line \d+\): names nothing in this file\. Write where the secret stands, such as "signIn\.clientSecret"$/)])
  expect(problems('{ signIn.clientId: 2028-06-30 }')).toEqual([expect.stringContaining('is no secret: a secret is written as the place where it lies')])
  expect(problems('{ signIn: 2028-06-30 }')).toEqual([expect.stringContaining('is no secret')])
  expect(problems('{ areas.finance.connections.bank.secret: 2028-06-30 }')).toEqual([expect.stringContaining('is given on a page of the Console')])
  for (const day of ['2028-02-30', 'soon', '"2028"', '2028-06-30T00:00']) expect(problems(`{ signIn.clientSecret: ${day} }`)).toEqual([expect.stringMatching(/signIn\.clientSecret \(line \d+\): is no day, such as "\d{4}-06-30"/)])
  expect(problems('{ __proto__: 2028-06-30 }')).not.toEqual([])
  expect(problems('[signIn.clientSecret]')).toHaveLength(1)
  expect(problems('2028-06-30')).toHaveLength(1)
})
