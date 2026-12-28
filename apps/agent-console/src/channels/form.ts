/** What the page asks for each chat program: the fields of its settings, and the secrets of its bot. Whoever adds a chat program to the Runtime writes its entry here too. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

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
}
export interface ProgramForm {
  /** What to do there before anything here. */
  steps: readonly TextKey[]
  /** The field that says which bot it is. With another one, its secrets are deleted. */
  bot: string
  fields: readonly TextField[]
  /** Behind "More". */
  more: readonly TextField[]
  yes: readonly YesField[]
  secrets: readonly SecretField[]
}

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
    more: [
      { name: 'company', label: 'channels.teams.company', hint: 'channels.teams.company.hint', longest: 32 },
      { name: 'colour', label: 'channels.teams.colour', hint: 'channels.teams.colour.hint', longest: 7, isColour: true, fits: { form: /^#[0-9a-f]{6}$/i, wrong: 'channels.teams.colour.wrong' } },
    ],
    yes: [{ name: 'knowsPeople', label: 'channels.knowsPeople', hint: 'channels.teams.knowsPeople.hint', needsSameSignIn: true }],
    secrets: [
      { name: 'secret', label: 'channels.secret', hint: 'channels.teams.secret.hint', isNeeded: true },
      { name: 'certificate', label: 'channels.certificate', hint: 'channels.teams.certificate.hint', isLong: true },
    ],
  },
}
export const formOf = (channel: string): ProgramForm | null => (Object.hasOwn(FORMS, channel) ? FORMS[channel]! : null)

/** What a person has before them. Texts stand there as they were typed. */
export interface Draft {
  texts: Readonly<Record<string, string>>
  yes: Readonly<Record<string, boolean>>
  agents: readonly string[]
}
/** In channels that many people read, and not only in chats. */
export const IN_CHANNELS = 'inChannels'
export const MOST_AGENTS = 50

const textsOf = ({ fields, more }: ProgramForm): readonly TextField[] => [...fields, ...more]

export function draftOf(form: ProgramForm, settings: Held['settings']): Draft {
  const { agents, ...own } = settings ?? {}
  return {
    texts: Object.fromEntries(textsOf(form).map(({ name }) => [name, typeof own[name] === 'string' ? own[name] : ''])),
    yes: Object.fromEntries([IN_CHANNELS, ...form.yes.map(({ name }) => name)].map((name) => [name, own[name] === true])),
    agents: Array.isArray(agents) ? agents.filter((one): one is string => typeof one === 'string') : [],
  }
}

/** As the settings file writes them: without what goes without saying. */
export const settingsOf = ({ texts, yes, agents }: Draft): Record<string, unknown> => ({
  ...Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, text.trim()]).filter(([, text]) => text !== '')),
  ...Object.fromEntries(Object.entries(yes).filter(([, isOn]) => isOn)),
  agents,
})
/** Two drafts that the Runtime would read alike are the same. */
export const isSame = (a: Draft, b: Draft): boolean => written(settingsOf(a)) === written(settingsOf(b))
const written = (settings: Record<string, unknown>): string => JSON.stringify(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)))

/** What the page sees by itself, by the name of the field. The Runtime looks at everything once more. */
export function problemsOf(form: ProgramForm, { texts, agents }: Draft): Map<string, TextKey> {
  const problems = new Map<string, TextKey>()
  for (const { name, isRequired, fits } of textsOf(form)) {
    const text = texts[name]!.trim()
    if (text === '') {
      if (isRequired) problems.set(name, 'connect.problem.missing')
    } else if (fits && !fits.form.test(text)) problems.set(name, fits.wrong)
  }
  if (agents.length === 0) problems.set('agents', 'channels.agents.missing')
  else if (agents.length > MOST_AGENTS) problems.set('agents', 'channels.agents.tooMany')
  return problems
}
