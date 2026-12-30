/** A list of models for a role (MDL-2): what the settings refuse, with which models the tests of a release run, and what a stop leaves of an agent. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OpenStop } from '@nexgile/agent-runtime/stops'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { stoppedBy } from '../agents/overview.ts'
import type { AgentInUse } from '../agents/in-use.ts'
import { labelsOfAgents } from '../model-labels.ts'
import { parseSettings, type Settings, SettingsError } from '../settings.ts'
import { settingsForTests } from '../test-command.ts'
import { ENV, SOUND } from './sound-settings.ts'

const FIXTURES = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1')
function packageOf(name: string): AgentPackage {
  const folder = join(FIXTURES, name)
  const names = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name))
  const read = readPackage(new Map(names.map((name) => [name.slice(folder.length + 1).replaceAll('\\', '/'), readFileSync(name)])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}

const CONNECTIONS = `  connections:
    eu: { kind: openai-compatible, address: "http://127.0.0.1:1/v1", key: none, labels: [eu, no-training] }
    cloud: { kind: openai-compatible, address: "http://127.0.0.1:2/v1", key: none, labels: [no-training] }
    house: { kind: openai-compatible, address: "http://127.0.0.1:3/v1", key: none }
`
/** The settings with these models of finance, and these lines more in the area. */
const withModels = (models: string, area = '    features: [models]\n'): string => `${SOUND.replace('    name: Finance\n', `    name: Finance\n${area}`)}models:\n${CONNECTIONS}  areas:\n    finance:\n${models}`
const read = (models: string, area?: string): Settings => parseSettings(withModels(models, area), { folder: '/', env: ENV })
function problems(models: string, area?: string): string[] {
  try {
    read(models, area)
  } catch (error) {
    if (error instanceof SettingsError) return error.problems.map(({ field, message }) => `${field}: ${message}`)
    throw error
  }
  return []
}

describe('the settings of a list', () => {
  const list = '      main: { connection: eu, model: a, next: [{ connection: cloud, model: b }, { connection: eu, model: c, when: [limit] }] }\n'

  test('are taken with the part, and refused without it, each new field with its name', () => {
    expect(read(list).models.areas.finance!.main!.next).toMatchObject([{ connection: 'cloud', model: 'b', when: ['away', 'slow', 'limit'] }, { connection: 'eu', model: 'c', when: ['limit'] }])
    for (const [field, value] of [['next', '[{ connection: cloud, model: b }]'], ['temperature', '0.2'], ['topP', '0.9'], ['agentsMaySet', '{ temperature: { from: 0, to: 1 } }'], ['keepsThinking', 'true']]) {
      const models = `      main: { connection: eu, model: a, ${field}: ${value} }\n`
      expect(problems(models)).toEqual([])
      expect(problems(models, '')).toEqual([expect.stringMatching(new RegExp(`^models\\.areas\\.finance\\.main\\.${field}.*: is a new part of the models, which is off in this area\\. Write "features: \\[models\\]" in "areas\\.finance" to switch it on$`))])
    }
    // without any of them, nothing asks for the part
    expect(problems('      main: { connection: eu, model: a }\n      reserve: { connection: cloud, model: b }\n', '')).toEqual([])
  })

  test('every model of an area needs the labels of the area, those of a list too', () => {
    const area = (labels: string): string => `    features: [models]\n    modelLabels: ${labels}\n`
    expect(read(list, area('[no-training]')).areas[0]!.modelLabels).toEqual(['no-training'])
    expect(problems(list, area('[eu]'))).toEqual([expect.stringMatching(/^models\.areas\.finance\.main\.next\.0\.connection.*: is "cloud", which lacks the label "eu"\. Each model of this area needs it \("modelLabels"\)$/)])
    expect(problems('      judge: { connection: house, model: a }\n', area('[eu, no-training]'))).toEqual([expect.stringMatching(/^models\.areas\.finance\.judge\.connection.*: is "house", which lacks the labels "eu", "no-training"\./)])
    // the labels hold without the part too: they keep data at home, and no switch may take that away
    expect(problems('      judge: { connection: house, model: a }\n', '    modelLabels: [eu]\n')).toHaveLength(1)
  })

  test('exactly ten models are taken, and one more is refused; so is a second place for the same one, and a connection that is not there', () => {
    const many = (count: number): string => `      main: { connection: eu, model: first, next: [${Array.from({ length: count }, (_, index) => `{ connection: cloud, model: m${index} }`).join(', ')}] }\n`
    expect(read(many(9)).models.areas.finance!.main!.next).toHaveLength(9)
    expect(problems(many(10))).toEqual([expect.stringMatching(/^models\.areas\.finance\.main\.next.*: has more than 9 entries$/)])
    expect(problems(many(0))).toEqual(['models.areas.finance.main.next: has to be 1 or more'])
    expect(problems('      main: { connection: eu, model: a, next: [{ connection: cloud, model: b }, { connection: eu, model: a }] }\n')).toEqual([expect.stringMatching(/^models\.areas\.finance\.main\.next\.1.*: is a model that stands before it already/)])
    expect(problems('      main: { connection: eu, model: a, next: [{ connection: moon, model: b }] }\n')).toEqual([expect.stringMatching(/^models\.areas\.finance\.main\.next\.0\.connection.*moon/)])
  })
})

