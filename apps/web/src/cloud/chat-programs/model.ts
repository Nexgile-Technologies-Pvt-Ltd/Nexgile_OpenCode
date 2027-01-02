/**
 * The words and rules of the page Chat programs (DOR-4, docs/cloud/chat-programs.md), without React: how a program stands, what holds in a channel, whose account
 * is whose, and the sentence of a refused change. The server decides every request.
 */
import { CHAT_INSTALL_RESULTS, type ChatAccount, type ChatInstallResult, type ChatPerson, type ChatProblem, type ChatProgram, type ChatRoom, type UpdateChatRoomBody } from '@nexgile/platform-client'
import { settingsProblem, type SettingsProblem } from '../../settings/settings-errors'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'

export const CHAT_PROGRAMS_FLAG = 'cloud.chat_programs'

type Translate = (key: string, values?: Record<string, string | number>) => string
export type Tone = 'good' | 'bad' | 'warn' | 'quiet'
export interface Said {
  key: string
  tone: Tone
  values?: Record<string, string | number>
}

// ── programs ──────────────────────────────────────────────────────────

const STATES: Readonly<Record<ChatProgram['state'], { said: Said; note: string | null }>> = {
  works: { said: { key: 'web.chatPrograms.state.works', tone: 'good' }, note: null },
  login: { said: { key: 'web.chatPrograms.state.login', tone: 'bad' }, note: 'web.chatPrograms.note.login' },
  away: { said: { key: 'web.chatPrograms.state.away', tone: 'bad' }, note: 'web.chatPrograms.note.away' },
  missing: { said: { key: 'web.chatPrograms.state.missing', tone: 'warn' }, note: 'web.chatPrograms.note.missing' },
  paused: { said: { key: 'web.chatPrograms.state.paused', tone: 'quiet' }, note: 'web.chatPrograms.note.paused' },
}
export const programState = ({ state }: Pick<ChatProgram, 'state'>): Said => STATES[state].said
/** What is wrong, and what to do. Null: nothing. */
export function programNote({ state, word, missing }: Pick<ChatProgram, 'state' | 'word' | 'missing'>): string | null {
  if (state === 'login' && word !== null && Object.hasOwn(LOGIN_NOTES, word)) return LOGIN_NOTES[word]!
  if (state !== 'missing' || missing.length === 0) return STATES[state].note
  // a consent for one team is given in that team, and not on the page of the app
  return missing.some(({ where }) => where.length > 0) ? 'web.chatPrograms.note.consents' : 'web.chatPrograms.note.rights'
}
/** Why a login is not taken, where its word says more than that. */
const LOGIN_NOTES: Readonly<Record<string, string>> = {
  // somebody took the app out there, or took its login back
  app_uninstalled: 'web.chatPrograms.note.gone', token_revoked: 'web.chatPrograms.note.gone', tokens_revoked: 'web.chatPrograms.note.gone', account_inactive: 'web.chatPrograms.note.gone',
  // a line that the platform opens itself is not allowed any more in the settings of the app
  link_disabled: 'web.chatPrograms.word.socketOff', forbidden_team: 'web.chatPrograms.word.socketOff',
  BotDisabledByAdmin: 'web.chatPrograms.word.blockedByAdmin', secret_ended: 'web.chatPrograms.word.secretEnded',
}

/** "Slack · acme"; the same name twice is said once. */
export const programName = ({ title, name }: Pick<ChatProgram, 'title' | 'name'>): string => (name && name !== title ? `${title} · ${name}` : title)
/** What the page is called on which somebody changes the app: the one of Teams has one for its login and one for who may use it. */
const PLACES: Readonly<Record<string, string>> = { 'entra.microsoft.com': 'Microsoft Entra', 'admin.teams.microsoft.com': 'Teams admin center' }
export const appPlaceOf = ({ appPage, title }: Pick<ChatProgram, 'appPage' | 'title'>): string => PLACES[appPage !== null && URL.canParse(appPage) ? new URL(appPage).host : ''] ?? title
/** A short name for the head of a column: the kind alone, as long as there is one program of it. */
export const programShort = (program: Pick<ChatProgram, 'id' | 'kind' | 'title' | 'name'>, all: ReadonlyArray<Pick<ChatProgram, 'id' | 'kind'>>): string =>
  all.some((one) => one.kind === program.kind && one.id !== program.id) ? programName(program) : program.title

