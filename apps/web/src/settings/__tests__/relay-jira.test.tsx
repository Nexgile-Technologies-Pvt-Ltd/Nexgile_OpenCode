/**
 * A Jira Data Center that only the customer's own network reaches, on the Connections page: which ones can be chosen, what is sent, the
 * words for every refusal, and what its card, the relay's card and the form say.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_PROBLEMS, KnowledgeConnectionCreateBody, PlatformApiError, RELAY_REFUSALS, type KnowledgeConnection } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { connectionProblem, connectProblems, createBody, emptyForm, isUnpaired, pausedKey, problemKey, refusedKey, type ConnectionForm } from '../pages/connection-model'
import { AddressFields, ConnectionCard, CredentialFields, PlacesField, RightsExplained, type ConnectionCardProps, type FormFieldsProps } from '../pages/ConnectionParts'
import { connectedAs, isAwayRelay, jiraChoices, throughOf, throughRelay } from '../pages/relayed-systems'
import { ReachChoice, RelayJiraField } from '../pages/RelayedSystemFields'

const NOW = Date.parse('2026-12-28T12:00:00.000Z')
const [RELAY, SECOND, JIRA] = ['019b0000-0000-7000-8000-000000000001', '019b0000-0000-7000-8000-000000000002', '019b0000-0000-7000-8000-000000000003'] as const
const nothing = () => {}
type Tracker = NonNullable<NonNullable<KnowledgeConnection['relay']>['trackers']>[number]
const server = (over: Partial<Tracker> = {}): Tracker => ({ ref: 'jira', kind: 'jira', name: 'Jira of the plant', address: 'https://jira.contoso.com', problem: null, ...over })

const connection = (over: Partial<KnowledgeConnection>): KnowledgeConnection => ({
  id: JIRA,
  kind: 'jira_datacenter',
  name: 'Plant tickets',
  state: 'ok',
  tenant: null,
  clientId: null,
  address: 'https://jira.contoso.com',
  account: null,
  credential: 'relay',
  credentialExpiresAt: null,
  places: [],
  missingRights: [],
  excessRights: [],
  lastCheckedAt: '2026-12-28T11:58:00.000Z',
  lastErrorCode: null,
  sourceCount: 1,
  fileCount: 12,
  responsible: null,
  createdBy: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
})
const relay = (trackers: Tracker[] | undefined, over: Partial<KnowledgeConnection> = {}): KnowledgeConnection =>
  connection({ id: RELAY, kind: 'relay', name: 'Plant network', address: null, fileCount: 0, relay: { pairedAt: '2026-12-01T10:00:00.000Z', codeExpiresAt: null, version: '1.2.0', lastSeenAt: '2026-12-28T11:59:50.000Z', newest: '1.2.0', endsAt: null, waiting: 0, refused: null, ...(trackers ? { trackers } : {}) }, ...over })
const jira = (over: Partial<KnowledgeConnection> = {}): KnowledgeConnection => connection({ through: { connectionId: RELAY, source: 'jira' }, ...over })
const card = (shown: KnowledgeConnection, all: KnowledgeConnection[], props: Partial<ConnectionCardProps> = {}) => render(<ConnectionCard connection={shown} all={all} locale="en" now={NOW} running={null} enabled states={false} days={false} owner={false} me={null} gitPage="/o/acme/settings/git" onAction={nothing} {...props} />)
const actions = (html: string) => [...html.matchAll(/data-connection-action="(\w+)"/g)].map(([, action]) => action)
const form = (over: Partial<ConnectionForm> = {}): ConnectionForm => ({ ...emptyForm('jira_datacenter'), name: 'Plant tickets', reach: 'relay', server: `${RELAY}/jira`, ...over })
const fields = (over: Partial<ConnectionForm> = {}, more: Partial<FormFieldsProps> = {}): FormFieldsProps => ({ id: 'f', form: form(over), problems: {}, busy: false, onChange: nothing, onLeave: nothing, ...more })

describe('which Jira can be chosen', () => {
  test('those that a relay names and that are not connected yet; the same one can be behind two relays', () => {
    const all = [relay([server(), server({ ref: 'archive', name: 'Archive' })]), relay([server({ problem: 'credential_refused' })], { id: SECOND, name: 'Second site' }), jira(), connection({ id: SECOND, name: 'Direct' })]
    expect(jiraChoices(all)).toEqual({
      relays: 2,
      servers: [
        { value: `${RELAY}/archive`, name: 'Archive', address: 'https://jira.contoso.com', space: null, relay: 'Plant network', problem: null },
        { value: `${SECOND}/jira`, name: 'Jira of the plant', address: 'https://jira.contoso.com', space: null, relay: 'Second site', problem: 'credential_refused' },
      ],
      connected: ['Jira of the plant'],
    })
    expect(connectedAs(all, RELAY, 'jira')?.name).toBe('Plant tickets')
    expect(throughRelay(all, RELAY).map((c) => c.name)).toEqual(['Plant tickets'])
    expect(throughRelay(all, SECOND)).toEqual([])
  })

  test('of a relay that is away nothing is reached, whatever it said last; an older one names none', () => {
    expect(jiraChoices([relay([server()], { state: 'failing', lastErrorCode: 'relay_away' })]).servers[0]!.problem).toBe('relay_away')
    expect(jiraChoices([relay(undefined)])).toEqual({ relays: 1, servers: [], connected: [] })
    expect(['relay_away', 'relay_unpaired', 'relay_outdated', 'places_closed', null].map((lastErrorCode) => isAwayRelay({ lastErrorCode }))).toEqual([true, true, true, false, false])
  })
})

describe('what is sent', () => {
  test('the relay and its word for the Jira, with the chosen projects: no address, no token and no end', () => {
    const body = createBody(form({ address: 'https://typed-before.test', token: 'typed-before', ends: '2027-01-01', places: 'SHOP\n\nSHOP\nHR ' }), false)
    expect(body).toEqual({ kind: 'jira_datacenter', name: 'Plant tickets', relay: { connectionId: RELAY, source: 'jira' }, places: ['SHOP', 'HR'] })
    expect(KnowledgeConnectionCreateBody.safeParse(body).success).toBeTrue()
    expect(throughOf(`${RELAY}/jira-2`)).toEqual({ connectionId: RELAY, source: 'jira-2' })
    // over the internet it is as before
    expect(createBody(form({ reach: 'internet', address: 'https://jira.contoso.com', token: 'a-token-of-jira' }), false)).toMatchObject({ address: 'https://jira.contoso.com', credential: { token: 'a-token-of-jira' } })
  })

  test('only a name and a Jira have to be there', () => {
    const wrong = (over: Partial<ConnectionForm>) => Object.keys(connectProblems(form(over), [], new Date(NOW)))
    expect(wrong({})).toEqual([])
    expect(wrong({ server: '', name: '' })).toEqual(['name', 'server'])
    expect(wrong({ reach: 'internet' })).toEqual(['address', 'token'])
    // what was chosen of a Jira does not count for another system
    expect(Object.keys(connectProblems({ ...form(), kind: 'jira_cloud' }, [], new Date(NOW)))).toEqual(['address', 'token'])
  })
})

describe('what is refused', () => {
  const refusal = (path: string, reason: string) => new PlatformApiError({ status: 400, code: 'validation_failed', message: 'No.', details: [{ path, reason, message: 'No.' }] } as never)

  test('stands under the Jira that was chosen, or under the projects', () => {
    expect(connectionProblem(refusal('relay', 'not_on_relay'), form()).fieldProblems).toEqual({ server: { key: 'web.settings.connections.jira.relay.notNamed' } })
    expect(connectionProblem(refusal('body.relay.source', 'relay_unpaired'), form()).fieldProblems).toEqual({ server: { key: 'web.settings.connections.jira.relay.removed' } })
    expect(connectionProblem(refusal('places', 'places_closed'), form()).fieldProblems).toEqual({ places: { key: 'web.settings.connections.jira.relay.closed' } })
    // of one that is called from here, the words are the ones it had
    expect(connectionProblem(refusal('places', 'places_closed'), form({ reach: 'internet' })).fieldProblems).toEqual({ places: { key: 'web.settings.connections.problem.placesClosed' } })
    expect(en(problemKey('address_private', 'jira_datacenter'))).toContain('A relay in your network can reach it.')
  })

  test('each reason that a relay can have has words that do not ask for something that is not entered here', () => {
    for (const code of ['relay_credential_refused', 'relay_unpaired', 'relay_away', 'relay_outdated', 'host_not_listed', 'not_on_relay', 'relay_writes_off', 'address_unknown', 'address_invalid', 'unreachable', 'places_closed'] as const) {
      expect(KNOWLEDGE_CONNECTION_PROBLEMS).toContain(code)
      const said = en(problemKey(code, 'jira_datacenter', true))
      expect([code, /relay/i.test(said), /newest one\.|Give the address/.test(said)]).toEqual([code, true, code === 'relay_outdated'])
    }
    // and each order that the relay turned down by its file says what stands there
    const said = RELAY_REFUSALS.map((reason) => en(refusedKey(reason), { source: 'Jira of the plant', time: 'today' }))
    expect(new Set(said).size).toBe(RELAY_REFUSALS.length)
    expect(said.filter((words) => words.includes('Jira of the plant') && words.includes('today'))).toHaveLength(RELAY_REFUSALS.length)
  })
})

describe('the cards', () => {
  test('a Jira says through which relay, that the relay signs in, and which projects there are; nobody replaces its sign-in here', () => {
    const all = [relay([server()]), jira()]
    const html = card(all[1]!, all)
    const text = textOf(html)
    for (const part of ['Jira Data Center', 'https://jira.contoso.com', 'Reached through', 'Plant network', 'An account that only the relay knows', '12 tickets', "every project that the relay's file lists"]) expect(text).toContain(part)
    expect(actions(html)).toEqual(['check', 'edit', 'pause', 'remove'])
    // one that is called from here keeps the button, and says nothing of a relay
    const direct = connection({ credential: 'token' })
    expect(actions(card(direct, all))).toContain('credential')
    expect(card(direct, all)).not.toContain('data-connection-through')
  })

  test('without its relay it does not wait for a program: it stopped, and what to do is said', () => {
    const lost = jira({ state: 'failing', lastErrorCode: 'relay_unpaired' })
    expect(isUnpaired(lost)).toBeFalse()
    const text = textOf(card(lost, [lost]))
    for (const part of ['A relay that was removed', 'The relay that led to this Jira was removed', 'Not working']) expect(text).toContain(part)
    expect(textOf(card(jira({ state: 'failing', lastErrorCode: 'places_closed', places: [{ ref: 'HR', name: null, access: 'none', writable: false, problem: 'places_closed' }] }), []))).toContain("The relay's file lists none of these projects")
  })

  test('the relay names its Jiras: as what each is connected, what is wrong, and where one is connected', () => {
    const own = relay([server(), server({ ref: 'archive', name: 'Archive' }), server({ ref: 'old', name: 'Old', problem: 'unreachable' })])
    const html = card(own, [own, jira()])
    const text = textOf(html)
    for (const part of ['Jira servers that the relay reaches', 'Connected as Plant tickets', 'Reached', 'The relay gets no answer from this server.', 'choose Jira Data Center, then the relay']) expect(text).toContain(part)
    // it reads no documents, which is no fault
    expect(text).not.toContain("The relay's file names nothing to read yet.")
    expect([...html.matchAll(/data-relay-jira="([\w-]+)"/g)].map(([, ref]) => ref)).toEqual(['jira', 'archive', 'old'])
    const only = relay([server()])
    expect(card(only, [only, jira()])).not.toContain('data-relay-jira-next')
    // while it is away it reaches none of them
    const away = textOf(card({ ...own, state: 'failing', lastErrorCode: 'relay_away' }, [own, jira()]))
    expect(away.split('Not reached now')).toHaveLength(4)
    expect(away).not.toContain('Connected as')
    expect(pausedKey(own)).toBe('web.settings.connections.relay.pausedNotice')
  })
})

describe('the form', () => {
  test('asks how the Jira is reached; through a relay it asks for no address and no token, and says what stays in the network', () => {
    const reach = render(<ReachChoice reach="relay" busy={false} onPick={nothing} />)
    expect(textOf(reach)).toContain('How does Nexgile reach it?')
    expect(/checked=""[^>]*data-choice="reach:relay"|data-choice="reach:relay"[^>]*checked=""/.test(reach)).toBeTrue()
    expect(render(<AddressFields {...fields()} />) + render(<CredentialFields {...fields()} />)).toBe('')
    expect(render(<AddressFields {...fields({ reach: 'internet' })} />)).toContain('type="url"')
    expect(textOf(render(<PlacesField {...fields()} />))).toContain("every project that the relay's file lists")
    const about = render(<RightsExplained kind="jira_datacenter" origin="https://app.nexgile.test" throughRelay="jira" />)
    for (const part of ['What stays in your network', 'It never reaches Nexgile.', 'in which of them it may change tickets', 'Which tickets are copied is chosen in a Specs project']) expect(textOf(about)).toContain(part)
    expect(about).toContain('href="/guides/connect-relay#a-jira-in-your-network"')
    expect(about).not.toContain('Browse Projects')
  })

  test('shows each Jira with its address and its relay, what is wrong with it, and those that are connected', () => {
    const all = [relay([server(), server({ ref: 'archive', name: 'Archive', problem: 'address_unknown' })]), jira()]
    const html = render(<RelayJiraField {...fields({ server: '' }, { problems: { server: { key: 'web.settings.connections.jira.relay.serverMissing' } } })} connections={all} onRefresh={nothing} />)
    for (const part of ['Archive', 'https://jira.contoso.com · through Plant network', 'The relay finds no server with the address in its file.', 'Connected already: Jira of the plant.', 'Choose a Jira.']) expect(textOf(html)).toContain(part)
    expect(html).toContain('aria-describedby="f-server-error"')
  })

  test('says why there is none to choose', () => {
    const why = (all: KnowledgeConnection[]) => /data-relay-servers="([\w-]+)"/.exec(render(<RelayJiraField {...fields({ server: '' })} connections={all} onRefresh={nothing} />))?.[1]
    expect(why([])).toBe('no-relay')
    expect(why([relay([])])).toBe('no-server')
    expect(why([relay([server()]), jira()])).toBe('all-connected')
  })
})
