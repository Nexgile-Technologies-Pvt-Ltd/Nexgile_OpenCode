/**
 * How an administrator sets up the chat programs of an area (CHN-2, #1990): the settings of each, the secrets of its bot, and the file that is
 * installed in the chat program. It is a change of the setting `channels.<program>` with its rules, and it is taken away as every setting is:
 * with the way back to the settings file. No answer, no event and no line of the log ever holds a secret.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { SECRET_NAME } from '@nexgile/agent-runtime/secrets'
import { z } from 'zod'
import { eventsAddress } from '../channel-programs.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import type { SecretAnswer } from '../saved-channels.ts'
import { settingRefusal } from './area-settings.ts'
import { ChangedBy, personOf } from './people.ts'

const params = z.object({ area: z.string(), channel: z.string().max(40) })
const secretParams = params.extend({ secret: z.string().max(40) })
/** A certificate with its key has about 5 KB. */
const Secret = z.string().max(100_000)
const Settings = z.record(z.string(), z.unknown())

const noProgram = (): HttpError => new HttpError('not_found', 'This Runtime knows no such chat program.')
const noChannel = (): HttpError => new HttpError('not_found', 'There is no such channel in this area.')
const wrongSecret = (field: string, message: string): HttpError => new HttpError('bad_request', `The field "${field}" ${message}.`, { reason: 'wrong_secret', fields: [{ field, message }] })

function assertOn(runtime: Runtime, area: string): void {
  if (runtime.channels.inArea(area) === null) throw new HttpError('not_found', 'Channels are switched off in this area.')
}

