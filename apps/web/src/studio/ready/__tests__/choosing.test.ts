/** Choosing what a company has set up in one of its systems (CNX-7): which question comes next, what stands in the package after it, and what is kept of an answer. */
import { describe, expect, test } from 'bun:test'
import type { AppFacts } from '@nexgile/agent-spec/apps'
import type { StudioSystemsWork } from '@nexgile/platform-client'
import { askedFor, chooseOne, chosenIn, knownWith, neededFor, notNamed, takenInto } from '../choosing'
import { FieldsStore, isUnread, keptChoices, titleOfChoice, type Company } from '../company-fields'

/** As in Notion: a value belongs to a field, and the field to a database. The states can be asked for with a project and without. */
const FACTS: Pick<AppFacts, 'choices'> = {
  choices: {
    database: { title: 'Database' }, field: { title: 'Field', within: { database: 'needed' } }, value: { title: 'Value', within: { database: 'needed', field: 'needed' } },
    project: { title: 'Project' }, state: { title: 'State', within: { project: 'optional' } },
  },
}

describe('which question comes next', () => {
  test('what something belongs to is said first, from the outside in, and each once', () => {
    expect(['value', 'field', 'database', 'state', 'nobody-knows-it'].map((of) => neededFor(FACTS, of))).toEqual([['database', 'field'], ['database'], [], [], []])
    expect(neededFor({}, 'state')).toEqual([])
  })
  test('nothing is asked while something is missing, and nothing else is sent with it', () => {
    expect(askedFor(FACTS, 'value', { database: 'Tasks' })).toBeNull()
    expect(askedFor(FACTS, 'value', { database: 'Tasks', field: 'Status', project: 'PAY' })).toEqual({ of: 'value', within: { database: 'Tasks', field: 'Status' } })
    expect(askedFor(FACTS, 'state', {})).toEqual({ of: 'state', within: {} })
    expect(askedFor(FACTS, 'state', { project: 'PAY' })).toEqual({ of: 'state', within: { project: 'PAY' } })
    expect(askedFor(FACTS, 'field', Object.create({ database: 'Tasks' }) as Record<string, string>)).toBeNull()
  })
  test('another database has other fields', () => {
    expect(knownWith(FACTS, { database: 'Tasks', field: 'Status', project: 'PAY' }, 'database', 'Rooms')).toEqual({ database: 'Rooms', project: 'PAY' })
    expect(knownWith(FACTS, { database: 'Tasks', field: 'Status' }, 'field', 'Area')).toEqual({ database: 'Tasks', field: 'Area' })
  })
})

describe('what stands in the package', () => {
  test('is what is written there, and not what a step gives', () => {
    expect([undefined, null, '', 'Done', '${input.state}', ['Done', '${input.state}', 7, 'To do'], { a: 1 }].map((value) => chosenIn(value))).toEqual([[], [], [], ['Done'], [], ['Done', 'To do'], []])
  })
  test('a system takes its names in any letters, so one of them is not chosen twice', () => {
    expect(chooseOne(['in progress'], 'In Progress', true)).toEqual(['in progress'])
    expect(chooseOne(['in progress', 'Done'], 'In Progress', false)).toEqual(['Done'])
    expect(chooseOne([], 'Geprüft', true)).toEqual(['Geprüft'])
    expect(notNamed(['in progress', 'Gone', 'GEPRÜFT'], [{ value: 'In Progress', title: 'In Progress' }, { value: 'Geprüft', title: 'Geprüft' }])).toEqual(['Gone'])
  })
  test('one place takes one, and a list keeps its order and what a step gives', () => {
    expect(takenInto('Done', ['To do'], false)).toBe('To do')
    expect(takenInto('Done', [], false)).toBeNull()
    expect(takenInto(['Done', '${input.state}', 'Gone'], ['To do', 'Done'], true)).toEqual(['Done', '${input.state}', 'To do'])
    expect(takenInto(undefined, ['To do'], true)).toEqual(['To do'])
    expect(takenInto('Done', ['Done', 'To do'], true)).toEqual(['Done', 'To do'])
    // an empty list is no field
    expect(takenInto(['Done'], [], true)).toBeNull()
    expect(takenInto('${input.states}', ['Done'], true)).toEqual(['${input.states}', 'Done'])
  })
})

describe('what a Runtime has said', () => {
  const PLACE = { runtimeId: '0190a0c0-0000-7000-8000-000000000001', area: 'try-out', connection: 'tracker' }
  const RESULT = { system: 'Jira', of: 'state', within: { project: 'PAY' }, choices: [{ value: '17', title: 'In progress' }, { value: 'Done', title: 'Done' }], more: 0 }
  const work = (over: Partial<StudioSystemsWork>): StudioSystemsWork => ({
    id: '0190a0c0-0000-7000-8000-000000000002', do: 'choices', kind: null, of: 'state', within: { project: 'PAY' }, ...PLACE, runtime: 'Berlin', state: 'done', startedBy: null, startedAt: '2027-03-30T10:00:00Z', endedAt: null, message: null, result: RESULT, ...over,
  })
  const companyWith = (answer: StudioSystemsWork): Company => ({
    client: { call: async (route: string) => (route === 'studio.systems.ask' ? { ...answer, state: 'waiting', result: null } : answer) } as never, params: { orgId: 'o', projectId: 'p' }, runtimesHref: '/', kept: new Map(),
  })
  const askedOf = async (answer: StudioSystemsWork) => {
    const company = companyWith(answer)
    const store = new FieldsStore(company, { pause: async () => {}, isHidden: () => false })
    await store.ask({ do: 'choices', ...PLACE, of: 'state', within: { project: 'PAY' } })
    for (let turn = 0; turn < 50 && store.getSnapshot().work?.state !== 'done'; turn++) await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 5))
    store.leave()
    return { company, store }
  }

  test('is kept for exactly this question, in whichever order it is written', async () => {
    const { company, store } = await askedOf(work({ within: { project: 'PAY', board: '7' }, result: { ...RESULT, within: { project: 'PAY', board: '7' } } }))
    expect(isUnread(company, store.getSnapshot().work)).toBeFalse()
    expect(keptChoices(company, PLACE, { of: 'state', within: { board: '7', project: 'PAY' } })?.choices).toEqual(RESULT.choices)
    for (const [place, asked] of [[PLACE, { of: 'state', within: {} }], [PLACE, { of: 'kind', within: { board: '7', project: 'PAY' } }], [{ ...PLACE, area: 'other' }, { of: 'state', within: { board: '7', project: 'PAY' } }]] as const) expect(keptChoices(company, place, asked)).toBeNull()
  })
  test('says what a number in the package stands for', async () => {
    const { company } = await askedOf(work({}))
    expect(['17', 'Done', '18'].map((value) => titleOfChoice(company, 'state', value))).toEqual(['In progress', null, null])
    expect(titleOfChoice(company, 'project', '17')).toBeNull()
  })
  test('and nobody can read is no empty list', async () => {
    const { company, store } = await askedOf(work({ result: { ...RESULT, choices: 'all' } as never }))
    expect(isUnread(company, store.getSnapshot().work)).toBeTrue()
    expect(keptChoices(company, PLACE, { of: 'state', within: { project: 'PAY' } })).toBeNull()
  })
})
