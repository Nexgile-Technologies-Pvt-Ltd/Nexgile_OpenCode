/**
 * The chat programs that administrators set up on a page (CHN-2, #1990), as settings `channels.<program>` beside those of the settings file. What a page
 * saves is what the file would say, without a secret: that one is stored encrypted beside it. Nobody has to agree to a change: whoever writes to a bot
 * shows who they are with the sign-in of the company, whichever bot it is, and hears nothing that they could not read in the Console.
 *
 * - A chat program that the file names stays with the file.
 * - No place of a secret but one of the area's own by its name, and no made-up copy: the others lead to the machine.
 * - The secret of one bot is deleted before the channel gets another one.
 */
import { type KeyedKind, keyedKind } from '@nexgile/agent-runtime/area-settings'
import type { Clock, JsonObject } from '@nexgile/agent-runtime/contracts'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { isPlaceOfPage, nameIn } from '@nexgile/agent-runtime/secrets'
import { dropChannelSecret, setChannel } from '@nexgile/agent-runtime/store'
import { CHANNEL_KIND, channelProblems, type ChannelSettings, programOf } from '../channel-programs.ts'
import { readValue, type Settings } from '../settings.ts'

/** As the settings file writes it: without what goes without saying. */
export const writeChannel = (settings: ChannelSettings): JsonObject => Object.fromEntries(Object.entries(settings).filter(([name, value]) => value !== undefined && value !== false && !(name === 'approvals' && value === 'none') && !(name !== 'agents' && Array.isArray(value) && value.length === 0))) as JsonObject

export function channelsKind({ areas, signIn }: Pick<Settings, 'areas' | 'signIn'>, clock: Pick<Clock, 'now'>): KeyedKind<ChannelSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const isOn = (id: string): boolean => (['channels', 'chat'] as const).every((feature) => byId.get(id)?.features.includes(feature))
  const NONE = {}
  return keyedKind<ChannelSettings>({
    key: CHANNEL_KIND,
    console: { how: 'beside' },
    second: 'never',
    forRuns: 'at_once',
    isThere: isOn,
    ofFile: (id) => byId.get(id)?.channels ?? NONE,
    read(id, value, kind) {
      const { schema, secrets } = programOf(kind!)!
      const reading = readValue<ChannelSettings>(schema, value)
      if (!reading.ok) return reading
      const problems = [
        ...(reading.value.madeUp === undefined ? [] : [{ path: ['madeUp'], message: 'stands in the settings file alone' }]),
        ...Object.keys(secrets).filter((name) => reading.value[name] !== undefined && !isPlaceOfPage(reading.value[name])).map((name) => ({ path: [name], message: 'is given on the page of the channel, and stored encrypted. Only the settings file can name another place' })),
        ...channelProblems(kind!, reading.value, { issuer: signIn?.issuer ?? null, forTests: true }),
      ]
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: writeChannel,
    async apply(tx, { key: kind, before, after, by, at }) {
      const { bot, secrets } = programOf(kind)!
      const isOther = bot === undefined ? (before === undefined) !== (after === undefined) : before?.[bot] !== after?.[bot]
      for (const name of Object.keys(secrets)) {
        // one that somebody left behind does not come back when the bot stops using the secret of the area
        if ((isOther || nameIn(after?.[name]) !== null) && (await dropChannelSecret(tx, kind, name))) await addAreaEvent(tx, clock, { type: 'channel.secret_removed', v: 1, actor: { kind: 'person', id: by }, details: { channel: kind, name } })
      }
      if (isOther) await setChannel(tx, kind, after !== undefined, at)
    },
  })
}
