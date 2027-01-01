/** What the made-up Trello has beside its cards (ACT-10, #2144). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_TRELLO, type FakeApps, startFakeApps, trelloToken } from '../../fake-apps.ts'
import { ask, notRefused } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => void (apps = await startFakeApps({ port: 0, now: () => time })))
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const call = (method: string, path: string, data?: unknown, person = 'olivia') =>
  ask(`${apps.at('api.trello.com')}/1${path}`, method, data, { authorization: `OAuth oauth_consumer_key="${DEV_TRELLO.key}", oauth_token="${trelloToken(person)}"` })
const get = (path: string, person?: string) => call('GET', path, undefined, person)
const state = (): any => apps.state('trello')
const boardOf = (name: string): any => state().boards.find((one: any) => one.name === name && !one.closed)
const listOf = (board: string, name: string): string => state().lists.find((one: any) => one.board === board && one.name === name).id
const labelOf = (name: string): string => state().labels.find((one: any) => one.name === name && one.board === 'Website').id
const fieldOf = (name: string): string => state().fields.find((one: any) => one.name === name && one.board === 'Website').id
const cardOf = (name: string): string => state().cards.find((one: any) => one.name === name).id
const MENU = 'The menu is broken on phones'
const person = async (words: string): Promise<string> => (await get(`/search/members/?query=${words}`)).body[0].id
const workspace = async (name: string, who = 'adam'): Promise<string> => (await get('/members/me/organizations?fields=displayName', who)).body.find((one: any) => one.displayName === name).id
const does = (command: string, input: object): any => apps.do('trello', command, input as never)

describe('what it refuses', () => {
  test('is told with the status and in words, and changes nothing', async () => {
    const [web, pay, move] = ['Website', 'Salaries', 'Office move'].map((name) => boardOf(name).id) as [string, string, string]
    const [mia, olivia, shops] = [await person('mia'), await person('olivia'), await workspace('Shops')]
    const before = JSON.stringify(state())
    expect(await notRefused([
      ['a board without a name', () => call('POST', '/boards/', { name: '' }), 400, 'name'],
      ['a board of an unknown level', () => call('POST', '/boards/', { name: 'A', prefs_permissionLevel: 'secret' }), 400, 'permissionLevel'],
      ['a board in a workspace of others', () => call('POST', '/boards/', { name: 'A', idOrganization: shops }, 'victor'), 401, 'permission requested'],
      ['a copy of a board that the account may not see', () => call('POST', '/boards/', { name: 'A', idBoardSource: pay }, 'mia'), 401, 'permission requested'],
      ['the rules of a board by somebody who does not lead it', () => call('PUT', `/boards/${web}`, { 'prefs/permissionLevel': 'public' }, 'mia'), 401, 'permission requested'],
      ['closing a board by somebody who does not lead it', () => call('PUT', `/boards/${web}`, { closed: true }, 'mia'), 401, 'permission requested'],
      ['a role that is none', () => call('PUT', `/boards/${pay}/members/${mia}`, { type: 'boss' }), 400, 'type'],
      ['somebody who is not there', () => call('PUT', `/boards/${pay}/members/5f00000000000000000000ff`, { type: 'normal' }), 404, 'not found'],
      ['the last administrator', () => call('DELETE', `/boards/${pay}/members/${olivia}`), 400, 'at least one admin'],
      ['the last administrator as somebody who only works there', () => call('PUT', `/boards/${pay}/members/${olivia}`, { type: 'normal' }), 400, 'at least one admin'],
      ['taking somebody off a board who is not on it', () => call('DELETE', `/boards/${pay}/members/${mia}`), 404, 'not found'],
      ['a list without a board', () => call('POST', '/lists', { name: 'A' }), 400, 'idBoard'],
      ['a list of a board that the account only watches', () => call('POST', '/lists', { name: 'A', idBoard: web }, 'victor'), 401, 'permission requested'],
      ['all cards into a list of another board', () => call('POST', `/lists/${listOf('Website', 'To do')}/moveAllCards`, { idBoard: web, idList: listOf('Office move', 'After') }), 400, 'idList'],
      ['a label without a color field', () => call('POST', '/labels', { name: 'A', idBoard: web }), 400, 'color'],
      ['a label of an unknown color', () => call('POST', '/labels', { name: 'A', color: 'gold', idBoard: web }), 400, 'color'],
      ['a label by somebody who only watches', () => call('DELETE', `/labels/${labelOf('urgent')}`, undefined, 'victor'), 401, 'permission requested'],
      ['an own field of an unknown kind', () => call('POST', '/customFields', { idModel: web, modelType: 'board', name: 'A', type: 'money', pos: 'bottom' }), 400, 'type'],
      ['choices for a field that is a text', () => call('POST', '/customFields', { idModel: web, modelType: 'board', name: 'A', type: 'text', pos: 'bottom', options: [{ value: { text: 'a' } }] }), 400, 'options'],
      ['one more choice for a field that has none', () => call('POST', `/customFields/${fieldOf('Effort')}/options`, { value: { text: 'a' }, pos: 'bottom' }), 400, 'does not have options'],
      ['a choice without words', () => call('POST', `/customFields/${fieldOf('Priority')}/options`, { value: {}, pos: 'bottom' }), 400, 'option'],
      ['a choice that is not there', () => call('DELETE', `/customFields/${fieldOf('Priority')}/options/5abbe4b7ddc1b351ef961414`), 404, 'not found'],
      ['a vote where the board has none', () => call('POST', `/cards/${cardOf(MENU)}/membersVoted`, { value: olivia }), 401, 'vote permission requested'],
      ['taking back a vote that nobody gave', () => call('DELETE', `/cards/${cardOf(MENU)}/membersVoted/${olivia}`), 400, 'not voted'],
      ['the people of a workspace of others', () => get(`/organizations/${shops}/members`, 'victor'), 401, 'permission requested'],
      ['a workspace that is none', () => get('/organizations/nowhere/members'), 404, 'not found'],
      ['something that a copy cannot keep', () => call('POST', '/cards', { idCardSource: cardOf(MENU), idList: listOf('Website', 'To do'), keepFromSource: 'everything' }), 400, 'keepFromSource'],
      ['a field of an answer that is none', () => get(`/boards/${move}?fields=owner`), 400, 'fields'],
    ])).toEqual([])
    expect(JSON.stringify(state())).toBe(before)
  })
  test('is a second vote, and one for somebody else', async () => {
    does('settings', { board: 'Website', voting: 'members' })
    const [card, olivia, mia] = [cardOf(MENU), await person('olivia'), await person('mia')]
    expect((await call('POST', `/cards/${card}/membersVoted`, { value: olivia })).status).toBe(200)
    expect(await notRefused([
      ['a second vote', () => call('POST', `/cards/${card}/membersVoted`, { value: olivia }), 400, 'already voted'],
      ['a vote for Mia', () => call('POST', `/cards/${card}/membersVoted`, { value: mia }), 401, 'vote permission requested'],
    ])).toEqual([])
    expect((await get(`/cards/${card}/membersVoted?fields=username`)).body).toEqual([{ id: olivia, username: 'oliviaowner' }])
  })
  test('is what the plan does not have, and what is too much for a board', async () => {
    const [club, shops, web] = [await workspace('Club'), await workspace('Shops'), boardOf('Website').id]
    for (let count = 0; count < 10; count++) expect((await call('POST', '/boards/', { name: `Club ${count}`, idOrganization: club }, 'adam')).status).toBe(200)
    const [free, mia] = [boardOf('Club 1').id, await person('mia')]
    does('new_board', { name: 'Full', person: 'olivia', lists: 500 })
    const full = boardOf('Full').id
    expect(await notRefused([
      ['an eleventh board of a free workspace', () => call('POST', '/boards/', { name: 'A', idOrganization: club }, 'adam'), 403, 'at its board limit'],
      ['an own field in a free workspace', () => call('POST', '/customFields', { idModel: free, modelType: 'board', name: 'A', type: 'text', pos: 'bottom' }, 'adam'), 403, 'Power-Up disabled'],
      ['somebody who only watches in a free workspace', () => call('PUT', `/boards/${free}/members/${mia}`, { type: 'observer' }, 'adam'), 403, 'observers'],
      ['one more open list than a board holds', () => call('POST', '/lists', { name: 'A', idBoard: full }), 401, 'BOARD_TOO_MANY_OPEN_LISTS'],
    ])).toEqual([])
    does('workspace', { workspace: 'Shops', read_only: true })
    expect(await notRefused([
      ['a board in a workspace that is locked', () => call('POST', '/boards/', { name: 'A', idOrganization: shops }), 401, 'read-only workspace'],
      ['a list in a workspace that is locked', () => call('POST', '/lists', { name: 'A', idBoard: web }), 401, 'read-only workspace'],
    ])).toEqual([])
    expect((await get(`/boards/${web}?fields=name`)).body.name).toBe('Website')
  })
})

describe('what the documents say of it', () => {
  test('a new board has three lists and six labels as long as nobody says no, and whoever makes it leads it', async () => {
    const usual = (await call('POST', '/boards/', { name: 'Usual', prefs_permissionLevel: 'org' })).body
    expect(usual).toMatchObject({ name: 'Usual', closed: false, prefs: { permissionLevel: 'org', voting: 'disabled', invitations: 'members' }, shortUrl: expect.stringContaining('https://trello.com/b/') })
    const { body } = await get(`/boards/${usual.id}?lists=open&labels=all&memberships=all`)
    expect([body.lists.map((one: any) => one.name), body.labels.length, body.memberships]).toEqual([['To Do', 'Doing', 'Done'], 6, [expect.objectContaining({ memberType: 'admin' })]])
    const bare = (await call('POST', '/boards/', { name: 'Bare', defaultLists: false, defaultLabels: false })).body
    expect((await get(`/boards/${bare.id}?lists=open&labels=all`)).body).toMatchObject({ lists: [], labels: [] })
  })
  test('a copy keeps its cards only when it is asked to, and nobody of the people', async () => {
    const source = boardOf('Website').id
    for (const [name, kept, cards] of [['With', 'cards', 3], ['Without', 'none', 0]] as const) {
      const made = (await call('POST', '/boards/', { name, idBoardSource: source, keepFromSource: kept })).body
      const { body } = await get(`/boards/${made.id}?lists=open&members=all&labels=all&customFields=true`)
      const there = (await get(`/boards/${made.id}/cards`)).body
      expect([body.lists.map((one: any) => one.name), there.length, body.members.length, body.labels.length, body.customFields.length]).toEqual([['To do', 'Doing', 'Done'], cards, 1, 4, 5])
    }
  })
  test('lists stand by their place, whatever order they were made in, and a closed one keeps its cards', async () => {
    const web = boardOf('Website').id
    const [top, end] = [(await call('POST', '/lists', { name: 'First', idBoard: web, pos: 'top' })).body, (await call('POST', '/lists', { name: 'Last', idBoard: web, pos: 'bottom' })).body]
    expect(top.pos).toBeLessThan(end.pos)
    expect((await call('PUT', `/lists/${listOf('Website', 'Doing')}`, { closed: true })).body).toMatchObject({ closed: true, name: 'Doing' })
    expect((await get(`/boards/${web}?lists=open`)).body.lists.map((one: any) => one.name)).toEqual(['First', 'To do', 'Done', 'Last'])
    expect(state().cards.find((one: any) => one.name === MENU)).toMatchObject({ list: 'Doing', closed: false })
  })
  test('people come onto a board and go, and each of it stands in its history', async () => {
    const [pay, mia] = [boardOf('Salaries').id, await person('mia')]
    expect((await call('PUT', `/boards/${pay}/members/${mia}`, { type: 'normal' })).status).toBe(200)
    later(1_000)
    expect((await call('PUT', `/boards/${pay}/members/${mia}`, { type: 'admin' })).status).toBe(200)
    expect((await get(`/boards/${pay}/actions?filter=addMemberToBoard,makeAdminOfBoard`)).body.map((one: any) => [one.type, one.data.member?.name ?? one.member?.fullName])).toEqual([['makeAdminOfBoard', 'Mia Member'], ['addMemberToBoard', 'Mia Member']])
    expect((await call('DELETE', `/boards/${pay}/members/${mia}`)).status).toBe(200)
    expect((await get(`/boards/${pay}`, 'mia')).status).toBe(401)
  })
  test('the search finds people of other companies too, so nobody takes a name for the right one', async () => {
    expect((await get('/search/members/?query=viewer')).body.map((one: any) => one.fullName)).toEqual(['Victor Viewer', 'Gina Globex Viewer'])
    expect((await get('/search?query=website&modelTypes=boards,organizations&partial=true')).body.boards.length).toBeGreaterThan(0)
  })
})