const PROBLEMS: Readonly<Record<string, string>> = {
  busy: 'web.chatPrograms.problem.busy', away: 'web.chatPrograms.problem.away', login: 'web.chatPrograms.problem.login', gone: 'web.chatPrograms.problem.gone', refused: 'web.chatPrograms.problem.refused',
  failed: 'web.chatPrograms.problem.failed', too_old: 'web.chatPrograms.problem.tooOld', approval_unknown: 'web.chatPrograms.problem.approvalUnknown',
}
export const problemKeyOf = ({ code }: Pick<ChatProblem, 'code'>): string => (Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code]! : 'web.chatPrograms.problem.failed')

// ── channels ──────────────────────────────────────────────────────────

/** "Reports, no code, no cost": what is not shown is said too, because that is what somebody looks for. */
export const showsText = ({ shows: { reports, code, cost, data }, isShared }: Pick<ChatRoom, 'shows' | 'isShared'>, t: Translate, list: (items: string[]) => string): string =>
  isShared ? t('web.chatPrograms.shows.onlyState') : list([
    t(reports ? 'web.chatPrograms.shows.reports' : 'web.chatPrograms.shows.noReports'),
    t(code ? 'web.chatPrograms.shows.withCode' : 'web.chatPrograms.shows.noCode'),
    t(cost ? 'web.chatPrograms.shows.withCost' : 'web.chatPrograms.shows.noCost'),
    ...(data === undefined ? [] : [t(data ? 'web.chatPrograms.shows.withData' : 'web.chatPrograms.shows.noData')]),
  ])

export function whoText({ who, people }: Pick<ChatRoom, 'who' | 'people'>, t: Translate): string {
  if (who === 'linked') return t('web.chatPrograms.who.linked')
  if (who === 'editors') return t('web.chatPrograms.who.editors')
  const [only] = people
  if (!only) return t('web.chatPrograms.who.nobody')
  return people.length === 1 ? nameOf(only, t) : t('web.chatPrograms.who.people', { count: people.length })
}
export const nameOf = (person: { displayName: string | null }, t: Translate): string => person.displayName || t('web.chatPrograms.person.noName')

/** Why nothing starts in a channel. */
export const roomNote = ({ isThere, isArchived }: Pick<ChatRoom, 'isThere' | 'isArchived'>): string | null => (!isThere ? 'web.chatPrograms.room.gone' : isArchived ? 'web.chatPrograms.room.archived' : null)

export interface RoomDraft {
  repositoryId: string | null
  who: ChatRoom['who']
  people: string[]
  shows: ChatRoom['shows']
}
export const draftOf = (room: ChatRoom): RoomDraft => ({ repositoryId: room.repository?.id ?? null, who: room.who, people: room.people.map((p) => p.userId), shows: { ...room.shows } })

/** What the save asks for; null: nothing is another one. */
export function changeOf(room: ChatRoom, draft: RoomDraft): UpdateChatRoomBody | null {
  const was = draftOf(room)
  const same = (a: readonly string[], b: readonly string[]) => [...a].sort().join(' ') === [...b].sort().join(' ')
  const shows = Object.fromEntries((['reports', 'code', 'cost', 'data'] as const).filter((one) => was.shows[one] !== draft.shows[one]).map((one) => [one, draft.shows[one]]))
  const body = {
    ...(was.repositoryId !== draft.repositoryId && { repositoryId: draft.repositoryId }),
    ...(was.who !== draft.who && { who: draft.who }),
    // who is named stays with the channel, also while everybody may start
    ...(draft.who === 'people' && !same(was.people, draft.people) && { people: draft.people }),
    ...(Object.keys(shows).length > 0 && { shows }),
  }
  return Object.keys(body).length > 0 ? { ...body, version: room.version } : null
}
export const namesNobody = ({ who, people }: Pick<RoomDraft, 'who' | 'people'>): boolean => who === 'people' && people.length === 0

