/**
 * One of each kind of setting, as a program writes it (CLI-10): what is made, and what it is changed to. Kinds whose page asks a system outside
 * (a Git server, a document system, a database) are in outside.integration.ts. `every-setting.test.ts` fails when a kind stands in neither.
 */
import { DEFAULT_APPROVAL_POLICY, type SettingsKind } from '@nexgile/platform-client'
import { REQUIREMENT_CASE_IDS } from '@nexgile/spec-model/requirement-cases'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { A, ctx, member, w } from './settings-world.ts'

export interface Sample {
  /** What is made; left out where the setting is there from the start. */
  create?: Record<string, unknown>
  /** The one that is changed where nothing is made: its id. */
  id?: string
  /** From what it is: a switch is turned. */
  change?: Record<string, unknown> | ((is: any) => Record<string, unknown>)
  /** Who may do it: an owner where an admin is not enough. */
  owner?: true
}

const TURNED = (is: { enabled: boolean }) => ({ enabled: !is.enabled })

let made = 0
/** A word of the company map, as its file says it. It rests on no source. */
export const wordOf = (id: string, title = 'Gross margin') => ({ id, title, description: 'What is left of the turnover.', source: { kind: 'person', ref: 'Finance' }, owner: 'role:head-of-finance', valid: { from: '2026-01-01', until: null } })

