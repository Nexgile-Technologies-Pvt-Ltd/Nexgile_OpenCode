/**
 * What ends by itself and is no secret of a connection to a system: the certificates of bots, of connections to models and of whoever sends events,
 * and what the settings file has. Looked at once an hour. docs/agents/change-secrets.md says who hears of what.
 */
import { readFile } from 'node:fs/promises'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { certificateRule, endsOfSenders } from '@nexgile/agent-runtime/event-addresses'
import { endOfDay } from '@nexgile/agent-runtime/ledger'
import { everyModel, keysIn, type SecretSource } from '@nexgile/agent-runtime/models'
import { type AzureAccess, daysUntil, type EndsToTell, isNearEnd, noticeOf, SecretMissing, SecretUnreadable, spanIn, tellEnds, type ThingThatEnds } from '@nexgile/agent-runtime/secrets'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { programOf } from './channel-programs.ts'
import type { channelSecrets } from './channels-part.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { type Settings, SIGN_IN_SECRET } from './settings.ts'

const DAY = 86_400_000
/** The people who run the whole program often need the help of another department for it. */
const SETTINGS_DAYS = 30
/** More in one list are the public authorities of a whole system, and nobody here answers for them. */
const MOST_AUTHORITIES = 20

export interface WhatEndsDeps {
  settings: Pick<Settings, 'areas' | 'grpc' | 'objects' | 'record' | 'renewBy' | 'secrets' | 'telemetry'>
  areaSettings: Pick<AreaSettingsNow, 'of'>
  store: Pick<Store, 'inArea'>
  channelSecret: ReturnType<typeof channelSecrets>
  /** Of connections to models, and of the installation. */
  keys: SecretSource
  /** The company's own certificate authorities, which `network.certificates` names, as PEM. */
  authorities: string
  clock: Pick<Clock, 'now'>
  log: Log
}

/** What is wrong with a secret that cannot be read, whoever uses it hears. Here it only means that nobody knows its end now. */
const unlessUnreadable = async (read: Promise<string | null>): Promise<string | null | undefined> => {
  try {
    return await read
  } catch (error) {
    if (error instanceof SecretUnreadable || error instanceof SecretMissing) return undefined
    throw error
  }
}

export class WhatEnds {
  /** When the log has said it last, by the field of the settings. */
  private readonly said = new Map<string, number>()

  constructor(private readonly deps: WhatEndsDeps) {}

  async round(area: string): Promise<void> {
    const all = await Promise.all([this.ofChannels(area), this.ofModels(area), this.ofAddresses(area), this.ofSettings(area)])
    await tellEnds(this.deps, area, { there: all.flatMap(({ there }) => there), notLookedAt: all.flatMap(({ notLookedAt = [] }) => notLookedAt) })
  }

  private async ofChannels(area: string): Promise<EndsToTell> {
    const { areaSettings, channelSecret, settings } = this.deps
    if (!hasFeature(settings, area, 'channels')) return { there: [] }
    const looked = await Promise.all(Object.entries(areaSettings.of(area, 'channels')).map(async ([channel, its]): Promise<EndsToTell> => {
      const program = programOf(channel)
      if (!program || !Object.hasOwn(program.secrets, 'certificate')) return { there: [] }
      const text = await unlessUnreadable(channelSecret(area, channel, its, 'certificate'))
      if (text === null) return { there: [] }
      const span = text === undefined ? null : spanIn(text)
      if (!span) return { there: [], notLookedAt: [{ code: 'channel.certificate_ends', about: { channel } }] }
      return { there: [{
        code: 'channel.certificate_ends', about: { channel }, ...span,
        say: (day, isOver) => `The certificate with which the bot of ${program.title} signs in ${isOver ? 'ended' : 'ends'} on ${day}. ${isOver ? 'Since then' : 'From then on'} ${program.title} refuses the bot: nobody gets an answer there. An administrator makes a new one, gives it to the app at ${program.title} first, and then to the Runtime on the page "Chat programs".`,
      }] }
    }))
    return together(looked)
  }

