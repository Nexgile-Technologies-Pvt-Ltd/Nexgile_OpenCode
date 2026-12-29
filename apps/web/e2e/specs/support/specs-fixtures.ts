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
 * - `bigProject()`: a whole project as a team has it after some weeks (`big-project.ts`): 9 specs, 20 features in a tree,
 *   22 work items in 3 phases, 40 knowledge files, 5 feedback themes, and Eddie Editor present on the main spec. For every
 *   screen that has to be looked at full, not empty. It brings its own `specsTeam`, so a test uses one of the two.
 * - `createProject`, `addProjectMember`, `createSpec`: SPC-01's routes through `@nexgile/platform-client`'s `client.call`
 *   as the organisation's owner (the owner's `page.request`), or as `as` (a member's page) when given.
 * - `openSpec(page, team, projectKey, specSlug, doc?)`: the spec's page, once it shows the spec.
 * - `openShown(page, team, url, ready)` and `reloadShown(page, team, ready)`: a load of a page until `ready` shows,
 *   loaded again when a runner's network change on the machine cut a module short (`../../support/load.ts`), with the
 *   page's own console guard (`guardOf`) told so. Every load of a Specs page goes through one of them or `openSpec`.
 *   A plain `page.goto` of the test's page or a member's is rescued too (`rescueCutLoads`), `settleMs` later.
 * - `setNewScreens(team, on)`: the new screens of plan #1848 (`useNewScreens()`) for the team's organisation alone. They are
 *   on for everyone (SHL-6), so a test of the screens of before says `false`.
 *   `NEXGILE_E2E_NEW_SCREENS=0` turns them off for every team of a run: the tests of a page hold on both.
 * - `specsPaths`: the Specs area's addresses (`apps/web/src/specs/paths.ts`, which the suite does not import: it is
 *   the app's code).
 * - `specsPrs` (SPC-12 step 9): pull requests on the fake GitHub, each change sending its signed webhook as GitHub
 *   would: `openPullRequest(repo, { title, head, body?, draft?, labels? })` (resolves with its number), `markReady`,
 *   `editPullRequest`, `setChecks`, `reviewPullRequest`, `closePullRequest` and `mergePullRequest(repo, number)`.
 *   `repo` is `owner/name`, such as the `specs-demo` copy `fakeGithub.installApp` made.
 */
import type { APIRequestContext, Browser, BrowserContext, Locator, Page, Request } from '@playwright/test'
import type { ApiTokenScope, CreateSpecProjectRequest, CreateSpecRequest, PlatformClient, Spec, SpecProjectDetail, SpecProjectMember, SpecsRole } from '@nexgile/platform-client'
import { setFlag } from '../../support/admin.ts'
import { expect, pageEnds, test as base, type FakeGithubHelpers, type TestOrg } from '../../support/fixtures.ts'
import { ConsoleGuard } from '../../support/guards.ts'
import { CUT_IMPORT, loadUntilShown, NETWORK_CHANGED, rescueCutLoads } from '../../support/load.ts'
import { signedInRequestContext, signInAs } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { en } from '../../support/session-checks.ts'
import { buildBigProject, type BigProject, type BigProjectOptions } from './big-project.ts'
import { commentsBeside } from './side-panel.ts'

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
  /** The organisation's owner: the person signed in on the test's `page`, with WEB-11's `consoleGuard` of it. */
  owner: { email: string; userId: string; page: Page; request: APIRequestContext; consoleGuard: ConsoleGuard }
  /** The members, by email as given. */
  people: Record<string, SpecsPerson>
}

/** The Specs area's addresses (as `apps/web/src/specs/paths.ts` builds them). */
export const specsPaths = {
  home: (orgSlug: string) => `/o/${encodeURIComponent(orgSlug)}/specs`,
  newProject: (orgSlug: string) => `${specsPaths.home(orgSlug)}/new`,
  project: (orgSlug: string, key: string) => `${specsPaths.home(orgSlug)}/${encodeURIComponent(key)}`,
  settings: (orgSlug: string, key: string, tab?: 'general' | 'members' | 'repositories' | 'pull-requests' | 'drift-checks' | 'approvals' | 'urgent-fixes') => `${specsPaths.project(orgSlug, key)}/settings${tab ? `/${tab}` : ''}`,
  spec: (orgSlug: string, key: string, specSlug: string, doc?: string) => `${specsPaths.project(orgSlug, key)}/s/${encodeURIComponent(specSlug)}${doc ? `/${encodeURIComponent(doc)}` : ''}`,
  item: (orgSlug: string, key: string, itemKey: string) => `${specsPaths.project(orgSlug, key)}/items/${encodeURIComponent(itemKey)}`,
}

