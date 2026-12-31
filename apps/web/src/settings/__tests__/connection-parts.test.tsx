/**
 * SRC-2 (#896): what the Connections page draws (`../pages/ConnectionParts.tsx`), with the English strings: a card in each
 * state with what the check found by name, the rights the form explains with the guide to send, the form's fields for each
 * kind with their problems, the question about a credential that could do more than read, and the one about the copies.
 * The dialogs themselves need a page: `e2e/knowledge-connections.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_COMPANY_RIGHTS, isMeetingKind, KNOWLEDGE_CONNECTION_KINDS, MEETING_CONNECTION_KINDS, KNOWLEDGE_CONNECTION_PLACE_RIGHTS, KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_READER_PLACE_RIGHTS, KNOWLEDGE_READER_RIGHTS, type KnowledgeConnection, type KnowledgeConnectionKind, type KnowledgeConnectionTool } from '@nexgile/platform-client'
import { CONNECTION_GUIDES } from '../../guides/guides'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { emptyForm, problemKey, signInWords, type ConnectionForm } from '../pages/connection-model'
import { AddressFields, ConnectionCard, CopiesQuestion, CredentialFields, excessOf, ExcessQuestion, KindChoice, MeetingsRedirect, NameField, PlacesField, RightsExplained, SlackAppText, TeamsAppParts, type ConnectionCardProps, type FormFieldsProps } from '../pages/ConnectionParts'
import { switched, toolsOn } from '../pages/ConnectionToolsDialog'
import { PairingCode } from '../pages/ConnectionPairDialog'
import { rightsOf } from '../pages/publish-model'

const NOW = Date.parse('2026-12-22T12:00:00.000Z')
const SITE = 'https://fabrikam.sharepoint.com/sites/handbook'
const nothing = () => {}
const ME = '00000000-0000-4000-8000-000000000001'

const connection = (over: Partial<KnowledgeConnection> = {}): KnowledgeConnection => ({
  id: '00000000-0000-4000-8000-000000000c01',
  kind: 'sharepoint',
  name: 'Company handbook',
  state: 'ok',
  tenant: 'fabrikam.onmicrosoft.test',
  clientId: '7c1d5f0e-0000-4000-a000-000000000001',
  address: null,
  account: null,
  credential: 'secret',
  credentialExpiresAt: '2027-06-30T00:00:00.000Z',
  places: [{ ref: SITE, name: 'Handbook', access: 'read', writable: false }],
  missingRights: [],
  excessRights: [],
  lastCheckedAt: '2026-12-22T11:58:00.000Z',
  lastErrorCode: null,
  sourceCount: 1,
  fileCount: 12,
  responsible: { userId: ME, name: 'Dana Owner' },
  createdBy: '00000000-0000-4000-8000-000000000001',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
})
const card = (over: Partial<KnowledgeConnection> = {}, props: Partial<ConnectionCardProps> = {}) => render(<ConnectionCard connection={connection(over)} locale="en" now={NOW} running={null} enabled states days owner me={ME} gitPage="/o/acme/settings/git" all={[]} onAction={nothing} {...props} />)
/** Each button of a card: its action, whether it can be pressed, and its words. */
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, inner]) => [/data-connection-action="(\w+)"/.exec(attrs!)?.[1], !/\sdisabled=""/.test(attrs!), textOf(inner!)])
const findings = (html: string) => [...html.matchAll(/data-connection-finding="([\w-]+)"/g)].map(([, name]) => name)

