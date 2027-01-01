/**
 * The chat programs in which the agents of an area answer (CHN-2 to CHN-4): what the settings say of each, which secrets its bot has, and how both
 * become a `Channel`. Whoever adds one writes an entry of `PROGRAMS` here and its form in the Console. docs/agents/channels.md is the page.
 */
import { CurrencySchema, IdSchema, PositiveDecimalSchema } from '@nexgile/agent-spec/schema'
import { isSeenLine } from '@nexgile/agent-spec/signs'
import type { Channel, RawEvent } from '@nexgile/agent-runtime/channels'
import { appFile as slackAppFile, greets, makeAppAddress, RIGHTS, SlackChannel, type SlackApp } from '@nexgile/agent-runtime/channels/slack'
import { appFile, readCertificate, TeamsChannel } from '@nexgile/agent-runtime/channels/teams'
import { TelegramChannel } from '@nexgile/agent-runtime/channels/telegram'
import type { Fetch, OpenSocket } from '@nexgile/agent-runtime/http'
import { type SecretPlace, secretPlace } from '@nexgile/agent-runtime/secrets'
import { z } from 'zod'
import { type AnswersThere, asksThere, NOTHING_THERE } from './inbox/cards/settings.ts'

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** `acme.onmicrosoft.com` */
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
const MOST_AGENTS = 50

/** What the settings say of every chat program. */
const every = {
  /** `refunds.helpdesk`: the package and the agent in it. With more than one, the bot asks who should answer. None: people only answer there what they are asked. */
  agents: z
    .array(z.string().refine((id) => id.split('.').length === 2 && id.split('.').every((part) => IdSchema.safeParse(part).success), 'is no agent: write the package and the agent in it, such as "refunds.helpdesk"'))
    .max(MOST_AGENTS)
    .refine((ids) => new Set(ids).size === ids.length, 'has the same agent twice'),
  /** Only for tests: where a made-up copy answers. The host of the chat program is the first part of the path there. */
  madeUp: z.string().max(500).refine((text) => {
    const url = URL.parse(text)
    return url !== null && /^https?:$/.test(url.protocol) && /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(url.hostname) && !/[?#]/.test(text)
  }, 'is not an address of this machine, such as "http://127.0.0.1:4154"').transform((text) => text.replace(/\/+$/, '')).optional(),
}
/** And of those that belong to the company, in which people answer what waits for them. */
const common = {
  ...every,
  /** Also in channels, that many people read, and not only in chats. */
  inChannels: z.boolean().default(false),
  /** Which approvals people may answer there: `none`, `all`, or `{ "upTo": { "value": "500.00", "currency": "EUR" } }` */
  approvals: z.union([z.enum(['none', 'all']), z.strictObject({ upTo: z.strictObject({ value: PositiveDecimalSchema, currency: CurrencySchema }) })], { error: 'is not "none", "all" or the most that an approval may be about, such as { "upTo": { "value": "500.00", "currency": "EUR" } }' }).default('none'),
  /** Also those of what cannot be undone. */
  alsoForGood: z.boolean().default(false),
  /** Questions too, with their forms. */
  questions: z.boolean().default(false),
}
/** Without it, an administrator gives the secret on the page of the channel. */
const place = secretPlace.optional()
const isForSomething = (settings: Partial<AnswersThere> & { agents: string[] }): boolean => settings.agents.length > 0 || asksThere({ ...NOTHING_THERE, ...settings })
const FOR_NOTHING = { path: ['agents'], message: 'names no agent, and people may answer no approval and no question there either' }
const colour = z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'is no colour such as "#00857a"').optional()
const line = (most: number) => z.string().trim().min(1, 'is empty').max(most).refine(isSeenLine, 'has a sign in it that nobody can see')

/** What every program has, whatever stands beside it. */
export type ChannelSettings = { agents: string[]; inChannels?: boolean; madeUp?: string | undefined } & Partial<AnswersThere> & Record<string, unknown>

