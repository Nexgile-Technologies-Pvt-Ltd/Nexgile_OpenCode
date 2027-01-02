/**
 * Where people talk with the agents of an area outside the Console (CHN-1): the address for the events of a chat program, who is who there, and
 * the page on which a person shows it. docs/agents/channels.md is the page. In an area without channels, there is none of this.
 */
import { ChannelProblem, linkAddress } from '@nexgile/agent-runtime/channels'
import { listChannels, listWhoIsWho } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { eventsAddress, programOf } from '../channel-programs.ts'
import { hasFeature } from '../features.ts'
import { MAX_BODY } from '../http/body.ts'
import type { PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { type Context, redirect } from '../sign-in/attempts.ts'
import { channelPage, type ChannelPage, type ChannelPageOptions } from '../sign-in/channel-pages.ts'
import { sessionCaller } from '../sign-in/session.ts'
import { personOf } from './people.ts'

const PAGE = 100
/** `teams`, `slack`: the name of a channel in the settings and in the address for its events. */
const Kind = z.string().max(40)
/** The secret of a link, as the bot gives it. Whatever else stands there is a link that does nothing. */
const Offer = z.string().max(200)

/** The channels of the area, with what each is called. */
async function channelsIn({ areaSettings, channels }: Runtime, area: string): Promise<Map<string, string>> {
  // another copy of the Runtime may have added one a moment ago
  await areaSettings.look()
  const all = channels.inArea(area)
  if (all === null) throw new HttpError('not_found', 'Channels are switched off in this area.')
  return new Map(all.map(({ channel }) => [channel.kind, channel.title]))
}

/** Every time on the page of the channels stands in the time zone of the area, as everywhere. */
const zoneOf = ({ settings }: Runtime, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone

/** One answer for everything that does not prove who sent it. Whether there is such a channel is no matter of a stranger. */
const notProven = (): HttpError => new HttpError('not_signed_in', 'This address is not known, or the event does not show who sent it: look at the address, the secret of the bot and the time.')

const Link = z.object({
  id: Id,
  channel: z.string(),
  /** As people call the chat program. */
  channelTitle: z.string(),
  /** What the person is called there. People choose it, so it proves nothing. */
  name: z.string(),
  linkedAt: Time.nullable(),
  lastAt: Time,
})
const undone = 'There is no such link, or it is undone already.'

/** The page behind a link of the bot, with the way to sign in as somebody else and back to it. */
function page(kind: ChannelPage, { runtime, request, requestId }: Context, about: { area: string; link: string } | null, more: Pick<ChannelPageOptions, 'there' | 'here' | 'code'> = {}): Response {
  const base = runtime.settings.address.path
  return channelPage(kind, {
    request, requestId, ...more,
    ...(about && { other: signInFor(base, about), action: `${base}/api/v1/areas/${encodeURIComponent(about.area)}/my-channel-links?${new URLSearchParams({ link: about.link })}` }),
  })
}
/** Always a new sign-in, also for whoever is signed in here or at the service: at a computer that two people use, that would be the other one. */
const signInFor = (base: string, { area, link }: { area: string; link: string }): string => `${base}/sign-in?${new URLSearchParams({ again: '1', to: linkAddress('', area, link) })}`

export const channelRoutes = [
  route({
    id: 'channels.take',
    method: 'POST',
    path: '/api/v1/channels/:channel/:place',
    who: { kind: 'anyone', why: 'the event proves that the chat program sent it, before anything in it is read' },
    summary: 'Takes an event of a chat program, such as a message to the bot. `place` is the area. The answer comes as soon as the event is written down; what it leads to comes later, in the chat. The same event again does nothing.',
    params: z.object({ channel: z.string(), place: z.string() }),
    anyText: 'an address that cannot be saved is one that nobody has, and a stranger hears the same about it as about every other',
    file: { type: ['application/json', 'application/x-www-form-urlencoded'], max: MAX_BODY },
    answer: { own: 'Nothing: the event is written down. Or what the chat program wants to hear at once, such as when its address is set up', type: '*/*' },
    errors: ['not_signed_in', 'unavailable'],
    async handle({ runtime, request: { headers }, params: { channel, place }, file: body }) {
      // what a chat program asks an address before it knows it. Every area answers it alike, also one that has no such channel
      const greeting = programOf(channel)?.greets?.({ headers, body })
      if (greeting) return new Response(greeting, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
      const taken = await runtime.channels.take(place, channel, { headers, body }).catch((err: unknown) => {
        // the keys of the chat program, with which it signs, cannot be read now: it sends the event again
        if (err instanceof ChannelProblem) throw new HttpError('unavailable', 'It cannot be checked at the moment who sent this. Send it again.', { headers: { 'retry-after': '30' } })
        throw err
      })
      if (taken.kind === 'not_proven') throw notProven()
      return taken.kind === 'answer' ? new Response(taken.body, { status: taken.status ?? 200, headers: { 'content-type': taken.type } }) : new Response(null)
    },
  }),
  route({
    id: 'channels.list',
    method: 'GET',
    path: '/api/v1/areas/:area/channels',
    who: { kind: 'roles', roles: ['administrator', 'operator', 'auditor'] },
    summary: 'The chat programs in which agents of the area answer: whether each works, who answers there, and how many people are linked.',
    errors: ['not_found'],
    answer: z.object({
      timeZone: z.string(),
      channels: z.array(
        z.object({
          channel: z.string(),
          title: z.string(),
          /** `not_agreed`: no administrator has said yes to this chat program, and it needs that. `no_secret`: nobody has given the bot what it signs in with. `not_tried`: nothing was asked of the chat program yet. `login`: it does not take the login of the bot. `away`: it does not answer. */
          state: z.enum(['not_agreed', 'no_secret', 'not_tried', 'works', 'login', 'away']),
          stateAt: Time,
          /** The name of the bot and of its tenant or workspace, when the chat program has said them. */
          bot: z.string().nullable(),
          place: z.string().nullable(),
          /** Where the chat program sends its events. */
          address: z.string(),
          /** People with a role in the area, and how many of them are linked. */
          people: z.int(),
          linked: z.int(),
          /** In the order of the settings. `title` is null when no such agent is active in the area. */
          agents: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
          lastAt: Time.nullable(),
          /** Events whose proof was wrong or too old, and when the last one came. */
          refused: z.int(),
          refusedAt: Time.nullable(),
        }),
      ),
      /** Chat programs that nobody has set up, where a page can do it. */
      others: z.array(z.object({ channel: z.string(), title: z.string() })),
    }),
    async handle({ runtime, area }) {
      const titles = await channelsIn(runtime, area)
      const { savedChannels, channels, store } = runtime
      const [rows, agents, lacking] = [await store.inArea(area, listChannels, 'channels.list'), await channels.agentsOf(area), await savedChannels.lacking(area)]
      const order = [...titles.keys()]
      return {
        timeZone: zoneOf(runtime, area),
        channels: rows.filter(({ kind }) => titles.has(kind)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map(({ kind, state, ...row }) => ({
          ...row, channel: kind, title: titles.get(kind)!, state: lacking.get(kind) ?? state, address: eventsAddress(runtime.settings.address, area, kind), agents: agents.get(kind) ?? [],
        })),
        others: hasFeature(runtime.settings, area, 'settings') && hasFeature(runtime.settings, area, 'chat') ? savedChannels.others(area).filter(({ channel }) => !titles.has(channel)) : [],
      }
    },
  }),
  route({
    id: 'channels.test',
    method: 'POST',
    path: '/api/v1/areas/:area/channels/:channel/test',
    who: { kind: 'roles', roles: ['administrator', 'operator'], people: true },
    summary: 'Sends a message to yourself, in your own chat with the bot. `not_linked`: the bot does not know you there yet, so write to it first.',
    params: z.object({ area: z.string(), channel: Kind }),
    body: z.strictObject({ language: z.enum(['en', 'de']) }),
    errors: ['not_found', 'unavailable'],
    answer: z.object({ outcome: z.enum(['sent', 'not_linked']) }),
    async handle({ runtime, area, params: { channel }, body, caller }) {
      await channelsIn(runtime, area)
      const { id, name } = caller as PersonCaller
      const outcome = await runtime.channels.sendTest(area, channel, { id, name }, body.language).catch((err: unknown) => {
        if (err instanceof ChannelProblem) throw new HttpError('unavailable', 'The chat program does not take a message at the moment.', { reason: err.code })
        throw err
      })
      if (outcome === 'no_channel') throw new HttpError('not_found', 'There is no such channel in this area.')
      return { outcome }
    },
  }),
  route({
    id: 'channel_links.list',
    method: 'GET',
    path: '/api/v1/areas/:area/channel-links',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'Everybody who has written to a bot of the area, and who they are here. Whoever wrote last comes first.',
    query: z.object({
      channel: Kind.optional(),
      state: z.enum(['linked', 'not_linked']).optional(),
      /** A part of the name there, or of the name or the address here. */
      search: Search.optional(),
      /** `next` of the page before. */
      after: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(PAGE),
    }),
    errors: ['not_found'],
    answer: z.object({ timeZone: z.string(), links: z.array(Link.extend({ /** Null: they have not shown who they are, and get no answers. */ person: z.object({ id: Id, name: z.string(), email: z.string().nullable() }).nullable() })), next: z.string().nullable() }),
    async handle({ runtime, area, query: { channel, state, search, after, limit } }) {
      const titles = await channelsIn(runtime, area)
      const found = await runtime.store.inArea(area, (tx) => listWhoIsWho(tx, { kinds: [...titles.keys()], kind: channel, ...(state && { linked: state === 'linked' }), search, after, limit: limit + 1 }), 'channels.people')
      const links = found.slice(0, limit)
      return { timeZone: zoneOf(runtime, area), links: links.map(({ kind, ...row }) => ({ ...row, channel: kind, channelTitle: titles.get(kind)! })), next: found.length > limit ? cursorOf(links.at(-1)!.lastAt, links.at(-1)!.id) : null }
    },
  }),
  route({
    id: 'channel_links.undo',
    method: 'DELETE',
    path: '/api/v1/areas/:area/channel-links/:link',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Undoes the link between a person of a chat program and their account here. From this moment they get no answers there, also none that are on their way. They can link themselves again with a new sign-in.',
    params: z.object({ area: z.string(), link: Id }),
    errors: ['not_found'],
    answer: null,
    async handle({ runtime, area, params: { link }, caller }) {
      await channelsIn(runtime, area)
      const { id } = personOf(caller)
      if (!(await runtime.channels.links.undo(area, link, id))) throw new HttpError('not_found', undone)
      runtime.log.info('channel_unlinked', { area, link, by: id })
    },
  }),
  route({
    id: 'my_channel_links.list',
    method: 'GET',
    path: '/api/v1/areas/:area/my-channel-links',
    who: { kind: 'any_role', people: true },
    summary: 'The chat programs in which agents of the area answer, and what is linked with your account there.',
    errors: ['not_found'],
    answer: z.object({ timeZone: z.string(), channels: z.array(z.object({ channel: z.string(), title: z.string() })), links: z.array(Link) }),
    async handle({ runtime, area, caller }) {
      const titles = await channelsIn(runtime, area)
      const links = await runtime.store.inArea(area, (tx) => listWhoIsWho(tx, { kinds: [...titles.keys()], personId: personOf(caller).id }), 'channels.mine')
      return { timeZone: zoneOf(runtime, area), channels: [...titles].map(([channel, title]) => ({ channel, title })), links: links.map(({ kind, ...row }) => ({ ...row, channel: kind, channelTitle: titles.get(kind)! })) }
    },
  }),
  route({
    id: 'my_channel_links.claim',
    method: 'POST',
    path: '/api/v1/areas/:area/my-channel-links',
    who: { kind: 'any_role', people: true },
    summary: 'You say that the person whom the bot gave this link is you. The answer is a page with a number that you write to the bot: until then nothing is linked. It is the target of a form, not of a script.',
    query: z.object({ link: Offer }),
    answer: { own: 'A page with the number', type: 'text/html', or: { 303: 'The way to a new sign-in: yours is older than the link', 400: 'A page: the link is over', 403: 'A page: you have no role in the area any more' } },
    async handle(ctx) {
      const { runtime, area, query: { link }, caller } = ctx
      await channelsIn(runtime, area)
      const { id, name, email, signedInAt } = caller as PersonCaller
      const offer = await runtime.channels.links.look(area, link)
      if (offer && signedInAt < offer.madeAt) return redirect(signInFor(runtime.settings.address.path, { area, link }), [], 303)
      const claimed = await runtime.channels.links.claim(area, link, id)
      if (claimed.kind !== 'claimed') return page(claimed.kind, ctx, claimed.kind === 'no_role' ? { area, link } : null, { here: { name, email } })
      runtime.log.info('channel_link_claimed', { area, channel: claimed.offer.kind, person: id })
      return page('claimed', ctx, null, { code: { text: claimed.code.replace(/^\d{3}/, '$& '), until: claimed.offer.endsAt, timeZone: zoneOf(runtime, area) } })
    },
  }),
  route({
    id: 'my_channel_links.undo',
    method: 'DELETE',
    path: '/api/v1/areas/:area/my-channel-links/:link',
    who: { kind: 'any_role', people: true },
    summary: 'Undoes a link between a chat program and your own account. From this moment you get no answers there.',
    params: z.object({ area: z.string(), link: Id }),
    errors: ['not_found'],
    answer: null,
    async handle({ runtime, area, params: { link }, caller }) {
      await channelsIn(runtime, area)
      const { id } = personOf(caller)
      if (!(await runtime.channels.links.undo(area, link, id, { mine: true }))) throw new HttpError('not_found', undone)
      runtime.log.info('channel_unlinked', { area, link, by: id })
    },
  }),
  route({
    id: 'my_channel_links.page',
    method: 'GET',
    path: '/channel-link',
    who: { kind: 'anyone', why: 'it sends everybody to the sign-in first, and shows whose link it is only to somebody who has a role in the area' },
    summary: 'The page behind the link of a bot: it asks for a new sign-in, and shows whose account would be linked with whom before anything is linked.',
    query: z.object({ area: z.string().max(200), link: Offer }),
    answer: { own: 'A page with a button', type: 'text/html', or: { 302: 'The way to the sign-in', 400: 'A page: the link is over', 403: 'A page: this account has no role in the area' } },
    async handle(ctx) {
      const { runtime, request, query } = ctx
      const { channels, settings } = runtime
      // a bot of the chat program that looks at each link learns nothing here, and uses nothing up
      const offer = settings.areas.some(({ id }) => id === query.area) && channels.inArea(query.area) ? await channels.links.look(query.area, query.link) : null
      if (!offer) return page('ended', ctx, null)
      const caller = await sessionCaller(runtime, request)
      if (!caller || caller.signedInAt < offer.madeAt) return redirect(signInFor(settings.address.path, query), [])
      const here = { name: caller.name, email: caller.email }
      if (!caller.areas.get(query.area)?.size) return page('no_role', ctx, query, { here })
      return page('begin', ctx, query, { here, there: { channel: channels.of(query.area, offer.kind)?.channel.title ?? offer.kind, place: offer.place, name: offer.name } })
    },
  }),
]
