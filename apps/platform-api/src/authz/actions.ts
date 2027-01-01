/**
 * Every action a route or handler can ask `authorize()` about (PLT-04 step 2). An action not in `ACTIONS` does not
 * compile. Adding one: add it here, give it its row in `POLICY` (policy.ts), and, when a role has it without a
 * resource grant, add it to `ROLE_ACTIONS` in packages/platform-client/src/schemas/roles.ts in the same commit
 * (authz/__tests__/role-actions.test.ts compares the two). docs/cloud/organisations-and-roles.md has the steps.
 */

/** Actions a role has on its organisation (the ✓ cells of the matrix). */
export const ROLE_ACTION_NAMES = [
  'org.read',
  'org.update',
  'org.delete',
  // OPS-07: the one action on a deleted organisation (before its hardDeleteAfter); every other one answers 404.
  'org.restore',
  'org.transfer',
  // OPS-07: exporting the organisation's data (owners and admins).
  'org.export',
  'member.list',
  'member.leave',
  'member.invite',
  'member.remove',
  'member.role.update',
  // CTL-3: the organisation's own roles (owners and admins): make and change them, and say who has which.
  'role.manage',
  // CTL-6: the named sets of rules (owners and admins): make and change them, and say where each one holds.
  'rules.manage',
  // SGN-2: every guest of the organisation, and its rules for them (owners and admins); inviting one is `specs.members.manage` of the project.
  'guest.manage',
  'repo.list',
  // WIS-3: the wiki of a repository: what is written, how often and for how much (owners and admins), and changing its pages (editors and above).
  'wiki.manage',
  'wiki.edit',
  // WIS-4: the databases and warehouses that a chat can ask: connecting them (owners and admins), and asking the ones that are open for a person (editors and above).
  'data.manage',
  'data.ask',
  // CMP-1: the company map: see what counts (every member), write (editors and above) and approve (owners and admins). Which entries is decided by the sources that somebody may ask (company-map/access.ts).
  'company_map.read',
  'company_map.write',
  'company_map.approve',
  'git.installation.manage',
  // SRC-2: the organisation's connections to its document systems (owners and admins).
  'knowledge.connect',
  'knowledge.erase',
  // CTL-3: the names of the organisation's secrets, never what is in them (owners and admins).
  'secret.org.read',
  'secret.org.manage',
  'audit.read',
  'usage.read',
  'budget.manage',
  'api_token.service.manage',
  'billing.manage',
  // Single sign-on: verified domains, identity providers and enforcement (PLT-18).
  'org.sso.manage',
  // From which addresses the organisation is reached (CTL-4, owners and admins).
  'org.addresses.manage',
  // What an installation for one organisation lets out, and its versions (CTL-10, owners and admins).
  'org.installation.manage',
  // The key in the organisation's own cloud account (CTL-9): owners and admins see it, an owner changes it.
  'org.customer_key.read',
  'org.customer_key.manage',
  // The people and groups of the company's directory over SCIM (src/modules/directory/): a service token of the scope `directory:sync` only.
  'directory.sync',
  'workspace.list',
  'workspace.create',
  'workspace.manage',
  // CTL-5: letting a person use a repository of a workspace that they may not read at its Git host (owners).
  'workspace.repository.allow',
  // MCH-9: the machines that the organisation connects itself, with their names; pairing, pausing and removing one (owners and admins).
  'machine.read',
  'machine.manage',
  // MCH-3: environments that are built ahead. Every member sees them; owners and admins add, change, build and delete them, and read their logs.
  'environment.read',
  'environment.manage',
  // Creating a spec project is an organisation action (SPC-01); everything inside a project is a resource grant.
  'specs.project.create',
  // CTL-3: a role in a spec project counts as it is, not as a Viewer's at most (editors and above).
  'specs.work',
  // CTL-3: counts as an Admin in every spec project, and looks after the templates, standards and deputies of the organisation (owners and admins).
  'specs.manage',
  // SPC-14: searching Specs; the search itself keeps to the projects the person can view (their project roles).
  'specs.search',
  // OLD-8: say that the organisation allows real data in tests, and bring it in (owners).
  'test_data.real',
  // SAG-04: Pause all automations of the organisation, and resume them (owners and admins).
  'automations.pause',
  // SAG-03: the organisation's Skills Library: read it and install a skill for yourself (every member), publish
  // (editors and above), review (owners and admins).
  'skills.read',
  'skills.publish',
  'skills.review',
  'skills.install',
  // STU-1: Studio. Every member sees its projects; editors and above create and edit; owners and admins approve entries of
  // the business map, releases and what goes into the app store, and connect Runtimes. Who edited a version does not approve its release (src/studio/rights.ts).
  'studio.project.view',
  'studio.project.create',
  'studio.package.edit',
  'studio.entry.approve',
  'studio.release.approve',
  'studio.runtime.manage',
  'studio.git.manage',
  'studio.store.approve',
  'studio.store.give',
  'review.approvals.unlock',
  'studio.hosted.order',
  'studio.skill.approve',
  'studio.project.share',
  'studio.project.lock',
  'studio.unit.manage',
  'studio.people.manage',
  // SCN-1: the security findings of an organisation; of which repositories is decided by who may open them (security/findings/access.ts)
  'security.read',
  'security.write',
  'security.manage',
  // SCN-6: what an attack test may reach, agreed by an owner alone with a fresh sign-in; whoever has security.manage proves addresses and starts a test
  'security.attack.agree',
  // AUT-6: agents that look into alarms, and the incidents; of which Specs projects is decided by who may read them (incidents/access.ts)
  'incidents.read',
  'incidents.write',
  'incidents.manage',
  // CTL-3: what somebody does in a workspace that they were let into (editors and above). They count together
  // with the person's place in the workspace (modules/runners/access.ts), so none is the action of a route, but for starting threads from outside (DOR-2): its
  // routes look at that place themselves (cowork/threads/service.ts).
  'cowork.threads.start',
  'cowork.comment',
  'cowork.approve',
  'cowork.merge',
  'cowork.files.change',
  'cowork.terminal',
  'cowork.browser.use',
  'cowork.browser.sign_ins',
  'cowork.sources.use',
  'cowork.settings',
] as const