  private async ofModels(area: string): Promise<EndsToTell> {
    const { areaSettings, keys } = this.deps
    const used = new Set(Object.values(areaSettings.of(area, 'models')).flatMap(everyModel).map(({ connection }) => connection))
    const looked = await Promise.all(Object.entries(areaSettings.of(area, 'modelConnections')).map(async ([connection, its]): Promise<EndsToTell> => {
      const place = keysIn(its).find(({ path }) => path.at(-1) === 'certificate')?.place
      // one of the file that no role of this area has is no matter of this area
      if (!place || (!('kept' in place || 'named' in place) && !used.has(connection))) return { there: [] }
      const text = await unlessUnreadable(keys.read(place))
      const span = typeof text === 'string' ? spanIn(text) : null
      if (!span) return { there: [], notLookedAt: [{ code: 'model.certificate_ends', about: { connection } }] }
      const where = 'kept' in place || 'named' in place ? 'An administrator makes a new one, gives it to the cloud first, and then to the Runtime on the page "Models".' : 'Whoever runs this Runtime makes a new one, gives it to the cloud first, and then puts it in the place of this one.'
      return { there: [{
        code: 'model.certificate_ends', about: { connection }, ...span,
        say: (day, isOver) => `The certificate with which the Runtime signs in to the models of the connection "${connection}" ${isOver ? 'ended' : 'ends'} on ${day}. ${isOver ? 'Since then' : 'From then on'} its models answer no agent. ${where}`,
      }] }
    }))
    return together(looked)
  }

  private async ofAddresses(area: string): Promise<EndsToTell> {
    return { there: Object.entries(this.deps.areaSettings.of(area, 'eventAddresses')).flatMap(([trigger, { title = trigger, sign }]) => {
      const rule = sign && certificateRule(sign)
      return (rule ? endsOfSenders(rule) : []).map(({ name, isAuthority, begin, end }): ThingThatEnds => ({
        code: 'event_address.certificate_ends', about: { trigger, certificate: name }, begin, end,
        say: (day, isOver) => `The certificate "${name}" ${isAuthority ? 'of the authority behind those who send' : 'of whoever sends'} events to the address "${title}" ${isOver ? 'ended' : 'ends'} on ${day}. ${isOver ? 'Since then' : 'From then on'} events that come with it are refused. Ask the sender for the new one, and add it to this address beside the old one: both hold until you take the old one away. If nobody sends with this one any more, take it away.`,
      }))
    }) }
  }

  /** What an area hears of the settings file: what stands below its own name, and what holds for all. */
  private async ofSettings(area: string): Promise<EndsToTell> {
    const { settings, clock } = this.deps
    const { timeZone } = settings.areas.find(({ id }) => id === area)!
    const now = clock.now()
    const days = settings.renewBy.filter(({ area: of }) => of === null || of === area).flatMap(({ setting, by }): ThingThatEnds[] => {
      const left = daysUntil(by, now, timeZone)
      const notice = noticeOf(left)
      if (notice === null) return []
      const effect = setting === SIGN_IN_SECRET ? ' Nobody can sign in to this Runtime once its time is over.' : ''
      // it is there as soon as somebody has to hear of it, and its words change with each notice
      return [{
        code: 'settings.ends_soon', about: { setting, days: String(notice) }, begin: new Date(0), end: new Date(endOfDay(by, timeZone).getTime() - 1000), days: SETTINGS_DAYS + 1,
        say: () => `The secret "${setting}" of the settings file ${notice === 0 ? 'should have been renewed' : 'should be renewed'} by ${by}.${effect} Whoever runs this Runtime makes a new one, puts it in its place and starts the program again.`,
      }]
    })
    const certificates = await this.certificatesOfSettings()
    const all = [...days, ...certificates.there]
    for (const one of all) if (isNearEnd(one, now)) this.warn(one, now)
    return { there: all, notLookedAt: certificates.notLookedAt ?? [] }
  }

