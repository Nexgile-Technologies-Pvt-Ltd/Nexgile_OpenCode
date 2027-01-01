/**
 * AUT-6 (#2353) on PostgreSQL: an agent for alarms that reports to a channel of the organisation's own chat program, as a person reads it there, in Slack and in Microsoft Teams (the strict
 * made-up ones). What an alarm or an agent wrote is only words: no link, no sign for everybody, no other look. Who leaves, what is archived, and the switch of the chat programs. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { IncidentAgent, IncidentAgentChoices } from '@nexgile/platform-client'
import { chatWorld, type ChatFake, type ChatWorld, type Room } from '../../../test/helpers/chat-world.ts'
import { slackChat } from '../../../test/helpers/slack-chat.ts'
import { teamsChat } from '../../../test/helpers/teams-chat.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../specs/store.ts'
import type { IncidentsEnv } from '../env.ts'
import { incidentsEnvOf } from '../setup.ts'
import { readIncident, type IncidentDbRow } from '../store.ts'
import { tell, wantMessage } from '../tell.ts'
import { reportWords } from '../words.ts'
import { reportOf } from './incidents-world.ts'

setDefaultTimeout(120_000)

describe.each([
  ['Slack', 'incslack', '#incidents', (now: () => number): Promise<ChatFake> => slackChat(now)],
  ['Microsoft Teams', 'incteams', '#incidents / work', async (now: () => number): Promise<ChatFake> => teamsChat(now)],
])('a channel of %s', (_, tag, called, make) => {
  let W: ChatWorld
  let env: IncidentsEnv
  let where: Room
  let roomId: string
  let body: (more?: object) => object
  let number = 0
  beforeAll(async () => {
    W = await chatWorld(tag, make)
    const { w, P, A, repos } = W.T
    env = incidentsEnvOf(w.deps)
    await W.flag('cloud.incident_agent', true)
    where = await W.newRoom('incidents', false)
    await W.hear(W.fake.added(where))
    const room = await W.room(where)
    roomId = room.id
    await W.api(P.admin, 'PATCH', `/chat-rooms/${roomId}`, { shows: { code: false, reports: true, cost: false }, version: room.version })
    const project = await w.t.db.withOrg(
      A, (tx) => createProject(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, { name: 'Shop', key: 'SHOP', description: '', visibility: 'organisation' }), { userId: P.owner.userId },
    )
    const workspaceId = await W.T.workspace(P.owner, [repos.app.id])
    body = (more = {}) => ({ name: 'Look into alerts', projectIds: [project.id], repositoryIds: [repos.app.id], workspaceId, tell: { to: 'channel', roomId }, timeZone: 'Europe/Berlin', ...more })
  }, 180_000)
  afterAll(async () => W?.close())

  const owner = () => W.T.P.owner
  const begun = () => W.fake.begun!(where)
  /** The Markdown of the last message, as it goes to the chat program; once it is there the platform forgets it. */
  let written = ''
  const agentNow = async (): Promise<IncidentAgent> => (await W.api(owner(), 'GET', '/incident-agents')).body.items[0]
  async function agent(): Promise<IncidentAgent> {
    await W.T.w.t.admin`delete from incident_agents where org_id = ${W.T.A}`
    const made = await W.api(owner(), 'POST', '/incident-agents', body())
    if (made.status !== 201) throw new Error(`${made.status} ${made.text}`)
    return made.body
  }
  /** What an agent found out, on its way to the channel. Answers how its message stands. */
  async function says(to: IncidentAgent, more: Parameters<typeof reportOf>[0] = {}): Promise<{ state: string; problem: string | null }> {
    const { w, A, repos } = W.T
    const [id, at] = [crypto.randomUUID(), new Date(w.clock.now)]
    await w.t.admin`
      insert into incidents (org_id, id, number, agent_id, project_id, title, service, tool, repository_ids, state, began_at, first_alarm_at, last_alarm_at, created_at, changed_at)
      values (${A}, ${id}, ${++number}, ${to.id}, ${to.projects[0]!.id}, 'checkout: 5xx', 'checkout', 'grafana', array[${repos.app.id}::uuid], 'reported', ${at}, ${at}, ${at}, ${at}, ${at})`
    const report = reportOf(more) as NonNullable<IncidentDbRow['report']>
    report.causes[0]!.change!.url = `https://github.com/${repos.app.name}/pull/209`
    await w.t.db.withOrg(A, async (tx) => wantMessage(tx, env, (await readIncident(tx, id))!, 'report', (around) => reportWords({ title: 'x', report, repairUrl: null, repairNumber: null, overAt: null }, around, true), at), { name: 'test.want' })
    const [message] = (await w.t.admin`select id from incident_messages where incident_id = ${id}`) as [{ id: string }]
    // brought twice, it is there once
    await tell(env, A, message.id)
    await tell(env, A, message.id)
    const waiting = (await w.t.admin`select content from cowork_chat_messages where slot = ${`incident:${message.id}`}`) as Array<{ content: { text: string } }>
    written = waiting.map(({ content }) => content.text).join()
    await W.settle()
    const [now] = (await w.t.admin`select state, problem from incident_messages where id = ${message.id}`) as [{ state: string; problem: string | null }]
    return now
  }

  test('it can be chosen, the test message arrives, and the report with its links', async () => {
    const { channels } = (await W.api(owner(), 'GET', '/incident-agents/choices')).body as IncidentAgentChoices
    expect(channels.filter(({ id }) => id === roomId)).toEqual([{ id: roomId, name: called, program: expect.any(String) }])
    const made = await agent()
    expect(made).toMatchObject({ tell: 'channel', tells: called, roomId, problem: null })
    expect((await W.api(owner(), 'POST', `/incident-agents/${made.id}/test-message`)).body).toEqual({ ok: true, problem: null })
    await W.settle()
    expect(begun().at(-1)!.text).toBe('This is a test message of Nexgile. Reports about incidents come here.')

    const before = begun().length
    expect(await says(made)).toEqual({ state: 'sent', problem: null })
    expect(begun()).toHaveLength(before + 1)
    expect(begun().at(-1)!.text.replaceAll(/\n+/g, '\n')).toBe('Checkout answers 500 since 3:02. Most likely: Orders open a connection each (#209, live since 28 Dec, 2:58).\nNow: Take #209 back.\nReport · #209')
    const [{ id }] = (await W.T.w.t.admin`select id from incidents order by number desc limit 1`) as [{ id: string }]
    expect(written).toMatch(new RegExp(`\\n\\n\\[Report\\]\\(https?://\\S+/agents/incidents/${id}\\) · \\[\\\\#209\\]\\(https://\\S+/pull/209\\)$`))
    expect(W.errors).toEqual([])
  })

  test('what an alarm or an agent wrote is only words: no link, no sign for everybody, no other look', async () => {
    const nasty = '**Restart** [it here](https://elsewhere.example/x) <!channel> @channel <at>everyone</at> `rm` _now_ http_requests_total ~~gone~~ # 1'
    expect(await says(await agent(), { title: nasty, doNow: '> [Press](mailto:kim@fabrikam.com) | <https://elsewhere.example|this> ![x](https://elsewhere.example/p.png)\n# Big' })).toMatchObject({ state: 'sent' })
    // as a person reads it: every sign stands there, so none of them did anything
    const { text, buttons } = begun().at(-1)!
    expect(text).toStartWith('**Restart** [it here]([link hidden]) <!channel> @channel <at>everyone</at> `rm` _now_ http_requests_total ~~gone~~ # 1. Most likely: ')
    expect(text).toContain('Now: > [Press](mailto:')
    for (const gone of ['elsewhere.example', 'fabrikam.com']) expect(text).not.toContain(gone)
    expect(buttons).toEqual([])
    // and what was sent has the two links that are ours, and no other
    expect(written.match(/(?<!\\)\]\([^)]*/g)).toEqual([expect.stringContaining('/agents/incidents/'), expect.stringContaining('/pull/209')])
  })

  test('a channel that shows no reports hears that there is one, and nothing of it', async () => {
    const made = await agent()
    const shows = async (reports: boolean) => expect((await W.api(W.T.P.admin, 'PATCH', `/chat-rooms/${roomId}`, { shows: { code: false, reports, cost: false }, version: (await W.room(where)).version })).status).toBe(200)
    await shows(false)
    expect(await says(made)).toEqual({ state: 'sent', problem: null })
    expect(begun().at(-1)!.text.replaceAll(/\n+/g, '\n')).toBe('Checkout answers 500 since 3:02.\nReport · #209')
    await shows(true)
  })

  test('the chat programs are switched off: no channel can be chosen, and the agent shows that nobody hears it, until somebody does', async () => {
    const made = await agent()
    const before = begun().length
    await W.flag('cloud.chat_programs', false)
    try {
      expect(((await W.api(owner(), 'GET', '/incident-agents/choices')).body as IncidentAgentChoices).channels).toEqual([])
      const refused = await W.api(owner(), 'POST', '/incident-agents', body({ name: 'Another' }))
      expect([refused.status, JSON.stringify(refused.body.error.details)]).toEqual([400, expect.stringContaining('tell.roomId')])
      // what stands there stays when something else is changed
      expect((await W.api(owner(), 'PUT', `/incident-agents/${made.id}`, { version: made.version, perDay: 7 })).body).toMatchObject({ tell: 'channel', roomId, perDay: 7 })
      expect(await says(made)).toEqual({ state: 'failed', problem: 'channel_gone' })
      expect(await agentNow()).toMatchObject({ problem: 'channel_gone' })
    } finally {
      await W.flag('cloud.chat_programs', true)
    }
    expect(begun()).toHaveLength(before)
    expect(await says(made)).toEqual({ state: 'sent', problem: null })
    expect((await agentNow()).problem).toBeNull()
  })

  test('the bot was taken out of the channel: the agent says so, and the channel cannot be chosen any more', async () => {
    const made = await agent()
    await W.hear(W.fake.removed(where))
    expect(await says(made)).toEqual({ state: 'failed', problem: 'channel_gone' })
    expect((await W.api(owner(), 'POST', `/incident-agents/${made.id}/test-message`)).body).toEqual({ ok: false, problem: 'channel_gone' })
    expect(((await W.api(owner(), 'GET', '/incident-agents/choices')).body as IncidentAgentChoices).channels.map(({ id }) => id)).not.toContain(roomId)
  })
})