export interface ChannelSecret {
  /** Why this value cannot be right, or null. The words follow the name of the field, and hold nothing of the value. */
  problem(value: string): string | null
  /** Until when it holds, where it says so itself. */
  until?(value: string): Date | null
}

export interface ChannelParts {
  /** The secret with this name as it is now. Null: nobody has given one. */
  secretOf(name: string): Promise<string | null>
  /** Where the chat program sends what happens there, for a bot that says so itself. */
  events: string
  /** The largest file that a conversation takes, in bytes. */
  mostOfAFile: number
  fetch: Fetch
  socket: OpenSocket
  now: () => Date
}

/** `area`: its name. `areaId` stands in the name of the file, where a name could have any letter. `address`: where people open the Runtime. `events`: where the chat program sends what happens there. */
export interface AppAbout {
  area: string
  areaId: string
  address: string
  events: string
  at: Date
}

export interface ChannelProgram<Own = any> {
  title: string
  schema: z.ZodType<Own>
  /** The setting that says whose secrets those are. With another one, they are deleted. Without it, the secrets themselves say which bot it is. */
  bot?: keyof Own & string
  /** The fields of the settings that say where a secret lies, by their names. */
  secrets: Readonly<Record<string, ChannelSecret>>
  /** Whether the bot can sign in with those that are there. */
  isReady(has: (name: string) => boolean, settings: Own | null): boolean
  make(settings: Own, parts: ChannelParts): Channel
  /** What an administrator of the chat program installs there. */
  appFile?(settings: Own, about: AppAbout): { name: string; type: string; bytes: Uint8Array }
  /** Opens the chat program with this file filled in. */
  appLink?(settings: Own, about: AppAbout): string
  /** What the app may do there. The page says for each of them why. */
  rights?: readonly string[]
  /** What an address answers that the chat program tries before it knows it. Null: this is an event as every other. */
  greets?(raw: RawEvent): string | null
  /**
   * What people write there goes through a company that the area may have no contract with. An administrator says yes to that first. Until then the
   * bot gets no secret, so nothing goes out and nothing comes in, whoever has written the settings.
   */
  needsYes?: true
  /** It sends events to no other ports. */
  ports?: readonly number[]
  /** Whether it can say who somebody is, so that nobody needs a link. `issuer`: the sign-in service of the Runtime. Null: in development. */
  knowsPeople?(issuer: string | null): boolean
}

const teams = z.strictObject({
  ...common,
  appId: z.string().trim().toLowerCase().regex(GUID, 'is no number of an app. Microsoft Entra shows it as "Application (client) ID", such as 0f1e2d3c-…'),
  tenant: z.string().trim().toLowerCase().refine((text) => GUID.test(text) || DOMAIN.test(text), 'is no tenant. Microsoft Entra shows it as "Directory (tenant) ID", or write its name, such as acme.onmicrosoft.com'),
  /** What people see in Teams. */
  name: line(30),
  /** Whoever is signed in to Teams needs no link. An administrator of the tenant has to allow it: docs/agents/teams-channel.md */
  knowsPeople: z.boolean().default(false),
  /** Whose app it is, in the file for Teams. The name of the area without it. */
  company: line(32).optional(),
  colour,
  secret: place,
  certificate: place,
}).refine(isForSomething, FOR_NOTHING)
type Teams = z.output<typeof teams>

/** The colour of the Console, on which white letters can be read. */
const OUR_COLOUR = '#00857a'