describe('a connection', () => {
  test('that works: its kind, address, sign-in with its end, places, files and the last check, and no finding', () => {
    const html = card()
    const text = textOf(html)
    for (const part of ['Company handbook', 'SharePoint Online', 'fabrikam.onmicrosoft.test', 'Working', 'Secret, ends on', '2027', 'Handbook', SITE, 'Can be read', '12 files', 'Last check']) expect(text).toContain(part)
    expect(findings(html)).toEqual([])
    expect(buttons(html)).toEqual([['check', true, 'Check now'], ['edit', true, 'Change'], ['states', true, 'States'], ['days', true, 'Columns with dates'], ['owner', true, 'Column with the owner'], ['credential', true, 'Replace sign-in'], ['pause', true, 'Pause'], ['remove', true, 'Remove']])
    // each button says of which connection it is
    for (const action of ['Check now', 'Change', 'Replace sign-in', 'Pause', 'Remove']) expect(html).toContain(`aria-label="${action}: Company handbook"`)
  })

  test('a site it cannot read is named, beside the ones it can', () => {
    const html = card({ places: [{ ref: SITE, name: 'Handbook', access: 'read', writable: false }, { ref: 'https://fabrikam.sharepoint.com/sites/finance', name: 'Finance', access: 'none', writable: false }, { ref: 'https://fabrikam.sharepoint.com/sites/new', name: null, access: 'none', writable: false }, { ref: 'https://fabrikam.sharepoint.com/sites/later', name: null, access: 'unknown', writable: false }] })
    const text = textOf(html)
    expect(text).toContain('No access to site Finance')
    expect(text).toContain('No access to site new')
    expect(text).toContain('Not checked yet')
    expect([...html.matchAll(/data-place-access="(\w+)"/g)].map(([, access]) => access)).toEqual(['read', 'none', 'none', 'unknown'])
    expect(textOf(card({ kind: 'confluence_cloud', tenant: null, address: 'https://fabrikam.atlassian.net/wiki', places: [{ ref: 'TEAM', name: null, access: 'none', writable: false }] }))).toContain('No access to space TEAM')
  })

  test('to an MCP server where each person signs in: the reader does so here, and how many people did', () => {
    const mcp = { kind: 'mcp' as const, tenant: null, clientId: null, address: 'https://mcp.fabrikam.test/library', credential: 'people' as const, credentialExpiresAt: null, places: [], fileCount: 0 }
    const read: KnowledgeConnectionTool = { name: 'search', title: 'Search policies', description: null, does: 'reads', on: true }
    const of = (over: Partial<KnowledgeConnection>, more: Partial<ConnectionCardProps> = {}) => card({ ...mcp, ...over }, { states: false, days: false, owner: false, ...more })
    const first = of({ tools: [], signIn: { mine: 'needed', people: 0 } })
    for (const part of ['Each person signs in there', 'Sign in there, so that the system says what an agent can do there.', 'The system says it as soon as somebody signs in there.', 'Nobody yet']) expect(textOf(first)).toContain(part)
    expect(textOf(first)).not.toContain('The system offers nothing')
    expect(buttons(first)).toContainEqual(['signIn', true, 'Sign in'])
    const others = of({ tools: [read], signIn: { mine: 'ended', people: 3 } })
    for (const part of ['Your sign-in there has ended', '3 people']) expect(textOf(others)).toContain(part)
    expect(buttons(others)).toContainEqual(['signIn', true, 'Sign in again'])
    const mine = of({ tools: [read], signIn: { mine: 'done', people: 2 } })
    expect(textOf(mine)).toContain('2 people, and you are one of them')
    expect(findings(mine)).toEqual([])
    expect(buttons(mine).map(([action]) => action)).toEqual(['check', 'edit', 'tools', 'credential', 'signOut', 'pause', 'remove'])
    // while it is paused or turned off nobody signs in, and signing out works all the same
    expect(buttons(of({ state: 'paused', tools: [read], signIn: { mine: 'needed', people: 0 } }))).toContainEqual(['signIn', false, 'Sign in'])
    expect(buttons(of({ tools: [read], signIn: { mine: 'done', people: 1 } }, { enabled: false }))).toContainEqual(['signOut', true, 'Sign out'])
    // the window opens now, so the button waits
    expect(buttons(of({ tools: [], signIn: { mine: 'needed', people: 0 } }, { signing: { at: 'opening' } }))).toContainEqual(['signIn', false, 'Sign in'])
  })

  test('to a place for meetings: the reader signs in for their own meetings, and nothing speaks of an agent', () => {
    const zoom = (mine: 'needed' | 'ended' | 'done') =>
      textOf(card({ kind: 'zoom_meetings', tenant: null, address: null, credential: 'people', places: [], signIn: { mine, people: 1 } }, { states: false, days: false, owner: false }))
    expect(zoom('needed')).toContain('You are not signed in there, so none of your meetings comes by itself.')
    expect(zoom('ended')).toContain('Your sign-in there has ended, so none of your meetings comes by itself any more.')
    for (const mine of ['needed', 'ended', 'done'] as const) expect(zoom(mine)).not.toMatch(/agent/i)
    // the question after it was connected (the dialog itself needs a page)
    const asked = (kind: KnowledgeConnection['kind']) => Object.values(signInWords(kind)).map((key) => en(key, { name: 'Zoom of the shop' })).join(' ')
    for (const kind of MEETING_CONNECTION_KINDS) {
      expect(asked(kind)).toContain('Zoom of the shop is connected. Sign in with your own account')
      expect(asked(kind)).toContain('choose which of your meetings come to a Specs project')
      expect(asked(kind)).not.toMatch(/agent|\{\{|web\.settings/i)
    }
    expect(asked('mcp')).toContain('what an agent can do there')
  })

  test('a rule of the company that keeps Nexgile out is said of the company\'s own system: Google is named at Google alone', () => {
    for (const kind of KNOWLEDGE_CONNECTION_KINDS) {
      const text = en(problemKey('policy_blocked', kind))
      expect([kind, /Google/.test(text)]).toEqual([kind, kind === 'google_drive' || kind === 'google_meet'])
      expect([kind, /rule of your|organisation/i.test(text)]).toEqual([kind, true])
    }
  })

  test('to an MCP server: what the agent may do there, in words, how many projects ask it, and no files', () => {
    const tools: KnowledgeConnectionTool[] = [
      { name: 'search', title: 'Search policies', description: 'Policies that hold these words.', does: 'reads', on: true },
      { name: 'change_document', title: null, description: null, does: 'writes', on: false },
      { name: 'latest_changes', title: null, description: 'What changed last.', does: 'unsaid', on: false },
    ]
    const mcp = { kind: 'mcp' as const, tenant: null, clientId: null, address: 'https://mcp.fabrikam.test/library', credential: 'token' as const, credentialExpiresAt: null, places: [], fileCount: 0 }
    const html = card({ ...mcp, tools }, { states: false, days: false, owner: false })
    for (const part of ['Another system, over MCP', 'https://mcp.fabrikam.test/library', 'What the agent may do there', 'Search policies', 'Policies that hold these words.', 'Only reads', 'change_document', 'Changes something there', 'Stays off', 'Does not say whether it only reads', '1 Specs project']) expect(textOf(html)).toContain(part)
    for (const part of ['files', 'Nothing is chosen']) expect(textOf(html)).not.toContain(part)
    expect([...html.matchAll(/data-tool="(\w+)" data-tool-on="(\w+)"/g)].map(([, name, on]) => [name, on])).toEqual([['search', 'true'], ['change_document', 'false'], ['latest_changes', 'false']])
    expect(buttons(html).map(([action]) => action)).toEqual(['check', 'edit', 'tools', 'credential', 'pause', 'remove'])
    // without a tool that could be on there is nothing to choose
    expect(buttons(card({ ...mcp, tools: tools.slice(1, 2) })).map(([action]) => action)).not.toContain('tools')
    const bare = textOf(card({ ...mcp, credential: 'open', tools: [], sourceCount: 0, state: 'failing', lastErrorCode: 'not_mcp' }))
    for (const part of ['Nothing: anybody may read there', 'The system offers nothing that the agent could use.', 'No Specs project yet', 'There is no MCP server at this address that Nexgile can talk to.']) expect(bare).toContain(part)
    // one that writes is never switched on
    expect(toolsOn(switched(switched(tools, 'latest_changes', true), 'change_document', true))).toEqual(['search', 'latest_changes'])
    expect(toolsOn(switched(tools, 'search', false))).toEqual([])
    expect(textOf(render(<CopiesQuestion kind="mcp" files={0} value="keep" busy={false} onPick={nothing} />))).toBe('Nothing was copied from it. What the agent wrote with its help stays.')
  })

  test('SRC-9: who looks after it, by name, as you, or nobody, with a button for who does not', () => {
    const looks = (over: Partial<KnowledgeConnection>, props: Partial<ConnectionCardProps> = {}) => {
      const html = card(over, props)
      return [/data-connection-responsible="[^"]*">([^<]*)</.exec(html)?.[1], buttons(html).some(([action]) => action === 'lookAfter'), findings(html)]
    }
    expect(looks({})).toEqual(['You', false, []])
    expect(looks({ responsible: { userId: crypto.randomUUID(), name: 'Kim Example' } })).toEqual(['Kim Example', true, []])
    expect(looks({ responsible: { userId: crypto.randomUUID(), name: null } })).toEqual(['A person without a name', true, []])
    expect(looks({ responsible: null })).toEqual(['Nobody', true, ['nobody']])
    // while it is switched off nothing is said of it
    expect(looks({ responsible: null }, { me: null })).toEqual([undefined, false, []])
    // also of a paused one, and while the connections are switched off: it calls nothing
    expect(looks({ responsible: null, state: 'paused' }, { enabled: false })).toEqual(['Nobody', true, ['nobody']])
    expect(card({ responsible: null })).toContain('aria-label="Look after it: Company handbook"')
  })

  test("SRC-9: a person's own account, and since when it is let in no more, with the day its files close or closed", () => {
    expect(findings(card({ ownAccount: true }))).toEqual(['own-account'])
    expect(findings(card({ ownAccount: false }))).toEqual([])
    const ended = { state: 'failing', lastErrorCode: 'credential_refused', accessEndedAt: '2026-12-20T12:00:00.000Z' } as const
    const open = card({ ...ended, filesCloseAt: '2026-12-27T12:00:00.000Z' })
    expect(findings(open)).toEqual(['problem', 'ended'])
    // a day in the future says nothing any more, once the sign-in is refused before it
    expect(findings(card({ ...ended, credentialExpiresAt: '2026-12-28T00:00:00.000Z' }))).toEqual(['problem', 'ended'])
    expect(textOf(open)).toContain('It has not been let in since Dec 20, 2026')
    expect(textOf(open)).toContain('Its files can still be read here until Dec 27, 2026.')
    expect(textOf(card({ ...ended, filesCloseAt: '2026-12-21T12:00:00.000Z' }))).toContain('Nobody can open its files here since Dec 21, 2026')
    // with files that everyone of the place reads nothing closes
    expect(textOf(card(ended))).not.toContain('files here')
    // nothing of a system behind an MCP server is copied, so no change is missed: the agent has no answer from there
    const library = textOf(card({ ...ended, kind: 'mcp', tenant: null, clientId: null, address: 'https://mcp.fabrikam.test/library', places: [], fileCount: 0 }))
    expect(library).toContain('It has not been let in since Dec 20, 2026, so the agent cannot look there.')
    expect(library).not.toContain('changes there')
    expect(findings(card({ ...ended, state: 'paused' }))).toEqual([])
  })

  test('that does not work says why, what is missing by name, and is not said by colour alone', () => {
    const html = card({ state: 'failing', lastErrorCode: 'rights_missing', missingRights: ['Sites.Selected'], places: [{ ref: SITE, name: null, access: 'none', writable: false }] })
    expect(findings(html)).toEqual(['problem', 'missing'])
    expect(textOf(html)).toContain('Not working')
    expect(textOf(html)).toContain('A right is missing: Sites.Selected. The guide says where your IT gives it.')
    expect(textOf(card({ state: 'failing', lastErrorCode: 'credential_refused' }))).toContain('The sign-in was refused.')
    // a stronger permission stands in for the one that is missing: it works, so this is a warning
    const stronger = card({ missingRights: ['Sites.Selected'], excessRights: ['Sites.Read.All'] })
    expect(findings(stronger)).toEqual(['missing', 'excess'])
    expect(stronger.match(/<div class="([^"]*)" data-connection-finding="missing"/)![1]).toContain('bg-info-tint')
    // a word of a newer service
    expect(textOf(card({ state: 'failing', lastErrorCode: 'something_new' }))).toContain('It did not work. Try again in a few minutes.')
  })

  test('that could write names the rights and the places, as a warning', () => {
    const html = card({ excessRights: ['Sites.ReadWrite.All', 'User.Read.All'], places: [{ ref: SITE, name: 'Handbook', access: 'read', writable: true }] })
    expect(findings(html)).toEqual(['excess'])
    const text = textOf(html)
    for (const part of ['This connection could do more than read', 'The app has rights Nexgile does not need: Sites.ReadWrite.All, User.Read.All.', 'The app can also change files in: Handbook.', 'Ask your IT to take this away all the same']) expect(text).toContain(part)
    // a role on one site alone is enough
    expect(textOf(card({ places: [{ ref: SITE, name: 'Handbook', access: 'read', writable: true }] }))).toContain('The app can also change files in: Handbook.')
    const wiki = { kind: 'confluence_datacenter' as const, tenant: null, clientId: null, address: 'https://wiki.fabrikam.test', credential: 'token' as const }
    expect(textOf(card({ ...wiki, places: [{ ref: 'SHOP', name: 'Shop', access: 'read', writable: true }] }))).toContain('The account can also change pages in: Shop.')
    expect(textOf(card({ ...wiki, kind: 'confluence_cloud', excessRights: ['write:page:confluence'] }))).toContain('The token has rights Nexgile does not need: write:page:confluence.')
  })

  test('that ends soon, has ended, is paused, was never checked, or has no place', () => {
    const soon = card({ credentialExpiresAt: '2027-01-10T00:00:00.000Z' })
    expect(findings(soon)).toEqual(['ends'])
    const ended = card({ state: 'expired', lastErrorCode: 'credential_expired', credentialExpiresAt: '2026-12-20T00:00:00.000Z' })
    expect(findings(ended)).toEqual(['problem'])
    expect(textOf(ended)).toContain('Expired')
    expect(textOf(ended)).toContain('Ask your IT for a new one.')
    // while it is paused the last failure is not repeated; it can be resumed instead of checked and paused
    const paused = card({ state: 'paused', lastErrorCode: 'unreachable' })
    expect(findings(paused)).toEqual([])
    expect(buttons(paused).map(([action]) => action)).toEqual(['resume', 'edit', 'states', 'days', 'owner', 'credential', 'remove'])
    const bare = textOf(card({ lastCheckedAt: null, credentialExpiresAt: null, places: [], fileCount: 1 }))
    for (const part of ['Never', 'Nothing is chosen, so nothing is read.', '1 file']) expect(bare).toContain(part)
    expect(bare).not.toContain('ends on')
  })

  test('while one of its actions runs the others wait; with the switch off only pausing and removing are left', () => {
    expect(buttons(card({}, { running: 'check' }))).toEqual([['check', false, 'Checking…'], ['edit', false, 'Change'], ['states', false, 'States'], ['days', false, 'Columns with dates'], ['owner', false, 'Column with the owner'], ['credential', false, 'Replace sign-in'], ['pause', false, 'Pause'], ['remove', false, 'Remove']])
    // REG-3: what a source's own words for a state mean; the page leaves it out while the states are switched off
    expect(buttons(card({}, { states: false })).map(([action]) => action)).not.toContain('states')
    expect(buttons(card({}, { days: false })).map(([action]) => action)).not.toContain('days')
    expect(buttons(card({}, { owner: false })).map(([action]) => action)).not.toContain('owner')
    const usable = (html: string) => buttons(html).filter(([, on]) => on).map(([action]) => action)
    expect(usable(card({}, { enabled: false }))).toEqual(['pause', 'remove'])
    expect(usable(card({ state: 'paused' }, { enabled: false }))).toEqual(['remove'])
  })

  test('a Jira: its projects and tickets, and where the projects to copy are chosen', () => {
    const jira = { kind: 'jira_cloud' as const, tenant: null, clientId: null, address: 'https://fabrikam.atlassian.net', credential: 'token' as const }
    const named = card({ ...jira, fileCount: 38_412, places: [{ ref: 'SHOP', name: 'Shop', access: 'read', writable: true }, { ref: 'HR', name: null, access: 'none', writable: false }] })
    for (const part of ['Jira Cloud', 'Projects', '38,412 tickets', 'No access to project HR', 'The account can also change tickets in: Shop.', 'Which tickets are copied is chosen in a Specs project, under Settings, Tickets.']) expect(textOf(named)).toContain(part)
    // without named projects each one the account sees can be chosen, and there is no empty list
    const every = card({ ...jira, kind: 'jira_datacenter', places: [], fileCount: 1 })
    for (const part of ['Jira Data Center', 'You can choose from every project that the account sees.', '1 ticket']) expect(textOf(every)).toContain(part)
    expect(textOf(every)).not.toContain('Nothing is chosen, so nothing is read.')
    expect(every).not.toMatch(/<ul[^>]*><\/ul>/)
    expect(textOf(card({ ...jira, state: 'failing', lastErrorCode: 'not_jira' }))).toContain('What answers at this address is not Jira.')
  })

  test('JSY-4: Azure DevOps Boards: its organisation, its projects by name, and what a ticket is there', () => {
    const azure = { kind: 'azure_devops' as const, address: 'https://dev.azure.com/fabrikam', fileCount: 45_000, places: [{ ref: 'Online shop', name: 'Online shop', access: 'read' as const, writable: true }, { ref: 'Returns', name: null, access: 'none' as const, writable: false }] }
    const text = textOf(card({ ...azure, credential: 'certificate' }))
    for (const part of ['Azure DevOps Boards · https://dev.azure.com/fabrikam', 'Certificate', 'Projects', '45,000 tickets', 'No access to project Returns', 'The account can also change tickets in: Online shop.', 'A work item of Azure DevOps is called a ticket in Nexgile.']) expect(text).toContain(part)
    expect(text).not.toContain('Jira')
    const failing = (lastErrorCode: string) => textOf(card({ ...azure, state: 'failing', lastErrorCode }))
    expect(failing('credential_refused')).toContain('the application or the person is a user of this organisation')
    expect(failing('places_closed')).toContain('to the group Readers of each one')
    expect(failing('address_unknown')).toContain('Azure DevOps has no organisation with this name.')
    // the hint about SharePoint's permission does not count here
    expect(failing('app_unknown')).not.toContain('agreed to its permission')
  })

  test('DSI-5: Figma: no address and no place, its frames, and where the files are chosen', () => {
    const html = card({ kind: 'figma', name: 'Designs', tenant: null, clientId: null, credential: 'token', places: [], fileCount: 3 }, { states: false })
    const text = textOf(html)
    for (const part of ['Designs', 'Figma', 'Token, ends on', '3 frames', 'Which files are read is chosen in a Specs project, under Settings, Figma.']) expect(text).toContain(part)
    expect(html).not.toContain('data-connection-address')
    expect(html).not.toContain('·')
  })

  test('SRC-12: Notion: what is shared with the connection, what its token could do, and what its administrator has to do', () => {
    const notion = { kind: 'notion' as const, tenant: null, clientId: null, account: null, credential: 'token' as const, credentialExpiresAt: null }
    const handbook = { ref: 'https://app.notion.com/p/Handbook-1', name: 'Handbook', access: 'read' as const, writable: false }
    const text = textOf(card({ ...notion, places: [handbook], excessRights: ['Insert content'], fileCount: 3 }, { states: false }))
    for (const part of ['Notion', 'Shared pages and databases', 'Handbook', 'Token', '3 files', 'The token has rights Nexgile does not need: Insert content.']) expect(text).toContain(part)
    expect(textOf(card({ ...notion, places: [] }))).toContain('Nothing is shared with the connection yet, so nothing can be read.')
    const failing = (lastErrorCode: string) => textOf(card({ ...notion, state: 'failing', lastErrorCode }))
    expect(failing('credential_refused')).toContain('Notion refused this token.')
    expect(failing('places_closed')).toContain('In Notion, your IT opens a page and adds the connection there, under “Connections”.')
  })

  test('SRC-13: Slack: its workspace, that nothing is read by itself, its files, and what is wrong in its own words', () => {
    const slack = { kind: 'slack' as const, tenant: null, clientId: null, account: null, address: 'https://fabrikam.slack.com', credential: 'token' as const, credentialExpiresAt: null, places: [] }
    const html = card({ ...slack, excessRights: ['chat:write'], missingReaderRights: ['groups:read'], fileCount: 1 }, { states: false, days: false, owner: false })
    const text = textOf(html)
    for (const part of ['Slack · https://fabrikam.slack.com', 'Threads', 'Nothing is read by itself.', 'choose “Save to Specs” on a message', '1 file', 'The token has rights Nexgile does not need: chat:write.', 'a right is missing: groups:read.']) expect(text).toContain(part)
    expect(findings(html)).toEqual(['excess', 'readers'])
    const failing = (lastErrorCode: string) => textOf(card({ ...slack, state: 'failing', lastErrorCode }))
    expect(failing('credential_refused')).toContain('Slack refused this token.')
    expect(failing('policy_blocked')).toContain('Your Slack administrator can allow it.')
  })

  test('SRC-13: Microsoft Teams: its tenant, that nothing is read by itself, its files, and a right that its app has for the whole tenant', () => {
    const teams = { kind: 'teams' as const, credential: 'certificate' as const, places: [] }
    const html = card({ ...teams, excessRights: ['ChannelMessage.Read.All'], fileCount: 1 }, { states: false, days: false, owner: false })
    const text = textOf(html)
    for (const part of ['Microsoft Teams · fabrikam.onmicrosoft.test', 'Certificate, ends on', 'Threads', 'Nothing is read by itself. In a team that has the app', '1 file', 'ChannelMessage.Read.All']) expect(text).toContain(part)
    // it is an app that has the right, and no token that somebody sent
    expect(text).not.toContain('The token')
    expect(findings(html)).toEqual(['excess'])
    expect(textOf(card({ ...teams, state: 'failing', lastErrorCode: 'app_unknown' }))).toContain('This tenant has no app with this ID, or the app is turned off.')
  })

  test('SRC-12: before a connection to Notion is made, it is said that its permissions cannot be copied; of the others it is not', () => {
    const said = (kind: KnowledgeConnectionKind) => /data-connection-readers=""[^>]*>([^<]*)</.exec(render(<RightsExplained kind={kind} origin="https://nexgile.test" />))?.[1]
    expect(said('notion')).toBe('Notion does not tell who can open a page there, so its permissions can’t be copied. Whoever chooses what is copied also says who can read the copies.')
    for (const kind of ['sharepoint', 'google_drive', 'confluence_cloud', 'jira_cloud', 'figma', 'slack', 'teams'] as const) expect(said(kind)).toBeUndefined()
  })

  test('SRC-12: Google Drive: its account, the shared drives it is in, and what its manager has to do', () => {
    const google = { kind: 'google_drive' as const, tenant: null, clientId: null, account: 'nexgile-reader@fabrikam-docs.iam.gserviceaccount.test', credential: 'key' as const, credentialExpiresAt: null }
    const drive = (name: string, access: 'read' | 'none', writable = false) => ({ ref: `https://drive.google.com/drive/folders/${name}`, name, access, writable })
    const html = card({ ...google, places: [drive('Handbook', 'read', true), drive('Finance', 'none')], fileCount: 3 }, { states: false })
    const text = textOf(html)
    for (const part of ['Google Drive · nexgile-reader@fabrikam-docs.iam.gserviceaccount.test', 'Shared drives', 'Key', '3 files', 'No access to shared drive Finance', 'The account has a stronger role than it needs in: Handbook.']) expect(text).toContain(part)
    expect(textOf(card({ ...google, places: [] }))).toContain('The account is in no shared drive yet, so nothing can be read.')
    const failing = (lastErrorCode: string) => textOf(card({ ...google, state: 'failing', lastErrorCode }))
    expect(failing('api_disabled')).toContain('The Google Drive API is not turned on')
    expect(failing('policy_blocked')).toContain('A rule of your company in Google blocks this account.')
    expect(failing('credential_refused')).toContain('Google refused this key.')
    expect(failing('places_closed')).toContain('It has to be a member of each one with the role “Viewer”.')
  })

  test('SRC-10: a relay that no program was paired with yet: it waits, nothing failed, and the button pairs it', () => {
    const relay = { pairedAt: null, codeExpiresAt: null, version: null, lastSeenAt: null, newest: '1.0.0', endsAt: null, waiting: 0, refused: null }
    const html = card({ kind: 'relay', name: 'Head office', state: 'failing', lastErrorCode: 'relay_unpaired', tenant: null, clientId: null, credential: 'relay', credentialExpiresAt: null, places: [], fileCount: 0, lastCheckedAt: null, relay }, { states: false, days: false, owner: false })
    const text = textOf(html)
    for (const part of ['Head office', 'Your own network (relay)', 'Not paired yet', 'No relay is connected yet.', 'What the relay reads shows here once it is paired and the program runs.', 'Last in contact', 'Never', 'Requests to the relay', 'None waits']) expect(text).toContain(part)
    // no version is said before it told one, and a relay has no address, no sign-in to replace and nothing typed in
    for (const part of ['Version of the relay', 'Needs attention', 'Replace sign-in', '·']) expect(text).not.toContain(part)
    expect(buttons(html).find(([action]) => action === 'code')).toEqual(['code', true, 'Pair the relay'])
    expect(buttons(html).map(([action]) => action)).not.toContain('credential')
  })

  test('SRC-10: a relay that is paired and was not started yet: what comes next, and no fault', () => {
    const relay = { pairedAt: '2026-12-22T11:00:00.000Z', codeExpiresAt: null, version: '1.0.0', lastSeenAt: null, newest: '1.0.0', endsAt: null, waiting: 0, refused: null }
    const html = card({ kind: 'relay', name: 'Head office', state: 'failing', lastErrorCode: 'relay_away', tenant: null, clientId: null, credential: 'relay', credentialExpiresAt: null, places: [], fileCount: 0, lastCheckedAt: null, relay }, { states: false, days: false, owner: false })
    const text = textOf(html)
    for (const part of ['Paired, not started yet', 'Your IT starts the program on the server now.', 'What the relay reads shows here once it is paired and the program runs.', 'Never']) expect(text).toContain(part)
    for (const part of ['Not working', 'The relay is not in contact.', 'Needs attention']) expect(text).not.toContain(part)
    expect(buttons(html).find(([action]) => action === 'code')).toEqual(['code', true, 'Pair another relay'])
  })

  test('SRC-10: a relay at work: its version, when it was heard of, what waits, and what it can read with its system', () => {
    const relay = { pairedAt: '2026-12-01T10:00:00.000Z', codeExpiresAt: null, version: '1.0.0', lastSeenAt: '2026-12-22T11:59:00.000Z', newest: '1.0.0', endsAt: null, waiting: 1, refused: null }
    const source = (ref: string, name: string, system: 'confluence' | 'sharepoint' | 'files', over: Partial<KnowledgeConnection['places'][number]> = {}) => ({ ref, name, system, access: 'read' as const, writable: false, ...over })
    const at = (over: Partial<KnowledgeConnection> = {}) => card({ kind: 'relay', name: 'Head office', tenant: null, clientId: null, credential: 'relay', credentialExpiresAt: null, places: [source('wiki', 'Company wiki', 'confluence'), source('sales', 'Sales', 'sharepoint'), source('plans', 'Plans', 'files')], relay, ...over }, { states: false, days: false, owner: false })
    const text = textOf(at())
    for (const part of ['Working', '1.0.0', '1 waits for an answer', 'What the relay can read', 'Company wiki', 'Confluence · wiki', 'SharePoint Server · sales', 'File share · plans', '12 files', 'An account that only the relay knows']) expect(text).toContain(part)
    expect(findings(at())).toEqual([])
    expect(buttons(at()).find(([action]) => action === 'code')).toEqual(['code', true, 'Pair another relay'])
    expect(textOf(at({ relay: { ...relay, waiting: 1_200 } }))).toContain('1,200 wait for an answer')
    // away for more than an hour: since when, in place of the bare sentence
    const away = textOf(at({ state: 'failing', lastErrorCode: 'relay_away' }))
    expect(away).toContain('The relay has not been in contact since')
    expect(away).toContain('Nothing is lost: it goes on where it stopped.')
    // a source it cannot read is named with what its own check found
    const closed = at({ places: [source('wiki', 'Company wiki', 'confluence', { access: 'none', problem: 'credential_refused' })] })
    expect(textOf(closed)).toContain('The sign-in was refused. Your IT looks at the account in the relay')
    expect(textOf(at({ places: [source('wiki', 'Company wiki', 'confluence', { access: 'none' })] }))).toMatch(/The relay can['’]t read Company wiki/)
    // an older version goes on, and one with an end says until when
    expect(findings(at({ relay: { ...relay, newest: '1.1.0' } }))).toEqual(['version'])
    expect(textOf(at({ relay: { ...relay, newest: '1.1.0' } }))).toContain('It goes on working.')
    expect(textOf(at({ relay: { ...relay, newest: '2.0.0', endsAt: '2027-03-01T00:00:00.000Z' } }))).toMatch(/works until .*2027/)
    // an order it turned down by its own file
    const refused = at({ relay: { ...relay, refused: { at: '2026-12-22T11:00:00.000Z', source: 'Company wiki', reason: 'host_not_listed' } } })
    expect(findings(refused)).toEqual(['refused'])
    expect(textOf(refused)).toContain('The relay did not read Company wiki on')
    // while it is paused no code is made, and nothing is found; with the switch off only pausing and removing are left
    const paused = at({ state: 'paused', relay: { ...relay, newest: '1.1.0' } })
    expect(findings(paused)).toEqual([])
    expect(buttons(paused).find(([action]) => action === 'code')?.[1]).toBe(false)
  })

  test('SRC-10: the code is shown with its command and the address until it was used or is over', () => {
    const made = { code: 'ABCD-EFGH-JKLM-NPQR', expiresAt: '2026-12-22T12:15:00.000Z' }
    const shown = (stand: 'open' | 'paired' | 'over') => textOf(render(<PairingCode made={made} stand={stand} origin="https://app.example.test" />))
    for (const part of ['ABCD-EFGH-JKLM-NPQR', 'nexgile-relay pair ABCD-EFGH-JKLM-NPQR', 'https://app.example.test', 'The code works once, until']) expect(shown('open')).toContain(part)
    expect(shown('paired')).toContain('The relay is paired.')
    expect(shown('over')).toContain('does not work any more')
    for (const stand of ['paired', 'over'] as const) expect(shown(stand)).not.toContain('ABCD')
  })

  test('names that try to be markup are text', () => {
    const html = card({ name: '<img src=x onerror=alert(1)>', places: [{ ref: 'https://fabrikam.sharepoint.com/sites/a', name: '<script>alert(1)</script>', access: 'none', writable: false }] })
    expect(html).not.toMatch(/<img|<script/)
    expect(textOf(html)).toContain('No access to site <script>alert(1)</script>')
  })
})

describe('who may open the files there', () => {
  const place = (name: string, readers?: 'all' | 'people' | 'none', writable = false) => ({ ref: `${SITE}/${name}`, name, access: 'read' as const, writable, ...(readers ? { readers } : {}) })

  test('nothing is said where all is told, and before a check looked', () => {
    expect(findings(card({ places: [place('A', 'all'), place('B')], missingReaderRights: [] }))).toEqual([])
    expect(findings(card({ places: [place('A')] }))).toEqual([])
  })

  test('a place that cannot be read has its problem to say, and not that nobody tells who may open its files', () => {
    const closed = { ...place('Wiki', 'none'), access: 'none' as const, system: 'confluence' as const, problem: 'host_not_listed' }
    expect(findings(card({ kind: 'relay', places: [closed] }))).not.toContain('readers')
    expect(textOf(card({ kind: 'relay', places: [closed, place('Drawings', 'none')] }))).toContain('who may open files in: Drawings.')
  })

  test('what is missing, by its name and by place, and what it is for; no fault of the connection', () => {
    const html = card({ missingReaderRights: ['User.ReadBasic.All'], places: [place('A', 'none'), place('B', 'people', true), place('C', 'all', true)] })
    expect(findings(html)).toEqual(['readers'])
    const text = textOf(html)
    for (const part of ['a right is missing: User.ReadBasic.All.', 'who may open files in: A.', 'read no copies from: B.', 'signs in with a certificate', 'could also change files in: B, C.', 'This matters only for copies that the same people read']) expect(text).toContain(part)
    expect(text).not.toContain('This connection could do more than read')
    expect(findings(card({ state: 'paused', missingReaderRights: ['User.ReadBasic.All'] }))).toEqual([])
  })

  test('a role that writes and tells us nothing is too much, as before', () => {
    expect(findings(card({ places: [place('A', 'none', true)] }))).toEqual(['excess', 'readers'])
    expect(excessOf({ excessRights: [], places: [place('A', 'none', true), place('B', 'people', true), place('C', undefined, true)] })).toEqual({ rights: [], places: ['A', 'C'] })
  })

  test('Google Drive says it in its own words: a weaker role, and groups', () => {
    const google = { kind: 'google_drive' as const, tenant: null, clientId: null, account: 'nexgile-reader@fabrikam-docs.iam.gserviceaccount.test', credential: 'key' as const, credentialExpiresAt: null }
    const html = card({ ...google, missingReaderRights: ['Groups Reader'], places: [place('Handbook', 'none'), place('Team', 'people', true)] })
    expect(findings(html)).toEqual(['readers'])
    const text = textOf(html)
    for (const part of ['a right is missing: Groups Reader.', 'Google tells only a Contributor, or a stronger role, who may open files. The account has a weaker role in: Handbook.', 'people who are let in by one read no copies from: Team.', 'could also change files in: Team.']) expect(text).toContain(part)
    for (const other of ['certificate', 'groups of a site', 'administrators of the space']) expect(text).not.toContain(other)
    expect(findings(card({ ...google, missingReaderRights: [], places: [place('Handbook', 'all')] }))).toEqual([])
    // more than a Contributor: too much, though we are told; and said once
    const manager = card({ ...google, missingReaderRights: [], places: [{ ...place('Handbook', 'all', true), tooStrong: true }] })
    expect(findings(manager)).toEqual(['excess'])
    expect(textOf(manager)).toContain('“Viewer” is enough, or “Contributor” when the same people are to read the copies.')
  })

  test('Confluence says it in its own words', () => {
    const wiki = { tenant: null, clientId: null, address: 'https://wiki.fabrikam.test', credential: 'token' as const, places: [place('Shop', 'none')] }
    expect(textOf(card({ ...wiki, kind: 'confluence_datacenter' }))).toContain('Confluence tells only its administrators who may see: Shop.')
    expect(textOf(card({ ...wiki, kind: 'confluence_cloud', missingReaderRights: ['read:group:confluence'] }))).toContain('The account is not told who may see: Shop.')
  })
})

describe('what the administrator gives', () => {
  test('one sentence for each right of the kind, and no other right; the guide opens beside the app, and its address is copied', () => {
    for (const kind of KNOWLEDGE_CONNECTION_KINDS) {
      const html = render(<RightsExplained kind={kind} origin="https://app.example.test" />)
      const rows = [...html.matchAll(/data-right="([^"]+)"><dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]*)<\/dd>/g)]
      expect(rows.map(([, right]) => right!.replace('&gt;', '>').replace('&amp;', '&'))).toEqual([...KNOWLEDGE_CONNECTION_RIGHTS[kind], ...(KNOWLEDGE_CONNECTION_PLACE_RIGHTS[kind] ? [KNOWLEDGE_CONNECTION_PLACE_RIGHTS[kind]] : []), ...KNOWLEDGE_READER_RIGHTS[kind], ...(KNOWLEDGE_READER_PLACE_RIGHTS[kind] ? [KNOWLEDGE_READER_PLACE_RIGHTS[kind]] : []), ...KNOWLEDGE_COMPANY_RIGHTS[kind]])
      expect(html.includes('data-company-rights')).toBe(kind === 'sharepoint' || kind === 'google_drive' || kind === 'confluence_cloud')
      // SRC-6.3: what only copied permissions need stands apart, and is said to be left out otherwise
      expect(html.includes('data-reader-rights')).toBe(kind === 'sharepoint' || kind === 'google_drive' || kind === 'slack' || kind.startsWith('confluence'))
      if (html.includes('data-reader-rights')) expect(html.indexOf('data-reader-rights')).toBeGreaterThan(html.indexOf(`data-right="${KNOWLEDGE_CONNECTION_PLACE_RIGHTS[kind]!.replace('&', '&amp;')}"`))
      for (const [, right, name, sentence] of rows) {
        expect(name).toBe(right)
        expect(sentence).toMatch(/^[A-Z].{20,}\.$/)
      }
      expect(html).toContain(`href="/guides/${CONNECTION_GUIDES[kind]}" target="_blank" rel="noopener"`)
      expect(textOf(html)).toContain('Send your IT the guide.')
      expect(textOf(html)).toContain('Copy its address')
    }
  })
})

describe('the form', () => {
  const props = (over: Partial<ConnectionForm>, more: Partial<FormFieldsProps> = {}): FormFieldsProps => ({ id: 'f', form: { ...emptyForm(), ...over }, problems: {}, busy: false, onChange: nothing, onLeave: nothing, ...more })
  const all = (p: FormFieldsProps) => render(<><NameField {...p} /><AddressFields {...p} /><CredentialFields {...p} /><PlacesField {...p} /></>)
  const fields = (html: string) => [...html.matchAll(/data-connection-field="(\w+)"/g)].map(([, field]) => field)

  test('the name of a connection to tickets does not speak of files, of which none come from it', () => {
    for (const kind of ['jira_cloud', 'jira_datacenter', 'azure_devops'] as const) expect(textOf(render(<NameField {...props({ kind })} />))).toContain(en('web.settings.connections.form.nameHintTickets'))
    expect(textOf(render(<NameField {...props({ kind: 'confluence_cloud' })} />))).toContain(en('web.settings.connections.form.nameHint'))
  })

  test('asks for what the kind needs, and for a certificate not when it ends', () => {
    expect(fields(all(props({})))).toEqual(['name', 'tenant', 'clientId', 'secret', 'ends', 'places'])
    expect(fields(all(props({ proof: 'certificate' })))).toEqual(['name', 'tenant', 'clientId', 'certificate', 'privateKey', 'places'])
    expect(fields(all(props({ kind: 'confluence_cloud' })))).toEqual(['name', 'address', 'token', 'organisationKey', 'ends', 'places'])
    // SRC-17: an account that only publishes is asked for no key that finds people, nor told of rights to do so
    expect(fields(render(<CredentialFields {...props({ kind: 'confluence_cloud' })} toPublish />))).toEqual(['token', 'ends'])
    expect(render(<RightsExplained kind="confluence_cloud" origin="https://app.example.test" rights={rightsOf('confluence_cloud')} />)).not.toContain('data-reader-rights')
    for (const kind of ['confluence_datacenter', 'jira_cloud', 'jira_datacenter'] as const) expect(fields(all(props({ kind })))).toEqual(['name', 'address', 'token', 'ends', 'places'])
    // JSY-4: Azure DevOps takes an application or a token; the application stands with its credential
    const azure = (proof: 'secret' | 'certificate' | 'token') => all(props({ kind: 'azure_devops', proof }))
    expect(fields(azure('certificate'))).toEqual(['name', 'address', 'tenant', 'clientId', 'certificate', 'privateKey', 'places'])
    expect(fields(azure('secret'))).toEqual(['name', 'address', 'tenant', 'clientId', 'secret', 'ends', 'places'])
    expect(fields(azure('token'))).toEqual(['name', 'address', 'token', 'ends', 'places'])
    expect(textOf(azure('token'))).toContain('With the scopes Project and Team (Read) and Work Items (Read), and no others.')
    expect(textOf(azure('token'))).toContain('It belongs to one person')
    // DSI-5: Figma has one address, and each project chooses its files
    expect(fields(all(props({ kind: 'figma' })))).toEqual(['name', 'token', 'ends'])
    expect(textOf(all(props({ kind: 'figma' })))).toContain('A token of Figma ends after 90 days at the latest.')
    // SRC-12: so is what is shared with Notion's connection
    const notion = all(props({ kind: 'notion' }))
    expect(fields(notion)).toEqual(['name', 'token', 'ends'])
    expect(textOf(notion)).toContain('The API token of the internal connection.')
    // SRC-12: Google finds the drives of an account itself; its key is a file, chosen or pasted
    const google = all(props({ kind: 'google_drive' }))
    expect(fields(google)).toEqual(['name', 'keyFile', 'ends'])
    expect(google).toMatch(/<input[^>]*type="file"[^>]*accept="\.json,application\/json"/)
    expect(textOf(google)).toContain('Choose the file')
    // SRC-10: a relay asks for its name alone, and is offered only while relays are turned on
    expect(fields(all(props({ kind: 'relay' })))).toEqual(['name'])
    expect(render(<KindChoice kind="sharepoint" arrives={() => true} systems linear busy={false} relays onPick={nothing} />)).toContain('data-choice="kind:relay"')
    expect(render(<KindChoice kind="sharepoint" arrives={() => true} systems linear busy={false} relays={false} onPick={nothing} />)).not.toContain('data-choice="kind:relay"')
    const picked = (html: string) => [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].filter(([input]) => input.includes('checked=""')).map(([input]) => /data-choice="([^"]+)"/.exec(input)![1])
    expect(picked(render(<KindChoice kind="confluence_cloud" arrives={() => true} systems linear busy={false} relays onPick={nothing} />))).toEqual(['kind:confluence_cloud'])
    expect(picked(all(props({ proof: 'certificate' })))).toEqual(['proof:certificate'])
  })

  test('DOR-8: Linear asks for an app with its two values, or for the key of a person; it has no address, and is offered only while agents work in tickets', () => {
    const app = all(props({ kind: 'linear' }))
    expect(fields(app)).toEqual(['name', 'clientId', 'secret', 'ends', 'places'])
    for (const part of ['What does Nexgile sign in with?', 'An app of your workspace', 'Client ID', 'Client secret', 'Settings, Administration, API', 'Teams', 'such as ENG']) expect(textOf(app)).toContain(part)
    const key = all(props({ kind: 'linear', proof: 'token' }))
    expect(fields(key)).toEqual(['name', 'token', 'ends', 'places'])
    for (const part of ['A person’s API key', 'A personal API key with the permission Read, and no others.']) expect(textOf(key)).toContain(part)
    for (const html of [app, key]) expect(textOf(html)).not.toMatch(/Microsoft|Tenant|Application ID|24 months|\{\{/)
    // an app stays an app and a key a key when it is replaced, so there is nothing to choose
    expect(fields(render(<CredentialFields {...props({ kind: 'linear' })} keeps="secret" />))).toEqual(['clientId', 'secret', 'ends'])
    expect(render(<CredentialFields {...props({ kind: 'linear', proof: 'token' })} keeps="token" />)).not.toContain('data-choice="proof:')
    const offered = (linear: boolean) => [...render(<KindChoice kind="sharepoint" arrives={() => true} systems linear={linear} busy={false} relays onPick={nothing} />).matchAll(/data-choice="kind:(\w+)"/g)].map(([, kind]) => kind)
    expect(offered(true)).toEqual([...KNOWLEDGE_CONNECTION_KINDS])
    expect(offered(false)).toEqual(KNOWLEDGE_CONNECTION_KINDS.filter((kind) => kind !== 'linear'))
    const rights = render(<RightsExplained kind="linear" origin="https://app.example.test" />)
    expect([...rights.matchAll(/data-right="([^"]+)"/g)].map(([, right]) => right)).toEqual(['read', 'Team access'])
    expect(rights).toContain('href="/guides/connect-linear"')
  })

  test('SRC-13: Slack asks for the token and the secret of its app, and is offered with Teams only while threads can be saved', () => {
    const slack = all(props({ kind: 'slack' }))
    expect(fields(slack)).toEqual(['name', 'token', 'signingSecret', 'ends'])
    for (const part of ['The “Bot User OAuth Token” of the app, which starts with xoxb-.', 'Your IT finds it in the settings of the app in Slack, under “Basic Information”.']) expect(textOf(slack)).toContain(part)
    // its credential is replaced as a whole
    expect(fields(render(<CredentialFields {...props({ kind: 'slack' })} keeps="token" />))).toEqual(['token', 'signingSecret', 'ends'])
    const offered = (chats: boolean) => [...render(<KindChoice kind="sharepoint" arrives={(kind) => chats || !['slack', 'teams'].includes(kind)} systems linear busy={false} relays onPick={nothing} />).matchAll(/data-choice="kind:(\w+)"/g)].map(([, kind]) => kind)
    expect(offered(true)).toEqual([...KNOWLEDGE_CONNECTION_KINDS])
    expect(offered(false)).toEqual(KNOWLEDGE_CONNECTION_KINDS.filter((kind) => kind !== 'slack' && kind !== 'teams'))
  })

  test('KNW-6: where people have their meetings it asks for the client of IT alone, shows the address that IT needs, and is offered only while meetings arrive', () => {
    const labels = { teams_meetings: ['Tenant', 'Application ID', 'Secret'], zoom_meetings: ['Client ID', 'Client secret'], google_meet: ['Client ID', 'Client secret'] } as const
    for (const kind of MEETING_CONNECTION_KINDS) {
      expect(fields(render(<CredentialFields {...props({ kind })} />))).toEqual(['clientId', 'secret', 'ends'])
      const whole = textOf(all(props({ kind })))
      for (const label of labels[kind]) expect(whole).toContain(label)
      expect(fields(all(props({ kind })))).toEqual(kind === 'teams_meetings' ? ['name', 'tenant', 'clientId', 'secret', 'ends'] : ['name', 'clientId', 'secret', 'ends'])
    }
    // the address stands above the form, for IT needs it before there is anything to enter
    expect(textOf(render(<MeetingsRedirect origin="https://app.example.test" />))).toContain('https://app.example.test/api/v1/oauth/system-callback')
    const offered = (meetings: boolean) => [...render(<KindChoice kind="sharepoint" arrives={(kind) => meetings || !['teams_meetings', 'zoom_meetings', 'google_meet'].includes(kind)} systems linear busy={false} relays onPick={nothing} />).matchAll(/data-choice="kind:(\w+)"/g)].map(([, kind]) => kind)
    expect(offered(true).slice(-3)).toEqual([...MEETING_CONNECTION_KINDS])
    expect(offered(false)).toEqual(KNOWLEDGE_CONNECTION_KINDS.filter((kind) => !isMeetingKind(kind)))
  })

  test('another system over MCP asks for its address, and each person signs in there; Nexgile is registered by hand only where that is needed', () => {
    const people = render(<CredentialFields {...props({ kind: 'mcp', proof: 'people' })} origin="https://app.example.test" />)
    for (const part of ['Who signs in there?', 'The agent finds for them what they may see there, and nothing else.', 'If your IT has to register Nexgile there', 'https://app.example.test/api/v1/oauth/system-callback']) expect(textOf(people)).toContain(part)
    expect(fields(people)).toEqual(['clientId', 'secret'])
    expect(people).not.toMatch(/<details[^>]*\sopen=/)
    // what the system says about the client is read at once
    const refused = render(<CredentialFields {...props({ kind: 'mcp', proof: 'people' }, { problems: { clientId: { key: 'web.settings.connections.mcp.clientNeeded' } } })} />)
    expect(refused).toMatch(/<details[^>]*\sopen=/)
    expect(textOf(refused)).toContain('Nexgile cannot make itself known there by itself.')
  })

  test('or for the token of one account, in a header of its own, or for nothing where nobody signs in', () => {
    const token = all(props({ kind: 'mcp', proof: 'token' }))
    expect(fields(token)).toEqual(['name', 'address', 'token', 'header', 'ends'])
    for (const part of ['Who signs in there?', 'One account that only reads', 'Everybody gets the same answers: what this account can see.', 'Nobody signs in there']) expect(textOf(token)).toContain(part)
    expect(fields(all(props({ kind: 'mcp', proof: 'open' })))).toEqual(['name', 'address'])
    // its sign-in is replaced by either, whatever it was
    expect(fields(render(<CredentialFields {...props({ kind: 'mcp', proof: 'open' })} keeps="open" />))).toEqual([])
    expect(render(<CredentialFields {...props({ kind: 'mcp', proof: 'open' })} keeps="open" />)).toContain('data-choice="proof:token"')
    const offered = (systems: boolean) => render(<KindChoice kind="sharepoint" arrives={() => true} systems={systems} linear busy={false} relays onPick={nothing} />).includes('data-choice="kind:mcp"')
    expect([offered(true), offered(false)]).toEqual([true, false])
    const about = render(<RightsExplained kind="mcp" origin="https://app.example.test" />)
    expect(about.match(/<li>/g)).toHaveLength(4)
    expect(about).toContain('href="/guides/connect-mcp"')
    expect(about).not.toContain('data-right=')
  })

  test('SRC-13: Teams asks for its tenant, its app and a secret or a certificate; the app itself stays when that is replaced', () => {
    expect(fields(all(props({ kind: 'teams' })))).toEqual(['name', 'tenant', 'clientId', 'secret', 'ends'])
    expect(fields(all(props({ kind: 'teams', proof: 'certificate' })))).toEqual(['name', 'tenant', 'clientId', 'certificate', 'privateKey'])
    const again = render(<CredentialFields {...props({ kind: 'teams' })} keeps="secret" />)
    expect([[...again.matchAll(/data-choice="proof:(\w+)"/g)].map(([, proof]) => proof), fields(again)]).toEqual([['secret', 'certificate'], ['secret', 'ends']])
  })

  test('SRC-13: what the IT needs for Teams: the address for its bot, and the app to download', () => {
    const html = render(<TeamsAppParts origin="https://app.example.test" clientId="" />)
    expect(textOf(html)).toContain('Messaging endpoint of the bot')
    expect(html).toMatch(/data-told="endpoint".*select-all[^>]*>https:\/\/app\.example\.test\/api\/v1\/webhooks\/teams</s)
    expect(html).toMatch(/<button[^>]*data-teams-download=""/)
    expect(html).toContain('role="status"')
    expect(textOf(html)).toContain('so enter that first')
    expect(textOf(render(<TeamsAppParts again origin="https://app.example.test" clientId="7c1d5f0e-0000-4000-a000-000000000001" />))).not.toContain('enter that first')
  })

  test('SRC-13: the text that the app in Slack is made from can be read, reached with the keyboard and copied', () => {
    const html = render(<SlackAppText origin="https://app.example.test" />)
    expect(textOf(html)).toContain('"request_url": "https://app.example.test/api/v1/webhooks/slack"')
    expect(textOf(html)).toContain('Your IT makes the app from this text')
    expect(html).toMatch(/<pre[^>]*tabindex="0"[^>]*role="region"[^>]*aria-labelledby="/i)
    expect(textOf(html)).toContain('Copy the text')
  })

  test('JSY-4: a new credential of Azure DevOps: an application stays one, by its id or another, and a token a token', () => {
    const again = (keeps: 'secret' | 'certificate' | 'token', proof: 'secret' | 'certificate' | 'token' = keeps) => render(<CredentialFields {...props({ kind: 'azure_devops', proof })} keeps={keeps} />)
    const offered = (html: string) => [...html.matchAll(/data-choice="proof:(\w+)"/g)].map(([, proof]) => proof)
    expect([offered(again('secret')), fields(again('secret'))]).toEqual([['certificate', 'secret'], ['clientId', 'secret', 'ends']])
    expect([offered(again('certificate')), fields(again('certificate'))]).toEqual([['certificate', 'secret'], ['clientId', 'certificate', 'privateKey']])
    expect([offered(again('token')), fields(again('token'))]).toEqual([[], ['token', 'ends']])
    const sharePoint = render(<CredentialFields {...props({})} keeps="certificate" />)
    expect([offered(sharePoint), fields(sharePoint)]).toEqual([['secret', 'certificate'], ['secret', 'ends']])
  })

  test('a secret and a token are typed hidden and offered to no password manager; every field has its label and its hint', () => {
    for (const p of [props({}), props({ kind: 'confluence_cloud' }), props({ kind: 'google_drive' }), props({ kind: 'notion' }), props({ kind: 'slack' }), props({ kind: 'teams' })]) {
      const html = all(p)
      const hidden = html.match(/<(?:input|textarea)[^>]*data-connection-field="(?:secret|token|organisationKey|signingSecret|keyFile)"[^>]*>/g)!
      expect(hidden).toHaveLength(p.form.kind === 'confluence_cloud' || p.form.kind === 'slack' ? 2 : 1)
      for (const input of hidden) {
        if (p.form.kind !== 'google_drive') expect(input).toContain('type="password"')
        expect(input.toLowerCase()).toContain('autocomplete="off"')
      }
      for (const field of fields(html)) {
        expect(html).toContain(`for="f-${field}"`)
        expect(html).toContain(`id="f-${field}-hint"`)
      }
    }
  })

  test("a field's problem is said beside it and tied to it", () => {
    const html = all(props({ tenant: 'x' }, { problems: { tenant: { key: 'web.settings.connections.form.tenantInvalid' }, places: { key: 'web.settings.connections.form.siteInvalid', values: { place: '<b>x</b>' } } } }))
    expect(textOf(html)).toContain('Enter the tenant’s ID or one of its domain names.')
    expect(textOf(html)).toContain('<b>x</b> is not the address of a SharePoint site.')
    for (const field of ['tenant', 'places']) {
      const input = html.match(new RegExp(`<(?:input|textarea)[^>]*data-connection-field="${field}"[^>]*>`))![0]
      expect(input).toContain('aria-invalid="true"')
      expect(input).toContain(`f-${field}-error`)
    }
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(2)
  })

  test('nothing can be changed while it is sent', () => {
    const html = all(props({ proof: 'certificate' }, { busy: true }))
    for (const input of html.matchAll(/<(?:input|textarea|fieldset)[^>]*>/g)) if (!input[0].includes('type="radio"')) expect(input[0]).toContain('disabled=""')
  })
})

describe('the questions', () => {
  test('a credential that could do more: what it could do, and that going back is better', () => {
    const html = render(<ExcessQuestion kind="sharepoint" excess={{ rights: ['Sites.ReadWrite.All'], places: ['Handbook', '<b>HR</b>'] }} />)
    expect(html).toContain('role="alert"')
    for (const part of ['Sites.ReadWrite.All', 'The app can also change files in: Handbook, <b>HR</b>.', 'It is better to go back and ask your IT for one that only reads.']) expect(textOf(html)).toContain(part)
    // only what was found is said
    expect(textOf(render(<ExcessQuestion kind="confluence_datacenter" excess={{ rights: [], places: ['Shop'] }} />))).not.toContain('rights Nexgile does not need')
  })

  test('removing asks what happens to the copies with their number, and picks nothing for the person', () => {
    const html = render(<CopiesQuestion kind="sharepoint" files={128} value={null} busy={false} onPick={nothing} />)
    for (const part of ['What happens to the 128 files that were copied from it?', 'Keep the copies', '“No longer connected”', 'Delete 128 files', 'cannot be undone']) expect(textOf(html)).toContain(part)
    expect(html.match(/type="radio"/g)).toHaveLength(2)
    expect(html).not.toContain('checked=""')
    expect(textOf(render(<CopiesQuestion kind="sharepoint" files={1} value="keep" busy={false} onPick={nothing} />))).toContain('What happens to the 1 file that was copied from it?')
    // of a Jira these are tickets, and there can be many
    const tickets = render(<CopiesQuestion kind="jira_cloud" files={40_000} value={null} busy={false} onPick={nothing} />)
    for (const part of ['What happens to the 40,000 tickets that were copied from it?', 'Delete 40,000 tickets']) expect(textOf(tickets)).toContain(part)
    expect(textOf(render(<CopiesQuestion kind="jira_datacenter" files={0} value="keep" busy={false} onPick={nothing} />))).toContain('Copies that were kept when a project was removed before stay.')
    // without a copy there is no question, and copies that were kept of a place removed before are not denied
    const none = render(<CopiesQuestion kind="sharepoint" files={0} value="keep" busy={false} onPick={nothing} />)
    expect(none).not.toContain('type="radio"')
    expect(textOf(none)).toContain('No files are read through it now. Copies that were kept when a place was removed before stay.')
    expect(textOf(render(<CopiesQuestion kind="figma" files={0} value="keep" busy={false} onPick={nothing} />))).toContain('Frames of files that were taken off a Specs project before stay')
  })
})
