/**
 * One of each kind of setting that needs a system outside, or something that a person connected before (CLI-10): a Git server, Figma, a wiki and a
 * scanner, all made up, behind a network of their own. What a person connects is there as the tests of the separation of organisations make it.
 */
import type { RouteId, SettingsKind } from '@nexgile/platform-client'
import { createFakeConfluence } from '../../../../test/fakes/fake-confluence.ts'
import { createFakeFigma, FIGMA_HOSTS } from '../../../../test/fakes/fake-figma.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { createFakeSonar } from '../../../../test/fakes/fake-scanners.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import type { OrgsWorld } from '../../../../test/helpers/two-orgs.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { ISOLATION_FIXTURES } from '../../../../test/isolation-fixtures.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { openHosts } from '../../../studio/skills/from/__tests__/open-world.ts'
import { below, market, pluginFolder } from '../../org-plugins/__tests__/folders.ts'
import { group, project, repository, type Sample } from './samples.ts'
import { ctx, everything, create as make, member, w } from './settings-world.ts'

/** The keys of the made-up systems; `next` takes the place of the first. The world looks for them at the end in every answer, log, job and row of the audit log. */
export const KEYS = { gitlab: guardedValue(), next: guardedValue(), people: guardedValue(), figma: guardedValue(), wiki: guardedValue(), sonar: guardedValue(), application: guardedValue(), otherApplication: guardedValue(), examples: guardedValue() } as const
let gitlab: FakeGitLab
let server: SourceServer
let open: Awaited<ReturnType<typeof openHosts>>
/** Plugins that anybody can read on a made-up Git host, and the marketplace beside them. */
const PLUGINS = 'https://github.com/acme/plugins'
const MARKETPLACE = 'https://github.com/acme/marketplace'

export async function outsideDeps(world: OrgsWorld): Promise<Partial<AppDeps>> {
  const now = () => world.clock.now
  const [figma, wiki, sonar] = [createFakeFigma({ now }), createFakeConfluence({ product: 'datacenter', now }), createFakeSonar({ host: 'sonar.fabrikam.test', now })]
  figma.token(KEYS.figma, { account: 'Nexgile' })
  wiki.space('SPECS', 'Approved specs').addPage({ title: 'Home' })
  wiki.token(KEYS.wiki, { account: wiki.person('Publisher', 'publisher@fabrikam.test', { writes: ['SPECS'] }) })
  sonar.token(KEYS.sonar, { administer: true })
  server = await serveSources([figma, wiki, sonar], { now })
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addProject({ id: 8001, path: 'app', groupId: 77 })
  gitlab.addProject({ id: 8002, path: 'people', groupId: 77 })
  gitlab.addToken(KEYS.people, { kind: 'project', targetId: 8002, scopes: ['read_api', 'read_repository', 'write_repository'] })
  gitlab.addProject({ id: 8003, path: 'examples', groupId: 77 })
  gitlab.addToken(KEYS.examples, { kind: 'project', targetId: 8003, scopes: ['read_api', 'read_repository', 'write_repository'] })
  for (const token of [KEYS.gitlab, KEYS.next]) gitlab.addToken(token, { kind: 'project', targetId: 8001, scopes: ['read_api', 'read_repository', 'write_repository'] })
  gitlab.people.oauth.register({ clientId: 'an-application', secret: KEYS.application, redirectUris: [], scopes: ['api'] })
  gitlab.people.oauth.register({ clientId: 'another-application', secret: KEYS.otherApplication, redirectUris: [], scopes: ['api'] })
  open = await openHosts(world.clock)
  open.hosts.add('github.com', 'acme/plugins', { ...below('tickets', pluginFolder('tickets')), ...below('house-style', pluginFolder('house-style')) })
  open.hosts.add('github.com', 'acme/marketplace', { ...market('acme', [{ name: 'words', source: './words' }]), ...below('words', pluginFolder('words')) })
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  for (const host of [...Object.values(FIGMA_HOSTS), 'confluence.fabrikam.test', 'sonar.fabrikam.test']) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  const fetchRules = { resolve: net.resolve, fetch: net.fetch, timeoutMs: 5000 }
  return { gitTokens: { ...world.deps.gitTokens, fetchRules }, knowledgeConnections: { ...world.deps.knowledgeConnections, fetchRules } }
}
export async function closeOutside(): Promise<void> {
  gitlab?.stop()
  await open?.close()
  await server?.stop()
}

/** What the fixture of a page's route puts there: the ids that it would be asked with. */
export async function thereFor(route: RouteId): Promise<Record<string, string>> {
  const fixture = ISOLATION_FIXTURES[route]
  if (!('setup' in fixture) || !fixture.setup) throw new Error(`${route} has no fixture that makes something`)
  return (await fixture.setup(ctx)).input.params as Record<string, string>
}

