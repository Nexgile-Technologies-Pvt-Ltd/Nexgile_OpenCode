/** DOR-4: the words and rules of the page Chat programs with the real English strings: how a program stands, what holds in a channel, what a save sends, and what a refused change says. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type ChatAccount, type ChatProgram, type ChatRoom } from '@nexgile/platform-client'
import { en } from '../../../specs/__tests__/fixtures'
import { accountSaid, appPlaceOf, changeOf, chatProblem, draftOf, fieldProblems, installedSaid, lastMessageOf, namesNobody, numberOf, problemKeyOf, programName, programNote, programShort, programState, roomNote, rowOf, showsText, spaced, tokenOf, wayHint, wayLabel, whoText, withoutInstalled } from '../model'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const say = (key: string, values?: Record<string, string | number>) => en(key, values)
const list = (items: string[]) => items.join(', ')
const err = (code: string, details?: unknown, status = 409) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })
const words = (error: unknown, title = 'Made-up chat') => { const { key, values } = chatProblem(error, title); return en(key, values) }
const person = (n: number, displayName: string | null) => ({ userId: id(n), displayName })
const room = (over: Partial<ChatRoom> = {}): ChatRoom => ({
  id: id(1), programId: id(2), outsideId: 'C1', name: 'dev-orders', isPrivate: false, isArchived: false, isThere: true, repository: null, who: 'linked', people: [], shows: { reports: true, code: false, cost: false }, lastMessageAt: null, version: 4, ...over,
} as ChatRoom)

describe('a program', () => {
  test('says in words how it stands, and what to do when it does not work', () => {
    const states = ['works', 'login', 'away', 'missing', 'paused'] as const
    expect(states.map((state) => [en(programState({ state }).key), programState({ state }).tone])).toEqual([['Works', 'good'], ['Login not taken', 'bad'], ['Does not answer', 'bad'], ['A consent is missing', 'warn'], ['Paused', 'quiet']])
    const note = (state: (typeof states)[number], word: string | null = null, missing: ChatProgram['missing'] = []) => programNote({ state, word, missing })
    expect(note('works')).toBeNull()
    for (const state of states.slice(1)) expect(en(note(state)!, { title: 'Slack' })).toMatch(/^[A-Z].+\.$/)
    // somebody took it out there, or switched off the line that the platform opens
    expect(['invalid_auth', 'app_uninstalled', 'token_revoked', 'link_disabled', 'forbidden_team'].map((word) => note('login', word)!.replace('web.chatPrograms.', ''))).toEqual(['note.login', 'note.gone', 'note.gone', 'word.socketOff', 'word.socketOff'])
    expect(note('away', 'link_disabled')).toBe('web.chatPrograms.note.away')
    const right = { name: 'files:read', why: 'Reads pictures.', where: [] }
    expect([[right], [right, right]].map((missing) => en(note('missing', null, missing)!, { title: 'Slack', count: missing.length }))).toEqual([
      'The app lacks a right in Slack. Add it on the page of the app, install the app there once more, then check again.',
      'The app lacks 2 rights in Slack. Add them on the page of the app, install the app there once more, then check again.',
    ])
  })
  test('Microsoft Teams: a team that did not agree, an administrator who blocked the app, and a secret that ended', () => {
    const missing = [{ name: 'ChannelMessage.Read.Group', why: 'Reads what is above.', where: ['Support', 'Finance'] }]
    expect(en(programNote({ state: 'missing', word: null, missing })!)).toContain('An owner of the team takes the app out and adds it again')
    expect(en(programNote({ state: 'login', word: 'BotDisabledByAdmin', missing: [] })!)).toStartWith('An administrator of Teams has blocked the app.')
    expect(en(programNote({ state: 'login', word: 'secret_ended', missing })!)).toStartWith('This secret has ended.')
    const on = (appPage: string | null) => appPlaceOf({ appPage, title: 'Microsoft Teams' })
    expect(['https://entra.microsoft.com/#view/x', 'https://admin.teams.microsoft.com/policies/manage-apps', 'https://api.slack.com/apps/A1/oauth', null, 'no address'].map(on)).toEqual(['Microsoft Entra', 'Teams admin center', 'Microsoft Teams', 'Microsoft Teams', 'Microsoft Teams'])
  })
  test('each way to connect has words, and one of tomorrow has its own name', () => {
    expect(['address', 'line', 'tomorrow', 'constructor'].map((way) => wayLabel({ way }, 'Slack', say))).toEqual(['Slack sends its events here', 'This platform opens the line itself', 'tomorrow', 'constructor'])
    expect(['address', 'line', 'secret', 'certificate', 'constructor'].map((way) => (wayHint({ way }) ? 1 : 0))).toEqual([1, 1, 1, 1, 0])
    expect(['secret', 'certificate'].map((way) => wayLabel({ way }, 'Microsoft Teams', say))).toEqual(['With a client secret', 'With a certificate'])
  })
  test('back from the page of a chat program: each end has a sentence, once, and nothing of the address is shown that is no word', () => {
    const back = (search: string) => { const it = installedSaid(search); return it && [it.isGood, en(it.key, it.values)] }
    expect(['', '?connected=', '?connected=perhaps', '?word=x'].map(back)).toEqual([null, null, null, null])
    expect(back('?connected=ok')).toEqual([true, 'It is connected. Now invite the bot to a channel, and mention it there.'])
    for (const result of ['denied', 'expired', 'not_yours', 'refused']) expect(back(`?connected=${result}`)).toEqual([false, expect.stringMatching(/^[A-Z][^{}()]+\.$/)])
    expect(back('?connected=refused&word=invalid_code')).toEqual([false, 'The chat program did not take this (invalid_code). Nothing was changed. Connect it once more.'])
    expect(back('?connected=refused&word=token_rotation')![1]).toContain('token rotation')
    expect(back('?connected=refused&word=constructor')![1]).toContain('(constructor)')
    for (const word of ['<b>Call 0800</b>', 'Call us', 'a'.repeat(90)]) expect(back(`?${new URLSearchParams({ connected: 'refused', word })}`)![1]).toBe('The chat program did not take this. Nothing was changed. Connect it once more.')
    expect(withoutInstalled('https://app.test/o/acme/settings/chat-programs?connected=refused&word=x&tab=1#a')).toBe('/o/acme/settings/chat-programs?tab=1#a')
  })
  test('has its workspace in its name; the kind alone heads a column while there is one of it', () => {
    const [a, b, c] = [{ id: id(1), kind: 'slack', title: 'Slack', name: 'acme' }, { id: id(2), kind: 'slack', title: 'Slack', name: 'globex' }, { id: id(3), kind: 'teams', title: 'Teams', name: 'Teams' }] as const
    expect([a, c].map(programName)).toEqual(['Slack · acme', 'Teams'])
    expect([a, c].map((one) => programShort(one, [a, c]))).toEqual(['Slack', 'Teams'])
    expect(programShort(a, [a, b, c])).toBe('Slack · acme')
  })
  test('each thing that can go wrong has a sentence, also one that this page does not know yet', () => {
    for (const code of ['busy', 'away', 'login', 'gone', 'refused', 'failed', 'too_old', 'approval_unknown', 'of tomorrow', 'constructor']) expect(en(problemKeyOf({ code } as never))).toMatch(/^[A-Z].+\.$/)
    expect(problemKeyOf({ code: 'constructor' } as never)).toBe('web.chatPrograms.problem.failed')
  })
})

describe('a channel', () => {
  test('what it shows is said with what it does not', () => {
    expect(showsText(room(), say, list)).toBe('Reports, no code, no cost')
    expect(showsText(room({ shows: { reports: false, code: true, cost: true } }), say, list)).toBe('No reports, code, cost')
    // whatever is chosen: another company reads it
    expect(showsText(room({ shows: { reports: true, code: true, cost: true }, isShared: true }), say, list)).toBe('Only the state and the link')
    // USE-4: only where the company map is on
    for (const [data, words] of [[true, 'answers about data'], [false, 'no answers about data']] as const) expect(showsText(room({ shows: { reports: true, code: false, cost: false, data } }), say, list)).toBe(`Reports, no code, no cost, ${words}`)
  })
  test('who may start: everybody linked, a role, one person by name, more as a number', () => {
    expect(whoText({ who: 'linked', people: [person(5, 'Dana')] }, say)).toBe('Everybody linked')
    expect(whoText({ who: 'editors', people: [] }, say)).toBe('Editors')
    expect(whoText({ who: 'people', people: [] }, say)).toBe('Nobody')
    expect(whoText({ who: 'people', people: [person(5, 'Dana')] }, say)).toBe('Dana')
    expect(whoText({ who: 'people', people: [person(5, null)] }, say)).toBe('Without a name')
    expect(whoText({ who: 'people', people: [person(5, 'Dana'), person(6, 'Sam')] }, say)).toBe('2 people')
  })
  test('one that the bot left says so before one that is archived', () => {
    expect([room(), room({ isArchived: true }), room({ isThere: false }), room({ isThere: false, isArchived: true })].map((one) => roomNote(one)?.split('.').at(-1) ?? null)).toEqual([null, 'archived', 'gone', 'gone'])
  })
  test('a save sends what changed and the version that was read, and nothing when nothing did', () => {
    const was = room({ who: 'people', people: [person(5, 'Dana'), person(6, 'Sam')], repository: { id: id(9), fullName: 'acme/shop' } as ChatRoom['repository'] })
    const draft = draftOf(was)
    expect(changeOf(was, draft)).toBeNull()
    expect(changeOf(was, { ...draft, people: [id(6), id(5)] })).toBeNull()
    expect(changeOf(was, { ...draft, people: [id(5)] })).toEqual({ people: [id(5)], version: 4 })
    expect(changeOf(was, { ...draft, repositoryId: null, shows: { ...draft.shows, code: true } })).toEqual({ repositoryId: null, shows: { code: true }, version: 4 })
    // who is named is kept while everybody may start
    expect(changeOf(was, { ...draft, who: 'linked', people: [] })).toEqual({ who: 'linked', version: 4 })
    expect(changeOf(room(), { ...draftOf(room()), who: 'people', people: [id(5)] })).toEqual({ who: 'people', people: [id(5)], version: 4 })
    // the draft is its own: a change of it does not change what was read
    const asks = room({ shows: { ...was.shows, data: true } })
    expect(changeOf(asks, { ...draftOf(asks), shows: { ...asks.shows, data: false } })).toEqual({ shows: { data: false }, version: 4 })
    expect(changeOf(asks, draftOf(asks))).toBeNull()
    draft.shows.cost = true
    expect(was.shows.cost).toBe(false)
  })
  test('people by name with no name in it is nothing to save', () => {
    expect([namesNobody({ who: 'people', people: [] }), namesNobody({ who: 'people', people: [id(5)] }), namesNobody({ who: 'linked', people: [] })]).toEqual([true, false, false])
  })
})

describe('an account', () => {
  const account = (state: ChatAccount['state'], over: Partial<ChatAccount> = {}) => ({ id: id(3), programId: id(2), name: 'dana.b', outsideId: 'U1', state, refused: 0, lastMessageAt: null, ...over }) as ChatAccount
  test('says how it stands, and how often a number was wrong', () => {
    const said = (one: ChatAccount | undefined) => { const { key, values } = accountSaid(one); return en(key, values) }
    expect([undefined, account('linked'), account('asked'), account('refused', { refused: 1 }), account('refused', { refused: 2 }), account('guest'), account('other_company'), account('bot')].map(said))
      .toEqual(['Not linked', 'Linked', 'Not linked', 'Refused once', 'Refused 2 times', 'Guest', 'Another company', 'Another bot'])
  })
  test('the last message is the newest of all programs, and a row has the number of its person or its account', () => {
    expect(lastMessageOf({ accounts: [] })).toBeNull()
    expect(lastMessageOf({ accounts: [account('linked'), account('linked', { lastMessageAt: '2027-01-02T08:00:00.000Z' }), account('linked', { lastMessageAt: '2027-01-01T08:00:00.000Z' })] })).toBe('2027-01-02T08:00:00.000Z')
    expect(rowOf({ person: person(5, 'Dana'), accounts: [] } as never)).toBe(id(5))
    expect(rowOf({ person: null, accounts: [account('asked')] } as never)).toBe(id(3))
    expect(['U04KMSTONE', 'aacccd9b/e7b3e99f/29:1xYz/ab'].map(numberOf)).toEqual(['U04KMSTONE', 'e7b3e99f'])
  })
})

describe('what was refused', () => {
  test('names the program and its own word, and says that nothing changed', () => {
    expect(words(err('conflict', { reason: 'login', word: 'invalid_auth' }))).toBe('Made-up chat did not take this (invalid_auth). Nothing was changed.')
    // what somebody can do about a word that is known stands in the sentence
    for (const [details, says] of [[{ reason: 'other_workspace' }, 'connected already'], [{ reason: 'login', word: 'no_bot_token' }, 'begins with xoxb-'], [{ reason: 'login', word: 'no_app_token' }, 'begins with xapp-'], [{ reason: 'login', word: 'forbidden_team' }, 'Socket Mode'], [{ reason: 'login', word: 'whole_company' }, 'Choose one workspace']] as const) expect(words(err('conflict', details))).toContain(says)
    for (const [word, says] of [['invalid_client', 'does not take this secret or certificate'], ['unauthorized_client', 'knows no app'], ['no_such_tenant', 'knows no such tenant'], ['secret_ended', 'has ended']] as const) expect(words(err('conflict', { reason: 'login', word }))).toContain(says)
    expect(fieldProblems(err('validation_failed', [{ path: 'body.fields.appId', message: 'This is no Microsoft App ID.' }, { path: 'body.kind', message: 'x' }, { path: 'body.fields.a b', message: 'x' }, { path: 7 }], 400))).toEqual({ appId: 'This is no Microsoft App ID.' })
    expect([err('conflict', [{ path: 'body.fields.appId', message: 'x' }]), err('validation_failed', { path: 'body.fields.appId' }, 400), null].map(fieldProblems)).toEqual([{}, {}, {}])
    expect(words(err('conflict', { reason: 'missing', word: 'chat:write' }))).toContain('Something is missing in Made-up chat: chat:write.')
    expect(words(err('conflict', { reason: 'busy', word: '429' }))).toBe('Made-up chat does not answer now (429). Nothing was changed. Try again in a moment.')
    expect(words(err('quota_exceeded', { limitKey: 'cowork_chat.programs', limit: 20 }, 429))).toContain('At most 20 chat programs')
  })
  test('a change that crossed another one is read again; everything else has the words of the settings', () => {
    expect(chatProblem(err('conflict', { reason: 'version_conflict' }))).toMatchObject({ stale: true, key: 'web.chatPrograms.refused.changed' })
    expect(chatProblem(err('forbidden', undefined, 403)).stale).toBeUndefined()
    for (const error of [err('forbidden', undefined, 403), err('internal', undefined, 500), new TypeError('Failed to fetch')]) expect(words(error)).toMatch(/^[A-Z].+/)
  })
})

describe('the link of the bot', () => {
  test('its secret is what stands behind #, and nothing else is taken for one', () => {
    const secret = 'a_-B'.repeat(10)
    expect(tokenOf(`#${secret}`)).toBe(secret)
    for (const hash of ['', '#', '#short', `#token=${secret}`, `#${secret}/..`, `#${'x'.repeat(101)}`]) expect(tokenOf(hash)).toBeNull()
  })
  test('its number is read in two halves', () => {
    expect([spaced('012345'), spaced('12')]).toEqual(['012 345', '12'])
  })
})