describe('the models with which the tests of a release run', () => {
  let refund: AgentPackage
  beforeAll(() => {
    refund = packageOf('refund')
  })
  const modelsOf = ({ models }: Settings) => Object.fromEntries(Object.entries(models.areas.finance!).map(([role, { model, next, slowAfter }]) => [role, [model, next === undefined && slowAfter === undefined]]))

  test('are the first one of each role, and each one of a list alone in its place, with the values of the role', () => {
    const settings = read(`      main: { connection: eu, model: a, thinking: low, temperature: 0.3, topP: 0.9, agentsMaySet: { topP: { from: 0, to: 1 } }, slowAfter: 5, contextTokens: 1000, next: [{ connection: cloud, model: b, contextTokens: 9000 }, { connection: house, model: a }, { connection: house, model: c }, { connection: eu, model: b }] }
      judge: { connection: eu, model: j, next: [{ connection: cloud, model: k }] }\n`)
    const { first, others } = settingsForTests(settings, refund)
    expect(modelsOf(first)).toEqual({ main: ['a', true], judge: ['j', true] })
    // the same model on another connection is the same model, and no package needs the judge to do its work
    expect(others.map(({ reserveFor, settings }) => [reserveFor, modelsOf(settings)])).toEqual([['main', { main: ['b', true], judge: ['j', true] }], ['main', { main: ['c', true], judge: ['j', true] }]])
    expect(others.map(({ standIn }) => standIn)).toEqual(['b', 'c'])
    const [b, c] = others.map(({ settings }) => settings.models.areas.finance!.main!)
    expect(b).toMatchObject({ connection: 'cloud', model: 'b', thinking: 'low', temperature: 0.3, topP: 0.9, agentsMaySet: { topP: { from: 0, to: 1 } }, contextTokens: 9000 })
    expect(c).not.toHaveProperty('contextTokens')
    expect(b).not.toHaveProperty('when')
    // the settings of the program are not touched
    expect(settings.models.areas.finance!.main!.next).toHaveLength(4)
  })

  test('are as before where nobody wrote a list: the one, and the reserve in the place of main', () => {
    const one = settingsForTests(read('      main: { connection: eu, model: a }\n', ''), refund)
    expect([modelsOf(one.first), one.others]).toEqual([{ main: ['a', true] }, []])
    const { first, others } = settingsForTests(read('      main: { connection: eu, model: a }\n      reserve: { connection: cloud, model: r }\n', ''), refund)
    expect(modelsOf(first)).toEqual({ main: ['a', true], reserve: ['r', true] })
    expect(others.map(({ reserveFor, standIn, settings }) => [reserveFor, standIn, modelsOf(settings)])).toEqual([['main', 'r', { main: ['r', true] }]])
    // with a list, the reserve is not asked, so nobody has to test it
    const both = settingsForTests(read('      main: { connection: eu, model: a, next: [{ connection: cloud, model: b }] }\n      reserve: { connection: house, model: r }\n'), refund)
    expect(both.others.map(({ settings }) => settings.models.areas.finance!.main!.model)).toEqual(['b'])
  })
})

test('the models beside the agents need the labels of all agents of the active releases of their area', async () => {
  const labelsOf = labelsOfAgents({ activeReleases: async (area) => (area === 'finance' ? ['refund', 'region'] : ['refund']).map((name) => ({ pkg: packageOf(name) })) as never })
  expect(await labelsOf('finance')).toEqual(['eu', 'no-training'])
  expect(await labelsOf('sales')).toEqual([])
})

describe('a model that a person stopped', () => {
  const pkg = packageOf('region')
  const one = { agent: { ...pkg.agents.writer!, model: 'main' }, pkg, release: { id: 'release' }, workflows: [] } as unknown as AgentInUse
  const stop = (covers: 'model' | 'connection', id: string, allowsReserve = true) => [{ stopId: 's', covers, id, form: 'pause', allowsReserve, reason: 'Slow.', by: 'otto', at: '2027-01-04T08:00:00.000Z' }] as unknown as OpenStop[]
  const [first, second, elsewhere] = [{ connection: 'eu', model: 'a' }, { connection: 'eu', model: 'b' }, { connection: 'cloud', model: 'c' }]

  test('stops its agent, unless the person allowed others and another model of the list can work', () => {
    const state = (models: Parameters<typeof stoppedBy>[2], stops: OpenStop[]) => stoppedBy(one, stops, models).state
    expect(state({ main: { ...first, next: [second] } }, stop('model', 'a'))).toBe('partly_stopped')
    expect(state({ main: { ...first, next: [second] } }, stop('model', 'a', false))).toBe('stopped')
    // both are on the connection that is stopped
    expect(state({ main: { ...first, next: [second] } }, stop('connection', 'eu'))).toBe('stopped')
    expect(state({ main: { ...first, next: [second, elsewhere] } }, stop('connection', 'eu'))).toBe('partly_stopped')
    // the reserve of an area without lists, as before
    expect(state({ main: first, reserve: elsewhere }, stop('model', 'a'))).toBe('partly_stopped')
    expect(state({ main: first }, stop('model', 'a'))).toBe('stopped')
    // a model further down the list is not the one that works
    expect(state({ main: { ...first, next: [second] } }, stop('model', 'b'))).toBe('active')
  })
})
