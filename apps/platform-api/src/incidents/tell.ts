/**
 * What an incident tells the channel of its team (AUT-6). `wantMessage` writes down what is to be said, in the transaction of what happened, so that nothing is said
 * twice or forgotten; the job `incidents.tell` brings it there: through the organisation's own chat program (cowork/chat, which sends it with its own order
 * and pace) or to the address of a webhook. An address that does not answer is asked again for some hours; one that is gone stands on the agent until it takes a message again.
 */
import type { OrgTx } from '@nexgile/db'
import type { IncidentMessageKind, IncidentProblem } from '@nexgile/platform-client'
import { enqueueSend } from '../cowork/chat/queue.ts'
import { readRoom, wantMessage as sayInChat } from '../cowork/chat/store.ts'
import { openPlaces, type OpenPlaces } from './clean.ts'
import type { IncidentsEnv } from './env.ts'
import { enqueueTell } from './queue.ts'
import { addressOf, insertMessage, noteProblem, readAgent, readIncident, readMessage, settleMessage, type AgentRow, type IncidentDbRow, type MessageDbRow, type Told } from './store.ts'
import { payloadOf, post, webhookAddress, webhookKind } from './webhook.ts'
import type { Around } from './words.ts'

/** Waits between the tries of one message, in minutes: after the last one it is given up. */
const AGAIN_MINUTES = [0.25, 1, 5, 15, 30, 60, 120] as const

export async function pageOf(tx: OrgTx, publicUrl: string, incidentId: string): Promise<string> {
  const [org] = await tx.named('incidents.slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  return `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(org!.slug)}/agents/incidents/${incidentId}`
}
/** Where links of an incident may lead: the repositories that the agent read and those of the merges before it, the tools that sent its alarms, and here. */
export async function placesOf(tx: OrgTx, publicUrl: string, incidentId: string): Promise<OpenPlaces> {
  const rows = await tx.named('incidents.places')<{ url: string | null; isTool: boolean }>`
    with its as (select a.link, a.merges from incident_alarms k join feedback_alarms a on a.org_id = k.org_id and a.item_id = k.item_id where k.org_id = ${tx.orgId} and k.incident_id = ${incidentId})
    select distinct substring(link from '^https?://[^/]+') as url, true as "isTool" from its
    union select r.html_url, false from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and (r.id in (select unnest(repository_ids) from incidents where org_id = ${tx.orgId} and id = ${incidentId})
      or r.full_name in (select m ->> 'repository' from its cross join lateral jsonb_array_elements(its.merges) m))`
  return openPlaces([publicUrl, ...rows.filter(({ isTool }) => isTool).map(({ url }) => url)], rows.filter(({ isTool }) => !isTool).map(({ url }) => url))
}
export const aroundOf = async (tx: OrgTx, env: Pick<IncidentsEnv, 'publicUrl'>, incidentId: string, timeZone: string, now: Date): Promise<Around> =>
  ({ timeZone, now, page: await pageOf(tx, env.publicUrl, incidentId), open: await placesOf(tx, env.publicUrl, incidentId) })

/** Where an agent reports, in words. Null: to nobody. */
export async function placeName(tx: OrgTx, agent: Pick<AgentRow, 'tell' | 'tellHost' | 'roomId'>): Promise<string | null> {
  if (agent.tell === 'webhook') return agent.tellHost
  const room = agent.tell === 'channel' && agent.roomId ? await readRoom(tx, agent.roomId) : null
  return room ? `#${(room.name ?? room.outsideId).replace(/^#/, '')}` : null
}

/** Writes down what is told. The caller holds the incident's row. Nothing is written for an agent that tells nobody. */
export async function wantMessage(tx: OrgTx, env: Pick<IncidentsEnv, 'publicUrl'>, incident: IncidentDbRow, kind: IncidentMessageKind, words: (around: Around, agent: AgentRow) => Told, now: Date): Promise<void> {
  const agent = await readAgent(tx, incident.agentId)
  if (!agent || agent.tell === 'nobody') return
  const content = words(await aroundOf(tx, env, incident.id, agent.timeZone, now), agent)
  const id = await insertMessage(tx, incident.id, kind, (await placeName(tx, agent)) ?? agent.tell, content, now)
  await enqueueTell(tx, id)
}

/** How a chat program calls the place of a channel itself, outside its threads. One that is not here cannot be written to first. */
const CHANNEL_PLACES: Readonly<Record<string, (channel: string) => string>> = { slack: (channel) => channel }
export const CHANNEL_KINDS = Object.keys(CHANNEL_PLACES)

async function toChannel(tx: OrgTx, env: IncidentsEnv, agent: AgentRow, message: Pick<MessageDbRow, 'id' | 'content'>, now: Date): Promise<IncidentProblem | null> {
  const room = agent.roomId ? await readRoom(tx, agent.roomId) : null
  if (!room || !room.isThere || room.isArchived || !env.chatOn(tx.orgId)) return 'channel_gone'
  const [program] = await tx.named('incidents.chat_program')<{ kind: string }>`select kind from cowork_chat_programs where org_id = ${tx.orgId} and id = ${room.programId}`
  const place = program && Object.hasOwn(CHANNEL_PLACES, program.kind) ? CHANNEL_PLACES[program.kind]!(room.outsideId) : null
  if (place === null) return 'channel_gone'
  const { text, links } = message.content
  // a channel that shows no reports hears that there is one
  const shown = room.showsReports ? text : text.split(/(?<=[.!?…]) /)[0]!
  await sayInChat(tx, { programId: room.programId, place, slot: `incident:${message.id}`, kind: 'say', content: { text: [shown, links.map(({ label, url }) => `[${label.replace(/[[\]\\]/g, '')}](${url.replace(/[()\s]/g, encodeURIComponent)})`).join(' · ')].filter(Boolean).join('\n') } }, now)
  await enqueueSend(tx, { programId: room.programId, place })
  return null
}

/** Brings one message where it goes. */
export async function tell(env: IncidentsEnv, orgId: string, messageId: string): Promise<void> {
  if (!env.enabled(orgId)) return
  const work = await env.db.withOrg(
    orgId,
    async (tx) => {
      const message = await readMessage(tx, messageId)
      if (message?.state !== 'waiting') return null
      const incident = await readIncident(tx, message.incidentId)
      const agent = await readAgent(tx, incident?.agentId ?? null)
      const now = new Date(env.now())
      if (!incident || !agent || agent.tell === 'nobody') return void (await settleMessage(tx, messageId, { state: 'failed', problem: 'channel_gone', tries: message.tries, sentAt: null }))
      if (agent.tell === 'channel') {
        const problem = await toChannel(tx, env, agent, message, now)
        await settleMessage(tx, messageId, { state: problem ? 'failed' : 'sent', problem, tries: message.tries + 1, sentAt: problem ? null : now })
        return void (await noteTold(tx, agent, problem, now))
      }
      const address = await addressOf(tx, env.decrypt, agent.id)
      return address ? { message, incident, agent, address, page: await pageOf(tx, env.publicUrl, incident.id) } : null
    },
    { name: 'incidents.tell' },
  )
  if (!work) return
  const { message, incident, agent, page } = work
  const address = webhookAddress(work.address)
  const facts = { kind: message.kind, number: incident.number, title: incident.report?.title ?? incident.title, state: incident.state, page }
  const sent = address ? await post(env.fetch, address, payloadOf(webhookKind(address.hostname), message.content, facts), env.now()) : { ok: false as const, problem: 'address_refused' as const, againInMs: null }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = env.now()
      const current = await readMessage(tx, messageId)
      if (current?.state !== 'waiting') return
      const tries = current.tries + 1
      const minutes = AGAIN_MINUTES[tries - 1]
      if (sent.ok) await settleMessage(tx, messageId, { state: 'sent', problem: null, tries, sentAt: new Date(now) })
      else if (sent.againInMs === null || minutes === undefined) await settleMessage(tx, messageId, { state: 'failed', problem: sent.problem, tries, sentAt: null })
      else {
        await settleMessage(tx, messageId, { state: 'waiting', problem: sent.problem, tries, sentAt: null })
        await enqueueTell(tx, messageId, tries, now + Math.max(sent.againInMs, minutes * 60_000))
      }
      await noteTold(tx, agent, sent.ok ? null : sent.problem, new Date(now))
      env.logger.info('An incident was told', { event: 'incidents.told', org_id: orgId, incident_id: incident.id, kind: message.kind, ok: sent.ok, problem: sent.ok ? null : sent.problem, tries })
    },
    { name: 'incidents.told' },
  )
}