export type SpecsTeamBuilder = (browser: Browser, members: readonly SpecsTeamMember[]) => Promise<SpecsTeam>

/** SPC-12 step 9's pull request helpers over the fake GitHub's development routes. */
export interface SpecsPrHelpers {
  openPullRequest(repo: string, pr: { title: string; head: string; body?: string; draft?: boolean; labels?: string[] }): Promise<number>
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

export type BigProjectBuilder = (options?: BigProjectOptions) => Promise<BigProject>

export const test = base.extend<{ specsTeam: SpecsTeamBuilder; specsPrs: SpecsPrHelpers; bigProject: BigProjectBuilder }>({
  bigProject: async ({ browser, specsTeam }, use) => {
    await use((options) => buildBigProject(browser, specsTeam, options))
  },
  specsPrs: async ({ fakeGithub }, use) => {
    await use(specsPrHelpers(fakeGithub))
  },
  specsTeam: async ({ page, org, addMember, consoleGuard }, use) => {
    const opened: SpecsPerson[] = []
    await use(async (browser, members) => {
      const ownerRequest = page.request
      const team: SpecsTeam = {
        org,
        orgId: org.id,
        orgSlug: org.slug,
        owner: { email: org.owner.email, userId: org.owner.userId, page, request: ownerRequest, consoleGuard },
        people: {},
      }
      for (const member of members) {
        if (team.people[member.email]) throw new Error(`specsTeam: ${member.email} is given twice`)
        const userId = await addMember(org, member.email, member.orgRole)
        const context = await browser.newContext()
        const memberPage = await context.newPage()
        const consoleGuard = new ConsoleGuard().attach(memberPage)
        rescueCutLoads(memberPage, { guard: consoleGuard })
        const person: SpecsPerson = { email: member.email, userId, orgRole: member.orgRole, context, page: memberPage, consoleGuard }
        opened.push(person)
        // The sign-in lands on the Specs home, and a runner's network change can cut that load short
        // (net::ERR_NETWORK_CHANGED): signInAs loads it again, but the page's console keeps the cut module's note
        // ("Failed to fetch dynamically imported module: …/specs/routes.tsx"), which failed WI-1's and WI-2's journeys
        // at their end, every check passed, with Docker networks added and removed locally (#818). So the note is let
        // through, only when a request of this sign-in was cut that way.
        const cut = (request: Request) => {
          if (request.failure()?.errorText === NETWORK_CHANGED) consoleGuard.allow(CUT_IMPORT)
        }
        context.on('requestfailed', cut)
        const me = await signInAs(memberPage, member.email, specsPaths.home(org.slug)).finally(() => context.off('requestfailed', cut))
        if (me.id !== userId) throw new Error(`specsTeam: ${member.email} signed in as ${me.id}, accepted the invitation as ${userId}`)
        team.people[member.email] = person
      }
      await setNewScreens(team, HAS_NEW_SCREENS)
      return team
    })
    for (const person of opened) await pageEnds(person.page)
    for (const person of opened) await person.context.close().catch(() => {})
    for (const person of opened) person.consoleGuard.check()
  },
})

/** The personal space of a new person as a team of one (ADR 0014): nobody else is in it, and nobody can be added. */
export async function personalTeam(page: Page, consoleGuard: ConsoleGuard, signInNew: (page: Page, email: string, returnTo?: string) => Promise<unknown>, email: string): Promise<SpecsTeam> {
  await signInNew(page, email, '/welcome')
  const me = platformClient(page.request)
  const { org } = await me.call('me.personalSpace.create', {})
  const { user } = await me.call('me.get', {})
  const owner = { email, userId: user.id }
  const team: SpecsTeam = { org: { ...org, owner }, orgId: org.id, orgSlug: org.slug, owner: { ...owner, page, request: page.request, consoleGuard }, people: {} }
  await setNewScreens(team, true)
  return team
}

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

/**
 * A personal API token of somebody of the team, for a day. Making one needs a sign-in within 15 minutes (PLT-14), and the session that a long
 * run keeps for a person can be older (#820): so they sign in for it, outside the browser.
 */
export async function apiTokenOf(team: Pick<SpecsTeam, 'orgId'>, email: string, scopes: ApiTokenScope[]): Promise<string> {
  const { request } = await signedInRequestContext(email)
  try {
    const { token } = await platformClient(request).call('me.apiTokens.create', { params: { orgId: team.orgId }, body: { name: 'A coding agent', scopes, expiresInDays: 1 } })
    return token
  } finally {
    await request.dispose()
  }
}

/** Whether the teams of this run begin with the new screens, as everybody does. */
export const HAS_NEW_SCREENS = process.env.NEXGILE_E2E_NEW_SCREENS !== '0'

/** What a sentence calls a document of a spec: the name on its tab on the new screens, its file before them. */
export const documentCalled = (kind: 'requirements' | 'bugfix' | 'design' | 'tasks'): string => (HAS_NEW_SCREENS ? en(`specs.approvals.document.${kind}`) : `${kind}.md`)

/** Switches the new screens on or off for the team's organisation, and waits until its people are told so. An open page follows within a minute, a loaded one at once. */
export async function setNewScreens(team: SpecsTeam, isOn: boolean): Promise<void> {
  const areOn = async () => (await clientOf(team).call('me.get', {})).productFlags?.[team.orgId]?.['specs.new_screens'] === true
  // A flag names at most 1,000 organisations, so one that has what the test wants already is not added, and one that gets them back is taken off
  if ((await areOn()) === isOn) return
  await setFlag('specs.new_screens', ...(isOn ? ['--enabled', 'true', '--remove-deny-org', team.orgSlug] : ['--deny-org', team.orgSlug]))
  await expect.poll(areOn, { timeout: 60_000 }).toBe(isOn)
}

/** The people of a team whose pages have a console guard: the owner and the members. */
export type GuardedTeam = Partial<Pick<SpecsTeam, 'owner' | 'people'>>

/** The console guard of `page`: the owner's (WEB-11's `consoleGuard`) or a member's; none for another page (a second tab). */
export function guardOf(team: GuardedTeam, page: Page): ConsoleGuard | undefined {
  if (team.owner?.page === page) return team.owner.consoleGuard
  return Object.values(team.people ?? {}).find((person) => person.page === page)?.consoleGuard
}

/**
 * How long a page of the Specs area may take to show. Nothing here is a promise about speed: on GitHub Firefox was still busy with a page's
 * hundreds of modules 15 s after the load, and the page then showed. What has to be fast is measured in tests of its own (`perf.ts`).
 */
const LOAD_MS = 45_000

/**
 * `page.goto(url)` until `ready` shows. The stack's runners start and stop behind Docker networks of their own, and
 * Chromium then cuts the requests in flight short (`net::ERR_NETWORK_CHANGED`): a lazily loaded module of the Specs
 * area that was cut never arrives, the page stays on the shell's error ("Failed to fetch dynamically imported module:
 * …/specs/routes.tsx", which failed GRN-3.1's and the agent drawer's journeys in CI), and only a new load shows it. So
 * the page loads again (`loadUntilShown`, `../../support/load.ts`) and the page's console guard lets that note through,
 * only once a load was cut. Without a cut, `ready` has `LOAD_MS`.
 */
export async function openShown(page: Page, team: GuardedTeam, url: string, ready: Locator): Promise<void> {
  await loadUntilShown(page, () => page.goto(url), ready, { guard: guardOf(team, page), timeout: LOAD_MS })
}

/**
 * The person's inbox with what this team's organisation sent. The page opens on the organisation that the person's session used last, and the
 * same person works in another test's at the same moment.
 */
export async function openInbox(page: Page, team: GuardedTeam & Pick<SpecsTeam, 'orgId'>): Promise<void> {
  const organisation = page.locator('select[data-inbox-org]')
  await openShown(page, team, '/inbox', organisation)
  await organisation.selectOption(team.orgId)
}

/** `page.reload()` until `ready` shows, the same way as `openShown`. */
export async function reloadShown(page: Page, team: GuardedTeam, ready: Locator): Promise<void> {
  await loadUntilShown(page, () => page.reload(), ready, { guard: guardOf(team, page), timeout: LOAD_MS })
}

/**
 * Opens a spec's page (its document `doc`, else the one it opens on) and waits until the spec shows (`openShown`). On the new screens the
 * agent stands beside the text until somebody chooses otherwise: here the comments do (`side-panel.ts`).
 */
export async function openSpec(page: Page, team: Pick<SpecsTeam, 'orgSlug'> & GuardedTeam, projectKey: string, specSlug: string, doc?: string): Promise<void> {
  await openShown(page, team, specsPaths.spec(team.orgSlug, projectKey, specSlug, doc), page.locator(`[data-spec-page="${specSlug}"]`))
  if (doc) await expect(page.locator(`[data-document-tab="${doc}"]`)).toHaveAttribute('aria-current', 'page')
  await commentsBeside(page)
}

/** The search over the tree. On the new screens the tree of a document is folded in a narrow window: then the keys open it. */
export async function searchBox(page: Page): Promise<Locator> {
  const box = page.locator('[data-search-input]')
  if (!(await box.isVisible())) await page.keyboard.press('Control+Shift+F')
  await expect(box).toBeVisible()
  return box
}
