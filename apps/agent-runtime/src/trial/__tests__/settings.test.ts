import { expect, test } from 'bun:test'
import { parseSettings } from '../../settings.ts'
import { ENV, modelsOf, TRIAL_AREA, trialSettings } from '../settings.ts'

const env = {
  [ENV.database]: 'postgres://trial_program:hidden@127.0.0.1:5432/trial', [ENV.owner]: 'postgres://trial_owner:hidden@127.0.0.1:5432/trial', [ENV.encryption]: Buffer.alloc(32, 1).toString('base64'),
  [ENV.client]: 'c'.repeat(64), [ENV.models]: 'm'.repeat(64), [ENV.ledgerly]: 'made-up-key',
}
const PLACE = { address: 'https://abc.trials.example.com', port: 4150, studio: 'https://studio.example.com', models: 'main=claude-sonnet-5-6:2:10,small=claude-haiku-5-5:0.5:2.5', business: 'http://127.0.0.1:5000' }
const settings = parseSettings(trialSettings(PLACE), { folder: '/data/trial', env })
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
  const text = trialSettings(PLACE)
  const addresses = [...text.matchAll(/https?:\/\/([^/":]+)/g)].map(([, host]) => host)
  expect(new Set(addresses)).toEqual(new Set(['abc.trials.example.com', 'studio.example.com', '127.0.0.1']))
  // no secret stands in the settings, only where it is
  for (const secret of Object.values(env)) expect(text).not.toContain(secret)
})

test('what models read has no personal data in it, and orders in a document wait for somebody', () => {
  const { content } = JSON.parse(trialSettings(PLACE)).areas[TRIAL_AREA]
  expect(content.places.to_model ?? content.places.input).toMatchObject({ email: 'hide', phone: 'hide', secret: 'hide' })
  expect(content.places.to_system).toMatchObject({ iban: 'ask', card: 'ask', secret: 'refuse' })
  expect(new Set(Object.values(content.marks))).toEqual(new Set(['approval']))
  expect(content.outsideCheckFails).toBe('refuse')
})

test('the models with their prices, as the platform writes them', () => {
  expect(modelsOf('main=claude-sonnet-5-6:2:10,small=maker/a:b:0.5:2.5')).toEqual([{ role: 'main', model: 'claude-sonnet-5-6', input: '2', output: '10' }, { role: 'small', model: 'maker/a:b', input: '0.5', output: '2.5' }])
  for (const wrong of ['', 'main', 'main=x', 'main=x:1', 'main=x:a:b', 'main=x:1:2,']) expect(() => modelsOf(wrong)).toThrow('NEXGILE_TRIAL_MODELS')
})