const ABOUT_TELLING: ReadonlySet<IncidentProblem> = new Set<IncidentProblem>(['address_refused', 'address_gone', 'address_away', 'channel_gone'])
/** The agent shows that nobody hears it, until somebody does; why it could not begin stays. */
export async function noteTold(tx: OrgTx, agent: AgentRow, problem: IncidentProblem | null, now: Date): Promise<void> {
  if (problem) await noteProblem(tx, agent.id, problem, now)
  else if (agent.problem && ABOUT_TELLING.has(agent.problem)) await noteProblem(tx, agent.id, null, now)
}

/** Somebody wants to see that messages arrive: one that says so, at once. */
export async function tellTest(env: IncidentsEnv, orgId: string, agentId: string): Promise<IncidentProblem | null | 'nobody' | 'gone'> {
  const told: Told = { text: 'This is a test message of Nexgile. Reports about incidents come here.', links: [] }
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const agent = await readAgent(tx, agentId)
      if (!agent || agent.tell === 'nobody') return agent ? ('nobody' as const) : ('gone' as const)
      const now = new Date(env.now())
      if (agent.tell === 'webhook') return { agent, address: await addressOf(tx, env.decrypt, agent.id) }
      const problem = await toChannel(tx, env, agent, { id: `test:${agent.id}:${Math.floor(now.getTime() / 10_000)}`, content: told }, now)
      await noteTold(tx, agent, problem, now)
      return { agent, problem }
    },
    { name: 'incidents.tell_test' },
  )
  if (typeof found === 'string') return found
  if ('problem' in found) return found.problem ?? null
  const address = found.address ? webhookAddress(found.address) : null
  const sent = address ? await post(env.fetch, address, payloadOf(webhookKind(address.hostname), told, { kind: 'test', number: null, title: 'Test message', state: 'test', page: env.publicUrl }), env.now()) : null
  const problem = sent === null ? 'address_refused' : sent.ok ? null : sent.problem
  await env.db.withOrg(orgId, (tx) => noteTold(tx, found.agent, problem, new Date(env.now())), { name: 'incidents.told_test' })
  return problem
}
