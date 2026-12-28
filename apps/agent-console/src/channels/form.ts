/** What the page asks for each chat program: the fields of its settings, and the secrets of its bot. Whoever adds a chat program to the Runtime writes its entry here too. */
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import { decimalIn } from '@nexgile/agent-spec/values'
import type { Answer } from '../api/client.ts'
import type { Language, TextKey } from '../i18n/index.ts'

export type Held = Answer<'channels.get'>
export type HeldSecret = Held['secrets'][number]

export interface TextField {
  name: string
  label: TextKey
  hint?: TextKey
  longest: number
  isRequired?: true
  /** What fits, and what is said about anything else. */
  fits?: { form: RegExp; wrong: TextKey }
  /** `#00857a` is chosen from a picture of all colours too. */
  isColour?: true
  /** What holds without an entry. */
  usual?: string
  /** Several, with a comma, a space or a new line between them. */
  isList?: true
}
export interface YesField {
  name: string
  label: TextKey
  hint?: TextKey
  /** Only where people sign in with a service that the chat program knows them by. */
  needsSameSignIn?: true
}
export interface SecretField {
  name: string
  label: TextKey
  hint?: TextKey
  /** Several lines, also out of a file. */
  isLong?: true
  /** Without it the bot does nothing, or less than people await. The others are asked for only when somebody wants to give them. */
  isNeeded?: true
  /** Only while this switch stands so. */
  when?: { yes: string; is: boolean }
}
export interface ProgramForm {
  /** What to do there before anything here. */
  steps: readonly TextKey[]
  /** Its app is made with what is saved here, so its secrets come after that, and the steps stay until they are there. */
  isSavedFirst?: true
  /** The field that says which bot it is. With another one, its secrets are deleted. Without such a field, the secrets say it. */
  bot?: string
  /** People mostly ask there where others read too, so a new one answers there from the beginning. */
  isInChannels?: true
  /** The bot answers in chats with one person alone, and nobody answers an approval or a question there. */
  isForOne?: true
  /** The bot tells the chat program its address itself. */
  tellsAddress?: true
  fields: readonly TextField[]
  /** Behind these words. */
  moreLabel: TextKey
  more: readonly TextField[]
  yes: readonly YesField[]
  secrets: readonly SecretField[]
  /** Why the app needs each of its rights. */
  rights?: Readonly<Record<string, TextKey>>
}

/** The Runtime opens a line to the chat program, which then needs no address. */
export const OVER_SOCKET = 'overSocket'
/** The bot says that something waits, and people answer it in the Console. */
const TELLS = 'tellsWhatWaits'

