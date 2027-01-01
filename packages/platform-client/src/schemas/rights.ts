/**
 * The rights that an organisation puts together its own roles from (CTL-3, docs/cloud/roles.md).
 *
 * A right opens actions of `authorize()` (apps/platform-api/src/authz/policy.ts). Each action is opened by exactly one right, or
 * every member has it (`EVERY_MEMBER_ACTIONS`), or it stays with the built-in roles (`BUILT_IN_ONLY_ACTIONS`):
 * `apps/platform-api/src/authz/__tests__/rights.test.ts` fails for one that is in none of the three. The rights of a built-in role are the
 * ones whose actions it has (`rightsOfRole`), so there is no second table to keep.
 *
 * `takes`: a right that makes no sense without another one takes it along (`withTaken`).
 *
 * The rights of the group `cowork` are about work in a workspace: they count there together with the person's place in it, and never
 * give more than that place does (a person who may only look at a workspace only looks, whatever their role).
 *
 * The words of a right are the texts `web.roles.right.<id>.name` and `.opens`. A right that is added here is off in every own role that is there
 * already, and shown as new until the role is saved again.
 */

export const RIGHT_GROUPS = ['cowork', 'workspaces', 'specs', 'knowledge', 'studio', 'people', 'organisation', 'security', 'money'] as const
export type RightGroup = (typeof RIGHT_GROUPS)[number]

interface RightEntry {
  group: RightGroup
  /** What it opens: actions of `authorize()`. */
  actions: readonly string[]
  /** The rights that it takes along. */
  takes?: readonly string[]
}

export const RIGHTS = {
  // work in a workspace
  'cowork.threads.start': { group: 'cowork', actions: ['cowork.threads.start'] },
  'cowork.comment': { group: 'cowork', actions: ['cowork.comment'] },
  'cowork.approve': { group: 'cowork', actions: ['cowork.approve'] },
  'cowork.merge': { group: 'cowork', actions: ['cowork.merge'], takes: ['cowork.approve'] },
  'cowork.files.change': { group: 'cowork', actions: ['cowork.files.change'] },
  'cowork.terminal': { group: 'cowork', actions: ['cowork.terminal'] },
  'cowork.browser.use': { group: 'cowork', actions: ['cowork.browser.use'] },
  'cowork.browser.sign_ins': { group: 'cowork', actions: ['cowork.browser.sign_ins'], takes: ['cowork.browser.use'] },
  'cowork.sources.use': { group: 'cowork', actions: ['cowork.sources.use'] },
  'cowork.settings': { group: 'cowork', actions: ['cowork.settings'] },
  // workspaces and code of the whole organisation
  'workspaces.create': { group: 'workspaces', actions: ['workspace.create'] },
  'workspaces.manage': { group: 'workspaces', actions: ['workspace.manage'] },
  'environments.manage': { group: 'workspaces', actions: ['environment.manage'] },
  'machines.manage': { group: 'workspaces', actions: ['machine.read', 'machine.manage'] },
  'git.manage': { group: 'workspaces', actions: ['git.installation.manage'] },
  'wiki.edit': { group: 'workspaces', actions: ['wiki.edit'] },
  'wiki.manage': { group: 'workspaces', actions: ['wiki.manage'], takes: ['wiki.edit'] },
  // Specs
  'specs.work': { group: 'specs', actions: ['specs.work'] },
  'specs.projects.create': { group: 'specs', actions: ['specs.project.create'], takes: ['specs.work'] },
  'specs.manage': { group: 'specs', actions: ['specs.manage'], takes: ['specs.work'] },
  'automations.pause': { group: 'specs', actions: ['automations.pause'] },
  // knowledge, data and skills
  'knowledge.connect': { group: 'knowledge', actions: ['knowledge.connect'] },
  'knowledge.erase': { group: 'knowledge', actions: ['knowledge.erase'] },
  'data.ask': { group: 'knowledge', actions: ['data.ask'] },
  'data.manage': { group: 'knowledge', actions: ['data.manage'], takes: ['data.ask'] },
  // CMP-1: the company map. Every member sees it; nobody approves what they wrote
  'company_map.write': { group: 'knowledge', actions: ['company_map.write'] },
  'company_map.approve': { group: 'knowledge', actions: ['company_map.approve'] },
  'skills.publish': { group: 'knowledge', actions: ['skills.publish'] },
  'skills.review': { group: 'knowledge', actions: ['skills.review'] },
  // Studio
  'studio.build': { group: 'studio', actions: ['studio.package.edit', 'studio.project.create', 'studio.project.lock', 'studio.project.share', 'studio.unit.manage'] },
  'studio.entries.approve': { group: 'studio', actions: ['studio.entry.approve'] },
  'studio.releases.approve': { group: 'studio', actions: ['studio.release.approve'] },
  'studio.store.approve': { group: 'studio', actions: ['studio.store.approve'] },
  'studio.skills.approve': { group: 'studio', actions: ['studio.skill.approve'] },
  'studio.runtimes.manage': { group: 'studio', actions: ['studio.git.manage', 'studio.runtime.manage'] },
  // people
  'people.invite': { group: 'people', actions: ['member.invite'] },
  'people.manage': { group: 'people', actions: ['member.remove', 'member.role.update'] },
  // groups; the action has its name from Studio, where groups began
  'studio.people.manage': { group: 'people', actions: ['studio.people.manage'] },
  'guests.manage': { group: 'people', actions: ['guest.manage'] },
  'roles.manage': { group: 'people', actions: ['role.manage'] },
  // the organisation itself
  'organisation.change': { group: 'organisation', actions: ['org.update'] },
  'organisation.export': { group: 'organisation', actions: ['org.export'] },
  // security
  'secrets.names': { group: 'security', actions: ['secret.org.read'] },
  'secrets.manage': { group: 'security', actions: ['secret.org.manage'], takes: ['secrets.names'] },
  'tokens.manage': { group: 'security', actions: ['api_token.service.manage'] },
  'audit.read': { group: 'security', actions: ['audit.read'] },
  'findings.work': { group: 'security', actions: ['security.write'] },
  'findings.manage': { group: 'security', actions: ['security.manage'], takes: ['findings.work'] },
  // AUT-6: the agents that look into alarms
  'incidents.work': { group: 'security', actions: ['incidents.write'] },
  'incidents.manage': { group: 'security', actions: ['incidents.manage'], takes: ['incidents.work'] },
  'rules.manage': { group: 'security', actions: ['rules.manage'] },
  // money
  'usage.read': { group: 'money', actions: ['usage.read'] },
  'budgets.manage': { group: 'money', actions: ['budget.manage'], takes: ['usage.read'] },
} as const satisfies Record<string, RightEntry>

