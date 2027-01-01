/** USE-1 (#2465): what a word with several meanings means for one person: what a chat may ask back, what is kept, for whom it holds, and who sees it. Two real databases. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type RunnerDataMapWords, RunnerDataMap, RunnerDataMapWords as Words } from '@nexgile/platform-client/internal'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { DATA_FLAG } from '../../../data-connections/env.ts'
import { COMPANY_MAP_FLAG } from '../../sources/env.ts'
import { chosenWords, keepChoice, MOST_CHOICES } from '../chosen.ts'
import { companyMapWordHandlers } from '../words-routes.ts'
import { type AcrossWorld, acrossWorld, ENTRIES } from './across-world.ts'

const NONE = { several: [], kept: false }
const [NORTH, SOUTH] = ['number/turnover-north', 'number/turnover-south']
let a: AcrossWorld
let own: string
beforeAll(async () => {
  a = await acrossWorld(undefined, (deps) => companyMapWordHandlers(deps))
  own = await a.x.workspace()
  for (const [id, more] of [['turnover-north', { title: 'Umsatz', description: 'Of the company in the north.' }], ['turnover-south', { title: 'Umsatz', also: ['revenue'] }]] as const) {
    await a.write(`number/${id}`, { ...(ENTRIES['number/turnover'] as object), ...more })
    await a.approve(`number/${id}`)
  }
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset(); await a.sql`delete from company_map_word_choices` })

interface As { workspace?: string; orgId?: string; person?: Person }
const send = async (path: 'data/map' | 'data/map-words', body: object, { workspace = own, orgId = a.x.A, person = a.editor }: As = {}) => {
  const res = await a.x.runner(workspace, { orgId })(path, { personId: person.userId, ...body })
  const text = await res.text()
  expect([res.status, text.slice(0, 500)]).toEqual([200, expect.any(String)])
  expect(res.headers.get('cache-control')).toBe('no-store')
  return JSON.parse(text) as unknown
}
const look = async (said: string, as: As = {}): Promise<RunnerDataMapWords> => Words.parse(await send('data/map-words', { what: 'look', said }, as))
const keep = async (means: string, word = 'Umsatz', as: As = {}): Promise<RunnerDataMapWords> => Words.parse(await send('data/map-words', { what: 'keep', word, means }, as))
const told = async (words: string, as: As = {}) => RunnerDataMap.parse(await send('data/map', { what: 'search', words }, as))
const listed = async (who: Person = a.editor) => (await a.map(who, 'GET', '/words')).items as Array<{ id: string; word: string; means: { id: string; field: string | null; title: string; about: string | null } | null; chosenAt: string }>
const kept = async () => [...((await a.sql`select word, said, means, person_id as "personId" from company_map_word_choices order by word, person_id`) as unknown as object[])].map((row) => ({ ...row }))

describe('which words nobody can tell without asking', () => {
  test('each with what it can mean, in the words of the map, and what sets them apart', async () => {
    expect(await look('Wie hoch war der Umsatz im Dezember?')).toEqual({
      several: [{ word: 'Umsatz', means: [{ key: NORTH, name: 'turnover_north', title: 'Umsatz', about: 'Of the company in the north.', kind: 'number' }, { key: SOUTH, name: 'turnover_south', title: 'Umsatz', about: 'Made up.', kind: 'number' }] }], kept: false,
    })
  })
  test('not a word with one meaning, one that the question explains, nor one that the map does not have', async () => {
    for (const said of ['Turnover of December', 'Umsatz north of December', 'Umsatz, as revenue', 'How many complaints are open?', 'What is the weather?', "'; drop table company_map_word_choices; --"]) expect([said, await look(said)]).toEqual([said, NONE])
  })
  test('never a draft, and nothing of a source that is closed for this person', async () => {
    await a.write('number/turnover-draft', { ...(ENTRIES['number/turnover'] as object), title: 'Umsatz', description: 'A secret draft.' })
    expect(JSON.stringify(await look('Umsatz'))).not.toMatch(/draft/i)
    expect(await keep('number/turnover-draft')).toEqual(NONE)
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    expect([await look('Umsatz'), await keep(SOUTH), await kept()]).toEqual([NONE, NONE, []])
  })
})

describe('what a person chose', () => {
  test('holds for each later question of theirs, and is said to the agent, which is not told to ask', async () => {
    expect((await told('Umsatz im Dezember')).text).toContain('Unless the person has said which, ask back:\n- "Umsatz": the number turnover_north (Umsatz) or the number turnover_south (Umsatz)')
    expect(await keep(SOUTH)).toEqual({ several: [], kept: true })
    expect(await look('Umsatz im Dezember')).toEqual(NONE)
    const { text, numbers } = await told('Umsatz im Dezember')
    expect(text).toContain('This person has said before what they mean. Go by it, and do not ask them again:\n- "Umsatz": the number turnover_south (Umsatz)')
    expect(text).not.toContain('ask back')
    expect(numbers).toEqual([{ id: 'turnover-south', name: 'turnover_south', title: 'Umsatz' }])
    // however it is written, and the last one holds
    expect(await look('UMSATZ?')).toEqual(NONE)
    expect(await keep(NORTH, 'umsatz')).toEqual({ several: [], kept: true })
    expect((await told('Umsatz')).numbers).toEqual([{ id: 'turnover-north', name: 'turnover_north', title: 'Umsatz' }])
    expect(await kept()).toEqual([{ word: 'umsatz', said: 'umsatz', means: NORTH, personId: a.editor.userId }])
  })
  test('holds for nobody else, and a word of the question that says which one goes before it', async () => {
    await keep(SOUTH)
    const admins = { person: a.admin, workspace: await a.x.workspace(a.admin) }
    expect((await look('Umsatz', admins)).several).toHaveLength(1)
    expect((await told('Umsatz', admins)).numbers).toHaveLength(2)
    expect((await told('Umsatz north')).numbers).toEqual([{ id: 'turnover-north', name: 'turnover_north', title: 'Umsatz' }])
    expect([await listed(a.admin), (await listed()).length]).toEqual([[], 1])
  })
  test('is only one of the meanings that the word has today', async () => {
    for (const [means, word] of [['number/gone', 'Umsatz'], ['number/turnover', 'Umsatz'], [SOUTH, 'Turnover'], [SOUTH, 'complaint'], ['object/invoice#amount', 'Umsatz'], ["x' or '1'='1", 'Umsatz']] as const) expect([means, word, await keep(means, word)]).toEqual([means, word, NONE])
    expect(await kept()).toEqual([])
  })
  test('is asked anew when the entry does not count any more, or its source was closed for them', async () => {
    await keep(SOUTH)
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    expect((await listed())[0]).toMatchObject({ word: 'Umsatz', means: null })
    expect(JSON.stringify(await listed())).not.toMatch(/south|invoice/i)
    await a.reset()
    expect((await listed())[0]!.means).toMatchObject({ id: 'turnover-south' })
    await a.sql`update company_map_word_choices set means = 'number/gone'`
    expect((await look('Umsatz')).several).toHaveLength(1)
    expect((await listed())[0]!.means).toBeNull()
  })
  test('so many words of one person are kept, and the oldest goes', async () => {
    await a.sql`insert into company_map_word_choices (org_id, id, person_id, word, said, means, chosen_at) select ${a.x.A}, gen_random_uuid(), ${a.editor.userId}, 'word ' || n, 'Word ' || n, 'number/x', now() - n * interval '1 minute' from generate_series(1, ${MOST_CHOICES}) n`
    await keep(SOUTH)
    const words = (await listed()).map(({ word }) => word)
    expect([words.length, words.includes('Umsatz'), words.includes(`Word ${MOST_CHOICES}`), words.includes(`Word ${MOST_CHOICES - 1}`)]).toEqual([MOST_CHOICES, true, false, true])
  })
  test('two chats that keep the same word at the same moment leave one', async () => {
    await Promise.all([NORTH, SOUTH, NORTH, SOUTH, NORTH].map((means) => a.x.env.db.withOrg(a.x.A, (tx) => keepChoice(tx, a.editor.userId, { said: 'Umsatz', means }, new Date()))))
    expect(await kept()).toHaveLength(1)
    expect((await a.x.env.db.withOrg(a.x.A, (tx) => chosenWords(tx, a.editor.userId))).size).toBe(1)
  })
})

describe('their person', () => {
  test('sees them with what they mean, takes one away, and is asked again', async () => {
    await keep(SOUTH)
    await a.sql`insert into company_map_word_choices (org_id, id, person_id, word, said, means, chosen_at) values (${a.x.A}, gen_random_uuid(), ${a.admin.userId}, 'umsatz', 'Umsatz', ${NORTH}, now())`
    const [one] = await listed()
    expect(one).toEqual({ id: expect.any(String), word: 'Umsatz', means: { kind: 'number', id: 'turnover-south', field: null, title: 'Umsatz', about: 'Made up.' }, chosenAt: expect.any(String) } as never)
    const [theirs] = await listed(a.admin)
    // somebody else's stays, whoever knows its id
    expect(await a.map(a.editor, 'DELETE', `/words?id=${theirs!.id}`)).toEqual({ forgotten: 0 })
    expect(await a.map(a.editor, 'DELETE', `/words?id=${one!.id}`)).toEqual({ forgotten: 1 })
    expect([(await look('Umsatz')).several.length, await listed(), (await listed(a.admin)).length]).toEqual([1, [], 1])
    await keep(NORTH)
    expect(await a.map(a.editor, 'DELETE', '/words')).toEqual({ forgotten: 1 })
    expect(await listed(a.admin)).toHaveLength(1)
  })
  test('loses them with the membership', async () => {
    await addMember(a.x.w, a.x.A, a.x.outsider, 'editor')
    await a.x.env.db.withOrg(a.x.A, (tx) => keepChoice(tx, a.x.outsider.userId, { said: 'Umsatz', means: NORTH }, new Date()))
    expect(await kept()).toHaveLength(1)
    await a.sql`delete from memberships where org_id = ${a.x.A} and user_id = ${a.x.outsider.userId}`
    expect(await kept()).toEqual([])
  })
})

describe('what the map has for the words that they type', () => {
  interface Offered { kind: string; id: string; title: string; says: string; about: string | null }
  const offered = async (words: string, who: Person = a.editor) => (await a.map(who, 'GET', `/words/offered?${new URLSearchParams({ words })}`)).items as Offered[]
  test('numbers and things with what each of them is, and with its name where two have the same title', async () => {
    expect(await offered('ums')).toEqual([
      { kind: 'number', id: 'turnover-north', title: 'Umsatz', says: 'Umsatz (turnover_north)', about: 'Of the company in the north.' },
      { kind: 'number', id: 'turnover-south', title: 'Umsatz', says: 'Umsatz (turnover_south)', about: 'Made up.' },
    ])
    expect((await offered('custom')).map(({ kind, id, says }) => [kind, id, says])).toContainEqual(['thing', 'customer', 'Customer'])
    // the tables of a thing are that thing, and nothing is offered that the map does not have
    expect((await offered('', a.editor)).some(({ id }) => id === 'account')).toBeFalse()
    expect([await offered('weather'), (await offered('')).length <= 8]).toEqual([[], true])
    // what is put into the question is asked back about by nobody
    for (const { says } of await offered('ums')) expect([says, await look(`${says} im Dezember`)]).toEqual([says, NONE])
  })
  test('never a draft, nothing of a source that is closed for them, and nothing for who may not ask', async () => {
    await a.write('number/turnover-third', { ...(ENTRIES['number/turnover'] as object), title: 'Umsatz', description: 'A secret draft.' })
    expect(JSON.stringify(await offered('ums'))).not.toMatch(/draft/i)
    expect(await offered('ums', a.viewer)).toEqual([])
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    expect([await offered('ums'), (await offered('', a.owner)).some(({ id }) => id === 'turnover-south')]).toEqual([[], true])
  })
  test('more letters than a menu has are refused', async () => {
    await expect(offered('x'.repeat(201))).rejects.toThrow()
  })
})

describe('for nobody else', () => {
  test('a viewer, somebody who is not in the workspace, and another organisation get nothing and keep nothing', async () => {
    const [admins, theirs] = [await a.x.workspace(a.admin), await a.x.workspace(a.x.outsider, a.x.c.orgB.id)]
    const nobody: Array<[string, As]> = [['a viewer', { person: a.viewer }], ['not in the workspace', { workspace: admins }], ['of another organisation', { person: a.x.outsider }], ['an editor in the workspace of others', { workspace: theirs, orgId: a.x.c.orgB.id }], ['in their own one', { workspace: theirs, orgId: a.x.c.orgB.id, person: a.x.outsider }]]
    for (const [name, as] of nobody) expect([name, await look('Umsatz', as), await keep(NORTH, 'Umsatz', as)]).toEqual([name, NONE, NONE])
    expect(await kept()).toEqual([])
  })
  test('with one of the two switches off there is none', async () => {
    await keep(SOUTH)
    for (const key of [COMPANY_MAP_FLAG, DATA_FLAG]) {
      await a.flag(key, false)
      expect([key, await look('Umsatz'), await keep(NORTH)]).toEqual([key, NONE, NONE])
      await a.flag(key, true)
    }
    expect(await kept()).toMatchObject([{ means: SOUTH }])
  })
  test('a body that is not right is refused with the name of the field', async () => {
    const wrong: Array<[object, string]> = [[{}, 'what'], [{ what: 'look' }, 'said'], [{ what: 'look', said: ' ' }, 'said'], [{ what: 'look', said: 'x'.repeat(2_001) }, 'said'], [{ what: 'keep', word: 'x' }, 'means'], [{ what: 'keep', word: 'x'.repeat(201), means: 'a' }, 'word'], [{ what: 'keep', word: 'x', means: 'a', orgId: a.x.A }, 'orgId']]
    for (const [body, field] of wrong) {
      const res = await a.x.runner(own)('data/map-words', { personId: a.editor.userId, ...body })
      expect([field, res.status]).toEqual([field, 400])
      expect(await res.text()).toContain(field)
    }
  })
})
