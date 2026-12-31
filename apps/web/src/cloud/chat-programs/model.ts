/**
 * The words and rules of the page Chat programs (DOR-4, docs/cloud/chat-programs.md), without React: how a program stands, what holds in a channel, whose account
 * is whose, and the sentence of a refused change. The server decides every request.
 */
import type { ChatAccount, ChatPerson, ChatProblem, ChatProgram, ChatRoom, UpdateChatRoomBody } from '@nexgile/platform-client'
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
export const programNote = ({ state }: Pick<ChatProgram, 'state'>): string | null => STATES[state].note

/** "Slack · acme"; the same name twice is said once. */
export const programName = ({ title, name }: Pick<ChatProgram, 'title' | 'name'>): string => (name && name !== title ? `${title} · ${name}` : title)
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
export const showsText = ({ reports, code, cost }: ChatRoom['shows'], t: Translate, list: (items: string[]) => string): string =>
  list([
    t(reports ? 'web.chatPrograms.shows.reports' : 'web.chatPrograms.shows.noReports'),
    t(code ? 'web.chatPrograms.shows.withCode' : 'web.chatPrograms.shows.noCode'),
    t(cost ? 'web.chatPrograms.shows.withCost' : 'web.chatPrograms.shows.noCost'),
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
  const shows = Object.fromEntries((['reports', 'code', 'cost'] as const).filter((one) => was.shows[one] !== draft.shows[one]).map((one) => [one, draft.shows[one]]))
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

// ── what was refused ──────────────────────────────────────────────────────────

export interface ChatProblemSaid extends SettingsProblem {
  /** Somebody else changed it, and it is read again. */
  stale?: true
}
export function chatProblem(error: unknown, title = ''): ChatProblemSaid {
  const code = codeOf(error)
  const reason = reasonOf(error) ?? ''
  const word = detailString(error, 'word') ?? ''
  if (code === 'conflict' && reason === 'version_conflict') return { key: 'web.chatPrograms.refused.changed', stale: true }
  if (code === 'conflict' && word) {
    if (reason === 'missing') return { key: 'web.chatPrograms.refused.missing', values: { title, word } }
    if (reason === 'away' || reason === 'busy') return { key: 'web.chatPrograms.refused.away', values: { title, word } }
    return { key: 'web.chatPrograms.refused.login', values: { title, word } }
  }
  if (code === 'quota_exceeded' && detailString(error, 'limitKey') === 'cowork_chat.programs') return { key: 'web.chatPrograms.refused.tooMany', values: { most: detailNumber(error, 'limit') ?? 20 } }
  return settingsProblem(error)
}

/** What stands behind `#` in the address that the bot sent. */
export const tokenOf = (hash: string): string | null => /^#([\w-]{20,100})$/.exec(hash)?.[1] ?? null
/** A number of six digits, as people read it out. */
export const spaced = (code: string): string => code.replace(/^(\d{3})(\d{3})$/, '$1 $2')