const microsoftTeams: ChannelProgram<Teams> = {
  title: 'Microsoft Teams',
  schema: teams,
  bot: 'appId',
  secrets: {
    secret: {
      problem: (value) => (GUID.test(value.toLowerCase()) ? 'is the number of the secret ("Secret ID"). The secret itself stands beside it, under "Value"' : /\s/.test(value) ? 'has a space or a line break in it. Copy only what stands under "Value"' : null),
    },
    certificate: {
      problem(value) {
        const read = readCertificate(value)
        return 'problem' in read ? read.problem : null
      },
      until(value) {
        const read = readCertificate(value)
        return 'problem' in read ? null : read.until
      },
    },
  },
  isReady: (has) => has('secret') || has('certificate'),
  make: ({ appId, tenant, name, knowsPeople, madeUp }, { secretOf, mostOfAFile, fetch, now }) =>
    new TeamsChannel({ appId, tenant, name, knowsPeople, mostOfAFile, secret: () => secretOf('secret'), certificate: () => secretOf('certificate') }, { fetch, now, ...(madeUp !== undefined && { at: madeUp }) }),
  appFile: ({ appId, name, company, colour, knowsPeople }, { area, areaId, address, at }) => ({
    name: `teams-app-${areaId}.zip`, type: 'application/zip',
    bytes: appFile({ appId, name, company: company ?? [...area].slice(0, 32).join(''), colour: colour ?? OUR_COLOUR, address, knowsPeople, at }),
  }),
  // Teams names a person by the number in the directory, and only a sign-in at this directory itself says which account here has it
  knowsPeople: (issuer) => issuer !== null && new URL(issuer).pathname.split('/').some((part) => GUID.test(part.toLowerCase())),
}

const slack = z.strictObject({
  ...common,
  /** What people see in Slack. */
  name: line(35),
  colour,
  /** `/agents What do our rules say?` */
  command: z.string().trim().toLowerCase().regex(/^\/[a-z0-9_-]{1,31}$/, 'is no command: write a slash and then letters, numbers, "-" or "_", such as "/agents"').default('/agents'),
  /** The Runtime opens a line to Slack, for one that Slack cannot reach (socket mode). */
  overSocket: z.boolean().default(false),
  /** Channels that people of another company read too, and in which the agents answer all the same. */
  shared: z.array(z.string().trim().regex(/^[CG][A-Z0-9]{8,20}$/, 'is no number of a channel. Slack shows it at the end of "About" of the channel, such as C0123456789')).max(100).refine((ids) => new Set(ids).size === ids.length, 'has the same channel twice').default([]),
  botToken: place,
  signingSecret: place,
  appToken: place,
}).refine(isForSomething, FOR_NOTHING)
type Slack = z.output<typeof slack>

const asSlackApp = ({ name, command, colour, overSocket }: Slack, { events }: AppAbout): SlackApp => ({ name, command, colour: colour ?? OUR_COLOUR, address: overSocket ? null : events })
/** Whoever takes the wrong one of the many secrets of an app hears which one it is. */
const begins = (begin: string, where: string) => (value: string): string | null => (!value.startsWith(begin) ? `does not begin with "${begin}". ${where}` : /^[\w.-]+$/.test(value.slice(begin.length)) ? null : 'has a sign in it that no token has. Copy the whole of it once more')

const slackProgram: ChannelProgram<Slack> = {
  title: 'Slack',
  schema: slack,
  secrets: {
    botToken: { problem: begins('xoxb-', 'The page "OAuth & Permissions" of the app in Slack shows it as "Bot User OAuth Token"') },
    signingSecret: { problem: (value) => (/^[0-9a-f]{32}$/.test(value) ? null : 'is not the signing secret: that has 32 signs, only 0 to 9 and a to f. It stands under "Basic Information", "App Credentials"') },
    appToken: { problem: begins('xapp-', 'The page "Basic Information" of the app in Slack makes one under "App-Level Tokens", with the right "connections:write"') },
  },
  // without the signing secret, nobody can say whether an event comes from Slack. A line that the Runtime has opened itself needs none
  isReady: (has, settings) => has('botToken') && has(settings?.overSocket ? 'appToken' : 'signingSecret'),
  make: ({ overSocket, shared, madeUp }, { secretOf, mostOfAFile, fetch, socket, now }) =>
    new SlackChannel(
      { botToken: () => secretOf('botToken'), signingSecret: () => secretOf('signingSecret'), appToken: () => secretOf('appToken'), isOverSocket: overSocket, shared, mostOfAFile },
      { fetch, socket, now, ...(madeUp !== undefined && { at: madeUp }) },
    ),
  appFile: (settings, about) => ({ name: `slack-app-${about.areaId}.json`, type: 'application/json', bytes: slackAppFile(asSlackApp(settings, about)) }),
  appLink: (settings, about) => makeAppAddress(asSlackApp(settings, about)),
  rights: RIGHTS,
  greets,
}

