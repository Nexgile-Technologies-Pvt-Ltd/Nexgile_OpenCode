/**
 * CTL-3: for each right of an own role that counts outside of a workspace, one button, page or line of the web app that is there for a Viewer who has a role of this
 * right alone, and not there for the same Viewer without it. A right that is added needs a line in `PLACES`: the types ask for it.
 *
 * That the platform refuses each of them without the right is `apps/platform-api/test/right-routes.integration.ts`; the rights of the group `cowork`, and publishing
 * a skill, which begins in a workspace, are in `roles-in-a-workspace.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { RIGHT_IDS, RIGHTS, type CoworkRight, type RightId } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { connectRepositories, setFindings } from './support/code-findings.ts'
import { expect, test } from './support/fixtures.ts'
import { madeUpIncidents } from './support/incidents.ts'
import { localStack } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { giveRole, makeRole, rolesOn } from './support/roles.ts'
import { en } from './support/session-checks.ts'
import { steady } from './support/waits.ts'
import { setWikis, shareWikiModel, writeWiki } from './support/wikis.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switches')

type Outside = Exclude<RightId, CoworkRight | 'skills.publish'>
/** The page, below the organisation's address, and what is there with the right alone. */
type Place = [path: string, there: string]
const inStudio = (action: string): Place => ['studio', `[data-studio-right="${action}"][data-has="true"]`]

const SWITCHES = [
  'cloud.environments', 'cloud.own_machines', 'cloud.data_agent', 'cloud.person_budgets', 'cloud.rule_sets', 'cloud.incident_agent',
  'studio.enabled', 'studio.gaps.org', 'studio.gaps.lib', 'specs.skills_library', 'specs.knowledge_removals', 'specs.knowledge_connections', 'cloud.company_map',
]

