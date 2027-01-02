/**
 * Every place asks for a right, never for the name of a role (CTL-3, docs/cloud/roles.md).
 *
 * An organisation puts its own roles together. A line such as `role === 'admin'` knows nothing of them: somebody whose own role has the right is
 * refused there, without a word. So the code asks what somebody may do:
 *
 * - in the organisation: `memberAllows(who, 'member.invite')`, in a statement `memberMay(tx, 'member.invite')`;
 * - in a workspace: `mayThere(place, 'cowork.merge')`, `worksThere(place)`, `ownsIt(place)`; in the web app `mayInWorkspace(workspace, 'cowork.merge')`, in the
 *   shared app `useRoleCheck()` with the channel that is asked;
 * - in a project of Specs: `roleAllowsSpecs(role, 'document.edit')` and the questions of `specs/authz.ts`.
 *
 * What only an Owner of the organisation is asked for (`isOwner`: the last one, handing it over, paying for it) has its questions in
 * `packages/platform-client/src/schemas/roles.ts` and `apps/platform-api/src/authz/own-roles.ts`.
 *
 * A comparison that has a reason is in `ALLOWED`, with the reason and how many there are in the file. A new one fails here.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'

const ROOT = `${import.meta.dir}/../../`

/** The code that decides what somebody may do, or shows them the button for it. */
const FOLDERS = [
  'apps/platform-api/src', 'apps/web/src', 'apps/cloud-runner/src', 'apps/electron/src',
  'packages/platform-client/src', 'packages/app-ui/src', 'packages/protocol/src', 'packages/browser-host/src', 'packages/server-core/src', 'packages/shared/src', 'packages/ui/src',
]