let made = 0
export const OUTSIDE: Partial<Record<SettingsKind, () => Promise<Sample>>> = {
  'role-holders': async () => {
    const role = await make(await everything(), 'roles', { name: `Held ${++made}`, description: '', madeFrom: 'viewer', rights: ['audit.read'] })
    return { create: { roleId: role.id, holder: 'person', holderId: (await member('holder')).userId } }
  },
  'company-domain': async () => ({ id: 'org', change: { role: 'editor' } }),
  'single-sign-on': async () => ({ id: 'org' }),
  'git-connections': async () => ({ create: { provider: 'gitlab', baseUrl: 'https://gitlab.test', label: 'GitLab in code', access: { token: KEYS.gitlab } }, change: { access: { token: KEYS.next } } }),
  'git-sign-ins': async () => {
    // only of a server that is connected
    await make(await everything(), 'git-connections', { provider: 'gitlab', baseUrl: 'https://gitlab.test', label: 'GitLab for people', access: { token: KEYS.people } })
    return { create: { baseUrl: 'https://gitlab.test', clientId: 'an-application', clientSecret: KEYS.application }, change: { clientId: 'another-application', clientSecret: KEYS.otherApplication } }
  },
  // of a server that cannot be asked which repositories it has: then they are named
  repositories: async () => ({ id: (await thereFor('git.connections.repositories.remove')).repositoryId! }),
  'approval-rules': async () => ({
    create: { repositoryId: (await repository()).id, paths: ['docs/**'], maxLines: 50, authors: [], checks: [], maxPerDay: 10, state: 'watch' },
    change: { maxLines: 40, state: 'off' },
  }),
  'repository-templates': async () => {
    const { installationId, name } = await repository()
    return { create: { installationId, fullName: name, purpose: 'For services', usableBy: 'project_admins' }, change: { purpose: 'For every service' } }
  },
  'network-systems': async () => ({ id: (await thereFor('network.systems.setAccess')).systemId!, change: { openFor: 'all' } }),
  addresses: async () => ({ id: 'org', change: { ask: 'The network team' } }),
  'knowledge-connections': async () => ({ create: { kind: 'figma', name: 'Design in code', credential: { token: KEYS.figma } }, change: { name: 'Another name', isPaused: true } }),
  'knowledge-sources': async () => {
    const id = (await thereFor('specs.knowledgeConnections.readers.set')).sourceId!
    // the organisation's own, and not one of a project
    await w.t.admin`update knowledge_files set project_id = null where source_id = ${id}`
    await w.t.admin`update knowledge_sources set project_id = null, state = 'active' where id = ${id}`
    return { id, change: { syncEveryMinutes: 240, readers: 'people', people: [ctx.members.A.editor.userId], onlyProjects: [await project(`LIB${++made}`)] } }
  },
  'person-sources': async () => ({ id: (await thereFor('personSources.update')).sourceId!, change: { mode: 'both' } }),
  'outside-actions': async () => ({ id: 'org', change: { kinds: ['ticket_create'] } }),
  'publish-targets': async () => ({
    create: { kind: 'confluence_datacenter', name: 'The wiki', address: 'https://confluence.fabrikam.test', place: 'https://confluence.fabrikam.test/display/SPECS', credential: { token: KEYS.wiki } },
    change: { credential: { token: KEYS.wiki }, credentialExpiresAt: new Date(w.clock.now + 90 * 86_400_000).toISOString() },
  }),
  'data-connections': async () => ({
    create: { name: `Sales ${++made}`, about: '', system: 'postgresql', way: 'password', settings: { host: 'db.example.com', database: 'sales', user: 'reader' }, secret: { password: guardedValue() } },
    change: { about: 'The orders of the shop' },
  }),
  'chat-programs': async () => ({ id: (await thereFor('chatPrograms.update')).programId!, change: { isPaused: true } }),
  'chat-rooms': async () => ({ id: (await thereFor('chatPrograms.updateRoom')).roomId!, change: { who: 'editors' } }),
  'ticket-answers': async () => ({ id: 'org', change: (is) => ({ report: !is.report }) }),
  'ticket-starts': async () => ({ id: (await thereFor('ticketStarts.update')).trackerId!, change: { roles: ['owner'] } }),
  'group-choices': async () => {
    const who = await member('in-two-groups')
    const groups = [await group(`First ${++made}`, [who]), await group(`Second ${made}`, [who])]
    for (const groupId of groups) await make(await everything(), 'group-budgets', { groupId, share: 'shared', work: 'all', period: 'month', amountUsd: 600, warnPercent: 80, ownerId: null })
    return { id: who.userId, change: { groupId: groups[1] } }
  },
  'rule-places': async () => {
    const set = await make(await everything(), 'rule-sets', { name: `Placed ${++made}`, description: '', ready: null, rules: { mode: 'ask' } })
    return { create: { setId: set.id, place: 'group', placeId: await group(`Placed ${made}`, []), workspaceId: null } }
  },
  plugins: async () => ({ create: { name: 'tickets', address: PLUGINS, path: 'tickets' }, change: { standing: 'allowed' } }),
  'plugin-marketplaces': async () => ({ create: { address: MARKETPLACE }, change: { standing: 'forbidden' } }),
  'security-sources': async () => ({ create: { kind: 'sonarqube', address: 'https://sonar.fabrikam.test', key: KEYS.sonar }, change: { isPaused: true } }),
  'security-projects': async () => ({ id: (await thereFor('security.sources.project')).projectId!, change: { isOn: false } }),
  'security-searches': async () => ({ id: `${(await repository()).id}-slow_places`, change: { atNight: true, limitUsd: 9 } }),
  'incident-agents': async () => {
    const repositoryIds = [(await repository()).id]
    return {
      create: { name: `Looks into it ${++made}`, projectIds: [await project(`INC${made}`)], repositoryIds, timeZone: 'Europe/Zurich', tell: 'webhook', address: `https://chat.fabrikam.test/hook/${guardedValue()}` },
      change: { perDay: 5, tell: 'nobody' },
    }
  },
  automations: async () => ({
    create: { projectId: await project(`AUT${++made}`), name: `Read what came ${made}`, isOn: true, triggers: [{ type: 'knowledge_file_added' }], action: { type: 'cloud_task', prompt: 'Read the new file.' } },
    change: { name: `Read it ${made}`, isOn: false },
  }),
}