/**
 * The actions on a spec project, its specs and documents (SPC-01): `specs.` + a `SpecsAction` of
 * src/specs/authz.ts. Only the `spec_project`, `spec` and `spec_document` resolvers give them, from the caller's
 * effective project role (an organisation owner or admin acts as at least the project's admin there).
 */
export const SPECS_RESOURCE_ACTION_NAMES = [
  'specs.project.view',
  'specs.project.manage',
  'specs.project.delete',
  'specs.members.manage',
  'specs.repositories.manage',
  'specs.spec.create',
  'specs.spec.delete',
  'specs.document.read',
  'specs.document.edit',
  'specs.document.suggest',
  'specs.document.comment',
  'specs.suggestion.decide',
  'specs.comment.moderate',
  'specs.phase.approve',
  'specs.phase.reopen',
  'specs.version.name',
  'specs.version.restore',
  'specs.workItem.write',
  'specs.workItem.delete',
  'specs.repo.export',
  'specs.repo.import',
] as const

/**
 * Knowledge files (SAG-02): reading a project's or the organisation's files, and adding, renaming, moving and
 * deleting them. Only the `knowledge_file`, `knowledge_project` and `knowledge_org` resolvers (src/knowledge/authz.ts)
 * give them: a project's files follow the person's project role, the organisation's files their organisation role.
 * `knowledge.decide` (SRC-5) answers what a sync asks an Admin; it stays with a signed-in person.
 */
export const KNOWLEDGE_RESOURCE_ACTION_NAMES = ['knowledge.read', 'knowledge.manage', 'knowledge.decide'] as const

/**
 * Feedback and themes (SAG-05): reading a project's inbox and themes, triaging them (status, theme, duplicates, links,
 * themes, the form), and sending feedback. Only the `feedback_project`, `feedback_item`, `feedback_theme` and
 * `feedback_link` resolvers (src/feedback/authz.ts) give them, from the person's project role; a token's
 * `feedback:write` scope narrows a token to `feedback.submit`.
 */
export const FEEDBACK_RESOURCE_ACTION_NAMES = ['feedback.read', 'feedback.triage', 'feedback.submit'] as const

/**
 * Automations (SAG-04): reading a project's automations and their runs (every project role), and creating, editing,
 * enabling, disabling, deleting and running them (Editor and above). Only the `automation_project`, `automation` and
 * `automation_run` resolvers (src/automations/authz.ts) give them, from the person's project role. The risky settings
 * also need the project's Admin or Owner role, which the handler checks.
 */
export const AUTOMATION_RESOURCE_ACTION_NAMES = ['automations.read', 'automations.manage'] as const

/**
 * Tests (TST-1): reading a project's test cases (every project role), commenting on them (Commenters and above),
 * writing them (Editors and above) and deleting them (Admins and Owners); TST-3's test runs use the same four. Only the
 * `tests_project`, `test_case`, `test_run` and `test_execution` resolvers (src/testing/authz.ts) give them, from the person's project role; `specs:read` and `specs:write` narrow a
 * token to reading or writing, and `tests.manage` stays with a signed-in person.
 */
export const TESTS_RESOURCE_ACTION_NAMES = ['tests.read', 'tests.comment', 'tests.write', 'tests.manage'] as const

/**
 * Releases (SCP-4): reading a project's releases (every project role), planning and freezing them and setting what
 * stops a freeze (Admins and Owners), deleting one (Owners). Only the `releases_project` and `spec_release` resolvers
 * (src/specs/releases/authz.ts) give them, from the person's project role; `specs:read` narrows a token to reading, and
 * the other two stay with a signed-in person.
 */
export const RELEASES_RESOURCE_ACTION_NAMES = ['releases.read', 'releases.write', 'releases.delete'] as const

/** Actions only a resource grant gives (PLT-07 registers the `workspace` resolver, SPC-01 the spec ones, SAG-02 the knowledge ones, SAG-05 the feedback ones, SAG-04 the automation ones, TST-1 the tests ones, SCP-4 the releases ones). */
export const RESOURCE_ONLY_ACTION_NAMES = [
  'workspace.connect',
  'workspace.secret.manage',
  // AUT-1: the scheduled tasks of a workspace: see them and what came in for them, start one again, and make or change the address of one.
  'workspace.tasks.read',
  'workspace.tasks.run',
  'workspace.tasks.manage',
  ...SPECS_RESOURCE_ACTION_NAMES,
  ...KNOWLEDGE_RESOURCE_ACTION_NAMES,
  ...FEEDBACK_RESOURCE_ACTION_NAMES,
  ...AUTOMATION_RESOURCE_ACTION_NAMES,
  ...TESTS_RESOURCE_ACTION_NAMES,
  ...RELEASES_RESOURCE_ACTION_NAMES,
] as const

export const ACTIONS = [...ROLE_ACTION_NAMES, ...RESOURCE_ONLY_ACTION_NAMES] as const

export type Action = (typeof ACTIONS)[number]

const ACTION_SET: ReadonlySet<string> = new Set(ACTIONS)

export function isAction(value: unknown): value is Action {
  return typeof value === 'string' && ACTION_SET.has(value)
}