const NAME = "'(?:owner|admin|editor|commenter|viewer)'"
const COMPARES = [
  // role === 'admin', 'admin' === role
  new RegExp(`(?:===|!==|==|!=)\\s*${NAME}`),
  new RegExp(`${NAME}\\s*(?:===|!==|==|!=)`),
  // ['owner', 'admin'].includes(role), new Set(['owner', 'admin']), const ADMINS: readonly OrgRole[] = ['owner', 'admin']
  new RegExp(`\\[\\s*${NAME}(?:\\s*,\\s*${NAME})*\\s*\\]\\s*(?:as [^)]*\\)\\s*)?\\.(?:includes|some|indexOf)`),
  new RegExp(`:\\s*(?:readonly |ReadonlySet<|Set<)?[\\w<>\\[\\] ]*Role[\\w\\[\\]>]*\\s*=\\s*(?:new Set[^(]*\\()?\\[\\s*${NAME}`),
  // switch (role) { case 'admin':
  new RegExp(`(?:^|\\s)case ${NAME}:`),
  // m.role = 'admin', m.role <> 'viewer', m.role in ('owner', 'admin'), m.role = any('{owner,admin}'), case m.role when 'owner'
  new RegExp(`role(?:::text)?\\)?\\s*(?:=|<>|!=)\\s*${NAME}`),
  new RegExp(`role(?:::text)?\\)?\\s+(?:not\\s+)?in\\s*\\(\\s*${NAME}`),
  /role(?:::text)?\)?\s*(?:=|<>)\s*(?:any|all)\s*\(\s*(?:array\s*\[\s*'|'\{)(?:owner|admin|editor|commenter|viewer)/,
  new RegExp(`role\\s+when\\s+${NAME}`),
  // what the built-in role alone allows: only the policy asks that
  /(?<![\w.])roleAllows\(/,
]

const PLACE = 'whose workspace it is, or who only looks at it: the place on its access list, no role of the organisation (what somebody may do there is asked with `mayInWorkspace`, `useRoleCheck` or the table of the channels)'
const PROJECT = 'the role in one project of Specs, which its owner gives'
const OWNER_OF = 'the field or the dialog "owner" of a thing, no role'
const INVITED = 'what the built-in role allows that somebody is invited with'
const POLICY = 'the table of what each role may do, which every other place asks'
const ALLOWED: Record<string, { count: number; why: string }> = {
  'apps/platform-api/src/authz/policy.ts': { count: 7, why: POLICY },
  'apps/platform-api/src/authz/own-roles.ts': { count: 2, why: 'the questions "an Owner?" and "a Viewer?" of a row' },
  'apps/platform-api/src/specs/authz.ts': { count: 7, why: `${POLICY} in a project of Specs` },
  'apps/platform-api/src/testing/authz.ts': { count: 3, why: `${POLICY} with the tests of a project` },
  'apps/platform-api/src/automations/authz.ts': { count: 2, why: `${POLICY} with the automations of a project` },
  'apps/platform-api/src/feedback/authz.ts': { count: 1, why: `${POLICY} with the feedback of a project` },
  'apps/platform-api/src/modules/runners/access.ts': { count: 3, why: 'the places of the access list of a workspace, in a statement' },
  'apps/platform-api/src/modules/orgs/store.ts': { count: 2, why: 'an organisation is handed over: it writes the roles of the two' },
  'apps/platform-api/src/privacy/deletion-job.ts': { count: 1, why: 'gives a project to somebody else: it writes their role' },
  'apps/platform-api/src/handover/kinds/specs.ts': { count: 1, why: 'gives a project to somebody else: it writes their role' },
  'apps/platform-api/src/handover/kind.ts': { count: 2, why: 'what a kind of work needs of whoever takes it over (`Need`), no role' },
  'apps/platform-api/src/handover/service.ts': { count: 5, why: 'what a kind of work needs of whoever takes it over (`Need`), and the words of a refusal' },
  'apps/platform-api/src/studio/units/alone.ts': { count: 1, why: 'whether a change from one built-in role to another took a right away; what is left with own roles is asked right after' },
  'apps/platform-api/src/audit/overview/rights.ts': { count: 5, why: 'names what an entry of the audit log says, and decides nothing' },
  'apps/platform-api/src/notifications/email/templates/index.ts': { count: 1, why: 'words: somebody invited to look is not told of work' },
  'apps/platform-api/src/specs/guests/service.ts': { count: 1, why: 'the roles of a guest, which are a list of their own' },
  'apps/platform-api/src/specs/source-questions/service.ts': { count: 1, why: 'why somebody is asked, no role' },
  'apps/platform-api/src/specs/controls/auditor-export.ts': { count: 1, why: 'a column of a file' },
  'apps/platform-api/src/specs/demands/export.ts': { count: 1, why: 'a column of a file' },
  'apps/platform-api/src/studio/ontology/view.ts': { count: 1, why: 'a field of an entry, no role' },
  'apps/platform-api/src/modules/git/github/install.ts': { count: 1, why: 'a role at the code host' },
  'apps/platform-api/src/drift/strangers.ts': { count: 1, why: 'a role at the code host' },
  'apps/platform-api/src/drift/differences/asked-too.ts': { count: 2, why: 'why somebody is asked, no role' },
  'apps/platform-api/src/modules/runners/threads/line-routes.ts': { count: 1, why: PLACE },
  'packages/platform-client/src/schemas/roles.ts': { count: 7, why: `${POLICY}, and its questions "an Owner?" and "a Viewer?"` },
  'packages/platform-client/src/schemas/members.ts': { count: 2, why: 'what the built-in role of a member allows, beside what their own roles add (`worksIn`)' },
  'packages/platform-client/src/schemas/workspace-place.ts': { count: 4, why: 'the place and the rights together: every other place asks its questions' },
  'packages/platform-client/src/internal/runner-token.ts': { count: 1, why: PLACE },
  'packages/platform-client/src/schemas/guests.ts': { count: 1, why: 'the roles of a guest, which are a list of their own' },
  'packages/protocol/src/cloud-rights.ts': { count: 2, why: `${PLACE}: its questions` },
  'packages/protocol/src/cloud-availability.ts': { count: 1, why: 'the order of the places in a workspace' },
  'packages/protocol/src/browser-live-view.ts': { count: 2, why: PLACE },
  'packages/browser-host/src/takeover.ts': { count: 2, why: PLACE },
  'packages/app-ui/src/renderer/host/index.ts': { count: 1, why: PLACE },
  'packages/app-ui/src/renderer/components/browser/live-status.ts': { count: 2, why: PLACE },
  'packages/app-ui/src/renderer/components/screen/ScreenPanel.tsx': { count: 1, why: PLACE },
  'packages/app-ui/src/renderer/components/screen/PhonePanel.tsx': { count: 1, why: PLACE },
  'packages/app-ui/src/renderer/components/projects/threads/ProjectChatMessage.tsx': { count: 1, why: PLACE },
  'packages/app-ui/src/renderer/components/apisetup/cloud-setup.ts': { count: 1, why: PLACE },
  'packages/app-ui/src/renderer/components/app-shell/input/NoConnectionNotice.tsx': { count: 1, why: PLACE },
  'packages/app-ui/src/renderer/pages/settings/ai-settings-roles.ts': { count: 3, why: PLACE },
  'packages/app-ui/src/renderer/components/app-shell/AppShell.tsx': { count: 3, why: 'the editor of files, a part of the window' },
  'packages/shared/src/artifacts/frame-policy.ts': { count: 1, why: 'who made the scripts of a page' },
  'packages/shared/src/mcp/mcp-pool.ts': { count: 1, why: 'who brought a server along: a skill, or the editor in which the chat is open' },
  'packages/shared/src/slash-commands/command-names.ts': { count: 1, why: 'a reserved name of a command' },
  'packages/ui/src/components/artifacts/renderers/slides-and-data.tsx': { count: 1, why: 'where slides are shown' },
  'apps/web/src/host/shared-app-host.ts': { count: 1, why: PLACE },
  'apps/web/src/host/reads-again.ts': { count: 1, why: 'what somebody who just looks may call does nothing, so it may be asked twice; no right' },
  'apps/web/src/host/role-refusal.ts': { count: 1, why: PLACE },
  'apps/web/src/host/connectors/platform.ts': { count: 1, why: PLACE },
  'apps/web/src/cloud/agents/WorkspacePage.tsx': { count: 1, why: PLACE },
  'apps/web/src/cloud/agents/WorkspaceStartup.tsx': { count: 1, why: PLACE },
  'apps/web/src/cloud/agents/AgentsHomePage.tsx': { count: 1, why: PLACE },
  'apps/web/src/cloud/agents/agents-model.ts': { count: 4, why: PLACE },
  'apps/web/src/cloud/agents/first-message.ts': { count: 1, why: PLACE },
  'apps/web/src/company-map/watched/tasks.ts': { count: 1, why: PLACE },
  'apps/web/src/cloud/agents/personal-workspace.ts': { count: 1, why: PLACE },
  'apps/web/src/cloud/agents/repository-search.ts': { count: 1, why: PLACE },
  'apps/web/src/settings/pages/WorkspacesPage.tsx': { count: 3, why: PLACE },
  'apps/web/src/settings/pages/workspaces-model.ts': { count: 2, why: `${PLACE}, and the reason of a refusal` },
  'apps/web/src/settings/pages/members-model.ts': { count: 1, why: 'an extra right is offered when the built-in role does not give it' },
  'apps/web/src/settings/pages/ConnectionsPage.tsx': { count: 2, why: OWNER_OF },
  'apps/web/src/pages/InvitePage.tsx': { count: 1, why: 'the link of the first owner of an installation (CTL-10): which words it shows' },
  'apps/web/src/pages/first-run/InvitationAside.tsx': { count: 1, why: 'the link of the first owner of an installation (CTL-10): which words it shows' },
  'apps/web/src/settings/invite/InvitePreview.tsx': { count: 1, why: INVITED },
  'apps/web/src/settings/invite/InvitePeople.tsx': { count: 3, why: INVITED },
  'apps/web/src/specs/permissions.ts': { count: 10, why: `${PROJECT}, and for whoever leads all projects the words for why` },
  'apps/web/src/specs/project-people.ts': { count: 1, why: PROJECT },
  'apps/web/src/specs/components/MembersTable.tsx': { count: 1, why: PROJECT },
  'apps/web/src/specs/knowledge/model.ts': { count: 1, why: PROJECT },
  'apps/web/src/specs/automations/model.ts': { count: 1, why: PROJECT },
  'apps/web/src/specs/automations/AutomationPage.tsx': { count: 1, why: PROJECT },
  'apps/web/src/specs/start/AlreadyThere.tsx': { count: 1, why: PROJECT },
  'apps/web/src/specs/search/everywhere/EverywherePage.tsx': { count: 1, why: PROJECT },
  'apps/web/src/specs/source-questions/AskOwnerDialog.tsx': { count: 1, why: 'why somebody is asked, no role' },
  'apps/web/src/specs/source-questions/model.ts': { count: 1, why: 'why somebody is asked, no role' },
  'apps/web/src/specs/differences/asked.ts': { count: 2, why: 'why somebody is asked, no role' },
  'apps/web/src/specs/standards/StandardsPage.tsx': { count: 1, why: OWNER_OF },
  'apps/web/src/studio/table-library/TableView.tsx': { count: 1, why: OWNER_OF },
  'apps/web/src/studio/agents/register/RegistryPage.tsx': { count: 1, why: OWNER_OF },
  'apps/web/src/studio/agents/register/filter-words.ts': { count: 1, why: OWNER_OF },
  'apps/web/src/studio/agents/register/registry-words.ts': { count: 1, why: OWNER_OF },
  'apps/platform-api/src/company-map/store.ts': { count: 1, why: 'the filter by who is responsible for an entry, no role' },
  'apps/web/src/company-map/graph/words.ts': { count: 1, why: OWNER_OF },
  'apps/web/src/studio/ontology/entry-changes.ts': { count: 1, why: OWNER_OF },
}

test('no code asks for the name of a role where it means a right', async () => {
  const found = new Map<string, string[]>()
  for (const folder of FOLDERS) {
    for await (const place of new Glob('**/*.{ts,tsx}').scan(ROOT + folder)) {
      const file = place.replaceAll('\\', '/')
      if (/__tests__|\.(?:test|integration|isolated|fixtures?)\.tsx?$|(?:^|\/)(?:node_modules|dist|generated)\//.test(file)) continue
      const lines = (await Bun.file(`${ROOT}${folder}/${file}`).text()).split('\n')
      const hits = lines.flatMap((line, i) => {
        const text = line.trim()
        return !/^(?:\/\/|\/?\*)/.test(text) && COMPARES.some((rule) => rule.test(text)) ? [`${folder}/${file}:${i + 1}: ${text.slice(0, 160)}`] : []
      })
      if (hits.length > 0) found.set(`${folder}/${file}`, hits)
    }
  }
  // ask for a right (see above), or write the reason into ALLOWED
  expect([...found].filter(([file, hits]) => hits.length > (ALLOWED[file]?.count ?? 0)).flatMap(([, hits]) => hits)).toEqual([])
  // fewer than allowed: take the number back too, so that nobody uses up what is left
  expect(Object.entries(ALLOWED).filter(([file, { count }]) => (found.get(file)?.length ?? 0) < count).map(([file, { count }]) => `${file}: ${found.get(file)?.length ?? 0} of ${count}`)).toEqual([])
}, 60_000) // it reads every file: 4.5 seconds alone, and more beside other checks

test('the rules find what they are for', () => {
  const finds = (line: string) => COMPARES.some((rule) => rule.test(line))
  const wrong = [
    "if (org.role === 'admin') {", "if ('viewer' !== role) {", "if (['owner', 'admin'].includes(m.role)) {", "const ADMINS: readonly OrgRole[] = ['owner', 'admin']", "case 'owner':",
    "where m.role in ('owner', 'admin')", "and m.role <> 'viewer'", "and m.role = any('{owner,admin}')", "and m.role::text = any(array['owner'])", "order by case m.role when 'owner' then 0 end", "if (roleAllows(org.role, 'org.update'))",
  ]
  expect(wrong.filter((line) => !finds(line))).toEqual([])
  const right = ["if (memberAllows(who, 'org.update')) {", "standing: { role: 'viewer' }", 'const { role } = member', "roleAllowsSpecs(role, 'document.edit')", "type Role = 'owner' | 'admin'", 'and m.role = any (${names})', "role: z.enum(['admin', 'editor'])"]
  expect(right.filter(finds)).toEqual([])
})
