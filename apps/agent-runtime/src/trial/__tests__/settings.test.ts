import { expect, test } from 'bun:test'
import { generateKeys } from '@nexgile/agent-spec/release'
import { parseSettings } from '../../settings.ts'
import { ENV, modelsOf, TRIAL_AREA, type TrialHolds, trialSettings } from '../settings.ts'

const env = {
  [ENV.database]: 'postgres://trial_program:hidden@127.0.0.1:5432/trial', [ENV.owner]: 'postgres://trial_owner:hidden@127.0.0.1:5432/trial', [ENV.encryption]: Buffer.alloc(32, 1).toString('base64'),
  [ENV.client]: 'c'.repeat(64), [ENV.models]: 'm'.repeat(64), LEDGERLY: 'made-up-key',
}
const PLACE = { address: 'https://abc.trials.example.com', port: 4150, studio: 'https://studio.example.com', models: 'main=claude-sonnet-5-6:2:10,small=claude-haiku-5-5:0.5:2.5' }
const CONNECTIONS = { ledgerly: { kind: 'http', settings: { url: 'http://127.0.0.1:5000/ledgerly', sign_in: { header: 'X-Api-Key' } }, secret: { env: 'LEDGERLY' }, test: { worlds: 'http://127.0.0.1:5000/_dev/worlds', system: 'ledgerly' } } }
const HOLDS: TrialHolds = { keys: [], connections: CONNECTIONS, leftOut: [], roles: [], models: [], features: [] }
const settings = parseSettings(trialSettings(PLACE, HOLDS), { folder: '/data/trial', env })
const area = settings.areas.find(({ id }) => id === TRIAL_AREA)!

test('one area for made-up data, with nobody who could connect anything', () => {
  expect(settings.areas.map(({ id }) => id)).toEqual([TRIAL_AREA])
  expect(area.forTests).toBe(true)
  expect(area.roles.administrator).toEqual({ groups: ['nobody'], people: [] } as never)
  // of the new parts, those with which a page adds or opens something are off
  expect([...area.features].sort()).toEqual(['chat', 'files', 'flows', 'hosted', 'runs'])
})

test('it calls Studio and its own machine, and asks for models at Studio alone', () => {
  expect(settings.network.only).toEqual(['studio.example.com', '127.0.0.1'])
  expect(settings.listen).toMatchObject({ host: '127.0.0.1' })
  const text = trialSettings(PLACE, HOLDS)
  const addresses = [...text.matchAll(/https?:\/\/([^/":]+)/g)].map(([, host]) => host)
  expect(new Set(addresses)).toEqual(new Set(['abc.trials.example.com', 'studio.example.com', '127.0.0.1']))
  // no secret stands in the settings, only where it is
  for (const secret of Object.values(env)) expect(text).not.toContain(secret)
})

test('what models read has no personal data in it, and orders in a document wait for somebody', () => {
  const { content } = JSON.parse(trialSettings(PLACE, HOLDS)).areas[TRIAL_AREA]
  expect(content.places.to_model ?? content.places.input).toMatchObject({ email: 'hide', phone: 'hide', secret: 'hide' })
  expect(content.places.to_system).toMatchObject({ iban: 'ask', card: 'ask', secret: 'refuse' })
  expect(new Set(Object.values(content.marks))).toEqual(new Set(['approval']))
  expect(content.outsideCheckFails).toBe('refuse')
})

test('the models with their prices, as the platform writes them', () => {
  expect(modelsOf('main=claude-sonnet-5-6:2:10,small=maker/a:b:0.5:2.5')).toEqual([{ role: 'main', model: 'claude-sonnet-5-6', input: '2', output: '10' }, { role: 'small', model: 'maker/a:b', input: '0.5', output: '2.5' }])
  for (const wrong of ['', 'main', 'main=x', 'main=x:1', 'main=x:a:b', 'main=x:1:2,']) expect(() => modelsOf(wrong)).toThrow('NEXGILE_TRIAL_MODELS')
})

test('what a release needs is there without anybody who sets it up: its key, its roles, its models, and what no made-up system stands behind', async () => {
  const { public_key: publicKey } = await generateKeys()
  const holds: TrialHolds = { ...HOLDS, keys: [{ name: 'Finance', publicKey }], leftOut: ['erp'], roles: ['finance-lead'], models: ['main', 'careful'], features: ['connections'] }
  const read = parseSettings(trialSettings(PLACE, holds), { folder: '/data/trial', env })
  const own = read.areas[0]!
  expect(own.connectionsLeftOut).toEqual(['erp'])
  expect(own.roles['finance-lead']).toEqual(own.roles.approver!)
  expect(own.features).toContain('connections')
  // a role of a model that the platform does not know is done by the usual one, and one that it knows keeps its own
  const { [TRIAL_AREA]: models } = JSON.parse(trialSettings(PLACE, holds)).models.areas
  expect([models.careful.model, models.main.model, models.small.model]).toEqual(['claude-sonnet-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'])
  // a reserve that is the usual one would be no reserve, and the Runtime would not start with it
  const reserve = (of: string) => parseSettings(trialSettings({ ...PLACE, models: of }, { ...holds, models: ['main', 'reserve'] }), { folder: '/data/trial', env }).models.areas[TRIAL_AREA]!.reserve
  expect(reserve('main=claude-sonnet-5-6:2:10')).toBeUndefined()
  expect(reserve('main=claude-sonnet-5-6:2:10,reserve=claude-opus-5-6:4:20')).toMatchObject({ model: 'claude-opus-5-6' })
})

test('no package makes anybody administrator or operator by what it calls its roles', () => {
  const read = parseSettings(trialSettings(PLACE, { ...HOLDS, roles: ['administrator', 'operator', 'finance-lead'] }), { folder: '/data/trial', env })
  expect(read.areas[0]!.roles.administrator).toEqual(area.roles.administrator!)
  expect(read.areas[0]!.roles.operator).toEqual(area.roles.operator!)
})
