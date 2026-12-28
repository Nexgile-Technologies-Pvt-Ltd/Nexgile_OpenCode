/**
 * The chat programs in which the agents of an area answer (CHN-2 to CHN-4): what the settings say of each, which secrets its bot has, and how both
 * become a `Channel`. Whoever adds one writes an entry of `PROGRAMS` here and its form in the Console. docs/agents/channels.md is the page.
 */
import { IdSchema } from '@nexgile/agent-spec/schema'
import type { Channel } from '@nexgile/agent-runtime/channels'
import { appFile, readCertificate, TeamsChannel } from '@nexgile/agent-runtime/channels/teams'
import type { Fetch } from '@nexgile/agent-runtime/http'
import { type SecretPlace, secretPlace } from '@nexgile/agent-runtime/secrets'
import { z } from 'zod'

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** `acme.onmicrosoft.com` */
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
const MOST_AGENTS = 50

/** What the settings say of every chat program. */
const common = {
  /** `refunds.helpdesk`: the package and the agent in it. With more than one, the bot asks who should answer. */
  agents: z
    .array(z.string().refine((id) => id.split('.').length === 2 && id.split('.').every((part) => IdSchema.safeParse(part).success), 'is no agent: write the package and the agent in it, such as "refunds.helpdesk"'))
    .refine((ids) => ids.length > 0, 'names no agent')
    .max(MOST_AGENTS)
    .refine((ids) => new Set(ids).size === ids.length, 'has the same agent twice'),
  /** Also in channels, that many people read, and not only in chats. */
  inChannels: z.boolean().default(false),
  /** Only for tests: where a made-up copy answers. The host of the chat program is the first part of the path there. */
  madeUp: z.string().max(500).refine((text) => {
    const url = URL.parse(text)
    return url !== null && /^https?:$/.test(url.protocol) && /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(url.hostname) && !/[?#]/.test(text)
  }, 'is not an address of this machine, such as "http://127.0.0.1:4154"').transform((text) => text.replace(/\/+$/, '')).optional(),
}
/** Without it, an administrator gives the secret on the page of the channel. */
const place = secretPlace.optional()
const line = (most: number) => z.string().trim().min(1, 'is empty').max(most).refine((text) => !/[\p{Cc}\p{Cf}]/u.test(text), 'has a sign in it that nobody can see')

/** What every program has, whatever stands beside it. */
export type ChannelSettings = { agents: string[]; inChannels: boolean; madeUp?: string | undefined } & Record<string, unknown>

export interface ChannelSecret {
  /** Why this value cannot be right, or null. The words follow the name of the field, and hold nothing of the value. */
  problem(value: string): string | null
  /** Until when it holds, where it says so itself. */
  until?(value: string): Date | null
}

export interface ChannelParts {
  /** The secret with this name as it is now. Null: nobody has given one. */
  secretOf(name: string): Promise<string | null>
  /** The largest file that a conversation takes, in bytes. */
  mostOfAFile: number
  fetch: Fetch
  now: () => Date
}

export interface ChannelProgram<Own = any> {
  title: string
  schema: z.ZodType<Own>
  /** The setting that says whose secrets those are. With another one, they are deleted. */
  bot: keyof Own & string
  /** The fields of the settings that say where a secret lies, by their names. */
  secrets: Readonly<Record<string, ChannelSecret>>
  /** Whether the bot can sign in with those that are there. */
  isReady(has: (name: string) => boolean): boolean
  make(settings: Own, parts: ChannelParts): Channel
  /** What an administrator of the chat program installs there. */
  appFile?(settings: Own, about: { area: string; address: string; at: Date }): { name: string; type: string; bytes: Uint8Array }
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
  colour: z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'is no colour such as "#00857a"').optional(),
  secret: place,
  certificate: place,
})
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
  appFile: ({ appId, name, company, colour, knowsPeople }, { area, address, at }) => ({
    name: 'teams-app.zip', type: 'application/zip',
    bytes: appFile({ appId, name, company: company ?? [...area].slice(0, 32).join(''), colour: colour ?? OUR_COLOUR, address, knowsPeople, at }),
  }),
  // Teams names a person by the number in the directory, and only a sign-in at this directory itself says which account here has it
  knowsPeople: (issuer) => issuer !== null && new URL(issuer).pathname.split('/').some((part) => GUID.test(part.toLowerCase())),
}

export const PROGRAMS: Readonly<Record<string, ChannelProgram>> = { teams: microsoftTeams }
/** The word of a chat program in the settings and in addresses, `teams`. */
export const CHANNEL_KIND = new RegExp(`^(?:${Object.keys(PROGRAMS).join('|')})$`)
export const programOf = (kind: string): ChannelProgram | null => (Object.hasOwn(PROGRAMS, kind) ? PROGRAMS[kind]! : null)

/** `channels` of an area in the settings file. */
export const channelsSchema = z.strictObject(Object.fromEntries(Object.entries(PROGRAMS).map(([kind, { schema }]) => [kind, schema.optional()]))).nullish()
  .transform((all) => Object.fromEntries(Object.entries(all ?? {}).filter(([, one]) => one !== undefined)) as Record<string, ChannelSettings>)

/** Where the secret of a bot lies. */
export const placeOf = (settings: ChannelSettings, name: string): SecretPlace => (settings[name] ?? 'stored') as SecretPlace

/** What the settings of a channel need from the rest of the file, and it is not there. */
export function channelProblems(kind: string, settings: ChannelSettings, { issuer, forTests }: { issuer: string | null; forTests: boolean }): Array<{ path: string[]; message: string }> {
  return [
    ...(settings.knowsPeople === true && !programOf(kind)!.knowsPeople?.(issuer) ? [{ path: ['knowsPeople'], message: 'needs the sign-in at Microsoft Entra itself: "signIn.issuer" with the number of the tenant, such as https://login.microsoftonline.com/<tenant>/v2.0. With another service, people show with a link who they are' }] : []),
    ...(settings.madeUp !== undefined && !forTests ? [{ path: ['madeUp'], message: 'leads to a made-up copy, and this area is not "forTests: true"' }] : []),
  ]
}