export type RightId = keyof typeof RIGHTS
export const RIGHT_IDS = Object.keys(RIGHTS) as readonly RightId[]

/** The rights that count in a workspace. */
export type CoworkRight = Extract<RightId, `cowork.${string}`>
export const COWORK_RIGHTS = RIGHT_IDS.filter((id): id is CoworkRight => RIGHTS[id].group === 'cowork')

/**
 * What stays with the built-in roles, and no own role can hold: closing, handing over and paying for the organisation, how its people sign
 * in and from where, and what an Owner alone decides; and the sync of the company's directory, whose token puts people into groups and so gives them roles.
 */
export const BUILT_IN_ONLY_ACTIONS: readonly string[] = ['billing.manage', 'directory.sync', 'org.addresses.manage', 'org.customer_key.manage', 'org.customer_key.read', 'org.delete', 'org.installation.manage', 'org.restore', 'org.sso.manage', 'org.transfer', 'review.approvals.unlock', 'security.attack.agree', 'studio.hosted.order', 'studio.store.give', 'test_data.real', 'workspace.repository.allow']

const entryOf = (id: RightId): RightEntry => RIGHTS[id]
const RIGHT_OF_ACTION: ReadonlyMap<string, RightId> = new Map(RIGHT_IDS.flatMap((id) => entryOf(id).actions.map((action) => [action, id] as const)))

export const isRight = (value: unknown): value is RightId => typeof value === 'string' && Object.hasOwn(RIGHTS, value)

/** The right that opens `action`; null: no own role can. */
export const rightOf = (action: string): RightId | null => RIGHT_OF_ACTION.get(action) ?? null

/** Whether one of these rights opens `action`. A right that this version does not know opens nothing. */
export function rightsOpen(rights: readonly string[], action: string): boolean {
  const right = RIGHT_OF_ACTION.get(action)
  return right !== undefined && rights.includes(right)
}

/** `rights` with everything they take along, each once, in the order of the list. Unknown ones are left out. */
export function withTaken(rights: readonly string[]): RightId[] {
  const all = new Set<string>()
  const add = (id: string): void => {
    if (!isRight(id) || all.has(id)) return
    all.add(id)
    entryOf(id).takes?.forEach(add)
  }
  rights.forEach(add)
  return RIGHT_IDS.filter((id) => all.has(id))
}

/** `rights` without `right`, and without those that take it along. */
export function withoutRight(rights: readonly string[], right: RightId): RightId[] {
  return RIGHT_IDS.filter((id) => rights.includes(id) && !withTaken([id]).includes(right))
}

/** The rights that a right takes along, the direct ones. */
export const takenBy = (id: RightId): readonly RightId[] => (entryOf(id).takes ?? []) as readonly RightId[]
export const groupOf = (id: RightId): RightGroup => entryOf(id).group
export const actionsOfRight = (id: RightId): readonly string[] => entryOf(id).actions