// ── people ──────────────────────────────────────────────────────────

const ACCOUNTS: Readonly<Record<ChatAccount['state'], Said>> = {
  linked: { key: 'web.chatPrograms.account.linked', tone: 'good' },
  asked: { key: 'web.chatPrograms.account.asked', tone: 'quiet' },
  refused: { key: 'web.chatPrograms.account.refused', tone: 'bad' },
  guest: { key: 'web.chatPrograms.account.guest', tone: 'quiet' },
  other_company: { key: 'web.chatPrograms.account.otherCompany', tone: 'quiet' },
  bot: { key: 'web.chatPrograms.account.bot', tone: 'quiet' },
}
/** How somebody's account in one program stands; `account` undefined: they have none there. */
export const accountSaid = (account: Pick<ChatAccount, 'state' | 'refused'> | undefined): Said =>
  account === undefined ? { key: 'web.chatPrograms.account.none', tone: 'quiet' } : account.state === 'refused' ? { ...ACCOUNTS.refused, values: { count: account.refused } } : ACCOUNTS[account.state]

export const rowOf = ({ person, accounts }: ChatPerson): string => person?.userId ?? accounts[0]?.id ?? ''
/** When they wrote to the bot last, in whichever program. */
export const lastMessageOf = ({ accounts }: Pick<ChatPerson, 'accounts'>): string | null => accounts.reduce<string | null>((last, { lastMessageAt }) => (lastMessageAt !== null && (last === null || lastMessageAt > last) ? lastMessageAt : last), null)

/** The number by which somebody finds a person at the chat program. The one of Teams has three parts, and the directory of the company knows the second. */
export const numberOf = (outsideId: string): string => outsideId.split('/')[1] ?? outsideId

// ── what was refused ──────────────────────────────────────────────────────────

export interface ChatProblemSaid extends SettingsProblem {
  /** Somebody else changed it, and it is read again. */
  stale?: true
}
/** What a chat program or the platform says in one word, and what the person does about it. */
const WORDS: Readonly<Record<string, string>> = {
  other_workspace: 'web.chatPrograms.word.otherWorkspace', changed_meanwhile: 'web.chatPrograms.word.changedMeanwhile', whole_company: 'web.chatPrograms.word.wholeCompany', token_rotation: 'web.chatPrograms.word.tokenRotation',
  no_bot_token: 'web.chatPrograms.word.noBotToken', no_app_token: 'web.chatPrograms.word.noAppToken', link_disabled: 'web.chatPrograms.word.socketOff', forbidden_team: 'web.chatPrograms.word.socketOff',
  invalid_client: 'web.chatPrograms.word.badProof', unauthorized_client: 'web.chatPrograms.word.badApp', no_such_tenant: 'web.chatPrograms.word.badTenant', secret_ended: 'web.chatPrograms.word.secretEnded', BotDisabledByAdmin: 'web.chatPrograms.word.blockedByAdmin',
  bad_client_secret: 'web.chatPrograms.word.badSecret', invalid_client_id: 'web.chatPrograms.word.badSecret', too_many: 'web.chatPrograms.refused.tooMany',
}
const wordKey = (word: string): string | null => (Object.hasOwn(WORDS, word) ? WORDS[word]! : null)