const inTheConsole = (what: string) => z.never({ error: `is not possible in Telegram: ${what}` }).optional()
const telegram = z.strictObject({
  ...every,
  /** The bot tells people that an approval or a question waits for them, with the way to the Console. */
  tellsWhatWaits: z.boolean().default(false),
  approvals: inTheConsole('people answer approvals in the Console. With "tellsWhatWaits" the bot says that one waits'),
  questions: inTheConsole('people answer questions in the Console. With "tellsWhatWaits" the bot says that one waits'),
  inChannels: inTheConsole('the bot answers in chats with one person alone'),
  botToken: place,
}).refine(isForSomething, FOR_NOTHING)

const telegramProgram: ChannelProgram<z.output<typeof telegram>> = {
  title: 'Telegram',
  schema: telegram,
  secrets: { botToken: { problem: (value) => (/^\d{5,20}:[\w-]{20,100}$/.test(value) ? null : 'is not the token of a bot. BotFather shows it as a number, a colon and many letters') } },
  needsYes: true,
  isReady: (has) => has('botToken'),
  // https://core.telegram.org/bots/api#setwebhook
  ports: [443, 80, 88, 8443],
  make: ({ madeUp }, { secretOf, events, mostOfAFile, fetch }) => new TelegramChannel({ token: () => secretOf('botToken'), address: events, mostOfAFile }, { fetch, ...(madeUp !== undefined && { at: madeUp }) }),
}

export const PROGRAMS: Readonly<Record<string, ChannelProgram>> = { teams: microsoftTeams, slack: slackProgram, telegram: telegramProgram }
/** The word of a chat program in the settings and in addresses, `teams`. */
export const CHANNEL_KIND = new RegExp(`^(?:${Object.keys(PROGRAMS).join('|')})$`)
export const programOf = (kind: string): ChannelProgram | null => (Object.hasOwn(PROGRAMS, kind) ? PROGRAMS[kind]! : null)

/** `channels` of an area in the settings file. */
export const channelsSchema = z.strictObject(Object.fromEntries(Object.entries(PROGRAMS).map(([kind, { schema }]) => [kind, schema.optional()]))).nullish()
  .transform((all) => Object.fromEntries(Object.entries(all ?? {}).filter(([, one]) => one !== undefined)) as Record<string, ChannelSettings>)

/** Where a chat program sends what happens there. */
export const eventsAddress = ({ origin, path }: { origin: string; path: string }, areaId: string, kind: string): string => `${origin}${path}/api/v1/channels/${kind}/${areaId}`

/** Where the secret of a bot lies. */
export const placeOf = (settings: ChannelSettings, name: string): SecretPlace => (settings[name] ?? 'stored') as SecretPlace

/** What the settings of a channel need from the rest of the file, and it is not there. */
export function channelProblems(kind: string, settings: ChannelSettings, { issuer, forTests }: { issuer: string | null; forTests: boolean }): Array<{ path: string[]; message: string }> {
  return [
    ...(settings.knowsPeople === true && !programOf(kind)!.knowsPeople?.(issuer) ? [{ path: ['knowsPeople'], message: 'needs the sign-in at Microsoft Entra itself: "signIn.issuer" with the number of the tenant, such as https://login.microsoftonline.com/<tenant>/v2.0. With another service, people show with a link who they are' }] : []),
    ...(settings.madeUp !== undefined && !forTests ? [{ path: ['madeUp'], message: 'leads to a made-up copy, and this area is not "forTests: true"' }] : []),
  ]
}