  private async certificatesOfSettings(): Promise<EndsToTell> {
    const { keys, settings: { grpc, objects, record, secrets, telemetry } } = this.deps
    const inAzure: Array<[setting: string, access: AzureAccess | undefined, effect: string]> = [
      ['secrets', secrets.azure?.access, 'no secret that lies in the key vault can be read'],
      ['objects', objects.kind === 'azure' ? objects.access : undefined, 'no file and no long answer can be kept or opened, and work stops'],
      ['record.copies', record.copies?.kind === 'azure' ? record.copies.access : undefined, 'no copy of the record is made'],
    ]
    const texts: Array<[setting: string, text: Promise<string | null>, effect: string]> = [
      ...inAzure.flatMap(([setting, access, effect]): Array<[string, Promise<string | null>, string]> => (typeof access === 'object' && 'certificate' in access ? [[`${setting}.azure.access.certificate`, keys.read(access.certificate), effect]] : [])),
      ...(grpc?.tls ? [['grpc.tls.certificate', readFile(grpc.tls.certificate, 'utf8').catch(() => null), 'programs refuse the gRPC interface'] as [string, Promise<string | null>, string]] : []),
      ...(['record', 'openTelemetry'] as const).flatMap((name): Array<[string, Promise<string | null>, string]> => {
        const part = telemetry[name]
        const target = part && ('to' in part ? (part.to.kind === 'https' ? part.to.target : null) : part.target)
        return target?.tls.cert ? [[`telemetry.${name}.certificate`, Promise.resolve(target.tls.cert), 'the system behind it takes nothing more from this Runtime']] : []
      }),
    ]
    return together([this.ofAuthorities(), ...await Promise.all(texts.map(async ([setting, read, effect]): Promise<EndsToTell> => {
      const text = await unlessUnreadable(read)
      const span = typeof text === 'string' ? spanIn(text) : null
      if (!span) return { there: [], notLookedAt: [{ code: 'settings.ends_soon', about: { setting } }] }
      return { there: [{
        code: 'settings.ends_soon', about: { setting }, ...span, days: SETTINGS_DAYS,
        say: (day, isOver) => `The certificate "${setting}" of the settings file ${isOver ? 'ended' : 'ends'} on ${day}. ${isOver ? 'Since then' : 'From then on'} ${effect}. Whoever runs this Runtime puts a new one in its place.`,
      }] }
    }))])
  }

  private ofAuthorities(): EndsToTell {
    const certificates = this.deps.authorities.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? []
    if (certificates.length > MOST_AUTHORITIES) return { there: [] }
    return { there: endsOfSenders({ certificates }).map(({ name, begin, end }): ThingThatEnds => ({
      code: 'settings.ends_soon', about: { setting: 'network.certificates', certificate: name }, begin, end, days: SETTINGS_DAYS,
      say: (day, isOver) => `The certificate authority "${name}" of "network.certificates" in the settings file ${isOver ? 'ended' : 'ends'} on ${day}. ${isOver ? 'Since then' : 'From then on'} the Runtime believes no proxy and no system whose certificate it has issued, and calls to them fail. Whoever runs this Runtime gets the new one from the company's network, and writes it beside this one. When nothing uses this one any more, take it away.`,
    })) }
  }

  /** The people who run the program read the log, and have no role in an area. */
  private warn({ about, end }: ThingThatEnds, now: Date): void {
    const setting = [about.setting, about.certificate].filter(Boolean).join(' ')
    if (now.getTime() - (this.said.get(setting) ?? -Infinity) < DAY) return
    this.said.set(setting, now.getTime())
    this.deps.log.warn('settings_end_soon', { setting, until: end.toISOString() })
  }
}

const together = (all: readonly EndsToTell[]): EndsToTell => ({ there: all.flatMap(({ there }) => there), notLookedAt: all.flatMap(({ notLookedAt = [] }) => notLookedAt) })
