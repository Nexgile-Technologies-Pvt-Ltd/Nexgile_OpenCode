/**
 * DOR-8 (#2313): the world of the agents in tickets (world.ts) with a team of the made-up Linear. The account that writes is an app that can
 * be given issues, or the key of a person. eddie is linked to the editor and victor to the viewer; mia is linked to nobody.
 */
import type { UpdateTicketStartsBody } from '@nexgile/platform-client'
import { linearMention, type LinearSession, type LinearValues } from '../../../../test/fakes/fake-linear.ts'
import { add, app, connect, drain, linear } from '../../../trackers/__tests__/trackers-world.ts'
import { started } from '../../../trackers/send/__tests__/send-world.ts'
import { set, syncPath } from '../../../trackers/sync/__tests__/sync-world.ts'
import { savePeople } from '../../../trackers/sync/store.ts'
import { A, change, P, repository, settle, T, w } from './world.ts'

export { linear }
export const APP = { clientId: linear?.app.clientId ?? 'made-up-linear-app', secret: linear?.app.clientSecret ?? 'made-up-linear-secret' }
export const AGENT = 'acme-agents'
export const SITE = 'https://linear.app/acme'

export interface LinearShop {
  trackerId: string
  address: string
  team: string
  /** Who the agent is there: the app, or the person whose key writes. */
  agent: string
  /** The team of the shop; ENG and OPS are there too. */
  add(values: LinearValues & { title: string }): string
}

/** `as: 'key'`: the writer is gus, a person. */
export async function linearShop(o: { as?: 'app' | 'key'; team?: string; on?: Partial<UpdateTicketStartsBody>; hook?: boolean; repositories?: string[] } = {}): Promise<LinearShop> {
  const { as = 'app', team = 'SHOP' } = o
  const id = team === 'SHOP' ? await linear.team('SHOP', 'Web shop') : await linear.teamId(team)
  if (team === 'SHOP') linear.add(team, { title: 'An old one' })
  const tracker = await add(await connect('linear'), id)
  await drain(tracker.id)
  await set(tracker.id, { on: true })
  await drain(tracker.id)
  await started(tracker.id, { credential: as === 'app' ? APP : { token: linear.keyOf('gus') } })
  await link('eddie', P.editor.userId, tracker.address)
  await link('victor', P.viewer.userId, tracker.address)
  for (const repo of o.repositories ?? [T.repos.app.id]) await repository(repo)
  if (o.hook !== false) await hooked(tracker.id, team)
  const turned = await change(tracker.id, { assigned: true, mentioned: true, ...o.on })
  if (turned.status !== 200) throw new Error(`switching on answered ${turned.status} ${turned.text}`)
  await settle()
  linear.messages()
  linear.writes.length = 0
  return { trackerId: tracker.id, address: tracker.address, team, agent: as === 'app' ? AGENT : 'gus', add: (values) => linear.add(team, values) }
}
export const link = async (person: string, userId: string, address = SITE) =>
  w.t.db.withOrg(A, async (tx) => savePeople(tx, address, [{ accountId: await linear.personId(person), name: person, userId }], P.owner.userId, new Date(w.clock.now)))

/** The way of an administrator: the address goes to Linear, and the secret that Linear makes comes back. */
async function hooked(trackerId: string, team: string): Promise<void> {
  const path = `${syncPath(trackerId)}/webhook`
  const made = await app.call(P.owner, 'POST', path, { by: 'person' })
  const { url } = made.body.sync.webhook as { url: string }
  const given = await app.call(P.owner, 'POST', path, { by: 'person', secret: await linear.hook(team, url) })
  if (given.status !== 200) throw new Error(`the webhook answered ${given.status} ${given.text}`)
}

/** Somebody gives the issue to the agent: an app is its delegate, a person its assignee. */
export async function give(s: LinearShop, key: string, by = 'eddie'): Promise<void> {
  linear.change(key, { ...(s.agent === AGENT ? { agent: AGENT } : { assignee: s.agent }), person: by })
  await settle()
}
export async function comment(_s: LinearShop, key: string, text: string, by = 'eddie', parent?: string): Promise<string> {
  const id = linear.comment(key, text, { by, ...(parent ? { parent } : {}) })
  await settle()
  return id
}
/** The words that name the agent in a text. */
export const agentOf = (s: LinearShop) => linearMention(s.agent)
export const session = (key: string): LinearSession => {
  const found = linear.sessions(key).at(-1)
  if (!found) throw new Error(`no session at ${key}`)
  return found
}
/** What the agent said in its session, and what people did there: `response: Done.` */
export const said = (key: string, of = session(key)): string[] => of.activities.filter((a) => !a.ephemeral).map((a) => `${a.type}: ${a.body}`)
export const planOf = (key: string): string[] => (session(key).plan ?? []).map((s) => `${s.status}: ${s.content}`)
/** The comments that the agent wrote by itself, without those of a session. */
export const written = (s: LinearShop, key: string): string[] => linear.view(key).comments.filter((c) => c.by === s.agent).map((c) => c.body)