export const channelSettingRoutes = [
  route({
    id: 'channels.get',
    method: 'GET',
    path: '/api/v1/areas/:area/channels/:channel',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'How a chat program is set up, or what is needed to set it up. No secret is in the answer.',
    params,
    errors: ['not_found'],
    answer: z.object({
      channel: z.string(),
      title: z.string(),
      /** Whether the settings file names it, or somebody has saved it on a page. Null: nobody has set it up. */
      from: z.enum(['file', 'page']).nullable(),
      /** The number of its newest change on a page. The next one names it. */
      change: z.number().nullable(),
      /** As the settings file writes them, without the places of the secrets. */
      settings: Settings.nullable(),
      /** `elsewhere`: the settings file names its place, and nobody gives it here. `until`: until when it holds, where it says so itself. */
      secrets: z.array(z.object({ name: z.string(), state: z.enum(['kept', 'missing', 'elsewhere']), /** The secret of the area that the bot uses in place of one of its own. */ named: z.string().nullable(), changedBy: ChangedBy.nullable(), changedAt: Time.nullable(), until: Time.nullable() })),
      /** Whether the bot can sign in with the secrets that are there. */
      isReady: z.boolean(),
      /** Whose yes lets texts go through the company behind this chat program. Both null: nobody has given it, and the bot does nothing. Null: it needs none. */
      agreement: z.object({ by: ChangedBy.nullable(), at: Time.nullable() }).nullable(),
      /** Where the chat program sends its events. */
      address: z.string(),
      /**
       * Whether the chat program can reach this address. `seen`: something has come from there. `open`: nothing speaks against it. Else why
       * probably not: it is not encrypted, it leads into the network of the company, nobody knows the name, or the chat program sends nothing to this port.
       */
      reach: z.enum(['seen', 'open', 'not_encrypted', 'inside', 'unknown', 'other_port']),
      /** People sign in here with a service that the chat program knows them by. Else they show who they are with a link. */
      canKnowPeople: z.boolean(),
      hasAppFile: z.boolean(),
      /** Opens the chat program with this file filled in. Null: it has no such page, or nobody has set it up here. */
      appLink: z.string().nullable(),
      /** What the app may do there, in the words of the chat program. Empty: it has none that somebody would have to agree to. */
      rights: z.array(z.string()),
      /** Those that can answer there. */
      agents: z.array(z.object({ id: z.string(), title: z.string() })),
      /** Administrators can change it here: the part `settings` is on, and the settings file does not name it. */
      canChange: z.boolean(),
      timeZone: z.string(),
    }),
    async handle({ runtime, area, params: { channel } }) {
      assertOn(runtime, area)
      const [found, agents] = await Promise.all([runtime.savedChannels.get(area, channel), runtime.channels.agentsIn(area)])
      if (!found) throw noProgram()
      return {
        ...found, channel, agents: agents.map(({ id, title }) => ({ id, title })),
        address: eventsAddress(runtime.settings.address, area, channel),
        canChange: found.from !== 'file' && hasFeature(runtime.settings, area, 'settings'),
        timeZone: runtime.settings.areas.find(({ id }) => id === area)!.timeZone,
      }
    },
  }),
  route({
    id: 'channels.save',
    method: 'PUT',
    path: '/api/v1/areas/:area/channels/:channel',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Sets up a chat program, or changes how it is set up, with the secrets of its bot in the same step. A secret that cannot be right is not taken. With another bot, the secrets of the one before are deleted. The answer comes when the chat program was asked whether it takes the bot.',
    params,
    body: z.strictObject({
      /** As the settings file writes them. */
      settings: Settings,
      /** By their names. What is not here stays as it is. */
      secrets: z.record(z.string().max(40), Secret).default({}),
      /** Those that are secrets of the area (`secrets.list`) in place of its own. Null: its own again. What is not here stays. */
      named: z.record(z.string().max(40), z.string().regex(SECRET_NAME, 'is not the name of a secret: small letters, digits and "-", at most 63').nullable()).default({}),
      /** You say yes to this chat program: what people write there goes through the company behind it. The record keeps who said so, when and why. */
      agrees: z.boolean().default(false),
      /** The number of its newest change. Null: nobody has set it up. */
      replaces: z.int().min(1).max(2_147_483_647).nullable(),
      reason: reason('says nothing: write why, for the record'),
    }),
    errors: ['not_found', 'conflict', 'too_large'],
    answer: z.object({
      /** `waits`: another administrator has to agree first. The secrets are given when somebody has. */
      state: z.enum(['changed', 'waits']),
      number: z.number().nullable(),
      proposal: Id.nullable(),
    }),
    async handle({ runtime, area, caller, params: { channel }, body: { settings, ...given } }) {
      assertOn(runtime, area)
      if (!(await runtime.savedChannels.get(area, channel))) throw noProgram()
      if (!hasFeature(runtime.settings, area, 'settings')) throw new HttpError('conflict', 'In this area only the settings file of the installation sets up channels: the part "settings" is off.', { reason: 'only_in_file' })
      const by = personOf(caller).id
      const answer = await runtime.savedChannels.save(area, { ...given, kind: channel, settings: settings as JsonObject, by })
      if (answer.kind === 'wrong_secret') throw wrongSecret(`secrets.${answer.name}`, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      runtime.log.info('channel_saved', { area, channel, by, waits: answer.proposal !== null })
      return { state: answer.proposal === null ? 'changed' as const : 'waits' as const, number: answer.number, proposal: answer.proposal }
    },
  }),
  route({
    id: 'channels.agree',
    method: 'PUT',
    path: '/api/v1/areas/:area/channels/:channel/agreement',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'You say yes to a chat program that belongs to another company, or take that yes back. Without it the bot does nothing, whatever the settings say: it reads nothing, answers nothing, and tells the chat program to send nothing more. The record keeps who said so, when and why.',
    params,
    body: z.strictObject({ agrees: z.boolean(), reason: reason('says nothing: write why, for the record') }),
    errors: ['not_found'],
    answer: null,
    async handle({ runtime, area, caller, params: { channel }, body: { agrees, reason } }) {
      assertOn(runtime, area)
      const by = personOf(caller).id
      if (!(await runtime.savedChannels.agree(area, channel, { agrees, reason, by }))) throw new HttpError('not_found', 'There is no such channel in this area, or it needs no yes.')
      runtime.log.info('channel_agreed', { area, channel, by, agrees })
    },
  }),
  route({
    id: 'channels.put_secret',
    method: 'PUT',
    path: '/api/v1/areas/:area/channels/:channel/secrets/:secret',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Gives the bot of a chat program a secret, or another one in its place. The chat program is asked at once whether it takes it. Nobody can read it back.',
    params: secretParams,
    body: z.strictObject({ value: Secret }),
    errors: ['not_found', 'conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { channel, secret }, body: { value } }) {
      assertOn(runtime, area)
      const by = personOf(caller).id
      const answer: SecretAnswer = await runtime.savedChannels.putSecret(area, channel, secret, value, by)
      if (answer.kind === 'no_channel') throw noChannel()
      if (answer.kind === 'named') throw new HttpError('conflict', `The bot uses the secret "${answer.secret}" of the area here. Renew that one, or give the bot its own with its settings.`, { reason: 'named' })
      if (answer.kind === 'elsewhere') throw new HttpError('conflict', 'The settings file of the installation says where this secret lies. Change it there.', { reason: 'not_stored' })
      if (answer.kind === 'wrong_secret') throw wrongSecret('value', answer.message)
      runtime.log.info('channel_secret_stored', { area, channel, secret, by })
    },
  }),
  route({
    id: 'channels.remove_secret',
    method: 'DELETE',
    path: '/api/v1/areas/:area/channels/:channel/secrets/:secret',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'The Runtime forgets a secret of the bot. Without one that it needs, no answer goes out until there is another.',
    params: secretParams,
    errors: ['not_found'],
    answer: null,
    async handle({ runtime, area, caller, params: { channel, secret } }) {
      assertOn(runtime, area)
      const by = personOf(caller).id
      if (!(await runtime.savedChannels.dropSecret(area, channel, secret, by))) throw new HttpError('not_found', 'The Runtime keeps no such secret for this channel.')
      runtime.log.info('channel_secret_removed', { area, channel, secret, by })
    },
  }),
  route({
    id: 'channels.app_file',
    method: 'GET',
    path: '/api/v1/areas/:area/channels/:channel/app-file',
    who: { kind: 'roles', roles: ['administrator'] },
    summary: 'The file that the administrator of the chat program installs there, with the name and the colour of the bot and the address of this Runtime. There is no secret in it.',
    params,
    errors: ['not_found'],
    answer: { own: 'The file. For Microsoft Teams, a ZIP file with the manifest of the app and its pictures. For Slack, the manifest in JSON', type: ['application/zip', 'application/json'] },
    async handle({ runtime, area, params: { channel } }) {
      assertOn(runtime, area)
      const file = await runtime.savedChannels.appFile(area, channel)
      if (!file) throw noChannel()
      return new Response(Uint8Array.from(file.bytes), { headers: { 'content-type': file.type, 'content-disposition': `attachment; filename="${file.name}"`, 'cache-control': 'no-store' } })
    },
  }),
]

/** A setting calls the whole of it "value". */
const asInTheRequest = ({ code, message, more }: HttpError): HttpError =>
  new HttpError(code, message, { ...more, ...(more.fields && { fields: more.fields.map((one) => ({ ...one, field: one.field.replace(/^value(?=\.|$)/, 'settings') })) }) })