const COLOUR = { name: 'colour', label: 'channels.teams.colour', longest: 7, isColour: true, fits: { form: /^#[0-9a-f]{6}$/i, wrong: 'channels.teams.colour.wrong' } } as const
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const FORMS: Readonly<Record<string, ProgramForm>> = {
  teams: {
    steps: ['channels.teams.step.bot', 'channels.teams.step.address', 'channels.teams.step.secret', 'channels.teams.step.here', 'channels.teams.step.app'],
    bot: 'appId',
    fields: [
      { name: 'appId', label: 'channels.teams.appId', longest: 36, isRequired: true, fits: { form: GUID, wrong: 'channels.teams.appId.wrong' } },
      { name: 'tenant', label: 'channels.teams.tenant', hint: 'channels.teams.tenant.hint', longest: 253, isRequired: true, fits: { form: /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*)$/i, wrong: 'channels.teams.tenant.wrong' } },
      { name: 'name', label: 'channels.bot.name', hint: 'channels.bot.name.hint', longest: 30, isRequired: true },
    ],
    moreLabel: 'channels.more',
    more: [
      { name: 'company', label: 'channels.teams.company', hint: 'channels.teams.company.hint', longest: 32 },
      { ...COLOUR, hint: 'channels.teams.colour.hint' },
    ],
    yes: [{ name: 'knowsPeople', label: 'channels.knowsPeople', hint: 'channels.teams.knowsPeople.hint', needsSameSignIn: true }],
    secrets: [
      { name: 'secret', label: 'channels.secret', hint: 'channels.teams.secret.hint', isNeeded: true },
      { name: 'certificate', label: 'channels.certificate', hint: 'channels.teams.certificate.hint', isLong: true },
    ],
  },
  slack: {
    steps: ['channels.slack.step.here', 'channels.slack.step.app', 'channels.slack.step.install', 'channels.slack.step.secrets'],
    isSavedFirst: true,
    isInChannels: true,
    fields: [{ name: 'name', label: 'channels.bot.name', hint: 'channels.slack.name.hint', longest: 35, isRequired: true }],
    moreLabel: 'channels.slack.more',
    more: [
      { name: 'command', label: 'channels.slack.command', hint: 'channels.slack.command.hint', usual: '/agents', longest: 32, fits: { form: /^\/[\w-]{1,31}$/, wrong: 'channels.slack.command.wrong' } },
      { name: 'shared', label: 'channels.slack.shared', hint: 'channels.slack.shared.hint', longest: 2_500, isList: true, fits: { form: /^[CG][A-Z0-9]{8,20}(?:[\s,;]+[CG][A-Z0-9]{8,20})*$/, wrong: 'channels.slack.shared.wrong' } },
      { ...COLOUR, hint: 'channels.slack.colour.hint' },
    ],
    yes: [{ name: OVER_SOCKET, label: 'channels.slack.overSocket', hint: 'channels.slack.overSocket.hint' }],
    secrets: [
      { name: 'botToken', label: 'channels.slack.botToken', hint: 'channels.slack.botToken.hint', isNeeded: true },
      { name: 'signingSecret', label: 'channels.slack.signingSecret', hint: 'channels.slack.signingSecret.hint', isNeeded: true, when: { yes: OVER_SOCKET, is: false } },
      { name: 'appToken', label: 'channels.slack.appToken', hint: 'channels.slack.appToken.hint', isNeeded: true, when: { yes: OVER_SOCKET, is: true } },
    ],
    rights: {
      'app_mentions:read': 'channels.slack.right.mentions', 'channels:history': 'channels.slack.right.threads', 'chat:write': 'channels.slack.right.write', commands: 'channels.slack.right.commands', 'files:read': 'channels.slack.right.filesRead',
      'files:write': 'channels.slack.right.filesWrite', 'groups:history': 'channels.slack.right.privateThreads', 'im:history': 'channels.slack.right.chats', 'im:write': 'channels.slack.right.openChats', 'users:read': 'channels.slack.right.people',
    },
  },
  telegram: {
    steps: ['channels.telegram.step.bot', 'channels.telegram.step.groups', 'channels.telegram.step.here'],
    isForOne: true,
    tellsAddress: true,
    fields: [],
    moreLabel: 'channels.more',
    more: [],
    yes: [{ name: TELLS, label: 'channels.telegram.tells', hint: 'channels.telegram.tells.hint' }],
    secrets: [{ name: 'botToken', label: 'channels.telegram.botToken', hint: 'channels.telegram.botToken.hint', isNeeded: true }],
  },
}
export const formOf = (channel: string): ProgramForm | null => (Object.hasOwn(FORMS, channel) ? FORMS[channel]! : null)

/** Which approvals people may answer there. `most` and `currency` count only with `upTo`, which stands last because its fields come below it. */
export const APPROVALS = ['none', 'all', 'upTo'] as const
export interface ApprovalsThere {
  may: (typeof APPROVALS)[number]
  most: string
  currency: string
}
/** What a person has before them. Texts stand there as they were typed. */
export interface Draft {
  texts: Readonly<Record<string, string>>
  yes: Readonly<Record<string, boolean>>
  agents: readonly string[]
  approvals: ApprovalsThere
}
/** In channels that many people read, and not only in chats. */
export const IN_CHANNELS = 'inChannels'
/** Approvals of what cannot be undone. */
export const ALSO_FOR_GOOD = 'alsoForGood'
export const QUESTIONS = 'questions'
export const MOST_AGENTS = 50

const textsOf = ({ fields, more }: ProgramForm): readonly TextField[] => [...fields, ...more]

const wordsIn = (list: unknown): string[] => (Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : [])

/** With three digits behind the sign, an amount could be read in two ways, so there are four. */
function approvalsOf(language: Language, saved: unknown): ApprovalsThere {
  const { value, currency } = (saved as { upTo?: { value?: unknown; currency?: unknown } } | undefined)?.upTo ?? {}
  if (typeof value === 'string' && typeof currency === 'string') return { may: 'upTo', most: decimalIn(language, /\.\d{3}$/.test(value) ? `${value}0` : value), currency }
  return { may: saved === 'all' ? 'all' : 'none', most: '', currency: 'EUR' }
}

export function draftOf(language: Language, form: ProgramForm, settings: Held['settings']): Draft {
  const { agents, approvals, ...own } = settings ?? { [IN_CHANNELS]: form.isInChannels }
  return {
    texts: Object.fromEntries(textsOf(form).map(({ name, isList }) => [name, isList ? wordsIn(own[name]).join(', ') : typeof own[name] === 'string' ? own[name] : ''])),
    yes: Object.fromEntries([IN_CHANNELS, ALSO_FOR_GOOD, QUESTIONS, ...form.yes.map(({ name }) => name)].map((name) => [name, own[name] === true])),
    agents: wordsIn(agents),
    approvals: approvalsOf(language, approvals),
  }
}

/** As the settings file writes them: without what goes without saying. */
export const settingsOf = (form: ProgramForm, { texts, yes, agents, approvals: { may, most, currency } }: Draft): Record<string, unknown> => ({
  ...Object.fromEntries(textsOf(form).map(({ name, isList }) => [name, texts[name]!.trim(), isList] as const).filter(([, text]) => text !== '').map(([name, text, isList]) => [name, isList ? [...new Set(text.split(/[\s,;]+/))] : text])),
  ...Object.fromEntries(Object.entries(yes).filter(([name, isOn]) => isOn && (name !== ALSO_FOR_GOOD || may !== 'none'))),
  ...(may === 'none' ? {} : { approvals: may === 'all' ? may : { upTo: { value: amountOf(most), currency: currency.trim().toUpperCase() } } }),
  agents,
})
const amountOf = (typed: string): string => decimalOf(typed.replace(/\s/g, ''))
/** Two drafts that the Runtime would read alike are the same. */
export const isSame = (form: ProgramForm, a: Draft, b: Draft): boolean => written(settingsOf(form, a)) === written(settingsOf(form, b))
/** The secrets that the bot needs as the switches stand, and those that are kept all the same. */
export const secretsOf = ({ secrets }: ProgramForm, { yes }: Pick<Draft, 'yes'>, isKept: (name: string) => boolean): readonly SecretField[] => secrets.filter(({ name, when }) => !when || yes[when.yes] === when.is || isKept(name))
const written = (settings: Record<string, unknown>): string => JSON.stringify(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)))

