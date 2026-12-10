/**
 * The Specs journeys' helpers (SPC-16 step 10), on WEB-11's fixtures (`../../support/fixtures.ts`). Every Specs journey
 * (SPC-03 to SPC-18) imports `test` and `expect` from here and builds its data with these helpers, never in the seeded
 * "Acme Dev" organisation:
 *
 *   import { createProject, createSpec, expect, test } from './support/specs-fixtures.ts'
 *   test('…', async ({ page, browser, specsTeam }) => {
 *     const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }])
 *     const project = await createProject(team, { name: 'Checkout', key: 'CO' })
 *     …
 *   })
 *
 * - `specsTeam(browser, members)`: WEB-11's fresh `org` (its owner is the person signed in on `page`), then WEB-11's
 *   `addMember(org, email, orgRole)` for each member (the owner invites through PLT-04 and the member accepts in a
 *   request context of their own), plus one browser context and page per member, signed in with `signInAs` on the
 *   organisation's Specs home. Each member page has a console guard of its own, checked when the test ends (as WEB-11's
 *   `consoleGuard` is for `page`); `allow` on it lets an expected browser message through. The contexts close after
 *   the test. The members are seeded people (`infra/dev/seed/users.json`): `editor@acme.test`, `member@acme.test` and
 *   `viewer@acme.test` play the Editor, Commenter and Viewer parts, `admin@acme.test` an organisation admin.
 * - `createProject`, `addProjectMember`, `createSpec`: SPC-01's routes through `@nexgile/platform-client`'s `client.call`
 *   as the organisation's owner (the owner's `page.request`), or as `as` (a member's page) when given.
 * - `openSpec(page, team, projectKey, specSlug, doc?)`: the spec's page, once it shows the spec.
 * - `specsPaths`: the Specs area's addresses (`apps/web/src/specs/paths.ts`, which the suite does not import: it is
 *   the app's code).
 * - `specsPrs` (SPC-12 step 9): pull requests on the fake GitHub, each change sending its signed webhook as GitHub
 *   would: `openPullRequest(repo, { title, head, body?, draft? })` (resolves with its number), `markReady`,
 *   `editPullRequest`, `setChecks`, `reviewPullRequest`, `closePullRequest` and `mergePullRequest(repo, number)`.
 *   `repo` is `owner/name`, such as the `specs-demo` copy `fakeGithub.installApp` made.
 */
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'
import type { CreateSpecProjectRequest, CreateSpecRequest, PlatformClient, Spec, SpecProjectDetail, SpecProjectMember, SpecsRole } from '@nexgile/platform-client'
import { expect, test as base, type FakeGithubHelpers, type TestOrg } from '../../support/fixtures.ts'
import { ConsoleGuard } from '../../support/guards.ts'
import { signInAs } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'

export { expect }

export type SpecsOrgRole = 'admin' | 'editor' | 'viewer'

export interface SpecsTeamMember {
  email: string
  orgRole: SpecsOrgRole
}

export interface SpecsPerson {
  email: string
  userId: string
  orgRole: SpecsOrgRole | 'owner'
  context: BrowserContext
  page: Page
  /** The browser messages of `page` (checked when the test ends; `allow` lets an expected one through). */
  consoleGuard: ConsoleGuard
}

export interface SpecsTeam {
  org: TestOrg
  orgId: string
  orgSlug: string
  /** The organisation's owner: the person signed in on the test's `page`. */
  owner: { email: string; userId: string; page: Page; request: APIRequestContext }
  /** The members, by email as given. */
  people: Record<string, SpecsPerson>
}

/** The Specs area's addresses (as `apps/web/src/specs/paths.ts` builds them). */
export const specsPaths = {
  home: (orgSlug: string) => `/o/${encodeURIComponent(orgSlug)}/specs`,
  newProject: (orgSlug: string) => `${specsPaths.home(orgSlug)}/new`,
  project: (orgSlug: string, key: string) => `${specsPaths.home(orgSlug)}/${encodeURIComponent(key)}`,
  settings: (orgSlug: string, key: string, tab?: 'general' | 'members' | 'repositories' | 'pull-requests' | 'drift-checks') => `${specsPaths.project(orgSlug, key)}/settings${tab ? `/${tab}` : ''}`,
  spec: (orgSlug: string, key: string, specSlug: string, doc?: string) => `${specsPaths.project(orgSlug, key)}/s/${encodeURIComponent(specSlug)}${doc ? `/${encodeURIComponent(doc)}` : ''}`,
  item: (orgSlug: string, key: string, itemKey: string) => `${specsPaths.project(orgSlug, key)}/items/${encodeURIComponent(itemKey)}`,
}

export type SpecsTeamBuilder = (browser: Browser, members: readonly SpecsTeamMember[]) => Promise<SpecsTeam>

/** SPC-12 step 9's pull request helpers over the fake GitHub's development routes. */
export interface SpecsPrHelpers {
  openPullRequest(repo: string, pr: { title: string; head: string; body?: string; draft?: boolean }): Promise<number>
  markReady(repo: string, number: number): Promise<void>
  editPullRequest(repo: string, number: number, change: { title?: string; body?: string }): Promise<void>
  setChecks(repo: string, number: number, conclusion: 'pending' | 'success' | 'failure'): Promise<void>
  reviewPullRequest(repo: string, number: number, state: 'APPROVED' | 'CHANGES_REQUESTED'): Promise<void>
  closePullRequest(repo: string, number: number): Promise<void>
  mergePullRequest(repo: string, number: number): Promise<void>
}

