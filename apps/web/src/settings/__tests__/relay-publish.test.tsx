/**
 * A space of a Confluence Data Center that only the customer's own network reaches, as a place to publish approved specs to: which ones
 * can be chosen, what is sent, the words for every refusal, and what its card, the relay's card and the form say.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, PUBLISH_TARGET_PROBLEMS, PublishTarget, PublishTargetCreateBody, type KnowledgeConnection } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { emptyForm } from '../pages/connection-model'
import { ConnectionCard, RightsExplained, type FormFieldsProps } from '../pages/ConnectionParts'
import { addBody, addProblems, isRelayedSpace, publishProblem, targetProblem, type PublishForm } from '../pages/publish-model'
import { PublishTargetCard } from '../pages/PublishTargets'
import { jiraChoices, spaceChoices, throughRelay } from '../pages/relayed-systems'
import { ReachChoice, RelaySpaceField } from '../pages/RelayedSystemFields'

const NOW = Date.parse('2026-12-28T12:00:00.000Z')
const [RELAY, PLACE] = ['019b0000-0000-7000-8000-000000000001', '019b0000-0000-7000-8000-000000000002'] as const
const nothing = () => {}
type Tracker = NonNullable<NonNullable<KnowledgeConnection['relay']>['trackers']>[number]
const space = (over: Partial<Tracker> = {}): Tracker => ({ ref: 'specs', kind: 'confluence', name: 'Wiki of the plant', address: 'https://wiki.contoso.com', space: 'SPECS', problem: null, ...over })
const JIRA: Tracker = { ref: 'jira', kind: 'jira', name: 'Jira of the plant', address: 'https://jira.contoso.com', problem: null }

const relay = (trackers: Tracker[], over: Partial<KnowledgeConnection> = {}): KnowledgeConnection => ({
  id: RELAY, kind: 'relay', name: 'Plant network', state: 'ok', tenant: null, clientId: null, address: null, account: null, credential: 'relay', credentialExpiresAt: null, places: [], missingRights: [], excessRights: [],
  lastCheckedAt: '2026-12-28T11:58:00.000Z', lastErrorCode: null, sourceCount: 0, fileCount: 0, responsible: null, createdBy: null, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
  relay: { pairedAt: '2026-12-01T10:00:00.000Z', codeExpiresAt: null, version: '1.3.0', lastSeenAt: '2026-12-28T11:59:50.000Z', newest: '1.3.0', endsAt: null, waiting: 0, refused: null, trackers },
  ...over,
})
const place = (over: Partial<PublishTarget> = {}): PublishTarget => PublishTarget.parse({
  id: PLACE, kind: 'confluence_datacenter', name: 'Plant wiki', state: 'ok', place: { name: 'Approved specs', url: 'https://wiki.contoso.com/display/SPECS' }, tenant: null, clientId: null, address: 'https://wiki.contoso.com',
  credential: 'relay', through: { connectionId: RELAY, source: 'specs' }, credentialExpiresAt: null, lastCheckedAt: '2026-12-28T09:00:00.000Z', problem: null, elsewhere: [], projects: 2, createdAt: '2026-12-01T10:00:00.000Z', ...over,
})
const form = (over: Partial<PublishForm> = {}): PublishForm => ({ ...emptyForm(), kind: 'confluence_datacenter', name: 'Plant wiki', reach: 'relay', server: `${RELAY}/specs`, ...over })
const fields = (over: Partial<PublishForm> = {}, more: Partial<FormFieldsProps> = {}): FormFieldsProps => ({ id: 'f', form: form(over), problems: {}, busy: false, onChange: nothing, onLeave: nothing, ...more })

describe('which space can be chosen', () => {
  test('those that a relay names and that are no place yet; a Jira is none, and a space is no Jira', () => {
    const all = [relay([JIRA, space(), space({ ref: 'second', space: 'HANDBOOK', problem: 'places_closed' })])]
    expect(spaceChoices(all, [place()])).toEqual({
      relays: 1,
      servers: [{ value: `${RELAY}/second`, name: 'Wiki of the plant', address: 'https://wiki.contoso.com', space: 'HANDBOOK', relay: 'Plant network', problem: 'places_closed' }],
      connected: ['Wiki of the plant'],
    })
    expect(jiraChoices(all).servers.map((s) => s.name)).toEqual(['Jira of the plant'])
    expect(throughRelay([place(), place({ through: undefined, name: 'Direct' })], RELAY).map((p) => p.name)).toEqual(['Plant wiki'])
  })
})

describe('what is sent', () => {
  test('the relay and its word for the space: no address, no space, no token and no end', () => {
    const typed = form({ address: 'https://typed-before.test', token: 'typed-before', ends: '2027-01-01', places: 'TYPED' })
    expect(addBody(typed)).toEqual({ kind: 'confluence_datacenter', name: 'Plant wiki', relay: { connectionId: RELAY, source: 'specs' } })
    expect(PublishTargetCreateBody.safeParse(addBody(typed)).success).toBeTrue()
    expect(PublishTargetCreateBody.parse(addBody(form({ reach: 'internet', address: 'https://wiki.contoso.com', token: 'a-token-of-wiki', places: 'SPECS' })))).toMatchObject({ address: 'https://wiki.contoso.com', place: 'SPECS' })
  })

  test('only a name and a space have to be there', () => {
    const wrong = (over: Partial<PublishForm>, taken: string[] = []) => addProblems(form(over), taken, new Date(NOW))
    expect(wrong({})).toEqual({})
    expect(wrong({ server: '', name: '' })).toEqual({ name: { key: 'web.settings.connections.form.nameMissing' }, server: { key: 'web.settings.publishing.relay.serverMissing' } })
    expect(en(wrong({}, ['plant wiki']).name!.key)).toBe('Another place has this name.')
    expect(Object.keys(wrong({ reach: 'internet' })).sort()).toEqual(['address', 'places', 'token'])
    // what was chosen of a Data Center does not count for another system
    expect(isRelayedSpace({ kind: 'confluence_cloud', reach: 'relay' })).toBeFalse()
  })
})

describe('what is refused', () => {
  const refused = (details: unknown, code = 'validation_failed') => new PlatformApiError({ status: 400, code, message: 'No.', details } as never)

  test('stands under the space that was chosen', () => {
    for (const reason of ['not_on_relay', 'places_closed', 'place_read_only', 'credential_refused']) {
      const { fieldProblems } = targetProblem(refused([{ path: 'relay', reason, message: 'No.' }]), form())
      expect([reason, Object.keys(fieldProblems!), /relay/i.test(en(fieldProblems!.server!.key))]).toEqual([reason, ['server'], true])
    }
    expect(en(targetProblem(refused({ flag: 'specs.knowledge_relay' }, 'feature_disabled')).key)).toStartWith('Relays are turned off for now')
    expect(en(targetProblem(refused({ flag: 'specs.publishing' }, 'feature_disabled')).key)).toStartWith('Publishing is turned off for now')
  })

  test('each reason that there can be has a sentence, and none asks for something that is not entered here', () => {
    for (const reason of [...PUBLISH_TARGET_PROBLEMS, 'something_new', null]) {
      const said = en(publishProblem(reason, [], true).key)
      expect([reason, /^[A-Z][^{}]*\.$/.test(said), /newest one\.|Give the address|own to write/.test(said)]).toEqual([reason, true, reason === 'relay_outdated'])
    }
    expect(en(publishProblem('relay_unpaired', [], true).key)).toStartWith('The relay that led to this Confluence was removed')
  })
})

describe('the cards', () => {
  const placeCard = (over: Partial<PublishTarget> = {}, relayName: string | null = 'Plant network') => render(<PublishTargetCard target={place(over)} relay={relayName} locale="en" now={NOW} checking={false} enabled onAction={nothing} />)

  test('a place says through which relay, and that the relay signs in; nobody replaces its sign-in here', () => {
    const html = placeCard()
    for (const part of ['Confluence Data Center', 'Reached through', 'Plant network', 'An account that only the relay knows', 'Approved specs', '2 projects']) expect(textOf(html)).toContain(part)
    expect([...html.matchAll(/data-publish-action="(\w+)"/g)].map(([, action]) => action)).toEqual(['check', 'remove'])
    expect(placeCard({ through: undefined, credential: 'token' })).toContain('data-publish-action="credential"')
    expect(placeCard({ through: undefined, credential: 'token' })).not.toContain('data-publish-relay')
    const lost = textOf(placeCard({ state: 'failing', problem: 'relay_unpaired' }, null))
    for (const part of ['A relay that was removed', 'The relay that led to this Confluence was removed', 'Nothing is published there until this is solved.']) expect(lost).toContain(part)
  })

  test('the relay names its spaces: as which place each was added, what is wrong, and where one is added', () => {
    const own = relay([JIRA, space(), space({ ref: 'second', space: 'HANDBOOK' }), space({ ref: 'old', problem: 'credential_refused' })])
    const card = (places: PublishTarget[]) => render(<ConnectionCard connection={own} all={[own]} places={places} locale="en" now={NOW} running={null} enabled states={false} days={false} owner={false} me={null} gitPage="/git" onAction={nothing} />)
    const html = card([place()])
    for (const part of ['Spaces that the relay publishes to', 'https://wiki.contoso.com, space HANDBOOK', 'Added as Plant wiki', 'The sign-in was refused. Your IT looks at the account in the relay', 'choose Confluence Data Center, then the relay']) expect(textOf(html)).toContain(part)
    expect([...html.matchAll(/data-relay-space="([\w-]+)"/g)].map(([, ref]) => ref)).toEqual(['specs', 'second', 'old'])
    expect([...html.matchAll(/data-relay-jira="([\w-]+)"/g)].map(([, ref]) => ref)).toEqual(['jira'])
  })
})

describe('the form', () => {
  test('asks how Confluence is reached, and says what stays in the network', () => {
    expect(textOf(render(<ReachChoice toPublish reach="relay" busy={false} onPick={nothing} />))).toContain('For a Confluence that only your own network reaches.')
    const about = render(<RightsExplained kind="confluence_datacenter" origin="https://app.nexgile.test" throughRelay="space" />)
    for (const part of ['What stays in your network', 'It never reaches Nexgile.', 'the key of the one space', 'It deletes nothing']) expect(textOf(about)).toContain(part)
    expect(about).toContain('href="/guides/connect-relay#publish-to-a-confluence-in-your-network"')
    expect(about).not.toContain('Add attachments')
  })

  test('shows each space with its address and its relay, what is wrong with it, and those that are places already', () => {
    const all = [relay([space(), space({ ref: 'second', name: 'Handbook', space: 'HANDBOOK', problem: 'places_closed' })])]
    const html = render(<RelaySpaceField {...fields({ server: '' }, { problems: { server: { key: 'web.settings.publishing.relay.serverMissing' } } })} connections={all} targets={[place()]} onRefresh={nothing} />)
    for (const part of ['Handbook', 'https://wiki.contoso.com, space HANDBOOK · through Plant network', 'or its account may not open this one', 'Connected already: Wiki of the plant.', 'Choose a space.']) expect(textOf(html)).toContain(part)
  })

  test('says why there is none to choose', () => {
    const why = (all: KnowledgeConnection[], targets: PublishTarget[] = []) => {
      const html = render(<RelaySpaceField {...fields({ server: '' })} connections={all} targets={targets} onRefresh={nothing} />)
      return [/data-relay-servers="([\w-]+)"/.exec(html)?.[1], textOf(html)]
    }
    expect(why([])).toEqual(['no-relay', expect.stringContaining('There is no relay yet.')])
    expect(why([relay([JIRA])])).toEqual(['no-server', expect.stringContaining('under “publish”')])
    expect(why([relay([space()])], [place()])).toEqual(['all-connected', expect.stringContaining('Wiki of the plant')])
  })
})