/** What the page sees by itself, by the name of the field. The Runtime looks at everything once more. */
export function problemsOf(form: ProgramForm, { texts, yes, agents, approvals: { may, most, currency } }: Draft): Map<string, TextKey> {
  const problems = new Map<string, TextKey>()
  for (const { name, isRequired, fits } of textsOf(form)) {
    const text = texts[name]!.trim()
    if (text === '') {
      if (isRequired) problems.set(name, 'connect.problem.missing')
    } else if (fits && !fits.form.test(text)) problems.set(name, fits.wrong)
  }
  // a bot that only asks people has none
  if (agents.length === 0 && may === 'none' && !yes[QUESTIONS] && !yes[TELLS]) problems.set('agents', form.isForOne ? 'channels.telegram.agents.missing' : 'channels.agents.missing')
  else if (agents.length > MOST_AGENTS) problems.set('agents', 'channels.agents.tooMany')
  if (may === 'upTo') {
    if (most.trim() === '') problems.set('most', 'connect.problem.missing')
    else if (isUnclear(most.replace(/\s/g, ''))) problems.set('most', 'inbox.field.unclear')
    else if (!/^(?=.*[1-9])(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/.test(amountOf(most))) problems.set('most', 'channels.answers.most.wrong')
    if (!/^[a-z]{3}$/i.test(currency.trim())) problems.set('currency', 'channels.answers.currency.wrong')
  }
  return problems
}