export function chatProblem(error: unknown, title = ''): ChatProblemSaid {
  const code = codeOf(error)
  const reason = reasonOf(error) ?? ''
  const word = detailString(error, 'word') ?? ''
  if (code === 'conflict' && reason === 'version_conflict') return { key: 'web.chatPrograms.refused.changed', stale: true }
  const known = code === 'conflict' ? wordKey(word) ?? wordKey(reason) : null
  if (known) return { key: known, values: { title, word } }
  if (code === 'conflict' && word) {
    if (reason === 'missing') return { key: 'web.chatPrograms.refused.missing', values: { title, word } }
    if (reason === 'away' || reason === 'busy') return { key: 'web.chatPrograms.refused.away', values: { title, word } }
    return { key: 'web.chatPrograms.refused.login', values: { title, word } }
  }
  if (code === 'quota_exceeded' && detailString(error, 'limitKey') === 'cowork_chat.programs') return { key: 'web.chatPrograms.refused.tooMany', values: { most: detailNumber(error, 'limit') ?? 20 } }
  return settingsProblem(error)
}

/** What the platform says is wrong with a field, by its name. It knows the words of the chat program, so they come from there. */
export function fieldProblems(error: unknown): Record<string, string> {
  if (codeOf(error) !== 'validation_failed') return {}
  const { details } = error as { details?: unknown }
  return Object.fromEntries((Array.isArray(details) ? (details as Array<{ path?: unknown; message?: unknown }>) : []).flatMap(({ path, message }) => {
    const name = typeof path === 'string' ? /^(?:body\.)?fields\.([\w-]+)$/.exec(path)?.[1] : undefined
    return name !== undefined && typeof message === 'string' ? [[name, message]] : []
  }))
}

// ── ways to connect ──────────────────────────────────────────────────────────

const WAYS: Readonly<Record<string, { label: string; hint: string }>> = {
  address: { label: 'web.chatPrograms.way.address', hint: 'web.chatPrograms.way.addressHint' },
  line: { label: 'web.chatPrograms.way.line', hint: 'web.chatPrograms.way.lineHint' },
  secret: { label: 'web.chatPrograms.way.secret', hint: 'web.chatPrograms.way.secretHint' },
  certificate: { label: 'web.chatPrograms.way.certificate', hint: 'web.chatPrograms.way.certificateHint' },
}
/** A way that this page does not know yet is called as the platform calls it. */
export const wayLabel = ({ way }: { way: string }, title: string, t: Translate): string => (Object.hasOwn(WAYS, way) ? t(WAYS[way]!.label, { title }) : way)
export const wayHint = ({ way }: { way: string }): string | null => (Object.hasOwn(WAYS, way) ? WAYS[way]!.hint : null)

// ── back from the page of a chat program ──────────────────────────────────────────────────────────

const RESULTS: Readonly<Record<ChatInstallResult, string>> = {
  ok: 'web.chatPrograms.installed.ok', denied: 'web.chatPrograms.installed.denied', expired: 'web.chatPrograms.installed.expired', not_yours: 'web.chatPrograms.installed.notYours', refused: 'web.chatPrograms.installed.refused',
}
/** What `?connected=…&word=…` says; null: nobody comes back. A word that nobody knows is shown only when it looks like one of a program. */
export function installedSaid(search: string): { isGood: boolean; key: string; values: Record<string, string | number> } | null {
  const query = new URLSearchParams(search)
  const result = CHAT_INSTALL_RESULTS.find((one) => one === query.get('connected'))
  if (!result) return null
  const word = /^[a-z][a-z0-9_]{0,59}$/.exec(query.get('word') ?? '')?.[0] ?? ''
  const key = result === 'refused' ? wordKey(word) ?? (word ? RESULTS.refused : 'web.chatPrograms.installed.refusedPlain') : RESULTS[result]
  return { isGood: result === 'ok', key, values: { word, most: 20 } }
}
/** The address without it, so that a reload does not say it again. */
export function withoutInstalled(href: string): string {
  const url = new URL(href)
  url.searchParams.delete('connected')
  url.searchParams.delete('word')
  return `${url.pathname}${url.search}${url.hash}`
}

/** What stands behind `#` in the address that the bot sent. */
export const tokenOf = (hash: string): string | null => /^#([\w-]{20,100})$/.exec(hash)?.[1] ?? null
/** A number of six digits, as people read it out. */
export const spaced = (code: string): string => code.replace(/^(\d{3})(\d{3})$/, '$1 $2')