export async function repository(orgId = A(), name = `cfg-${made + 1}/repo`): Promise<{ id: string; name: string; installationId: string }> {
  const [k, now, installationId, id] = [++made, new Date(w.clock.now), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installationId}, ${orgId}, 'github', ${String(55_000_000 + k)}, ${`cfg-${k}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${installationId}, 'github', ${String(56_000_000 + k)}, ${name}, 'main', true, ${`http://127.0.0.1:4110/${name}`}, ${`http://127.0.0.1:4110/${name}.git`}, ${now})`
  return { id, name, installationId }
}
export async function group(name: string, people: readonly Pick<Person, 'userId'>[], orgId = A()): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_groups (id, org_id, name, description) values (${id}, ${orgId}, ${name}, '')`
  for (const p of people) await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${orgId}, ${id}, ${p.userId})`
  return id
}
export async function project(key: string, orgId = A(), owner: Person = ctx.members.A.owner): Promise<string> {
  const [id, now] = [Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin.begin(async (tx) => {
    await tx`insert into spec_projects (id, org_id, name, key, visibility, created_by, created_at, updated_at) values (${id}, ${orgId}, ${`Project ${key}`}, ${key}, 'organisation', ${owner.userId}, ${now}, ${now})`
    await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${orgId}, ${id}, ${owner.userId}, 'owner')`
  })
  return id
}

export const SAMPLES: Partial<Record<SettingsKind, () => Promise<Sample>>> = {
  organization: async () => ({ id: 'org', change: { name: 'Acme in code' } }),
  language: async () => ({ id: 'org', change: { language: 'de' } }),
  'time-zone': async () => ({ id: 'org', change: { timeZone: 'Europe/Zurich' } }),
  messages: async () => ({ id: 'org', change: { shows: 'waits' } }),
  invitations: async () => ({ create: { email: uniqueEmail('invited'), role: 'viewer', sendEmail: false } }),
  members: async () => ({ id: (await member('changed')).userId, change: { role: 'editor' } }),
  groups: async () => {
    const [one, two, three] = [await member('one'), await member('two'), await member('three')]
    return { create: { name: `Team ${++made}`, description: 'Made in code', people: [one.userId, two.userId] }, change: { description: 'Another one', people: [two.userId, three.userId] } }
  },
  roles: async () => ({ create: { name: `Reader of the log ${++made}`, description: '', madeFrom: 'viewer', rights: ['audit.read'] }, change: { rights: ['audit.read', 'usage.read'], description: 'Of the works council' } }),
  guests: async () => ({ id: 'org', change: { allowedDomains: ['partner.test'] } }),
  git: async () => ({ id: 'org', change: { agentReadsPersonAccess: true } }),
  reviews: async () => ({ id: (await repository()).id, change: { isOn: true, strictness: 'must', authorsNot: ['a-bot'] } }),
  wiki: async () => ({ id: 'org', change: (is) => ({ isAutomatic: !is.isAutomatic, monthlyUsd: 40 }) }),
  'repository-wikis': async () => ({ id: (await repository()).id, change: { audience: 'New colleagues' } }),
  'repository-names': async () => ({ id: 'org', change: { nameRule: 'kebab' } }),
  secrets: async () => ({ create: { name: `NPM_TOKEN_${++made}`, kind: 'env', value: guardedValue() }, change: { value: guardedValue(), shareWithWorkspaces: true } }),
  network: async () => ({ id: 'org', change: { allowedHosts: ['packages.example.com', '*.example.org'].sort() } }),
  containers: async () => ({ id: 'org', change: (is) => ({ isOn: !is.isOn }) }),
  'file-limit': async () => ({ id: 'org', change: { mb: 200 } }),
  previews: async () => ({ id: 'org', change: { owners: 'org', days: 3 } }),
  'published-pages': async () => ({ id: 'org', change: { reach: 'people', days: 30 } }),
  'own-computers': async () => ({ id: 'org', change: { reach: 'read' } }),
  'ssh-access': async () => ({ id: 'org', change: { ownKeys: true } }),
  'shared-chats': async () => ({ id: 'org', change: { most: 'read' } }),
  'ai-connections': async () => ({
    create: { slug: `models-${++made}`, name: 'Our models', presetId: 'deepseek', providerType: 'pi', models: ['deepseek-chat'], defaultModel: 'deepseek-chat', apiKey: guardedValue(), workspaceScope: 'all' },
    change: { name: 'Our own models', apiKey: guardedValue() },
  }),
  'ai-use': async () => ({ id: 'org', change: { usesAi: false } }),
  'ai-policy': async () => ({ id: 'org', change: { allowBypassPermissions: false } }),
  'ai-models': async () => ({ id: 'org', change: {} }),
  'ai-hosted-model': async () => ({ id: 'org', change: TURNED }),
  dictation: async () => ({ id: 'org', change: { place: { kind: 'browser' } } }),
  talk: async () => ({ id: 'org', change: { minutesPerDay: 30 } }),
  helpers: async () => ({ id: 'org', change: { atOnce: 2 } }),
  'cowork-specs': async () => ({ id: 'org', change: TURNED }),
  'web-search': async () => ({ id: 'org', change: TURNED }),
  pictures: async () => ({ id: 'org', change: TURNED }),
  'skills-library': async () => ({ id: 'org', change: (is) => ({ reviewRequired: !is.reviewRequired }) }),
  budgets: async () => ({ create: { scope: 'person', userId: (await member('spender')).userId, work: 'all', period: 'month', amountUsd: 50, warnPercent: 80 }, change: { amountUsd: 75 } }),
  'group-budgets': async () => ({ create: { groupId: await group(`Spenders ${++made}`, []), share: 'shared', work: 'all', period: 'month', amountUsd: 600, warnPercent: 80, ownerId: null }, change: { amountUsd: 800 } }),
  'budget-raises': async () => ({ id: 'org', change: { on: true, amountUsd: 20 } }),
  'agent-limits': async () => ({ id: 'org', change: { requestUsd: 5 } }),
  'signing-keys': async () => ({ create: { account: { name: `Nexgile agents ${++made}`, email: `agents-${made}@acme.test` } }, change: { account: { name: 'The agents', email: 'agents@acme.test' } } }),
  'comment-commands': async () => ({ id: (await repository()).id, change: { isOn: false, budgetUsd: 2.5 } }),
  'message-rules': async () => ({
    create: { name: `No customer numbers ${++made}`, what: { kind: 'pattern', pattern: 'KD-[0-9]{6}' }, then: 'hide', on: true, setId: null },
    change: { what: { kind: 'words', words: ['Heron', 'Project Blue'] }, then: 'refuse', on: false },
  }),
  'message-rules-for-all': async () => ({ id: 'org', change: { contact: 'the data protection officer', exceptions: ['acme.test', 'support@acme.test'] } }),
  'rule-sets': async () => ({ create: { name: `Careful ${++made}`, description: '', ready: null, rules: { mode: 'ask' } }, change: { rules: { mode: 'safe' } } }),
  'personal-secrets': async () => ({ id: 'org', change: { names: ['MY_*'], wins: 'organization' } }),
  'cloud-sign-ins': async () => ({
    create: { name: `our-amazon-${++made}`, settings: { cloud: 'aws', role: 'arn:aws:iam::111122223333:role/nexgile-readonly', region: 'eu-central-1' }, repositoryIds: [(await repository()).id] },
    change: { minutes: 5, outside: true },
  }),
  'plugin-rules': async () => ({ id: 'org', change: { allowed: 'list' } }),
  'personal-data': async () => ({ id: 'org', change: {} }),
  'secret-files': async () => ({ id: 'org', change: TURNED }),
  recordings: async () => ({ id: 'org', change: TURNED }),
  'real-test-data': async () => ({ id: 'org', change: TURNED }),
  'accept-one-by-one': async () => ({ id: 'org', change: TURNED }),
  labels: async () => ({ create: { name: `Internal ${++made}`, origin: 'own', rule: 'search_only' }, change: { asks: true } }),
  'label-defaults': async () => ({ id: 'org', change: { everyConfluenceLabel: true } }),
  'approval-templates': async () => ({ create: { name: `Two people ${++made}`, policy: DEFAULT_APPROVAL_POLICY }, change: { name: `Two other people ${made}` } }),
  'spec-templates': async () => ({ id: 'spec-tasks', change: { markdown: '# Tasks\n\n- [ ] The first one\n' } }),
  'requirement-cases': async () => ({ id: 'org', change: { cases: [...REQUIREMENT_CASE_IDS.map((id) => ({ id, on: id !== 'no_right' })), { id: Bun.randomUUIDv7(), on: true, name: 'At night', question: 'What happens at night?', example: '', notNeeded: '' }] } }),
  'spec-terms': async () => ({ create: { term: `customer ${++made}`, meaning: 'Whoever bought something', avoid: ['client'], language: 'en' }, change: { meaning: 'Whoever has an account', codeName: 'Customer' } }),
  'spec-topics': async () => ({ create: { name: `Works council ${++made}`, question: 'Does the works council agree?', examples: ['It agrees.', 'It was asked.'], systems: ['internal_tool'], words: ['council'] }, change: { question: 'Did the works council agree?' } }),
  'quality-entries': async () => ({ create: { productEntry: 'answer-time', isHidden: true, entry: null }, change: { isHidden: false } }),
  standards: async () => ({ id: 'org', change: { enabled: true } }),
  'company-map-entries': async () => ({ create: { kind: 'word', content: wordOf(`word-${++made}`) }, change: (is) => ({ content: { ...(is.content as object), title: 'Another name', description: 'Said in another way.' } }) }),
  'public-code': async () => ({ id: 'org', change: { isOn: true, rules: { permissive: 'nothing', weak: 'note', strong: 'rewrite', unknown: 'rewrite' }, allowed: ['acme-kit', 'org.acme:core'] } }),
  security: async () => ({ id: 'org', change: { repairsAtOnce: 2 } }),
  environments: async () => ({ create: { name: null, repositoryId: (await repository()).id, folder: '', description: null, resourceClass: 'small', timeZone: 'Europe/Zurich' }, change: { timeZone: 'Europe/Berlin' } }),
  'machine-pools': async () => ({ create: { name: `Pool ${++made}`, usedBy: 'asked', repositoryIds: [], userIds: [], onlyHere: false, whenFull: 'wait' }, change: { name: `Another pool ${made}` } }),
  'automation-pause': async () => ({ id: 'org', change: { isPaused: true } }),
}