export function specsPrHelpers(fake: Pick<FakeGithubHelpers, 'openPullRequest' | 'changePullRequest' | 'mergePullRequest'>): SpecsPrHelpers {
  return {
    openPullRequest: (repo, pr) => fake.openPullRequest(repo, pr),
    markReady: (repo, number) => fake.changePullRequest(repo, number, 'ready'),
    editPullRequest: (repo, number, change) => fake.changePullRequest(repo, number, 'edit', change),
    setChecks: (repo, number, conclusion) => fake.changePullRequest(repo, number, 'checks', { conclusion }),
    reviewPullRequest: (repo, number, state) => fake.changePullRequest(repo, number, 'reviews', { state }),
    closePullRequest: (repo, number) => fake.changePullRequest(repo, number, 'close'),
    mergePullRequest: (repo, number) => fake.mergePullRequest(repo, number),
  }
}

export const test = base.extend<{ specsTeam: SpecsTeamBuilder; specsPrs: SpecsPrHelpers }>({
  specsPrs: async ({ fakeGithub }, use) => {
    await use(specsPrHelpers(fakeGithub))
  },
  specsTeam: async ({ page, org, addMember }, use) => {
    const opened: SpecsPerson[] = []
    await use(async (browser, members) => {
      const ownerRequest = page.request
      const team: SpecsTeam = {
        org,
        orgId: org.id,
        orgSlug: org.slug,
        owner: { email: org.owner.email, userId: org.owner.userId, page, request: ownerRequest },
        people: {},
      }
      for (const member of members) {
        if (team.people[member.email]) throw new Error(`specsTeam: ${member.email} is given twice`)
        const userId = await addMember(org, member.email, member.orgRole)
        const context = await browser.newContext()
        const memberPage = await context.newPage()
        const consoleGuard = new ConsoleGuard().attach(memberPage)
        const person: SpecsPerson = { email: member.email, userId, orgRole: member.orgRole, context, page: memberPage, consoleGuard }
        opened.push(person)
        const me = await signInAs(memberPage, member.email, specsPaths.home(org.slug))
        if (me.id !== userId) throw new Error(`specsTeam: ${member.email} signed in as ${me.id}, accepted the invitation as ${userId}`)
        team.people[member.email] = person
      }
      return team
    })
    for (const person of opened) await person.context.close().catch(() => {})
    for (const person of opened) person.consoleGuard.check()
  },
})

/** The platform client as the team's owner, or as the person on `as`. */
export function clientOf(team: SpecsTeam, as?: Page | SpecsPerson): PlatformClient {
  const page = as === undefined ? team.owner.page : 'page' in as ? as.page : as
  return platformClient(page.request)
}

/** A person's user id: the owner's or a member's. */
export function userIdOf(team: SpecsTeam, email: string): string {
  if (email.toLowerCase() === team.owner.email.toLowerCase()) return team.owner.userId
  const person = team.people[email]
  if (!person) throw new Error(`${email} is not in the team (members: ${Object.keys(team.people).join(', ') || 'none'})`)
  return person.userId
}

export interface NewProject {
  name: string
  key: string
  visibility?: CreateSpecProjectRequest['visibility']
  description?: string | null
}

/** `POST …/spec-projects` as the owner (or `as`); the creator is the project's Owner. */
export async function createProject(team: SpecsTeam, project: NewProject, options: { as?: Page | SpecsPerson } = {}): Promise<SpecProjectDetail> {
  return clientOf(team, options.as).call('specs.projects.create', {
    params: { orgId: team.orgId },
    body: { name: project.name, key: project.key, visibility: project.visibility ?? 'private', description: project.description ?? null },
  })
}

/** `PUT …/members/:userId` as the owner (or `as`): adds the person, or changes their project role. */
export async function addProjectMember(team: SpecsTeam, projectId: string, email: string, role: SpecsRole, options: { as?: Page | SpecsPerson } = {}): Promise<SpecProjectMember> {
  return clientOf(team, options.as).call('specs.members.put', {
    params: { orgId: team.orgId, projectId, userId: userIdOf(team, email) },
    body: { role },
  })
}

export interface NewSpec {
  name: string
  type: CreateSpecRequest['type']
  flow?: CreateSpecRequest['flow']
  designLevel?: CreateSpecRequest['designLevel']
  description?: string
}

/** `POST …/specs` as the owner (or `as`): the spec with its starter documents. */
export async function createSpec(team: SpecsTeam, projectId: string, spec: NewSpec, options: { as?: Page | SpecsPerson } = {}): Promise<Spec> {
  const body: CreateSpecRequest = { name: spec.name, type: spec.type }
  if (spec.flow) body.flow = spec.flow
  if (spec.designLevel) body.designLevel = spec.designLevel
  if (spec.description !== undefined) body.description = spec.description
  return clientOf(team, options.as).call('specs.specs.create', { params: { orgId: team.orgId, projectId }, body })
}

/** Opens a spec's page (its document `doc`, else the one it opens on) and waits until the spec shows. */
export async function openSpec(page: Page, team: Pick<SpecsTeam, 'orgSlug'>, projectKey: string, specSlug: string, doc?: string): Promise<void> {
  await page.goto(specsPaths.spec(team.orgSlug, projectKey, specSlug, doc))
  await expect(page.locator(`[data-spec-page="${specSlug}"]`)).toBeVisible()
  if (doc) await expect(page.locator(`[data-document-tab="${doc}"]`)).toHaveAttribute('aria-current', 'page')
}
