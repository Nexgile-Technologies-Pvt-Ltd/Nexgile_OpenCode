/** The made-up Trello (CNX-7, #2015). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { DEV_TRELLO, type FakeApps, startFakeApps, trelloToken } from '../../fake-apps.ts'
import { ask, bearer, form, notRefused, pkce, sentTo } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const MINUTE = 60_000
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => void (apps = await startFakeApps({ port: 0, now: () => time })))
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const S = 'trello' as const
const signed = (token: string, key: string = DEV_TRELLO.key) => ({ authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` })
const API = () => `${apps.at('api.trello.com')}/1`
const call = (method: string, path: string, data?: unknown, person = 'eddie') => ask(`${API()}${path}`, method, data, signed(trelloToken(person)))
const get = (path: string, person?: string) => call('GET', path, undefined, person)
const names = async (path: string, person?: string): Promise<string[]> => (await get(path, person)).body.map((one: { name: string }) => one.name)
const there = (name: string) => apps.state(S).cards.find((one: { name: string }) => one.name === name)
const boardOf = (name: string) => apps.state(S).boards.find((one: { name: string; closed: boolean }) => one.name === name && !one.closed)
const listOf = (board: string, name: string): string => apps.state(S).lists.find((one: { board: string; name: string }) => one.board === board && one.name === name).id
const [MENU, NOWHERE] = ['The menu is broken on phones', '5abbe4b7ddc1b351ef961414']
const menu = () => there(MENU)
const fieldsOf = async (board = 'Website') => new Map((await get(`/boards/${boardOf(board).id}/customFields`)).body.map((field: any) => [field.name as string, field])) as Map<string, any>

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const AUTH = () => apps.at('auth.atlassian.com')
  const trade = (fields: Record<string, string>) => ask(`${AUTH()}/oauth/token`, 'POST', form({ client_id: DEV_TRELLO.clientId, client_secret: DEV_TRELLO.clientSecret, ...fields }))
  const page = (scope: string, challenge: string, more: Record<string, string> = {}) =>
    ask(`${AUTH()}/authorize?${new URLSearchParams({ response_type: 'code', client_id: DEV_TRELLO.clientId, redirect_uri: BACK, state: 's-1', scope, as: 'mia', prompt: 'consent', code_challenge: challenge, code_challenge_method: 'S256', ...more })}`)
  async function agreed(scope: string) {
    const { verifier, challenge } = pkce()
    return (await trade({ grant_type: 'authorization_code', code: sentTo(await page(scope, challenge)).get('code')!, redirect_uri: BACK, code_verifier: verifier })).body
  }
  const who = (token: string, path = '/members/me') => ask(`${API()}${path}`, 'GET', undefined, bearer(token))
  it('gives a token of an hour, and each refresh token once', async () => {
    const body = await agreed('read:member:trello read:board:trello offline_access')
    expect((await who(body.access_token)).body).toMatchObject({ fullName: 'Mia Member', username: 'miamember' })
    later(61 * MINUTE)
    expect(await notRefused([['after an hour', () => who(body.access_token), 401, 'invalid token']])).toEqual([])
    const next = (await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).body
    expect((await who(next.access_token)).status).toBe(200)
    expect(await notRefused([['a refresh token that was used', () => trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token }), 400, 'invalid_grant']])).toEqual([])
  })
  test('without the right one, or outside of what it may, there is no answer', async () => {
    const { access_token: token } = await agreed('read:member:trello')
    const { challenge } = pkce()
    expect(await notRefused([
      ['nothing', () => ask(`${API()}/members/me`), 401, 'invalid key'],
      ['another app', () => ask(`${API()}/members/me`, 'GET', undefined, signed(trelloToken('eddie'), 'f'.repeat(32))), 401, 'invalid key'],
      ['a wrong token', () => ask(`${API()}/members/me`, 'GET', undefined, signed('wrong')), 401, 'invalid token'],
      ['the token of a person without the key', () => who(trelloToken('eddie')), 401, 'invalid token'],
      ['a token of OAuth 2.0 beside the key', () => ask(`${API()}/members/me`, 'GET', undefined, signed(token)), 401, 'invalid token'],
      ['both in the address', () => ask(`${API()}/members/me?key=${DEV_TRELLO.key}&token=${trelloToken('eddie')}`), 400, 'stand in every log'],
      ['a scope that was not given', () => who(token, `/cards/${menu().id}`), 401, 'unauthorized scope permission requested'],
      ['who is on a board, with the right to change boards alone', async () => { const { access_token } = await agreed('read:member:trello read:board:trello write:board:trello'); return ask(`${API()}/boards/${boardOf('Website').id}/members/me`, 'PUT', { type: 'normal' }, bearer(access_token)) }, 401, 'unauthorized scope permission requested'],
      ['a page without "prompt"', () => page('read:member:trello', challenge, { prompt: '' }), 400, 'prompt is c'],
      ['a page without PKCE', () => ask(`${AUTH()}/authorize?${new URLSearchParams({ response_type: 'code', client_id: DEV_TRELLO.clientId, redirect_uri: BACK, state: 's-1', scope: 'read:member:trello', prompt: 'consent' })}`), 400, 'Not complete'],
    ])).toEqual([])
  })
})

describe('what it refuses', () => {
  test('is told with the status and a line of text, and changes nothing', async () => {
    const [card, website, move, pay] = [menu().id, boardOf('Website').id, boardOf('Office move').id, there('Salaries of January').id]
    const [web, office] = [await fieldsOf(), await fieldsOf('Office move')]
    const change = (data: object, person?: string) => () => call('PUT', `/cards/${card}`, data, person)
    const field = (name: string, value: object, of = web) => () => call('PUT', `/cards/${card}/customFields`, { customFieldItems: [{ idCustomField: of.get(name)!.id, ...value }] })
    const make = (data: object) => () => call('POST', '/cards', data)
    const nora = '5f0000000000000000000099'
    const before = JSON.stringify(apps.state(S).cards)
    expect(await notRefused([
      ['a path that is not there', () => get('/tasks'), 404, 'Cannot GET'],
      ['a card that is no number', () => get('/cards/the-menu'), 400, 'invalid id'],
      ['a card that is not there', () => get(`/cards/${NOWHERE}`), 404, 'was not found'],
      ['a comment that is not there', () => call('DELETE', `/actions/${NOWHERE}`), 404, 'was not found'],
      ['a private board', () => get(`/boards/${boardOf('Salaries').id}`), 401, 'unauthorized board permission requested'],
      ['a card on it', () => get(`/cards/${pay}`), 401, 'unauthorized card permission requested'],
      ['a change by somebody who only observes', change({ name: 'x' }, 'victor'), 401, 'unauthorized card permission requested'],
      ['a field that it does not know', change({ title: 'x' }), 400, 'title'],
      ['a field that a card does not have', () => get(`/cards/${card}?fields=name,assignee`), 400, 'invalid value for fields'],
      ['a card without a list', make({ name: 'x' }), 400, 'invalid value for idList'],
      ['a list of another board', change({ idList: listOf('Office move', 'After') }), 400, 'the list is not on the board'],
      ['a name without letters', change({ name: '' }), 400, 'invalid value for name'],
      ['16,385 characters', change({ desc: 'x'.repeat(16_385) }), 400, 'invalid value for desc'],
      ['a time that is none', change({ due: 'tomorrow' }), 400, 'invalid value for due'],
      ['somebody who is not on the board', change({ idMembers: nora }), 400, 'member is not on the board'],
      ['a label of another board', change({ idLabels: apps.state(S).labels.find((one: any) => one.board === 'Office move').id }), 400, 'invalid value for idLabels'],
      ['a place that is none', change({ pos: 'middle' }), 400, 'invalid value for pos'],
      ['a comment without words', () => call('POST', `/cards/${card}/actions/comments`, { text: ' ' }), 400, 'invalid value for text'],
      ['the comment of somebody else', () => call('DELETE', `/actions/${menu().comments[0].id}`), 401, 'unauthorized action permission requested'],
      ['a change of a move as if it were a comment', async () => { const [deed] = (await get(`/cards/${card}/actions?filter=createCard`)).body; return call('DELETE', `/actions/${deed.id}`) }, 400, 'only comments'],
      ['a number that is no text', field('Effort', { value: { number: 2 } }), 400, 'custom field'],
      ['a word for a number', field('Effort', { value: { number: 'much' } }), 400, 'custom field'],
      ['a value of another kind', field('Effort', { value: { text: '2' } }), 400, 'custom field'],
      ['a word for a choice', field('Priority', { idValue: 'High' }), 400, 'custom field'],
      ['a field of another board', field('Priority', { idValue: office.get('Priority')!.options[0].id }, office), 400, 'idCustomField'],
      ['a file and a link', () => call('POST', `/cards/${card}/attachments`, {}), 400, 'either url or file'],
      ['a link that is none', () => call('POST', `/cards/${card}/attachments`, { url: 'the report' }), 400, 'invalid value for url'],
      ['a kind of deed that only a webhook tells', () => get(`/boards/${website}/actions?filter=addLabelToCard`), 400, 'invalid value for filter'],
      ['1,001 entries', () => get(`/boards/${website}/cards?limit=1001`), 400, 'invalid value for limit'],
      ['another order', () => get(`/boards/${website}/cards?sort=name`), 400, 'invalid value for sort'],
      ['a time in the wrong form', () => get(`/boards/${move}/actions?since=yesterday`), 400, 'invalid value for since'],
      ['a search for nothing', () => get('/search?query=%20'), 400, 'invalid value for query'],
      ['a body that is a list', () => call('PUT', `/cards/${card}`, ['x']), 400, 'Invalid JSON'],
    ])).toEqual([])
    expect(JSON.stringify(apps.state(S).cards)).toBe(before)
  })
  test('is a change on a closed board, and an own field where they are switched off', async () => {
    const [{ id }, priority] = [there('Order boxes'), (await fieldsOf('Office move')).get('Priority')!]
    await apps.do(S, 'board', { board: 'Office move', fields: false })
    expect((await get(`/boards/${boardOf('Office move').id}/customFields`)).body).toEqual([])
    expect(await notRefused([['an own field', () => call('PUT', `/cards/${id}/customFields`, { customFieldItems: [{ idCustomField: priority.id, idValue: priority.options[0].id }] }), 403, 'Power-Up disabled']])).toEqual([])
    await apps.do(S, 'board', { board: 'Office move', closed: true })
    expect(await notRefused([['a change', () => call('PUT', `/cards/${id}`, { name: 'x' }), 403, 'board is closed']])).toEqual([])
  })
  test('is told after 100 calls of a token in 10 seconds, 300 of the key, and 100 of the people and of the search in 15 minutes', async () => {
    const asked = async (times: number, path: string, person: string) => (await Promise.all(Array.from({ length: times }, () => get(path, person)))).filter(({ status }) => status === 429)
    const path = `/cards/${menu().id}?fields=name`
    const late = await asked(101, path, 'eddie')
    expect([late.length, late[0]!.body, late[0]!.headers.get('retry-after')]).toEqual([1, { error: 'API_TOKEN_LIMIT_EXCEEDED', message: 'Rate limit exceeded' }, null])
    expect([await asked(100, path, 'mia'), await asked(100, path, 'adam')].flat()).toEqual([])
    expect((await asked(1, path, 'olivia'))[0]!.body.error).toBe('API_KEY_LIMIT_EXCEEDED')
    for (const special of ['/members/me', '/search?query=menu']) {
      for (let part = 0; part < 2; part++) {
        later(20_000)
        expect(await asked(50, special, 'mia')).toHaveLength(0)
      }
      later(20_000)
      // what lies below a person has no such limit
      expect([(await asked(12, special, 'mia')).length > 0, await asked(4, '/members/me/boards', 'mia')]).toEqual([true, []])
    }
  }, 30_000)
  test('is a link of a file with a sign-in beside it, with another end, or after a minute', async () => {
    const [file] = menu().files
    const answer = await fetch(`${API()}/cards/${menu().id}/attachments/${file.id}/download/menu.png`, { headers: signed(trelloToken('eddie')), redirect: 'manual' })
    expect(answer.status).toBe(302)
    const link = answer.headers.get('location')!.replace('https://', `${apps.url}/`)
    const got = await ask(link)
    expect([got.status, got.bytes.length, got.headers.get('content-type')]).toEqual([200, 70, 'image/png'])
    expect(await notRefused([
      ['with a sign-in', () => ask(link, 'GET', undefined, signed(trelloToken('eddie'))), 400, 'InvalidArgument'],
      ['with another end', () => ask(link.replace(/until=\d+/, `until=${time.getTime() + 9 * MINUTE}`)), 403, 'AccessDenied'],
      ['with another name', () => get(`/cards/${menu().id}/attachments/${file.id}/download/other.png`), 404, 'was not found'],
      ['a link to another place', () => get(`/cards/${menu().id}/attachments/${menu().files[1].id}/download/x`), 404, 'was not found'],
    ])).toEqual([])
    later(MINUTE + 1)
    expect(await notRefused([['after a minute', () => ask(link), 403, 'AccessDenied']])).toEqual([])
  })
})

describe('what it does', () => {
  test('a change of nothing leaves the time of the last one, and each change is a deed with what was before', async () => {
    const { id } = menu()
    const read = async () => (await get(`/cards/${id}?fields=dateLastActivity,name`)).body
    const before = await read()
    later(MINUTE)
    await call('PUT', `/cards/${id}`, { name: MENU })
    expect(await read()).toEqual(before)
    await call('PUT', `/cards/${id}`, { name: 'New', dueComplete: true, idList: listOf('Website', 'Done') })
    expect((await read()).dateLastActivity).toBe(time.toISOString())
    const deeds = (await get(`/boards/${boardOf('Website').id}/actions?filter=updateCard&limit=1000`)).body
    expect(deeds.map((one: any) => one.data.old)).toEqual([{ dueComplete: false }, { name: MENU }, { idList: listOf('Website', 'Doing') }])
    expect(deeds[2]).toMatchObject({ type: 'updateCard', memberCreator: { fullName: 'Eddie Editor' }, data: { card: { id }, listBefore: { name: 'Doing' }, listAfter: { name: 'Done' } } })
    expect((await get(`/boards/${boardOf('Website').id}/actions?filter=updateCard:idList`)).body).toHaveLength(1)
  })
  test('another board takes the card without its labels and own fields', async () => {
    const { id } = menu()
    expect(Object.keys(menu().values)).toHaveLength(3)
    await call('PUT', `/cards/${id}`, { idBoard: boardOf('Office move').id, idList: listOf('Office move', 'After') })
    expect(menu()).toMatchObject({ board: 'Office move', list: 'After', labels: [], values: {} })
  })
  test('a list comes in pages, the newest first, and the next one begins before the last number', async () => {
    for (let index = 0; index < 6; index++) await apps.do(S, 'card', { name: `Card ${index}`, board: 'Office move' })
    const board = `/boards/${boardOf('Office move').id}/cards?fields=name&sort=-id`
    const seen: string[] = []
    for (let before = ''; ;) {
      const { body } = await get(`${board}&limit=3${before && `&before=${before}`}`)
      if (body.length === 0) break
      seen.push(...body.map((one: any) => one.name))
      before = body.at(-1).id
    }
    expect(seen).toEqual(['Card 5', 'Card 4', 'Card 3', 'Card 2', 'Card 1', 'Card 0', 'Order boxes'])
    // without a word about it, they stand as on the board
    expect(await names(`/boards/${boardOf('Office move').id}/cards`)).toEqual(['Order boxes', 'Card 0', 'Card 1', 'Card 2', 'Card 3', 'Card 4', 'Card 5'])
  })
  test('the search knows a new card after a minute, and takes a word in quotation marks as a word', async () => {
    await apps.do(S, 'card', { name: 'Zebra crossing is:open' })
    const found = async (query: string) => (await get(`/search?query=${encodeURIComponent(query)}&modelTypes=cards&partial=true&card_fields=name`)).body.cards.map((one: any) => one.name)
    expect(await found('zebra')).toEqual([])
    later(MINUTE + 1)
    expect([await found('zebra'), await found('zebra menu'), await found('menu -broken'), await found('"menu" "-broken"'), await found('phone'), await found('idea'), await found('idea is:open')]).toEqual([['Zebra crossing is:open'], [], [], [MENU], [MENU], ['An idea of last year'], []])
    expect(await notRefused([['an operator that it does not play', () => get('/search?query=board:x'), 400, 'operator "board"']])).toEqual([])
  })
  test('a private board and an archived list hide their cards', async () => {
    expect(await names('/members/me/boards?filter=open')).toEqual(['Website', 'Office move'])
    await apps.do(S, 'member', { person: 'eddie', board: 'Salaries' })
    expect(await names('/members/me/boards?filter=open')).toContain('Salaries')
    await apps.do(S, 'member', { person: 'eddie', board: 'Salaries', role: 'none' })
    expect(await names('/members/me/boards?filter=open')).not.toContain('Salaries')
    await apps.do(S, 'list', { list: 'Doing', closed: true })
    expect(await names(`/boards/${boardOf('Website').id}/cards/visible`)).toEqual(['Write the page about prices', 'Choose a colour'])
    expect(await names(`/boards/${boardOf('Website').id}/cards?filter=closed`)).toEqual(['An idea of last year'])
  })
  test('values of own fields are texts, and an empty one takes the value away', async () => {
    const [{ id }, fields] = [menu(), await fieldsOf()]
    const set = (name: string, value: object) => call('PUT', `/cards/${id}/customFields`, { customFieldItems: [{ idCustomField: fields.get(name)!.id, ...value }] })
    expect((await set('Checked by legal', { value: { checked: 'true' } })).status).toBe(200)
    await set('Priority', { value: '', idValue: '' })
    await set('Order number', { value: { text: 'B-7' } })
    expect(menu().values).toEqual({ Effort: '1.5', 'Order number': 'B-7', 'Checked by legal': 'true' })
  })
  test('a file is taken with its bytes and its name', async () => {
    const data = new FormData()
    data.set('name', 'größe.bin')
    data.set('file', new File([new Uint8Array([1, 2, 3])], 'größe.bin', { type: 'application/octet-stream' }))
    const { body } = await call('POST', `/cards/${menu().id}/attachments`, data)
    expect(body).toMatchObject({ name: 'größe.bin', bytes: 3, isUpload: true })
    const answer = await fetch(body.url.replace('https://trello.com/1', API()).replace('https://api.trello.com/1', API()), { headers: signed(trelloToken('eddie')), redirect: 'manual' })
    expect([...(await ask(answer.headers.get('location')!.replace('https://', `${apps.url}/`))).bytes]).toEqual([1, 2, 3])
  })
})