/** In two halves, each with pages of its own: one after the other they take Firefox longer than the seven minutes that a test has. */
const HALVES = 2
for (const half of [1, HALVES]) test(`each right brings its button, and without it the button is not there (${half} of ${HALVES})`, async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(420_000)
  // a page that somebody may not open asks nothing; its address opened by hand says so
  consoleGuard.allow(/status of (403|404)/)
  const victor = await addMember(org, 'viewer@acme.test', 'viewer')
  await rolesOn(org)
  await setFindings(page.request, org, true)
  await setWikis(page.request, org, true)
  for (const flag of SWITCHES) await setFlag(flag, '--allow-org', org.slug)
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  await shareWikiModel(org)
  const { ids: [shop] } = await connectRepositories(page.request, org, ['shop'])
  await writeWiki(page.request, org, shop!)
  await client.call('workspaces.create', { params, body: { name: 'of-olivia', repositoryIds: [shop!] } })
  await client.call('specs.projects.create', { params, body: { name: 'Hidden', key: 'HID', visibility: 'private' } })
  const open = await client.call('specs.projects.create', { params, body: { name: 'Shop', key: 'SHOP', visibility: 'private' } })
  await client.call('specs.members.put', { params: { ...params, projectId: open.id, userId: victor }, body: { role: 'editor' } })

  // an alarm that no agent looked into: everybody reads it, and somebody may have it looked into
  const [incident] = await madeUpIncidents({ org, project: open, repositories: [{ id: shop! }] }, null, [{ title: 'Checkout answers 500', state: 'not_looked' }])

  // a word that waits for somebody who may approve it
  await client.call('companyMap.create', { params, body: { kind: 'word', content: { id: 'turnover', title: 'Turnover', description: 'What customers pay, without tax.', language: 'en', owner: 'role:sales-head', valid: { from: '2027-01-01', until: null }, source: { kind: 'person', ref: 'Olivia Owner' } } } })

  const PLACES: Record<Outside, Place> = {
    'workspaces.create': ['home', '[data-home-start]'],
    'workspaces.manage': ['settings/workspaces', '[data-workspace-name]'],
    'environments.manage': ['settings/environments', '[data-environment-add]'],
    'machines.manage': ['settings/machines', '[data-machine-pair]'],
    'git.manage': ['settings/git', '[data-host-connect="gitlab"]'],
    'wiki.edit': [`agents/wiki/${shop}`, '[data-change]'],
    'wiki.manage': [`agents/wiki/${shop}`, '[data-wiki-settings]'],
    'specs.work': ['specs/SHOP/features', '[data-new-feature]'],
    'specs.projects.create': ['specs', '[data-new-project]'],
    'specs.manage': ['specs', 'a:has-text("Hidden")'],
    'automations.pause': ['settings/automations', '[data-org-automations-pause]'],
    'knowledge.connect': ['settings/connections', '[data-connection-action="connect"]'],
    'knowledge.erase': ['settings/knowledge', '#removed'],
    'data.ask': ['settings/databases', '[data-settings-nav="databases"]'],
    'data.manage': ['settings/databases', '[data-connect]'],
    'company_map.write': ['map/entries', '[data-map-new]'],
    'company_map.approve': ['map/entries?entry=word/turnover', '[data-decide="approve"]'],
    'skills.review': ['specs/skills-library', '[data-library-settings]'],
    'studio.build': ['studio', '[data-studio-new]'],
    'studio.entries.approve': inStudio('studio.entry.approve'),
    'studio.releases.approve': inStudio('studio.release.approve'),
    'studio.store.approve': inStudio('studio.store.approve'),
    'studio.skills.approve': inStudio('studio.skill.approve'),
    'studio.runtimes.manage': ['studio/runtimes', '[data-connect-runtime]'],
    'studio.people.manage': ['studio/access', '[data-group-new]'],
    'people.invite': ['settings/members', '[data-invite-button]'],
    'people.manage': ['settings/members', '[data-people-all]'],
    'guests.manage': ['settings/guests', '[data-guests-review]'],
    'roles.manage': ['settings/roles', '[data-role-new]'],
    'organisation.change': ['settings/general', `button:has-text("${en('web.settings.general.save')}")`],
    'organisation.export': ['settings/data', '[data-settings-nav="data"]'],
    'secrets.names': ['settings/secrets', '[data-secrets-scope="org"]'],
    'secrets.manage': ['settings/secrets', '[data-secret-control="add"]'],
    'tokens.manage': ['settings/api-tokens', '[data-settings-nav="api-tokens"]'],
    'audit.read': ['settings/audit', '[data-settings-nav="audit"]'],
    'findings.work': ['agents/security', '[data-take-in]'],
    'findings.manage': ['agents/security', '[data-finding-settings]'],
    'incidents.work': [`agents/incidents/${incident}`, '[data-look-now]'],
    'incidents.manage': ['agents/incidents', '[data-set-up-incidents]'],
    'usage.read': ['settings/usage', '[data-usage-daily-from]'],
    'budgets.manage': ['settings/usage', '[data-budget-add]'],
    'rules.manage': ['settings/rule-sets', '[data-rule-set-new]'],
  }
  const only = process.env.RIGHT_ONLY ? new RegExp(process.env.RIGHT_ONLY) : /./
  const everyPage = [...new Set(Object.values(PLACES).map(([path]) => path))]
  const rights = (Object.keys(PLACES) as Outside[]).filter(id => only.test(id) && everyPage.indexOf(PLACES[id][0]) % HALVES === half - 1)
  expect(RIGHT_IDS.filter(id => RIGHTS[id].group !== 'cowork' && id !== 'skills.publish' && !(id in PLACES))).toEqual([])

  const role = await makeRole(client, org, { name: 'One right', rights: [] })
  await giveRole(client, org, role.id, [victor])
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const theirs = await context.newPage()
  await signInAs(theirs, 'viewer@acme.test')
  /** Opened, and read: what comes with the answers of the server is there or will not come. */
  const look = async (at: Page, path: string) => {
    await at.goto(`/o/${org.slug}/${path}`)
    await expect(at.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 })
  }
  const wrong: string[] = []
  const pages = [...new Set(rights.map(id => PLACES[id][0]))]
  for (const path of pages) {
    await look(theirs, path)
    // what comes with a later answer counts too
    wrong.push(...await steady(async () => {
      const there: string[] = []
      for (const id of rights) if (PLACES[id][0] === path && (await theirs.locator(PLACES[id][1]).filter({ visible: true }).count()) > 0) there.push(`${id}: there without the right (${path})`)
      return there
    }, 1_000))
  }
  let version = role.version
  for (const id of rights) {
    const [path, there] = PLACES[id]
    const takes = 'takes' in RIGHTS[id] ? (RIGHTS[id].takes as readonly RightId[]) : []
    version = (await client.call('roles.update', { params: { ...params, roleId: role.id }, body: { expectedVersion: version, rights: [id, ...takes] } })).version
    await look(theirs, path)
    await theirs.locator(there).filter({ visible: true }).first().waitFor({ timeout: 8_000 }).catch(() => wrong.push(`${id}: not there with the right (${path})`))
  }
  expect(wrong).toEqual([])
  await context.close()
})
